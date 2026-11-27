using System;
using System.Linq;
using MediaBrowser.Controller.Session;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

internal sealed record JellyChatCallEndpoint(Guid GroupId, SessionInfo Session, int CredentialId, JellyChatSyncPlayParticipant Member)
{
    public Guid UserId => Member.UserId;

    public static JellyChatCallEndpoint? From(JellyChatCaller caller)
    {
        var room = caller.Room;
        var member = room?.Participants.FirstOrDefault(p => p.SessionId == caller.Session.Id && p.UserId == caller.UserId);
        return room is not null && member is not null
            ? new JellyChatCallEndpoint(room.GroupId, caller.Session, caller.CredentialId, member)
            : null;
    }

    public bool Matches(JellyChatCallEndpoint other) =>
        GroupId == other.GroupId
        && UserId == other.UserId
        && CredentialId == other.CredentialId
        && ReferenceEquals(Session, other.Session)
        && ReferenceEquals(Member.MembershipIdentity, other.Member.MembershipIdentity);
}
