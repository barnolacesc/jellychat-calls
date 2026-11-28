using Jellyfin.Plugin.JellyChat.Configuration;
using Jellyfin.Plugin.JellyChat.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyChat.Api;

/// <summary>
/// Serves the server defaults the web client needs.
/// </summary>
[ApiController]
[Route("JellyChat")]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public class JellyChatConfigController : ControllerBase
{
    /// <summary>
    /// Gets the server defaults for theme, layout and behavior.
    /// </summary>
    /// <param name="calls">The optional calling configuration.</param>
    /// <returns>The client configuration.</returns>
    [HttpGet("Config")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult<JellyChatClientConfig> GetConfig([FromServices] JellyChatCallOptions calls)
    {
        var configuration = Plugin.Instance?.Configuration ?? new PluginConfiguration();
        var result = JellyChatClientConfig.From(configuration);
        result.CallsEnabled = calls.Enabled;
        result.TurnRelayOnly = calls.Enabled && calls.RelayOnly;
        return Ok(result);
    }
}
