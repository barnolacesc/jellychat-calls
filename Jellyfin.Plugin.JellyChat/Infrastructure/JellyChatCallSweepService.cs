using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Expires in-memory calls and their signaling when browsers stop polling.
/// </summary>
public sealed class JellyChatCallSweepService : BackgroundService
{
    private readonly JellyChatCallStore _store;
    private readonly JellyChatCallOptions _options;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallSweepService"/> class.
    /// </summary>
    /// <param name="store">The volatile call store.</param>
    /// <param name="options">The lab feature flag.</param>
    public JellyChatCallSweepService(JellyChatCallStore store, JellyChatCallOptions options)
    {
        _store = store;
        _options = options;
    }

    /// <inheritdoc />
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
        {
            if (_options.Enabled)
            {
                _store.PruneExpired();
            }
            else
            {
                _store.Clear();
            }
        }
    }
}
