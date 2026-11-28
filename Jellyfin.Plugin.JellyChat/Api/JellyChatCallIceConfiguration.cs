namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallIceConfiguration(JellyChatCallIceServer[] IceServers, string IceTransportPolicy);
