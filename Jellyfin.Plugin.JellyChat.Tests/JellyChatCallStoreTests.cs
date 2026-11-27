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
        Assert.Equal(clock.Now.AddMinutes(11), expires);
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

    private static JellyChatCallMessage Message(string kind, Guid call, string? sdp = null) =>
        new(kind, call, null, Guid.NewGuid(), sdp, null, null, null, null);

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
