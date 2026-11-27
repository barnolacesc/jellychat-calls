using System.Text;
using Jellyfin.Plugin.JellyChat.Api;
using Jellyfin.Plugin.JellyChat.Configuration;
using Jellyfin.Plugin.JellyChat.Infrastructure;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatSettingsTests
{
    [Fact]
    public void LegacyColorsMigrateToTheCustomThemeOnce()
    {
        var configuration = new PluginConfiguration { AccentColor = "#ff0000", TextColor = "#eeeeee" };

        Assert.True(JellyChatConfigurationMigration.Apply(configuration));
        Assert.Equal("custom", configuration.DefaultTheme);
        Assert.Equal("#ff0000", configuration.CustomAccent);
        Assert.Equal("#eeeeee", configuration.CustomText);
        Assert.Equal(JellyChatConfigurationMigration.CurrentSchemaVersion, configuration.SchemaVersion);
        Assert.False(JellyChatConfigurationMigration.Apply(configuration));
    }

    [Fact]
    public void FreshConfigurationKeepsTheVioletDefault()
    {
        var configuration = new PluginConfiguration();

        JellyChatConfigurationMigration.Apply(configuration);

        Assert.Equal("violet", configuration.DefaultTheme);
        Assert.Equal("docked", configuration.DefaultLayout);
    }

    [Theory]
    [InlineData("#8b7cf6", "#8b7cf6")]
    [InlineData("rgba(0, 0, 0, .5)", "rgba(0, 0, 0, .5)")]
    [InlineData("red; } body { display:none", "")]
    [InlineData("url(javascript:alert(1))", "")]
    [InlineData("", "")]
    public void OnlySafeColorsPass(string input, string expected)
    {
        Assert.Equal(expected, JellyChatThemeValues.Color(input));
    }

    [Fact]
    public void UnknownChoicesFallBackAndBlurIsClamped()
    {
        Assert.Equal("violet", JellyChatThemeValues.Theme("neon"));
        Assert.Equal("floating", JellyChatThemeValues.Layout(" Floating "));
        Assert.Equal(60, JellyChatThemeValues.Blur(500));
        Assert.Equal(0, JellyChatThemeValues.Blur(0));
    }

    [Fact]
    public void StylesheetWritesSafeValuesAndLegacyMirrors()
    {
        var configuration = new PluginConfiguration { CustomAccent = "#123456", CustomText = "red; x", CustomGlassBlur = 12 };

        string css = Encoding.UTF8.GetString(JellyChatAppearanceStylesheet.Build(configuration).Content);

        Assert.Contains("--jellychat-custom-accent: #123456;", css, StringComparison.Ordinal);
        Assert.Contains("--jellychat-accent: #123456;", css, StringComparison.Ordinal);
        Assert.Contains("--jellychat-custom-blur: 12px;", css, StringComparison.Ordinal);
        Assert.DoesNotContain("--jellychat-custom-text", css, StringComparison.Ordinal);
    }

    [Fact]
    public void RoomVersionIsOpaqueAndChangesWithRoomState()
    {
        var room = new JellyChatRoomInfo { GroupName = "private-name", Participants = ["private-user"] };
        string version = JellyChatSyncController.ComputeVersion(room);

        Assert.Matches("^[0-9A-F]{64}$", version);
        Assert.Equal(version, JellyChatSyncController.ComputeVersion(room));
        room.Authorized = true;
        Assert.NotEqual(version, JellyChatSyncController.ComputeVersion(room));
    }

    [Fact]
    public void ChangeTokenCompletesWhenAnEventIsAdded()
    {
        var store = new JellyChatEventStore();
        var userId = Guid.NewGuid();
        var room = new JellyChatSyncPlayRoomSnapshot(
            Guid.NewGuid(),
            "Night",
            [new JellyChatSyncPlayParticipant("session-1", userId, "alice", "session-1")]);
        store.ReconcileActiveRooms([room]);
        Task before = store.GetChangeToken(room.GroupId);

        Assert.False(before.IsCompleted);
        Assert.True(store.TryAddOrGet(room, new JellyChatEvent { Type = "chat.message", Text = "hi", SessionId = "session-1", UserId = userId, GroupId = room.GroupId }, out _));

        Assert.True(before.IsCompleted);
        Assert.NotSame(before, store.GetChangeToken(room.GroupId));
    }

    [Fact]
    public void OversizedEventFieldsAreRejected()
    {
        var request = new JellyChatEventRequest { Type = "chat.message", Text = new string('x', 2001) };

        Assert.False(JellyChatEventValidator.TryCreate(request, Guid.NewGuid(), Guid.NewGuid(), "alice", "s", out _, out string error));
        Assert.Contains("too long", error, StringComparison.Ordinal);
        Assert.False(JellyChatEventValidator.TryCreate(new JellyChatEventRequest { Type = "reaction.emoji", Emoji = new string('x', 40) }, Guid.NewGuid(), Guid.NewGuid(), "alice", "s", out _, out _));
        Assert.True(JellyChatEventValidator.TryCreate(new JellyChatEventRequest { Type = "chat.message", Text = "ok" }, Guid.NewGuid(), Guid.NewGuid(), "alice", "s", out _, out _));
    }

    [Theory]
    [InlineData("playback.pause")]
    [InlineData("playback.play")]
    public void PauseAndPlayKeepTheirPosition(string type)
    {
        var request = new JellyChatEventRequest { Type = type, ToPositionTicks = 3_000_000_000 };

        Assert.True(JellyChatEventValidator.TryCreate(request, Guid.NewGuid(), Guid.NewGuid(), "alice", "s", out var roomEvent, out _));
        Assert.Equal(3_000_000_000, roomEvent.ToPositionTicks);
    }

    [Fact]
    public void CallConfigurationIsDisabledByDefaultAndNeverLeaksTurnSettingsToClients()
    {
        var configuration = new PluginConfiguration();
        Assert.False(configuration.CallsEnabled);
        Assert.Equal(string.Empty, configuration.TurnUrls);
        Assert.Equal(string.Empty, configuration.TurnSecretFile);
        Assert.Null(typeof(PluginConfiguration).GetProperty("TurnSharedSecret"));

        configuration.CallsEnabled = true;
        configuration.TurnUrls = "turn:relay.example.com:3478?transport=udp";
        configuration.TurnSecretFile = "/run/secrets/turn-secret";
        var clientConfig = JellyChatClientConfig.From(configuration);

        Assert.False(clientConfig.CallsEnabled); // CallsEnabled is populated from JellyChatCallOptions after env precedence.
        Assert.Null(typeof(JellyChatClientConfig).GetProperty("TurnUrls"));
        Assert.Null(typeof(JellyChatClientConfig).GetProperty("TurnSharedSecret"));
        Assert.Null(typeof(JellyChatClientConfig).GetProperty("TurnSecretFile"));
    }

    [Fact]
    public void CallOptionsAppliesEnvironmentPrecedenceAndFailsClosedOnMissingOrShortSecretFiles()
    {
        var config = new PluginConfiguration
        {
            CallsEnabled = true,
            TurnUrls = "turn:admin.example.com:3478?transport=udp\nturns:admin.example.com:5349?transport=tcp,https://invalid.example.com",
            TurnSecretFile = "/etc/jellychat/turn-secret"
        };

        var fromAdmin = new JellyChatCallOptions(
            () => config,
            _ => null,
            path => path == "/etc/jellychat/turn-secret" ? new string('a', 32) : null);
        Assert.True(fromAdmin.Enabled);
        var adminIce = Assert.Single(fromAdmin.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10)));
        Assert.Equal(
            ["turn:admin.example.com:3478?transport=udp", "turns:admin.example.com:5349?transport=tcp"],
            adminIce.Urls);
        Assert.StartsWith("600:", adminIce.Username, StringComparison.Ordinal);

        // Environment variables override admin enablement, TURN URLs, and secret file.
        var envDisabled = new JellyChatCallOptions(
            () => config,
            key => key switch
            {
                "JELLYCHAT_CALLS_ENABLED" => "false",
                _ => null
            },
            _ => new string('a', 32));
        Assert.False(envDisabled.Enabled);
        Assert.Empty(envDisabled.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(10)));

        var envOverride = new JellyChatCallOptions(
            () => config,
            key => key switch
            {
                "JELLYCHAT_CALLS_ENABLED" => "true",
                "JELLYCHAT_TURN_URLS" => "turns:env.example.com:5349?transport=tcp",
                "JELLYCHAT_TURN_SECRET_FILE" => "/lab/secret",
                _ => null
            },
            path => path == "/lab/secret" ? new string('b', 40) : new string('a', 32));

        var envIce = Assert.Single(envOverride.Issue(Guid.NewGuid(), false, DateTimeOffset.UnixEpoch.AddMinutes(5)));
        Assert.Equal(["turns:env.example.com:5349?transport=tcp"], envIce.Urls);
        Assert.NotEqual(adminIce.Credential, envIce.Credential);

        // Missing or too-short env secret file fails closed instead of falling back to admin secret file.
        var missingEnvSecret = new JellyChatCallOptions(
            () => config,
            key => key switch
            {
                "JELLYCHAT_CALLS_ENABLED" => "true",
                "JELLYCHAT_TURN_URLS" => "turns:env.example.com:5349?transport=tcp",
                "JELLYCHAT_TURN_SECRET_FILE" => "/missing",
                _ => null
            },
            path => path == "/etc/jellychat/turn-secret" ? new string('a', 32) : null);
        Assert.Empty(missingEnvSecret.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(5)));

        var shortSecret = new JellyChatCallOptions(
            () => config,
            _ => null,
            _ => "too-short-secret");
        Assert.Empty(shortSecret.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(5)));

        var noSecretFile = new JellyChatCallOptions(
            () => new PluginConfiguration { CallsEnabled = true, TurnUrls = "turn:admin.example.com:3478?transport=udp" },
            _ => null,
            _ => new string('a', 32));
        Assert.Empty(noSecretFile.Issue(Guid.NewGuid(), true, DateTimeOffset.UnixEpoch.AddMinutes(5)));
    }
}
