using Jellyfin.Plugin.JellyChat.Api;
using Jellyfin.Plugin.JellyChat.Infrastructure;
using MediaBrowser.Controller.Session;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatCallStoreTests
{
    [Fact]
    public void SignalingRequiresAcceptanceAndDeliversOnlyToItsRecipient()
    {
        var clock = new TestClock();
        var store = new JellyChatCallStore(_ => true, clock);
        var group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        var outsider = Endpoint(group);
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        var offer = Message("offer", call, "v=0\r\n");

        Assert.False(store.Act(caller, offer));
        Assert.False(store.TryGetIceLease(callee, call, out _, out _));
        Assert.False(store.Act(outsider, Message("accept", call)));
        Assert.False(store.Act(caller, Message("accept", call)));
        Assert.True(store.Act(callee, Message("accept", call)));
        Assert.True(store.Act(caller, offer));
        Assert.True(store.Act(caller, offer)); // Idempotent retry.
        Assert.False(store.Act(outsider, offer));
        Assert.False(store.Act(caller, Message("answer", call, "v=0\r\n")));

        Assert.NotNull(store.Read(caller, call, 0, out var senderSignals, out _));
        Assert.Empty(senderSignals);
        Assert.Null(store.Read(outsider, call, 0, out var foreignSignals, out _));
        Assert.Empty(foreignSignals);
        Assert.NotNull(store.Read(callee, Guid.NewGuid(), 1, out var calleeSignals, out _));
        Assert.Equal("offer", Assert.Single(calleeSignals).Kind);
        Assert.NotNull(store.Read(callee, call, 1, out calleeSignals, out _));
        Assert.Empty(calleeSignals);
        Assert.True(store.TryGetIceLease(caller, call, out bool initiator, out var expires));
        Assert.True(initiator);
        Assert.Equal(clock.Now.AddMinutes(10), expires);
    }

    [Fact]
    public void NegotiationGenerationsSupportIceRestartAndDenyStaleSignals()
    {
        var clock = new TestClock();
        var store = new JellyChatCallStore(_ => true, clock);
        var group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.True(store.Act(callee, Message("accept", call)));

        // Missing or zero generation is rejected.
        Assert.False(store.Act(caller, new("offer", call, null, Guid.NewGuid(), "v=0\r\n", null, null, null, null, null), out var missingGen));
        Assert.Equal(JellyChatCallActionStatus.InvalidOrStale, missingGen);
        Assert.False(store.Act(caller, Message("offer", call, "v=0\r\n", generation: 0), out _));

        // Generation 1 offer/answer/ice.
        Assert.True(store.Act(caller, Message("offer", call, "v=0\r\ngen1", generation: 1)));
        Assert.True(store.Act(callee, Message("answer", call, "v=0\r\ngen1-ans", generation: 1)));
        Assert.True(store.Act(caller, Ice(call, "candidate:1 1 udp 1 127.0.0.1 5000 typ host", generation: 1)));

        // Initiator starts ICE restart in generation 2 before callee reads old gen-1 ICE.
        Assert.True(store.Act(caller, Message("offer", call, "v=0\r\ngen2", generation: 2)));
        var view = Assert.IsType<JellyChatCallView>(store.Read(callee, call, 0, out var calleeSignals, out _));
        Assert.Equal(2, view.Generation);
        Assert.Equal("offer", Assert.Single(calleeSignals).Kind);
        Assert.Equal(2, calleeSignals[0].Generation);

        // Stale gen-1 signals are denied for both parties.
        Assert.False(store.Act(callee, Message("answer", call, "v=0\r\nstale", generation: 1), out var staleStatus));
        Assert.Equal(JellyChatCallActionStatus.InvalidOrStale, staleStatus);
        Assert.False(store.Act(caller, Ice(call, "candidate:1 1 udp 1 127.0.0.1 5001 typ host", generation: 1)));
        Assert.False(store.Act(callee, Message("restart", call, generation: 1)));
        // Skipping generations is also denied.
        Assert.False(store.Act(caller, Message("offer", call, "v=0\r\ngen4", generation: 4)));

        // Gen-2 answer succeeds, then callee requests restart for gen 2 -> server moves to gen 3.
        Assert.True(store.Act(callee, Message("answer", call, "v=0\r\ngen2-ans", generation: 2)));
        Assert.True(store.Act(callee, Message("restart", call, generation: 2)));
        var callerView = Assert.IsType<JellyChatCallView>(store.Read(caller, call, 0, out var callerSignals, out _));
        Assert.Equal(3, callerView.Generation);
        Assert.Contains(callerSignals, s => s.Kind == "restart" && s.Generation == 3);

        // Initiator sends gen-3 offer and callee answers gen-3.
        Assert.True(store.Act(caller, Message("offer", call, "v=0\r\ngen3", generation: 3)));
        Assert.True(store.Act(callee, Message("answer", call, "v=0\r\ngen3-ans", generation: 3)));
        Assert.True(store.Act(callee, Ice(call, "candidate:2 1 udp 1 127.0.0.1 5002 typ host", generation: 3)));
    }

    [Fact]
    public void AcceptedCallsLastMovieLengthWithShortLivedTurnLeasesAndBoundedRecovery()
    {
        var clock = new TestClock();
        var store = new JellyChatCallStore(_ => true, clock);
        var group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.True(store.Act(callee, Message("accept", call)));

        // Active watch-party call survives 3 hours while polling, and renews short-lived TURN leases.
        for (int step = 0; step < 360; step++)
        {
            clock.Now += TimeSpan.FromSeconds(30);
            Assert.NotNull(store.Read(caller, call, 0, out _, out _));
            Assert.NotNull(store.Read(callee, call, 0, out _, out _));
        }

        Assert.True(store.TryGetIceLease(caller, call, out _, out var renewedExpiry));
        Assert.Equal(clock.Now.AddMinutes(10), renewedExpiry);

        // Survives transient 35s signaling silence within 45s recovery grace period.
        clock.Now += TimeSpan.FromSeconds(35);
        store.PruneExpired();
        Assert.NotNull(store.Read(caller, call, 0, out _, out _));
        Assert.NotNull(store.Read(callee, call, 0, out _, out _));

        // Expires once recovery grace period elapses without polling.
        clock.Now += TimeSpan.FromSeconds(46);
        store.PruneExpired();
        Assert.Null(store.Read(caller, call, 0, out _, out _));
        Assert.False(store.Act(caller, Message("end", call), out var notFound));
        Assert.Equal(JellyChatCallActionStatus.CallNotFound, notFound);
    }

    [Fact]
    public void ClearRemovesAllActiveCallsWhenCallingIsDisabled()
    {
        var clock = new TestClock();
        var store = new JellyChatCallStore(_ => true, clock);
        var group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.True(store.Act(callee, Message("accept", call)));

        store.Clear();

        Assert.Null(store.Read(caller, call, 0, out _, out _));
        Assert.False(store.TryGetIceLease(caller, call, out _, out _));
    }

    [Fact]
    public void RevocationOrMembershipReplacementDiscardsTheCallAndTurnAuthorization()
    {
        Guid group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        bool revoked = false;
        var store = new JellyChatCallStore(endpoint => !revoked || endpoint.UserId != callee.UserId, new TestClock());
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.True(store.Act(callee, Message("accept", call)));
        Assert.True(store.Act(caller, Message("offer", call, "v=0\r\n")));

        var replacement = callee with { CredentialId = callee.CredentialId + 1 };
        Assert.Null(store.Read(replacement, call, 0, out _, out _));
        Assert.False(store.TryGetIceLease(replacement, call, out _, out _));
        revoked = true;
        Assert.False(store.TryGetIceLease(caller, call, out _, out _));
        Assert.False(store.Act(callee, Message("answer", call, "v=0\r\n")));
        Assert.Null(store.Read(caller, call, 0, out var signals, out _));
        Assert.Empty(signals);
    }

    [Fact]
    public void RejectEndAndPresenceExpiryAllowNewInvitations()
    {
        var clock = new TestClock();
        var store = new JellyChatCallStore(_ => true, clock);
        var group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        Assert.Null(store.Invite(caller, Endpoint(Guid.NewGuid())));
        Guid call = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.Null(store.Invite(callee, caller));
        Assert.True(store.Act(callee, Message("reject", call)));

        Guid next = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.NotEqual(call, next);
        Assert.False(store.Act(callee, Message("accept", call)));
        Assert.True(store.Act(callee, Message("accept", next)));
        Assert.True(store.Act(caller, Message("end", next)));
        Assert.False(store.TryGetIceLease(callee, next, out _, out _));

        Guid last = Assert.IsType<Guid>(store.Invite(caller, callee));
        clock.Now += TimeSpan.FromSeconds(31);
        store.PruneExpired();
        Assert.False(store.Act(callee, Message("accept", last)));
    }

    private static JellyChatCallMessage Message(string kind, Guid call, string? sdp = null, long? generation = 1) =>
        new(kind, call, null, Guid.NewGuid(), sdp, null, null, null, null, generation);

    private static JellyChatCallMessage Ice(Guid call, string candidate, long? generation = 1) =>
        new("ice", call, null, Guid.NewGuid(), null, candidate, "0", 0, null, generation);

    private static JellyChatCallEndpoint Endpoint(Guid group)
    {
        var session = new SessionInfo(null!, NullLogger.Instance) { UserId = Guid.NewGuid(), Id = Guid.NewGuid().ToString("N") };
        return new JellyChatCallEndpoint(group, session, 1, new JellyChatSyncPlayParticipant(session.Id, session.UserId, "view", new object()));
    }

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UnixEpoch;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
