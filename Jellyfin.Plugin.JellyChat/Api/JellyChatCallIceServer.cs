using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.JellyChat.Api;

internal sealed record JellyChatCallIceServer(
    string[] Urls,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Username = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Credential = null);
