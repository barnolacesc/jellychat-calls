using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Bounds the plugin's room requests and long polling for authenticated accounts.
/// </summary>
public sealed class JellyChatRequestBudget
{
    internal const int EventBodyLimit = 32 * 1024;
    internal const int PasswordBodyLimit = 4 * 1024;
    internal const int PasswordLengthLimit = 256;
    internal const int EventRetrySeconds = 10;
    internal const int PasswordRetrySeconds = 60;
    internal const int PollRetrySeconds = 2;
    private readonly Lock _gate = new();
    private readonly Dictionary<(Guid User, string Session), int> _polls = [];
    private readonly Window _events = new(TimeSpan.FromSeconds(EventRetrySeconds), 60, 512);
    private readonly Window _passwords = new(TimeSpan.FromSeconds(PasswordRetrySeconds), 12, 120);
    private readonly TimeProvider _clock;
    private int _activePolls;
    private int _activePasswords;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatRequestBudget"/> class.
    /// </summary>
    public JellyChatRequestBudget()
        : this(TimeProvider.System)
    {
    }

    internal JellyChatRequestBudget(TimeProvider clock)
    {
        _clock = clock;
    }

    internal bool TryTakeEventRequest(Guid userId)
    {
        lock (_gate)
        {
            return _events.TryTake(userId, _clock.GetUtcNow());
        }
    }

    internal IDisposable? TryBeginPassword(Guid userId)
    {
        lock (_gate)
        {
            if (_activePasswords >= 4 || !_passwords.TryTake(userId, _clock.GetUtcNow()))
            {
                return null;
            }

            _activePasswords++;
            return new Lease(() =>
            {
                lock (_gate)
                {
                    _activePasswords--;
                }
            });
        }
    }

    internal IDisposable? TryBeginPoll(Guid userId, string sessionId)
    {
        var key = (userId, sessionId);
        lock (_gate)
        {
            int inSession = _polls.GetValueOrDefault(key);
            if (_activePolls >= 128 || inSession >= 2 || _polls.Where(p => p.Key.User == userId).Sum(p => p.Value) >= 8)
            {
                return null;
            }

            _activePolls++;
            _polls[key] = inSession + 1;
            return new Lease(() => EndPoll(key));
        }
    }

    private void EndPoll((Guid User, string Session) key)
    {
        lock (_gate)
        {
            _activePolls--;
            int remaining = _polls[key] - 1;
            if (remaining == 0)
            {
                _polls.Remove(key);
            }
            else
            {
                _polls[key] = remaining;
            }
        }
    }

    private sealed class Window(TimeSpan duration, int perAccount, int totalLimit)
    {
        private readonly Dictionary<Guid, int> _accounts = [];
        private DateTimeOffset _expires;
        private int _total;

        public bool TryTake(Guid userId, DateTimeOffset now)
        {
            if (now >= _expires)
            {
                _expires = now + duration;
                _total = 0;
                _accounts.Clear();
            }

            int count = _accounts.GetValueOrDefault(userId);
            if (_total >= totalLimit || count >= perAccount)
            {
                return false;
            }

            _total++;
            _accounts[userId] = count + 1;
            return true;
        }
    }

    private sealed class Lease(Action release) : IDisposable
    {
        private Action? _release = release;

        public void Dispose() => Interlocked.Exchange(ref _release, null)?.Invoke();
    }
}
