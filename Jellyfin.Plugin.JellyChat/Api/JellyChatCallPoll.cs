using System;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallPoll(JellyChatCallView? Call, JellyChatCallPeer[] Peers, JellyChatCallSignal[] Signals);
