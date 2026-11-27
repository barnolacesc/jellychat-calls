using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyChat.Api;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Holds bounded, ephemeral call state and recipient-specific signaling.
/// </summary>
public sealed class JellyChatCallStore
{
    private const int MaxCalls = 48;
    private const int MaxSignals = 128;
    private static readonly TimeSpan InviteLifetime = TimeSpan.FromSeconds(45);
    private static readonly TimeSpan PresenceTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan CallLifetime = TimeSpan.FromMinutes(10);
    private readonly Lock _gate = new();
    private readonly Dictionary<Guid, Call> _byUser = [];
    private readonly Func<JellyChatCallEndpoint, bool> _isCurrent;
    private readonly TimeProvider _clock;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallStore"/> class.
    /// </summary>
    /// <param name="resolver">The authoritative Jellyfin identity resolver.</param>
    public JellyChatCallStore(JellyChatCallerResolver resolver)
        : this(resolver.IsCurrentCallEndpoint, TimeProvider.System)
    {
    }

    internal JellyChatCallStore(Func<JellyChatCallEndpoint, bool> isCurrent, TimeProvider clock)
    {
        _isCurrent = isCurrent;
        _clock = clock;
    }

    internal JellyChatRequestBudget Budget { get; } = new();

    internal Guid? Invite(JellyChatCallEndpoint sender, JellyChatCallEndpoint peer)
    {
        lock (_gate)
        {
            DateTimeOffset now = _clock.GetUtcNow();
            PruneExpiredLocked(now);

            if (sender.GroupId != peer.GroupId || sender.UserId == peer.UserId
                || Find(sender.UserId) is not null || Find(peer.UserId) is not null
                || _byUser.Count >= MaxCalls * 2 || !_isCurrent(sender) || !_isCurrent(peer))
            {
                return null;
            }

            var invited = new Call(sender, peer, now);
            _byUser.Add(sender.UserId, invited);
            _byUser.Add(peer.UserId, invited);
            return invited.Id;
        }
    }

    internal JellyChatCallView? Read(JellyChatCallEndpoint endpoint, Guid callId, long after, out JellyChatCallSignal[] signals, out Task? changed)
    {
        lock (_gate)
        {
            signals = [];
            changed = null;
            var call = FindEndpoint(endpoint);
            if (call is null)
            {
                return null;
            }

            bool initiator = endpoint.UserId == call.A.UserId;
            var peer = initiator ? call.B : call.A;
            if (initiator)
            {
                call.LastSeenA = _clock.GetUtcNow();
            }
            else
            {
                call.LastSeenB = _clock.GetUtcNow();
            }

            changed = call.Change.Task;
            var inbox = initiator ? call.InboxA : call.InboxB;
            // A cursor from another call cannot acknowledge this call's messages.
            if (call.Id == callId && after >= 0 && after <= call.Sequence)
            {
                inbox.RemoveAll(signal => signal.Sequence <= after);
            }

            signals = inbox.ToArray();
            return new JellyChatCallView(call.Id, initiator, call.Accepted, peer.Member.UserName, call.Version);
        }
    }

    internal bool Act(JellyChatCallEndpoint endpoint, JellyChatCallMessage message)
    {
        lock (_gate)
        {
            var call = FindEndpoint(endpoint);
            if (call is null || call.Id != message.CallId)
            {
                return false;
            }

            bool initiator = endpoint.UserId == call.A.UserId;
            if (message.Kind == "end" || (message.Kind == "reject" && !initiator && !call.Accepted))
            {
                Remove(call);
                return true;
            }

            if (message.Kind == "accept" && !initiator && !call.Accepted)
            {
                call.Accepted = true;
                call.Expires = _clock.GetUtcNow() + CallLifetime;
                call.Notify();
                return true;
            }

            if (!call.Accepted || message.MessageId == Guid.Empty)
            {
                return false;
            }

            var key = (initiator, message.MessageId);
            if (call.Seen.Contains(key))
            {
                return true;
            }

            if (call.Seen.Count >= MaxSignals || !CanSend(call, initiator, message))
            {
                return false;
            }

            call.Seen.Add(key);
            call.Offered |= message.Kind == "offer";
            call.Answered |= message.Kind == "answer";
            var inbox = initiator ? call.InboxB : call.InboxA;
            inbox.Add(new JellyChatCallSignal(++call.Sequence, message.Kind, message.Sdp, message.Candidate, message.SdpMid, message.SdpMLineIndex, message.UsernameFragment));
            call.Notify();
            return true;
        }
    }

