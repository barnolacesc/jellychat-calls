using System.Security.Claims;
using Jellyfin.Plugin.JellyChat.Infrastructure;
using MediaBrowser.Controller.Session;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatCallerResolverTests
{
    private static readonly Guid UserId = Guid.NewGuid();

    [Fact]
    public void CanonicalDeviceDoesNotUseAnotherSessionForTheSameAccount()
    {
        var canonical = Session("first", "device-one");
        var other = Session("second", "device-two");

        Assert.Same(canonical, JellyChatCallerResolver.ResolveSession(
            [other, canonical], UserId, "device-one", "Jellyfin Web", null));
        Assert.Null(JellyChatCallerResolver.ResolveSession(
            [other, canonical], UserId, "device-one", "Jellyfin Web", other.Id));
        Assert.Null(JellyChatCallerResolver.ResolveSession(
            [other], UserId, "device-one", "Jellyfin Web", null));
    }

    [Fact]
    public void NoMatchingOrAmbiguousSessionIsDenied()
    {
        var canonical = Session("first", "device-one");
        var duplicate = Session("second", "device-one");
        var otherClient = Session("third", "device-one", "Another client");
        var otherUser = Session("fourth", "device-one");
        otherUser.UserId = Guid.NewGuid();

        Assert.Null(JellyChatCallerResolver.ResolveSession(
            [otherClient, otherUser], UserId, "device-one", "Jellyfin Web", null));
        Assert.Null(JellyChatCallerResolver.ResolveSession(
            [canonical, duplicate], UserId, "device-one", "Jellyfin Web", canonical.Id));
    }

    [Theory]
    [InlineData("device-one", "Jellyfin Web", true)]
    [InlineData("device-two", "Jellyfin Web", false)]
    [InlineData("device-one", "Another client", false)]
    [InlineData("", "Jellyfin Web", false)]
    public void DeviceClaimsCanOnlyConfirmTheCanonicalRecord(string device, string client, bool expected)
    {
        var principal = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("Jellyfin-DeviceId", device), new Claim("Jellyfin-Client", client)], "Test"));

        Assert.Equal(expected, JellyChatCallerResolver.MatchesDevice(principal, "device-one", "Jellyfin Web"));
    }

    private static SessionInfo Session(string id, string device, string client = "Jellyfin Web") =>
        new(null!, NullLogger.Instance) { Id = id, UserId = UserId, DeviceId = device, Client = client };
}
