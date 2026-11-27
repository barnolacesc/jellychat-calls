using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyChat.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyChat.Api;

/// <summary>
/// Private call signaling for authenticated SyncPlay members.
/// </summary>
[ApiController]
[Route("JellyChat/Calls")]
[Authorize]
[JellyChatSafeModelErrors]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class JellyChatCallsController : ControllerBase
{
    private readonly JellyChatCallerResolver _resolver;
    private readonly JellyChatCallStore _store;
    private readonly JellyChatCallOptions _options;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallsController"/> class.
    /// </summary>
    /// <param name="resolver">The hardened Jellyfin caller resolver.</param>
    /// <param name="store">The private in-memory call store.</param>
    /// <param name="options">The operator calling configuration.</param>
    public JellyChatCallsController(JellyChatCallerResolver resolver, JellyChatCallStore store, JellyChatCallOptions options)
    {
        _resolver = resolver;
        _store = store;
        _options = options;
    }

    /// <summary>
    /// Reads the caller's call state and private inbox.
    /// </summary>
    /// <param name="callId">The previous call ID, if any.</param>
    /// <param name="version">The previous call version.</param>
    /// <param name="after">The last processed inbox sequence.</param>
    /// <param name="cancellationToken">Cancels waiting if the requester disconnects.</param>
    /// <returns>Only the caller's current state and signaling.</returns>
    [HttpGet]
    public async Task<IActionResult> Poll(Guid callId, long version, long after, CancellationToken cancellationToken)
    {
        if (!TryIdentify(out var caller, out var endpoint, out var failure))
        {
            return failure!;
        }

        using var lease = _store.Budget.TryBeginPoll(caller.UserId, caller.Session.Id);
        if (lease is null)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests);
        }

        var call = _store.Read(endpoint, callId, after, out var signals, out var changed);
        if (call is not null && call.Id == callId && call.Version == version && signals.Length == 0 && changed is not null)
        {
            try
            {
                await changed.WaitAsync(TimeSpan.FromSeconds(3), cancellationToken).ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                // Revalidate both endpoints even when no signaling was sent.
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return NoContent();
            }

            if (!TryIdentify(out caller, out endpoint, out failure))
            {
                return failure!;
            }

            call = _store.Read(endpoint, callId, after, out signals, out _);
        }

        var peers = call is null
            ? caller.Room!.Participants.Where(member => member.UserId != caller.UserId)
                .Take(32).Select(member => new JellyChatCallPeer(member.SessionId, member.UserName)).ToArray()
            : [];
        return new JsonResult(new JellyChatCallPoll(call, peers, signals), JsonSerializerOptions.Web);
    }

    /// <summary>
    /// Sends a call action or one typed signaling message.
    /// </summary>
    /// <param name="payload">A bounded call action.</param>
    /// <returns>The invite ID or an empty acknowledgment.</returns>
    [HttpPost]
    [RequestSizeLimit(24 * 1024)]
    public IActionResult Act([FromBody] JsonElement payload)
    {
        if (!TryIdentify(out var caller, out var endpoint, out var failure))
        {
            return failure!;
        }

        JellyChatCallMessage? message;
        try
        {
            message = payload.Deserialize<JellyChatCallMessage>(JsonSerializerOptions.Web);
        }
        catch (JsonException)
        {
            return BadRequest("Invalid call request.");
        }

        if (message is null)
        {
            return BadRequest("Invalid call request.");
        }

        if (message.Kind == "invite")
        {
            if (message.TargetSessionId is not { Length: > 0 and <= 128 })
            {
                return BadRequest("A target session is required.");
            }

            var peer = _resolver.ResolveCallPeer(caller.Room!, message.TargetSessionId);
            Guid? id = peer is null ? null : _store.Invite(endpoint, peer);
            return id is Guid created ? new JsonResult(new { CallId = created }, JsonSerializerOptions.Web) : Conflict("Call invitation unavailable.");
        }

        if (_store.Act(endpoint, message, out var actionStatus))
        {
            return NoContent();
        }

        return actionStatus == JellyChatCallActionStatus.CallNotFound
            ? NotFound()
            : Conflict("Call signal is stale or invalid for the current state.");
    }

    /// <summary>
    /// Issues short-lived TURN credentials only to an accepted caller.
    /// </summary>
    /// <param name="callId">The active call ID.</param>
    /// <returns>ICE server configuration for the verified endpoint.</returns>
    [HttpGet("{callId:guid}/Ice")]
    public IActionResult Ice(Guid callId)
    {
        if (!TryIdentify(out _, out var endpoint, out var failure))
        {
            return failure!;
        }

        return _store.TryGetIceLease(endpoint, callId, out bool initiator, out var expires)
            ? new JsonResult(_options.Issue(callId, initiator, expires), JsonSerializerOptions.Web)
            : NotFound();
    }

    private bool TryIdentify(out JellyChatCaller caller, out JellyChatCallEndpoint endpoint, out IActionResult? failure)
    {
        caller = null!;
        endpoint = null!;
        failure = null;
        if (!_options.Enabled)
        {
            failure = NotFound();
        }
        else if (!_resolver.TryResolve(User, null, out caller, out int status, out _))
        {
            failure = StatusCode(status);
        }
        else if (JellyChatCallEndpoint.From(caller) is not { } member)
        {
            failure = StatusCode(StatusCodes.Status403Forbidden);
        }
        else if (!_store.Budget.TryTakeEventRequest(caller.UserId))
        {
            failure = StatusCode(StatusCodes.Status429TooManyRequests);
        }
        else
        {
            endpoint = member;
            return true;
        }

        return false;
    }
}
