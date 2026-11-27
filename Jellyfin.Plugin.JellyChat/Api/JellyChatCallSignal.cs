using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallSignal(
    long Sequence,
    string Kind,
    string? Sdp,
    string? Candidate,
    string? SdpMid,
    ushort? SdpMLineIndex,
    string? UsernameFragment,
    long Generation = 1);
