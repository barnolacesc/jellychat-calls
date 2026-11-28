using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using Jellyfin.Plugin.JellyChat.Api;
using Jellyfin.Plugin.JellyChat.Configuration;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Operator-controlled, opt-in calling, STUN, and TURN configuration.
/// </summary>
public sealed class JellyChatCallOptions
{
    internal const int MaxIceUrlsPerKind = 4;
    private const int MaxUrlLength = 256;
    private static readonly char[] UrlSeparators = [',', '\n', '\r'];
    private readonly Func<PluginConfiguration> _getConfiguration;
    private readonly Func<string, string?> _getEnvironmentVariable;
    private readonly Func<string, string?> _readSecretFile;
    private readonly Func<bool>? _isConflictDetected;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallOptions"/> class.
    /// </summary>
    /// <param name="conflictDetector">Optional route conflict detector.</param>
    public JellyChatCallOptions(JellyChatConflictDetector? conflictDetector = null)
        : this(
            static () => Plugin.Instance?.Configuration ?? new PluginConfiguration(),
            Environment.GetEnvironmentVariable,
            TryReadFile,
            conflictDetector is null ? null : conflictDetector.HasRouteCollision)
    {
    }

    internal JellyChatCallOptions(
        Func<PluginConfiguration> getConfiguration,
        Func<string, string?> getEnvironmentVariable,
        Func<string, string?>? readSecretFile = null,
        Func<bool>? isConflictDetected = null)
    {
        _getConfiguration = getConfiguration;
        _getEnvironmentVariable = getEnvironmentVariable;
        _readSecretFile = readSecretFile ?? TryReadFile;
        _isConflictDetected = isConflictDetected;
    }

    /// <summary>
    /// Gets a value indicating whether the calling endpoints are enabled.
    /// </summary>
    public bool Enabled
    {
        get
        {
            if (_isConflictDetected?.Invoke() == true)
            {
                return false;
            }

            string? envValue = _getEnvironmentVariable("JELLYCHAT_CALLS_ENABLED");
            if (!string.IsNullOrWhiteSpace(envValue) && bool.TryParse(envValue.Trim(), out bool enabled))
            {
                return enabled;
            }

            return _getConfiguration().CallsEnabled;
        }
    }

    /// <summary>
    /// Gets a value indicating whether calls must use TURN relay transport only with no direct or STUN fallback.
    /// </summary>
    public bool RelayOnly
    {
        get
        {
            string? envValue = _getEnvironmentVariable("JELLYCHAT_TURN_RELAY_ONLY");
            if (!string.IsNullOrWhiteSpace(envValue) && bool.TryParse(envValue.Trim(), out bool relayOnly))
            {
                return relayOnly;
            }

            return _getConfiguration().TurnRelayOnly;
        }
    }

    /// <summary>
    /// Gets a value indicating whether calling is enabled and satisfies any relay-only TURN requirement.
    /// </summary>
    public bool IsConfigurationReady
    {
        get
        {
            if (!Enabled)
            {
                return false;
            }

            if (!RelayOnly)
            {
                return true;
            }

            var configuration = _getConfiguration();
            if (ResolveTurnUrls(configuration).Length == 0)
            {
                return false;
            }

            byte[]? secret = ResolveSecret(configuration);
            if (secret is null)
            {
                return false;
            }

            Array.Clear(secret);
            return true;
        }
    }

    internal JellyChatCallIceServer[] Issue(Guid callId, bool initiator, DateTimeOffset expires)
    {
        return TryIssue(callId, initiator, expires, out var iceConfiguration) && iceConfiguration is not null
            ? iceConfiguration.IceServers
            : [];
    }

    internal bool TryIssue(Guid callId, bool initiator, DateTimeOffset expires, out JellyChatCallIceConfiguration? iceConfiguration)
    {
        iceConfiguration = null;
        if (!Enabled)
        {
            return false;
        }

        var configuration = _getConfiguration();
        bool relayOnly = RelayOnly;
        string[] turnUrls = ResolveTurnUrls(configuration);
        byte[]? secret = ResolveSecret(configuration);

        JellyChatCallIceServer? turnServer = null;
        try
        {
            if (turnUrls.Length > 0 && secret is not null)
            {
                string username = FormattableString.Invariant($"{expires.ToUnixTimeSeconds()}:{callId:N}:{(initiator ? 'a' : 'b')}");
                // Coturn's TURN REST mechanism requires HMAC-SHA1.
#pragma warning disable CA5350 // Coturn TURN REST interoperability.
                string credential = Convert.ToBase64String(HMACSHA1.HashData(secret, Encoding.UTF8.GetBytes(username)));
#pragma warning restore CA5350
                turnServer = new JellyChatCallIceServer(turnUrls, username, credential);
            }
        }
        finally
        {
            if (secret is not null)
            {
                Array.Clear(secret);
            }
        }

        if (relayOnly)
        {
            if (turnServer is null)
            {
                return false;
            }

            iceConfiguration = new JellyChatCallIceConfiguration([turnServer], "relay");
            return true;
        }

        var servers = new List<JellyChatCallIceServer>(2);
        string[] stunUrls = ResolveStunUrls(configuration);
        if (stunUrls.Length > 0)
        {
            servers.Add(new JellyChatCallIceServer(stunUrls));
        }

        if (turnServer is not null)
        {
            servers.Add(turnServer);
        }

        iceConfiguration = new JellyChatCallIceConfiguration([.. servers], "all");
        return true;
    }

