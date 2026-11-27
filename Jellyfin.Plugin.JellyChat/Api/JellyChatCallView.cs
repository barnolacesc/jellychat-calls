using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallView(Guid Id, bool Initiator, bool Accepted, string PeerName, long Version, long Generation = 1);
