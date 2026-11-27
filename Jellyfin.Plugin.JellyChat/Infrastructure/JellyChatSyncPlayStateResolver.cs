using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Threading;
using MediaBrowser.Controller.SyncPlay;
using MediaBrowser.Model.SyncPlay;

namespace Jellyfin.Plugin.JellyChat.Infrastructure;

/// <summary>
/// Resolves authoritative SyncPlay room membership from Jellyfin server state.
/// </summary>
public sealed class JellyChatSyncPlayStateResolver
{
    private readonly ISyncPlayManager _syncPlayManager;

    /// <summary>
    /// Initializes a new instance of the <see cref="JellyChatSyncPlayStateResolver"/> class.
    /// </summary>
    /// <param name="syncPlayManager">The Jellyfin SyncPlay manager.</param>
    public JellyChatSyncPlayStateResolver(ISyncPlayManager syncPlayManager)
    {
        _syncPlayManager = syncPlayManager;
    }

    internal JellyChatSyncPlayRoomResolution ResolveSession(string sessionId)
    {
        if (!TryGetMembers(out var map, out var groupsLock))
        {
            return new JellyChatSyncPlayRoomResolution(false, null);
        }

        lock (groupsLock)
        {
            try
            {
                var group = map[sessionId];
                if (group is null)
                {
                    return new JellyChatSyncPlayRoomResolution(true, null);
                }

                var snapshot = ReadRoomSnapshot(group);
                return new JellyChatSyncPlayRoomResolution(snapshot is not null, snapshot);
            }
            catch (TargetInvocationException)
            {
                return new JellyChatSyncPlayRoomResolution(false, null);
            }
        }
    }

    internal bool TryGetActiveRooms(out IReadOnlyList<JellyChatSyncPlayRoomSnapshot> rooms)
    {
        rooms = [];
        if (!TryGetMembers(out var map, out var groupsLock))
        {
            return false;
        }

        try
        {
            lock (groupsLock)
            {
                var groups = new HashSet<object>(ReferenceEqualityComparer.Instance);
                var snapshots = new List<JellyChatSyncPlayRoomSnapshot>();
                foreach (object? group in map.Values)
                {
                    if (group is null || !groups.Add(group))
                    {
                        continue;
                    }

                    var snapshot = ReadRoomSnapshot(group);
                    if (snapshot is null)
                    {
                        return false;
                    }

                    snapshots.Add(snapshot);
                }

                rooms = snapshots;
                return true;
            }
        }
        catch (TargetInvocationException)
        {
            return false;
        }
    }

    private bool TryGetMembers(out IDictionary map, out Lock groupsLock)
    {
        // Jellyfin 12.0–12.4 uses System.Threading.Lock for membership
        // transitions and then takes the group monitor (never the reverse).
        map = (ReadObjectMember(_syncPlayManager, "_sessionToGroupMap") as IDictionary)!;
        groupsLock = (ReadObjectMember(_syncPlayManager, "_groupsLock") as Lock)!;
        return map is not null && groupsLock is not null;
    }

    private static JellyChatSyncPlayRoomSnapshot? ReadRoomSnapshot(object internalGroup)
    {
        var getInfo = internalGroup.GetType().GetMethod(
            "GetInfo",
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
            binder: null,
            types: Type.EmptyTypes,
            modifiers: null);
        if (getInfo is null)
        {
            return null;
        }

        lock (internalGroup)
        {
            if (getInfo.Invoke(internalGroup, null) is not GroupInfoDto groupInfo)
            {
                return null;
            }

            object? participantMap = ReadObjectMember(internalGroup, "_participants");
            if (participantMap is not IDictionary dictionary)
            {
                return null;
            }

            if (groupInfo.GroupId == Guid.Empty)
            {
                return null;
            }

            var participants = new List<JellyChatSyncPlayParticipant>(dictionary.Count);
            foreach (DictionaryEntry entry in dictionary)
            {
                if (entry.Key is not string key || string.IsNullOrWhiteSpace(key)
                    || ReadObjectMember(entry.Value, "SessionId") is not string sessionId
                    || !string.Equals(key, sessionId, StringComparison.Ordinal)
                    || ReadObjectMember(entry.Value, "UserId") is not Guid userId
                    || userId == Guid.Empty)
                {
                    return null;
                }

                string userName = ReadObjectMember(entry.Value, "UserName") as string ?? string.Empty;
                participants.Add(new JellyChatSyncPlayParticipant(sessionId, userId, userName, entry.Value!));
            }

            return new JellyChatSyncPlayRoomSnapshot(groupInfo.GroupId, groupInfo.GroupName, participants);
        }
    }

    private static object? ReadObjectMember(object? source, string memberName)
    {
        if (source is null)
        {
            return null;
        }

        var property = source.GetType().GetProperty(memberName, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        if (property is not null)
        {
            return property.GetValue(source);
        }

        var field = source.GetType().GetField(memberName, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        return field?.GetValue(source);
    }
}