    internal bool TryGetIceLease(JellyChatCallEndpoint endpoint, Guid callId, out bool initiator, out DateTimeOffset expires)
    {
        lock (_gate)
        {
            var call = FindEndpoint(endpoint);
            if (call is null || call.Id != callId || !call.Accepted)
            {
                initiator = false;
                expires = default;
                return false;
            }

            initiator = endpoint.UserId == call.A.UserId;
            expires = call.Expires.AddMinutes(1);
            return true;
        }
    }

    internal void PruneExpired()
    {
        lock (_gate)
        {
            PruneExpiredLocked(_clock.GetUtcNow());
        }
    }

    private static bool IsExpired(Call call, DateTimeOffset now) =>
        call.Expires <= now || call.LastSeenA + PresenceTimeout <= now || call.LastSeenB + PresenceTimeout <= now;

    private static bool CanSend(Call call, bool initiator, JellyChatCallMessage message) => message.Kind switch
    {
        "offer" => initiator && !call.Offered && ValidDescription(message),
        "answer" => !initiator && call.Offered && !call.Answered && ValidDescription(message),
        "ice" => (initiator ? call.Offered : call.Answered)
            && message.Sdp is null
            && message.Candidate is { Length: > 10 and <= 2048 }
            && message.Candidate.StartsWith("candidate:", StringComparison.Ordinal)
            && (message.SdpMid is not null || message.SdpMLineIndex.HasValue)
            && (message.SdpMid?.Length ?? 0) <= 64
            && (message.UsernameFragment?.Length ?? 0) <= 256,
        _ => false
    };

    private static bool ValidDescription(JellyChatCallMessage message) =>
        message.Sdp is { Length: > 0 and <= 16384 }
        && message.Sdp.StartsWith("v=0", StringComparison.Ordinal)
        && message.Candidate is null && message.SdpMid is null
        && !message.SdpMLineIndex.HasValue && message.UsernameFragment is null;

    private Call? FindEndpoint(JellyChatCallEndpoint endpoint)
    {
        var call = Find(endpoint.UserId);
        if (call is null)
        {
            return null;
        }

        var expected = call.A.UserId == endpoint.UserId ? call.A : call.B;
        return expected.Matches(endpoint) ? call : null;
    }

    private Call? Find(Guid userId)
    {
        if (!_byUser.TryGetValue(userId, out var call))
        {
            return null;
        }

        DateTimeOffset now = _clock.GetUtcNow();
        if (IsExpired(call, now) || !_isCurrent(call.A) || !_isCurrent(call.B))
        {
            Remove(call);
            return null;
        }

        return call;
    }

    private void PruneExpiredLocked(DateTimeOffset now)
    {
        foreach (var call in _byUser.Values.Distinct().Where(call => IsExpired(call, now)).ToArray())
        {
            Remove(call);
        }
    }

    private void Remove(Call call)
    {
        _byUser.Remove(call.A.UserId);
        _byUser.Remove(call.B.UserId);
        call.InboxA.Clear();
        call.InboxB.Clear();
        call.Notify();
    }

    private sealed class Call(JellyChatCallEndpoint a, JellyChatCallEndpoint b, DateTimeOffset now)
    {
        public Guid Id { get; } = Guid.NewGuid();

        public JellyChatCallEndpoint A { get; } = a;

        public JellyChatCallEndpoint B { get; } = b;

        public DateTimeOffset Expires { get; set; } = now + InviteLifetime;

        public DateTimeOffset LastSeenA { get; set; } = now;

        public DateTimeOffset LastSeenB { get; set; } = now;

        public long Version { get; private set; } = 1;

        public long Sequence { get; set; }

        public bool Accepted { get; set; }

        public bool Offered { get; set; }

        public bool Answered { get; set; }

        public HashSet<(bool Initiator, Guid Id)> Seen { get; } = [];

        public List<JellyChatCallSignal> InboxA { get; } = [];

        public List<JellyChatCallSignal> InboxB { get; } = [];

        public TaskCompletionSource Change { get; private set; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Notify()
        {
            Version++;
            var previous = Change;
            Change = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            previous.TrySetResult();
        }
    }
}
