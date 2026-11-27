using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using Jellyfin.Data.Queries;
using MediaBrowser.Controller.Devices;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Works out who is calling and which SyncPlay room they are in.
/// </summary>
public sealed class JellyChatCallerResolver
{
    private const string UserIdClaim = "Jellyfin-UserId";
    private const string TokenClaim = "Jellyfin-Token";
    private const string ApiKeyClaim = "Jellyfin-IsApiKey";
    private const string DeviceIdClaim = "Jellyfin-DeviceId";
    private const string ClientClaim = "Jellyfin-Client";

    private readonly IDeviceManager _deviceManager;
    private readonly ISessionManager _sessionManager;
    private readonly IUserManager _userManager;
    private readonly JellyChatSyncPlayStateResolver _syncPlayStateResolver;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatCallerResolver"/> class.
    /// </summary>
    /// <param name="deviceManager">The Jellyfin device and token registry.</param>
    /// <param name="sessionManager">The Jellyfin session manager.</param>
    /// <param name="userManager">The Jellyfin user manager.</param>
    /// <param name="syncPlayStateResolver">The SyncPlay state resolver.</param>
    public JellyChatCallerResolver(
        IDeviceManager deviceManager,
        ISessionManager sessionManager,
        IUserManager userManager,
        JellyChatSyncPlayStateResolver syncPlayStateResolver)
    {
        _deviceManager = deviceManager;
        _sessionManager = sessionManager;
        _userManager = userManager;
        _syncPlayStateResolver = syncPlayStateResolver;
    }

    /// <summary>
    /// Resolves the caller. On failure returns the HTTP status and message to send back.
    /// </summary>
    /// <param name="user">The request principal.</param>
    /// <param name="preferredSessionId">An optional session id sent by the client.</param>
    /// <param name="caller">The resolved caller.</param>
    /// <param name="status">The HTTP status on failure.</param>
    /// <param name="error">The error message on failure.</param>
    /// <returns>True when the caller was resolved.</returns>
    internal bool TryResolve(
        ClaimsPrincipal user,
        string? preferredSessionId,
        out JellyChatCaller caller,
        out int status,
        out string error)
    {
        caller = null!;
        status = StatusCodes.Status200OK;
        error = string.Empty;

        string? token = user.FindFirst(TokenClaim)?.Value;
        if (user.Identity?.IsAuthenticated != true
            || !Guid.TryParse(user.FindFirst(UserIdClaim)?.Value, out Guid userId)
            || userId == Guid.Empty
            || !bool.TryParse(user.FindFirst(ApiKeyClaim)?.Value, out bool isApiKey)
            || isApiKey
            || string.IsNullOrWhiteSpace(token))
        {
            status = StatusCodes.Status401Unauthorized;
            error = "A Jellyfin user session is required.";
            return false;
        }

        // Recheck the registry on every resolution, including after a long poll wakes.
        var devices = _deviceManager.GetDevices(new DeviceQuery { AccessToken = token, Limit = 2 }).Items;
        if (devices.Count != 1 || devices[0].UserId != userId)
        {
            status = StatusCodes.Status401Unauthorized;
            error = "The Jellyfin credential is no longer valid.";
            return false;
        }

        var device = devices[0];
        // Jellyfin fills missing claims from the device but also accepts client-supplied
        // values. Use those claims only to reject conflicts with the canonical record.
        if (!MatchesDevice(user, device.DeviceId, device.AppName))
        {
            status = StatusCodes.Status403Forbidden;
            error = "The request does not match the authenticated Jellyfin device.";
            return false;
        }

        // A live Jellyfin session has no token of its own. Require a unique
        // current device credential for the canonical session's account/device.
        var canonical = _deviceManager.GetDevices(new DeviceQuery { UserId = userId, DeviceId = device.DeviceId, Limit = 2 }).Items;
        if (canonical.Count != 1 || !string.Equals(canonical[0].AccessToken, token, StringComparison.Ordinal))
        {
            status = StatusCodes.Status401Unauthorized;
            error = "The Jellyfin credential is no longer valid.";
            return false;
        }

        var session = ResolveSession(_sessionManager.Sessions, userId, device.DeviceId, device.AppName, preferredSessionId);
        if (session is null)
        {
            status = StatusCodes.Status409Conflict;
            error = "Current Jellyfin session could not be resolved.";
            return false;
        }

        var resolution = _syncPlayStateResolver.ResolveSession(session.Id);
        if (!resolution.LookupAvailable
            || (resolution.Room is not null && !IsActiveParticipant(resolution.Room, session, userId)))
        {
            status = StatusCodes.Status409Conflict;
            error = "Current SyncPlay state could not be resolved.";
            return false;
        }

        caller = new JellyChatCaller(userId, session, device.Id, resolution.Room);
        return true;
    }

