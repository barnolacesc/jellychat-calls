using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Jellyfin.Plugin.JellyChat.Api;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Operator-controlled, opt-in calling and TURN configuration.
/// </summary>
public sealed class JellyChatCallOptions
{
    private readonly string[] _urls;
    private readonly byte[]? _secret;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallOptions"/> class.
    /// </summary>
    public JellyChatCallOptions()
    {
        Enabled = bool.TryParse(Environment.GetEnvironmentVariable("JELLYCHAT_CALLS_ENABLED"), out bool enabled) && enabled;
        _urls = (Environment.GetEnvironmentVariable("JELLYCHAT_TURN_URLS") ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(static url => IsTurnUrl(url))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(4)
            .ToArray();
        string? file = Environment.GetEnvironmentVariable("JELLYCHAT_TURN_SECRET_FILE");
        if (Enabled && _urls.Length != 0 && !string.IsNullOrWhiteSpace(file))
        {
            // This is an operator-mounted secret. Never echo its contents.
            string secret;
            try
            {
                secret = File.ReadAllText(file).Trim();
            }
            catch (IOException)
            {
                return;
            }
            catch (UnauthorizedAccessException)
            {
                return;
            }

            if (secret.Length >= 32)
            {
                _secret = Encoding.UTF8.GetBytes(secret);
            }
        }
    }

    /// <summary>
    /// Gets a value indicating whether the calling endpoints are enabled.
    /// </summary>
    public bool Enabled { get; }

    internal JellyChatCallIceServer[] Issue(Guid callId, bool initiator, DateTimeOffset expires)
    {
        if (_secret is null)
        {
            return [];
        }

        string username = FormattableString.Invariant($"{expires.ToUnixTimeSeconds()}:{callId:N}:{(initiator ? 'a' : 'b')}");
        // Coturn's TURN REST mechanism requires HMAC-SHA1.
#pragma warning disable CA5350 // Coturn TURN REST interoperability.
        string credential = Convert.ToBase64String(HMACSHA1.HashData(_secret, Encoding.UTF8.GetBytes(username)));
#pragma warning restore CA5350
        return [new JellyChatCallIceServer(_urls, username, credential)];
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
