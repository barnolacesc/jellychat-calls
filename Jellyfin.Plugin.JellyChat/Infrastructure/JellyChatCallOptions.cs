using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Jellyfin.Plugin.JellyChat.Api;
using Jellyfin.Plugin.JellyChat.Configuration;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Operator-controlled, opt-in calling and TURN configuration.
/// </summary>
public sealed class JellyChatCallOptions
{
    private static readonly char[] UrlSeparators = [',', '\n', '\r'];
    private readonly Func<PluginConfiguration> _getConfiguration;
    private readonly Func<string, string?> _getEnvironmentVariable;
    private readonly Func<string, string?> _readSecretFile;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallOptions"/> class.
    /// </summary>
    public JellyChatCallOptions()
        : this(
            static () => Plugin.Instance?.Configuration ?? new PluginConfiguration(),
            Environment.GetEnvironmentVariable,
            TryReadFile)
    {
    }

    internal JellyChatCallOptions(
        Func<PluginConfiguration> getConfiguration,
        Func<string, string?> getEnvironmentVariable,
        Func<string, string?>? readSecretFile = null)
    {
        _getConfiguration = getConfiguration;
        _getEnvironmentVariable = getEnvironmentVariable;
        _readSecretFile = readSecretFile ?? TryReadFile;
    }

    /// <summary>
    /// Gets a value indicating whether the calling endpoints are enabled.
    /// </summary>
    public bool Enabled
    {
        get
        {
            string? envValue = _getEnvironmentVariable("JELLYCHAT_CALLS_ENABLED");
            if (!string.IsNullOrWhiteSpace(envValue) && bool.TryParse(envValue.Trim(), out bool enabled))
            {
                return enabled;
            }

            return _getConfiguration().CallsEnabled;
        }
    }

    internal JellyChatCallIceServer[] Issue(Guid callId, bool initiator, DateTimeOffset expires)
    {
        if (!Enabled)
        {
            return [];
        }

        var configuration = _getConfiguration();
        string[] urls = ResolveUrls(configuration);
        byte[]? secret = ResolveSecret(configuration);
        if (urls.Length == 0 || secret is null)
        {
            return [];
        }

        string username = FormattableString.Invariant($"{expires.ToUnixTimeSeconds()}:{callId:N}:{(initiator ? 'a' : 'b')}");
        string credential;
        try
        {
            // Coturn's TURN REST mechanism requires HMAC-SHA1.
#pragma warning disable CA5350 // Coturn TURN REST interoperability.
            credential = Convert.ToBase64String(HMACSHA1.HashData(secret, Encoding.UTF8.GetBytes(username)));
#pragma warning restore CA5350
        }
        finally
        {
            Array.Clear(secret);
        }

        return [new JellyChatCallIceServer(urls, username, credential)];
    }

    private string[] ResolveUrls(PluginConfiguration configuration)
    {
        string? envUrls = _getEnvironmentVariable("JELLYCHAT_TURN_URLS");
        string raw = !string.IsNullOrWhiteSpace(envUrls) ? envUrls : configuration.TurnUrls;
        return (raw ?? string.Empty)
            .Split(UrlSeparators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(IsTurnUrl)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(4)
            .ToArray();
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

    private static bool IsTurnUrl(string url)
    {
        int separator = url.IndexOf(':', StringComparison.Ordinal);
        if (separator < 0 || (url[..separator] != "turn" && url[..separator] != "turns"))
        {
            return false;
        }

        return Uri.TryCreate("https://" + url[(separator + 1)..], UriKind.Absolute, out var endpoint)
            && endpoint.UserInfo.Length == 0
            && endpoint.AbsolutePath == "/"
            && endpoint.Fragment.Length == 0
            && (endpoint.Query.Length == 0 || endpoint.Query == "?transport=udp" || endpoint.Query == "?transport=tcp");
    }
}