    /// <summary>
    /// Gets the name shown next to the caller's messages.
    /// </summary>
    /// <param name="userId">The user id.</param>
    /// <param name="session">The user's session.</param>
    /// <returns>A usable display name.</returns>
    internal string ResolveSenderName(Guid userId, SessionInfo session)
    {
        string? userName = _userManager.GetUserById(userId)?.Username;
        if (IsUsableUserName(userName))
        {
            return userName!;
        }

        return IsUsableUserName(session.UserName) ? session.UserName! : "Someone";
    }

    internal JellyChatCallEndpoint? ResolveCallPeer(JellyChatSyncPlayRoomSnapshot room, string sessionId)
    {
        var member = room.Participants.FirstOrDefault(participant => participant.SessionId == sessionId);
        var session = _sessionManager.Sessions.FirstOrDefault(candidate => candidate.Id == sessionId);
        if (member is null || session is null || session.UserId != member.UserId)
        {
            return null;
        }

        var devices = _deviceManager.GetDevices(new DeviceQuery { UserId = member.UserId, DeviceId = session.DeviceId, Limit = 2 }).Items;
        return devices.Count == 1 && devices[0].AppName == session.Client && !string.IsNullOrEmpty(devices[0].AccessToken)
            ? new JellyChatCallEndpoint(room.GroupId, session, devices[0].Id, member)
            : null;
    }

    internal bool IsCurrentCallEndpoint(JellyChatCallEndpoint endpoint)
    {
        var live = ResolveSession(_sessionManager.Sessions, endpoint.UserId, endpoint.Session.DeviceId, endpoint.Session.Client, endpoint.Session.Id);
        if (!ReferenceEquals(live, endpoint.Session))
        {
            return false;
        }

        var current = _syncPlayStateResolver.ResolveSession(endpoint.Session.Id);
        if (!current.LookupAvailable || current.Room is null || current.Room.GroupId != endpoint.GroupId)
        {
            return false;
        }

        var candidate = ResolveCallPeer(current.Room, endpoint.Session.Id);
        return candidate is not null && endpoint.Matches(candidate);
    }

    private static bool IsActiveParticipant(JellyChatSyncPlayRoomSnapshot room, SessionInfo session, Guid userId)
    {
        return room.Participants.Any(participant =>
            string.Equals(participant.SessionId, session.Id, StringComparison.Ordinal)
            && participant.UserId == userId);
    }

    private static bool IsUsableUserName(string? value)
    {
        string trimmed = value?.Trim() ?? string.Empty;
        return trimmed.Length > 0
            && !string.Equals(trimmed, bool.TrueString, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(trimmed, bool.FalseString, StringComparison.OrdinalIgnoreCase);
    }

    internal static bool MatchesDevice(ClaimsPrincipal user, string deviceId, string client)
    {
        return !string.IsNullOrWhiteSpace(deviceId)
            && !string.IsNullOrWhiteSpace(client)
            && string.Equals(user.FindFirst(DeviceIdClaim)?.Value, deviceId, StringComparison.Ordinal)
            && string.Equals(user.FindFirst(ClientClaim)?.Value, client, StringComparison.Ordinal);
    }

    internal static SessionInfo? ResolveSession(
        IEnumerable<SessionInfo> sessions,
        Guid userId,
        string deviceId,
        string client,
        string? preferredSessionId)
    {
        // Jellyfin keys live sessions by user, device and client. The hint must
        // match the single canonical live session and cannot select a session.
        var matches = sessions.Where(session =>
            session.UserId == userId
            && session.IsActive
            && string.Equals(session.DeviceId, deviceId, StringComparison.Ordinal)
            && string.Equals(session.Client, client, StringComparison.Ordinal))
            .Take(2)
            .ToList();

        return matches.Count == 1
            && (string.IsNullOrEmpty(preferredSessionId)
                || string.Equals(matches[0].Id, preferredSessionId, StringComparison.Ordinal))
            ? matches[0]
            : null;
    }
}
