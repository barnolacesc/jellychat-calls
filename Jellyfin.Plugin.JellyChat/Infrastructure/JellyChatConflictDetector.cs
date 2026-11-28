using System;
using System.Collections.Generic;
using System.Threading;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Detects active ASP.NET Core route collisions with another JellyChat plugin instance.
/// </summary>
public sealed class JellyChatConflictDetector
{
    private static readonly (string Pattern, string Method)[] ProtectedRoutes =
    [
        ("jellychat/sync", HttpMethods.Get),
        ("jellychat/events", HttpMethods.Get),
        ("jellychat/events", HttpMethods.Post),
        ("jellychat/room", HttpMethods.Get),
        ("jellychat/config", HttpMethods.Get),
        ("jellychat/assets/{assetname}", HttpMethods.Get)
    ];

    private readonly IEnumerable<EndpointDataSource> _endpointDataSources;
    private readonly ILogger<JellyChatConflictDetector> _logger;
    private int _loggedConflict;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatConflictDetector"/> class.
    /// </summary>
    /// <param name="endpointDataSources">The registered ASP.NET Core endpoint data sources.</param>
    /// <param name="logger">Optional logger instance.</param>
    public JellyChatConflictDetector(
        IEnumerable<EndpointDataSource> endpointDataSources,
        ILogger<JellyChatConflictDetector>? logger = null)
    {
        ArgumentNullException.ThrowIfNull(endpointDataSources);
        _endpointDataSources = endpointDataSources;
        _logger = logger ?? NullLogger<JellyChatConflictDetector>.Instance;
    }

    /// <summary>
    /// Checks whether another plugin registers colliding JellyChat routes in the active routing table.
    /// </summary>
    /// <returns>True when a route collision is detected and JellyChat Calls must fail closed.</returns>
    public bool HasRouteCollision()
    {
        var seenEndpoints = new HashSet<Endpoint>(ReferenceEqualityComparer.Instance);
        Span<int> counts = stackalloc int[ProtectedRoutes.Length];

        foreach (var dataSource in _endpointDataSources)
        {
            foreach (var endpoint in dataSource.Endpoints)
            {
                if (!seenEndpoints.Add(endpoint) || endpoint is not RouteEndpoint routeEndpoint)
                {
                    continue;
                }

                string pattern = (routeEndpoint.RoutePattern.RawText ?? string.Empty).Trim().TrimStart('/');
                if (pattern.Length == 0)
                {
                    continue;
                }

                var methods = routeEndpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods;
                for (int i = 0; i < ProtectedRoutes.Length; i++)
                {
                    if (!string.Equals(pattern, ProtectedRoutes[i].Pattern, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    if (MatchesMethod(methods, ProtectedRoutes[i].Method))
                    {
                        counts[i]++;
                        if (counts[i] > 1)
                        {
                            LogConflictOnce();
                            return true;
                        }
                    }
                }
            }
        }

        return false;
    }

    private static bool MatchesMethod(IReadOnlyList<string>? methods, string expectedMethod)
    {
        if (methods is null || methods.Count == 0)
        {
            return true;
        }

        for (int i = 0; i < methods.Count; i++)
        {
            if (string.Equals(methods[i], expectedMethod, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private void LogConflictOnce()
    {
        if (Interlocked.Exchange(ref _loggedConflict, 1) == 0 && _logger.IsEnabled(LogLevel.Error))
        {
            _logger.LogError("JellyChat Calls detected colliding /JellyChat routes from another active JellyChat plugin. Failing closed until the conflicting plugin is uninstalled and Jellyfin is restarted.");
        }
    }
}
