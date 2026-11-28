using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyChat.Api;
using Jellyfin.Plugin.JellyChat.Configuration;
using Jellyfin.Plugin.JellyChat.Infrastructure;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.Logging.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatCallOptionsTests
{
    private static readonly string ValidSecret = string.Create(48, 0, static (span, _) =>
    {
        for (int i = 0; i < span.Length; i++)
        {
            span[i] = (char)('a' + (i % 26));
        }
    });

    [Fact]
    public void IdentityAndEmbeddedResourcesRemainConsistentForJellyChatCalls()
    {
        var assembly = typeof(Plugin).Assembly;
        Assert.Equal("Jellyfin.Plugin.JellyChatCalls", assembly.GetName().Name);
        Assert.Equal("Jellyfin.Plugin.JellyChat", typeof(Plugin).Namespace);

        using var configStream = assembly.GetManifestResourceStream("Jellyfin.Plugin.JellyChat.Configuration.configPage.html");
        Assert.NotNull(configStream);
        using var reader = new StreamReader(configStream, Encoding.UTF8);
        string html = reader.ReadToEnd();
        Assert.Contains("8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8", html, StringComparison.Ordinal);
        Assert.DoesNotContain("a69744cc-2281-48bf-adef-8e451a16ff71", html, StringComparison.Ordinal);

        Assert.NotNull(assembly.GetManifestResourceStream("Jellyfin.Plugin.JellyChat.Web.jellychat.js"));
        Assert.NotNull(assembly.GetManifestResourceStream("Jellyfin.Plugin.JellyChat.Web.jellychat.css"));
    }

    [Fact]
    public void DefaultsAreBackwardsCompatibleAndDisabledByDefault()
    {
        var config = new PluginConfiguration();
        Assert.False(config.CallsEnabled);
        Assert.False(config.TurnRelayOnly);
        Assert.Equal(string.Empty, config.StunUrls);
        Assert.Equal(string.Empty, config.TurnUrls);
        Assert.Equal(string.Empty, config.TurnSecretFile);

        var disabledOptions = new JellyChatCallOptions(() => config, _ => null);
        Assert.False(disabledOptions.Enabled);
        Assert.False(disabledOptions.RelayOnly);
        Assert.False(disabledOptions.IsConfigurationReady);
        Assert.False(disabledOptions.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out _));
        Assert.Empty(disabledOptions.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10)));

        config.CallsEnabled = true;
        var directOptions = new JellyChatCallOptions(() => config, _ => null);
        Assert.True(directOptions.Enabled);
        Assert.True(directOptions.IsConfigurationReady);
        Assert.True(directOptions.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out var directIce));
        Assert.NotNull(directIce);
        Assert.Equal("all", directIce.IceTransportPolicy);
        Assert.Empty(directIce.IceServers);
    }

    [Theory]
    [InlineData("stun:stun.example.net:3478", true, false, true, "stun:stun.example.net:3478")]
    [InlineData("STUNS:Stun.Example.Net:5349", true, false, true, "stuns:stun.example.net:5349")]
    [InlineData("stun:[2001:db8::1]:3478", true, false, true, "stun:[2001:db8::1]:3478")]
    [InlineData("turn:turn.example.com:3478?transport=udp", false, true, true, "turn:turn.example.com:3478?transport=udp")]
    [InlineData("TURNS:Turn.Example.Com:5349?TRANSPORT=TCP", false, true, true, "turns:turn.example.com:5349?transport=tcp")]
    [InlineData("stun:stun.example.net:3478?transport=udp", true, false, false, "")]
    [InlineData("stun://stun.example.net:3478", true, false, false, "")]
    [InlineData("turn://turn.example.com:3478", false, true, false, "")]
    [InlineData("turn:user:pass@turn.example.com:3478", false, true, false, "")]
    [InlineData("turn:turn.example.com:3478/path", false, true, false, "")]
    [InlineData("turn:turn.example.com:3478#frag", false, true, false, "")]
    [InlineData("turn:turn.example.com:3478?transport=sctp", false, true, false, "")]
    [InlineData("turn:turn.example.com:", false, true, false, "")]
    [InlineData("https://example.com", true, true, false, "")]
    [InlineData("javascript:alert(1)", true, true, false, "")]
    [InlineData("stun:stun.example.net:3478", false, true, false, "")]
    [InlineData("turn:turn.example.com:3478", true, false, false, "")]
    public void TrySanitizeIceUrlValidatesAndNormalizesInputs(
        string raw,
        bool allowStun,
        bool allowTurn,
        bool expectedValid,
        string expectedSanitized)
    {
        bool valid = JellyChatCallOptions.TrySanitizeIceUrl(raw, allowStun, allowTurn, out string sanitized);
        Assert.Equal(expectedValid, valid);
        Assert.Equal(expectedSanitized, sanitized);
    }

    [Fact]
    public void IssuesMultipleSanitizedStunAndShortLivedTurnServersWithSecretFileOnlyAuth()
    {
        var config = new PluginConfiguration
        {
            CallsEnabled = true,
            StunUrls = "stun:stun1.example.net:3478, stun://bad.example.net, stuns:stun2.example.net:5349, stun:stun1.example.net:3478",
            TurnUrls = "turn:turn1.example.com:3478?transport=udp\nturns:turn2.example.com:5349?transport=tcp\nhttps://evil.example.com",
            TurnSecretFile = "/run/secrets/turn-secret"
        };
        var options = new JellyChatCallOptions(() => config, _ => null, path => path == "/run/secrets/turn-secret" ? ValidSecret : null);
        var callId = Guid.NewGuid();
        var expires = DateTimeOffset.FromUnixTimeSeconds(1_700_000_000);

        Assert.True(options.TryIssue(callId, initiator: true, expires, out var iceConfig));
        Assert.NotNull(iceConfig);
        Assert.Equal("all", iceConfig.IceTransportPolicy);
        Assert.Equal(2, iceConfig.IceServers.Length);

        var stunServer = iceConfig.IceServers[0];
        Assert.Equal(["stun:stun1.example.net:3478", "stuns:stun2.example.net:5349"], stunServer.Urls);
        Assert.Null(stunServer.Username);
        Assert.Null(stunServer.Credential);

        var turnServer = iceConfig.IceServers[1];
        Assert.Equal(["turn:turn1.example.com:3478?transport=udp", "turns:turn2.example.com:5349?transport=tcp"], turnServer.Urls);
        Assert.StartsWith("1700000000:", turnServer.Username, StringComparison.Ordinal);
        Assert.False(string.IsNullOrWhiteSpace(turnServer.Credential));

        string json = JsonSerializer.Serialize(iceConfig, JsonSerializerOptions.Web);
        Assert.DoesNotContain(ValidSecret, json, StringComparison.Ordinal);
        Assert.Contains("stun:stun1.example.net:3478", json, StringComparison.Ordinal);
        Assert.Contains("turn:turn1.example.com:3478?transport=udp", json, StringComparison.Ordinal);
        Assert.DoesNotContain("bad.example.net", json, StringComparison.Ordinal);
        Assert.DoesNotContain("evil.example.com", json, StringComparison.Ordinal);
    }

    [Fact]
    public void SecretFileTooShortDoesNotIssueTurnCredentials()
    {
        var config = new PluginConfiguration
        {
            CallsEnabled = true,
            StunUrls = "stun:stun1.example.net:3478",
            TurnUrls = "turn:turn1.example.com:3478?transport=udp",
            TurnSecretFile = "/run/secrets/short"
        };
        var options = new JellyChatCallOptions(() => config, _ => null, _ => "too-short-secret");

        Assert.True(options.TryIssue(Guid.NewGuid(), false, DateTimeOffset.UnixEpoch.AddMinutes(10), out var iceConfig));
        Assert.NotNull(iceConfig);
        var onlyServer = Assert.Single(iceConfig.IceServers);
        Assert.Equal(["stun:stun1.example.net:3478"], onlyServer.Urls);
    }

    [Fact]
    public void RelayOnlyFailsClosedWithoutValidTurnAndExcludesStunWhenValid()
    {
        var missingTurnConfig = new PluginConfiguration
        {
            CallsEnabled = true,
            TurnRelayOnly = true,
            StunUrls = "stun:stun1.example.net:3478",
            TurnUrls = string.Empty,
            TurnSecretFile = "/run/secrets/turn-secret"
        };
        var missingTurn = new JellyChatCallOptions(() => missingTurnConfig, _ => null, _ => ValidSecret);
        Assert.True(missingTurn.RelayOnly);
        Assert.False(missingTurn.IsConfigurationReady);
        Assert.False(missingTurn.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out _));
        Assert.Empty(missingTurn.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10)));

        var missingSecretConfig = new PluginConfiguration
        {
            CallsEnabled = true,
            TurnRelayOnly = true,
            StunUrls = "stun:stun1.example.net:3478",
            TurnUrls = "turn:turn1.example.com:3478?transport=udp",
            TurnSecretFile = "/run/secrets/missing"
        };
        var missingSecret = new JellyChatCallOptions(() => missingSecretConfig, _ => null, _ => null);
        Assert.False(missingSecret.IsConfigurationReady);
        Assert.False(missingSecret.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out _));

        var validRelayConfig = new PluginConfiguration
        {
            CallsEnabled = true,
            TurnRelayOnly = true,
            StunUrls = "stun:stun1.example.net:3478",
            TurnUrls = "turns:turn1.example.com:5349?transport=tcp",
            TurnSecretFile = "/run/secrets/turn-secret"
        };
        var validRelay = new JellyChatCallOptions(() => validRelayConfig, _ => null, _ => ValidSecret);
        Assert.True(validRelay.IsConfigurationReady);
        Assert.True(validRelay.TryIssue(Guid.NewGuid(), false, DateTimeOffset.UnixEpoch.AddMinutes(10), out var relayIce));
        Assert.NotNull(relayIce);
        Assert.Equal("relay", relayIce.IceTransportPolicy);
        var relayServer = Assert.Single(relayIce.IceServers);
        Assert.Equal(["turns:turn1.example.com:5349?transport=tcp"], relayServer.Urls);
        Assert.False(string.IsNullOrWhiteSpace(relayServer.Credential));
    }

    [Fact]
    public void EnvironmentVariablesOverrideStunAndRelayOnlyControls()
    {
        var config = new PluginConfiguration
        {
            CallsEnabled = false,
            TurnRelayOnly = false,
            StunUrls = "stun:ignored.example.net:3478",
            TurnUrls = string.Empty,
            TurnSecretFile = string.Empty
        };
        var env = new Dictionary<string, string?>
        {
            ["JELLYCHAT_CALLS_ENABLED"] = "true",
            ["JELLYCHAT_STUN_URLS"] = "stun:env.example.net:3478",
            ["JELLYCHAT_TURN_URLS"] = "turns:env-turn.example.com:5349?transport=tcp",
            ["JELLYCHAT_TURN_SECRET_FILE"] = "/env/secret",
            ["JELLYCHAT_TURN_RELAY_ONLY"] = "true"
        };
        var options = new JellyChatCallOptions(
            () => config,
            key => env.GetValueOrDefault(key),
            path => path == "/env/secret" ? ValidSecret : null);

        Assert.True(options.Enabled);
        Assert.True(options.RelayOnly);
        Assert.True(options.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out var iceConfig));
        Assert.NotNull(iceConfig);
        Assert.Equal("relay", iceConfig.IceTransportPolicy);
        Assert.Equal(["turns:env-turn.example.com:5349?transport=tcp"], Assert.Single(iceConfig.IceServers).Urls);
    }

    [Fact]
    public void ConfigControllerExposesPolicyFlagWithoutLeakingIceEndpointsOrSecrets()
    {
        var config = new PluginConfiguration
        {
            CallsEnabled = true,
            TurnRelayOnly = true,
            StunUrls = "stun:private-stun.example.net:3478",
            TurnUrls = "turns:private-turn.example.com:5349?transport=tcp",
            TurnSecretFile = "/run/secrets/turn-secret"
        };
        var options = new JellyChatCallOptions(() => config, _ => null, _ => ValidSecret);
        var controller = new JellyChatConfigController();

        var result = controller.GetConfig(options);
        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var clientConfig = Assert.IsType<JellyChatClientConfig>(ok.Value);
        Assert.True(clientConfig.CallsEnabled);
        Assert.True(clientConfig.TurnRelayOnly);

        string json = JsonSerializer.Serialize(clientConfig, JsonSerializerOptions.Web);
        Assert.DoesNotContain("private-stun.example.net", json, StringComparison.Ordinal);
        Assert.DoesNotContain("private-turn.example.com", json, StringComparison.Ordinal);
        Assert.DoesNotContain("/run/secrets/turn-secret", json, StringComparison.Ordinal);
    }

    [Fact]
    public void IceLeaseIsStrictlyScopedToAcceptedKnownParticipants()
    {
        var store = new JellyChatCallStore(_ => true, TimeProvider.System);
        Guid group = Guid.NewGuid();
        var caller = Endpoint(group);
        var callee = Endpoint(group);
        var outsider = Endpoint(group);

        Guid callId = Assert.IsType<Guid>(store.Invite(caller, callee));
        Assert.False(store.TryGetIceLease(caller, callId, out _, out _));
        Assert.False(store.TryGetIceLease(callee, callId, out _, out _));
        Assert.False(store.TryGetIceLease(outsider, callId, out _, out _));

        Assert.True(store.Act(callee, new JellyChatCallMessage("accept", callId, null, Guid.NewGuid(), null, null, null, null, null, 1)));
        Assert.True(store.TryGetIceLease(caller, callId, out bool callerIsInitiator, out _));
        Assert.True(callerIsInitiator);
        Assert.True(store.TryGetIceLease(callee, callId, out bool calleeIsInitiator, out _));
        Assert.False(calleeIsInitiator);
        Assert.False(store.TryGetIceLease(outsider, callId, out _, out _));
    }

    [Fact]
    public async Task RouteConflictDetectorFailsClosedForCallsAndWebInjection()
    {
        var syncEndpoint = CreateRouteEndpoint("JellyChat/Sync", HttpMethods.Get);
        var duplicateSyncEndpoint = CreateRouteEndpoint("JellyChat/Sync", HttpMethods.Get);
        var configEndpoint = CreateRouteEndpoint("JellyChat/Config", HttpMethods.Get);

        // Same endpoint instance across two sources must not trigger a false positive.
        var noConflictDetector = new JellyChatConflictDetector(
            [
                new DefaultEndpointDataSource(syncEndpoint, configEndpoint),
                new DefaultEndpointDataSource(syncEndpoint)
            ],
            NullLogger<JellyChatConflictDetector>.Instance);
        Assert.False(noConflictDetector.HasRouteCollision());

        var conflictDetector = new JellyChatConflictDetector(
            [
                new DefaultEndpointDataSource(syncEndpoint, configEndpoint),
                new DefaultEndpointDataSource(duplicateSyncEndpoint)
            ],
            NullLogger<JellyChatConflictDetector>.Instance);
        Assert.True(conflictDetector.HasRouteCollision());

        var options = new JellyChatCallOptions(
            () => new PluginConfiguration { CallsEnabled = true },
            _ => null,
            null,
            conflictDetector.HasRouteCollision);
        Assert.False(options.Enabled);
        Assert.False(options.IsConfigurationReady);
        Assert.False(options.TryIssue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10), out _));

        var body = new MemoryStream();
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Method = HttpMethods.Get;
        httpContext.Request.Path = "/web/index.html";
        httpContext.Response.Body = body;

        var middleware = new JellyChatWebInjectionMiddleware(
            async ctx =>
            {
                ctx.Response.ContentType = "text/html; charset=utf-8";
                await ctx.Response.WriteAsync("<!DOCTYPE html><html><body></body></html>");
            },
            new JellyChatAssetProvider(),
            NullLogger<JellyChatWebInjectionMiddleware>.Instance,
            conflictDetector);

        await middleware.InvokeAsync(httpContext);
        body.Position = 0;
        string html = await new StreamReader(body, Encoding.UTF8).ReadToEndAsync(TestContext.Current.CancellationToken);
        Assert.DoesNotContain("jellychat.js", html, StringComparison.Ordinal);
    }

    private static RouteEndpoint CreateRouteEndpoint(string pattern, string method)
    {
        var builder = new RouteEndpointBuilder(
            _ => Task.CompletedTask,
            RoutePatternFactory.Parse(pattern),
            0);
        builder.Metadata.Add(new HttpMethodMetadata([method]));
        return (RouteEndpoint)builder.Build();
    }

    private static JellyChatCallEndpoint Endpoint(Guid group)
    {
        var session = new SessionInfo(null!, NullLogger.Instance) { UserId = Guid.NewGuid(), Id = Guid.NewGuid().ToString("N") };
        return new JellyChatCallEndpoint(group, session, 1, new JellyChatSyncPlayParticipant(session.Id, session.UserId, "view", new object()));
    }
}
