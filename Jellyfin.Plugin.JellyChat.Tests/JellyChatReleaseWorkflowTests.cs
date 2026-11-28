using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyChat.Tests;

public sealed class JellyChatReleaseWorkflowTests
{
    [Fact]
    public void ReleaseWorkflowBuildsAndPublishesFromManualInputs()
    {
        string workflow = ReadRepositoryFile(".github/workflows/release.yaml");

        // Manual dispatch only on protected main; never auto-publish on pull requests.
        Assert.Contains("workflow_dispatch", workflow, StringComparison.Ordinal);
        Assert.DoesNotContain("pull_request:", workflow, StringComparison.Ordinal);
        Assert.DoesNotContain("pull_request_target:", workflow, StringComparison.Ordinal);
        Assert.Contains("github.ref_protected", workflow, StringComparison.Ordinal);
        Assert.Contains("main", workflow, StringComparison.Ordinal);

        // Explicit release environment and opt-in publication gates.
        Assert.Contains("environment: calls-release", workflow, StringComparison.Ordinal);
        Assert.Contains("CALLS_RELEASE_ENABLED", workflow, StringComparison.Ordinal);
        Assert.Contains("CALLS_PUBLISH_ENABLED", workflow, StringComparison.Ordinal);

        // Exact checkout SHA with persisted git credentials disabled.
        Assert.Contains("github.sha", workflow, StringComparison.Ordinal);
        Assert.Matches(new Regex(@"persist-credentials:\s*false\b", RegexOptions.CultureInvariant), workflow);

        // Production test, publish, and Calls assembly packaging.
        Assert.Contains("dotnet test", workflow, StringComparison.Ordinal);
        Assert.Contains("dotnet publish", workflow, StringComparison.Ordinal);
        Assert.Contains("Jellyfin.Plugin.JellyChatCalls.dll", workflow, StringComparison.Ordinal);
        Assert.Contains("node packaging/scripts/package.mjs", workflow, StringComparison.Ordinal);
    }

    [Fact]
    public void BuildMetadataTargetsJellyfin12()
    {
        string buildMetadata = ReadRepositoryFile("build.yaml");
        string directoryBuildProps = ReadRepositoryFile("Directory.Build.props");
        string pluginVersion = buildMetadata
            .Split('\n')
            .Single(line => line.StartsWith("version: ", StringComparison.Ordinal))
            .Split(':', 2)[1]
            .Trim()
            .Trim('"');

        Assert.Contains($"<Version>{pluginVersion}</Version>", directoryBuildProps, StringComparison.Ordinal);
        Assert.Contains("targetAbi: \"12.0.0.0\"", buildMetadata, StringComparison.Ordinal);
        Assert.Contains("framework: \"net10.0\"", buildMetadata, StringComparison.Ordinal);
    }

    [Fact]
    public void SourceIdentityAndVersionMetadataStayAligned()
    {
        string buildMetadata = ReadRepositoryFile("build.yaml");
        string directoryBuildProps = ReadRepositoryFile("Directory.Build.props");
        string csproj = ReadRepositoryFile("Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj");

        string pluginVersion = buildMetadata
            .Split('\n')
            .Single(line => line.StartsWith("version: ", StringComparison.Ordinal))
            .Split(':', 2)[1]
            .Trim()
            .Trim('"');

        Assert.Contains($"<Version>{pluginVersion}</Version>", directoryBuildProps, StringComparison.Ordinal);
        Assert.Contains($"<AssemblyVersion>{pluginVersion}</AssemblyVersion>", directoryBuildProps, StringComparison.Ordinal);
        Assert.Contains($"<FileVersion>{pluginVersion}</FileVersion>", directoryBuildProps, StringComparison.Ordinal);

        Assert.Contains("name: \"JellyChat Calls\"", buildMetadata, StringComparison.Ordinal);
        Assert.Contains("guid: \"8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8\"", buildMetadata, StringComparison.Ordinal);
        Assert.Contains("Jellyfin.Plugin.JellyChatCalls.dll", buildMetadata, StringComparison.Ordinal);
        Assert.Contains("<AssemblyName>Jellyfin.Plugin.JellyChatCalls</AssemblyName>", csproj, StringComparison.Ordinal);
        Assert.Contains("<RootNamespace>Jellyfin.Plugin.JellyChat</RootNamespace>", csproj, StringComparison.Ordinal);
    }

    private static string ReadRepositoryFile(string relativePath)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            string candidate = Path.Combine(directory.FullName, relativePath.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(candidate))
            {
                return File.ReadAllText(candidate);
            }

            directory = directory.Parent;
        }

        throw new FileNotFoundException($"Could not find repository file {relativePath}.");
    }
}