    internal static bool TrySanitizeIceUrl(string raw, bool allowStun, bool allowTurn, out string sanitized)
    {
        sanitized = string.Empty;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        string trimmed = raw.Trim();
        if (trimmed.Length > MaxUrlLength || ContainsDisallowedCharacters(trimmed))
        {
            return false;
        }

        int separator = trimmed.IndexOf(':', StringComparison.Ordinal);
        if (separator <= 0)
        {
            return false;
        }

        string scheme = trimmed[..separator].ToLowerInvariant();
        bool isStun = string.Equals(scheme, "stun", StringComparison.Ordinal) || string.Equals(scheme, "stuns", StringComparison.Ordinal);
        bool isTurn = string.Equals(scheme, "turn", StringComparison.Ordinal) || string.Equals(scheme, "turns", StringComparison.Ordinal);
        if ((!isStun && !isTurn) || (isStun && !allowStun) || (isTurn && !allowTurn))
        {
            return false;
        }

        string rest = trimmed[(separator + 1)..];
        if (rest.Length == 0 || rest.StartsWith('/'))
        {
            return false;
        }

        int queryIndex = rest.IndexOf('?', StringComparison.Ordinal);
        string authority = queryIndex >= 0 ? rest[..queryIndex] : rest;
        string query = queryIndex >= 0 ? rest[queryIndex..] : string.Empty;
        if (isStun && query.Length > 0)
        {
            return false;
        }

        if (isTurn && query.Length > 0)
        {
            if (string.Equals(query, "?transport=udp", StringComparison.OrdinalIgnoreCase))
            {
                query = "?transport=udp";
            }
            else if (string.Equals(query, "?transport=tcp", StringComparison.OrdinalIgnoreCase))
            {
                query = "?transport=tcp";
            }
            else
            {
                return false;
            }
        }

        if (authority.Length == 0 || authority.Contains('/', StringComparison.Ordinal) || authority.EndsWith(':'))
        {
            return false;
        }

        if (!Uri.TryCreate(string.Concat("https://", authority), UriKind.Absolute, out var endpoint)
            || endpoint.UserInfo.Length > 0
            || endpoint.AbsolutePath != "/"
            || endpoint.Fragment.Length > 0
            || endpoint.Query.Length > 0
            || endpoint.HostNameType is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6)
            || string.IsNullOrWhiteSpace(endpoint.Host)
            || endpoint.Port is < 1 or > 65535)
        {
            return false;
        }

        sanitized = string.Concat(scheme, ":", authority.ToLowerInvariant(), query);
        return true;
    }

    private string[] ResolveStunUrls(PluginConfiguration configuration)
    {
        string? envUrls = _getEnvironmentVariable("JELLYCHAT_STUN_URLS");
        string raw = !string.IsNullOrWhiteSpace(envUrls) ? envUrls : configuration.StunUrls;
        return ParseUrls(raw, allowStun: true, allowTurn: false);
    }

    private string[] ResolveTurnUrls(PluginConfiguration configuration)
    {
        string? envUrls = _getEnvironmentVariable("JELLYCHAT_TURN_URLS");
        string raw = !string.IsNullOrWhiteSpace(envUrls) ? envUrls : configuration.TurnUrls;
        return ParseUrls(raw, allowStun: false, allowTurn: true);
    }

    private static string[] ParseUrls(string? raw, bool allowStun, bool allowTurn)
    {
        var results = new List<string>(MaxIceUrlsPerKind);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (string token in (raw ?? string.Empty).Split(UrlSeparators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (TrySanitizeIceUrl(token, allowStun, allowTurn, out string sanitized) && seen.Add(sanitized))
            {
                results.Add(sanitized);
                if (results.Count >= MaxIceUrlsPerKind)
                {
                    break;
                }
            }
        }

        return [.. results];
    }

    private byte[]? ResolveSecret(PluginConfiguration configuration)
    {
        string? envFile = _getEnvironmentVariable("JELLYCHAT_TURN_SECRET_FILE");
        if (!string.IsNullOrWhiteSpace(envFile))
        {
            return ParseSecret(_readSecretFile(envFile.Trim()));
        }

        if (!string.IsNullOrWhiteSpace(configuration.TurnSecretFile))
        {
            return ParseSecret(_readSecretFile(configuration.TurnSecretFile.Trim()));
        }

        return null;
    }

    private static byte[]? ParseSecret(string? raw)
    {
        string trimmed = raw?.Trim() ?? string.Empty;
        return trimmed.Length >= 32 ? Encoding.UTF8.GetBytes(trimmed) : null;
    }

    private static string? TryReadFile(string path)
    {
        // This is an operator-mounted secret. Never echo its contents.
        try
        {
            return File.ReadAllText(path);
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
        catch (ArgumentException)
        {
            return null;
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }

    private static bool ContainsDisallowedCharacters(string value)
    {
        for (int i = 0; i < value.Length; i++)
        {
            char c = value[i];
            if (char.IsWhiteSpace(c) || char.IsControl(c) || c is '\\' or '"' or '\'' or '<' or '>' or '@' or '#' or ';')
            {
                return true;
            }
        }

        return false;
    }
}
