using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallMessage(
    string Kind,
    Guid CallId,
    string? TargetSessionId,
    Guid MessageId,
    string? Sdp,
    string? Candidate,
    string? SdpMid,
    ushort? SdpMLineIndex,
    string? UsernameFragment,
    long? Generation = null);
