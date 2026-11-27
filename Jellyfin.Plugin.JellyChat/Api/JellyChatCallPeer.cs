using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallPeer(string SessionId, string Name);
