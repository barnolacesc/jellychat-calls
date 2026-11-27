using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallIceServer(string[] Urls, string Username, string Credential);
