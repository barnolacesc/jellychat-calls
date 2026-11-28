"""Seed and exercise only the Jellyfin instance published by this Compose lab."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import secrets
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode
import uuid


def request(path, *, method="GET", payload=None, auth=None, expected=(200,), chunked=False):
    headers = {}
    if auth:
        device, token = auth
        headers["Authorization"] = (
            f'MediaBrowser Client="JellyChat Dev Lab", Device="Local test", '
            f'DeviceId="{device}", Version="1.0.0"'
        )
        if token:
            headers["Authorization"] += f', Token="{token}"'
    body = json.dumps(payload).encode() if payload is not None else None
    if body is not None:
        headers["Content-Type"] = "application/json"
        if chunked:
            body = iter((body[:16384], body[16384:]))
    req = urllib.request.Request(origin + path, data=body, headers=headers, method=method)
    try:
        response = urllib.request.urlopen(req, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        if response.status not in expected:
            raise RuntimeError(f"{method} {path} returned HTTP {response.status}; expected {expected}")
        data = response.read()
        if data and response.headers.get_content_type() == "application/json":
            return json.loads(data)
        return data


def wait_for_server():
    for _ in range(40):
        try:
            info = request("/System/Info/Public")
            if info.get("Version") == expected_version:
                return info
        except (OSError, RuntimeError):
            pass
        time.sleep(1)
    raise RuntimeError(f"Jellyfin {expected_version} did not become ready.")


def login(name):
    device = secrets.token_hex(12)
    response = request("/Users/AuthenticateByName", method="POST",
                       payload={"Username": name, "Pw": credentials[name]}, auth=(device, None))
    return (device, response["AccessToken"]), response["User"]["Policy"]


def logout(auth):
    request("/Sessions/Logout", method="POST", auth=auth, expected=(204,))


def load_credentials(info):
    state_dir.mkdir(parents=True, exist_ok=True)
    path = state_dir / "test-users.json"
    if not path.exists():
        if info.get("StartupWizardCompleted"):
            raise RuntimeError("The lab is initialized but its credentials file is missing.")
        passwords = {name: secrets.token_urlsafe(24) for name in (admin, *viewers)}
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as handle:
            json.dump(passwords, handle, indent=2)
    return json.loads(path.read_text())


def seed(info):
    if not info.get("StartupWizardCompleted"):
        request("/Startup/User")
        request("/Startup/User", method="POST",
                payload={"Name": admin, "Password": credentials[admin]}, expected=(204, 403))
        auth, policy = login(admin)
        try:
            assert policy["IsAdministrator"]
            request("/Startup/Complete", method="POST", auth=auth, payload={}, expected=(204,))
        finally:
            logout(auth)
    auth, policy = login(admin)
    try:
        assert policy["IsAdministrator"]
        existing = {user["Name"] for user in request("/Users", auth=auth)}
        for name in viewers:
            if name not in existing:
                request("/Users/New", method="POST", auth=auth,
                        payload={"Name": name, "Password": credentials[name]})
    finally:
        logout(auth)


def smoke():
    page = request("/web/index.html")
    assert b'data-jellychat-script="true"' in page, "Missing JellyChat injection"
    assert request("/JellyChat/Assets/jellychat.js")
    request("/JellyChat/Config", expected=(401,))
    auths = []
    try:
        for name in viewers:
            auth, policy = login(name)
            auths.append(auth)
            assert not policy["IsAdministrator"]
        if sys.argv[1] == "seed":
            print("Jellyfin and JellyChat ready. Two non-administrator accounts verified.")
            return
        a, b = auths
        assert not request("/JellyChat/Room", auth=a)["InGroup"]
        assert not request("/JellyChat/Room", auth=b)["InGroup"]
        group = request("/SyncPlay/New", method="POST", auth=a,
                        payload={"GroupName": "Local smoke test"})["GroupId"]
        request("/SyncPlay/Join", method="POST", auth=b,
                payload={"GroupId": group}, expected=(204,))
        for auth in auths:
            room = request("/JellyChat/Room", auth=auth)
            assert room["InGroup"] and room["Authorized"]
            assert uuid.UUID(room["GroupId"]) == uuid.UUID(group)
            assert set(room["Participants"]) == set(viewers)
        event = request("/JellyChat/Events", auth=a, method="POST",
                        payload={"GroupId": group, "Type": "chat.message", "Text": "Local smoke test"})
        assert any(item["Id"] == event["Id"] for item in request("/JellyChat/Sync", auth=b)["Events"])
        request("/SyncPlay/Leave", method="POST", auth=b, expected=(204,))
        assert not request("/JellyChat/Room", auth=b)["InGroup"]
        assert request("/JellyChat/Room", auth=a)["Participants"] == [viewers[0]]
        request("/SyncPlay/Leave", method="POST", auth=a, expected=(204,))
        print("Verified plugin injection, authentication, two-user SyncPlay membership, chat delivery and leave.")
    finally:
        for auth in reversed(auths):
            logout(auth)


def security_smoke():
    owner, _ = login(viewers[0])
    second_device, _ = login(viewers[0])
    guest, _ = login(viewers[1])
    guest_is_active = True
    try:
        # Verify the two tokens for one account resolve to their own sessions.
        owner_id = request("/JellyChat/Room", auth=owner)["SessionId"]
        second_id = request("/JellyChat/Room", auth=second_device)["SessionId"]
        assert owner_id != second_id
        group = request("/SyncPlay/New", method="POST", auth=owner,
                        payload={"GroupName": "Security regression room"})["GroupId"]
        assert not request("/JellyChat/Room", auth=second_device)["InGroup"]
        request("/JellyChat/Room?" + urlencode({"senderSessionId": owner_id}),
                auth=second_device, expected=(409,))
        request("/JellyChat/Events?" + urlencode({"groupId": group}),
                auth=second_device, expected=(403,))
        request("/SyncPlay/Join", method="POST", auth=guest,
                payload={"GroupId": group}, expected=(204,))
        room_password = secrets.token_urlsafe(12)
        request("/JellyChat/Room/Password", method="PUT", auth=owner,
                payload={"Password": room_password})
        request("/JellyChat/Room/Password", method="PUT", auth=guest,
                payload={"Password": "test-only"}, expected=(403,))

        marker = "lab-only-redaction-canary"
        error = request("/JellyChat/Room/Unlock", method="POST", auth=guest,
                        payload={"Password": {"unexpected": marker}}, expected=(400,))
        assert marker not in str(error)
        request("/JellyChat/Room/Unlock", method="POST", auth=guest,
                payload={"Password": "x" * 257}, expected=(400,))
        for chunked in (False, True):
            request("/JellyChat/Events", method="POST", auth=owner, chunked=chunked,
                    payload={"GroupId": group, "Type": "chat.message", "Text": "x" * 33000}, expected=(413,))
        request("/JellyChat/Events?" + urlencode({"groupId": group}), auth=guest, expected=(403,))

        def unlock():
            return request("/JellyChat/Room/Unlock", method="POST", auth=guest,
                           payload={"Password": room_password})
        assert unlock()["Authorized"]
        request("/SyncPlay/Leave", method="POST", auth=guest, expected=(204,))
        request("/SyncPlay/Join", method="POST", auth=guest,
                payload={"GroupId": group}, expected=(204,))
        assert not request("/JellyChat/Room", auth=guest)["Authorized"]
        assert unlock()["Authorized"]

        version = request("/JellyChat/Sync", auth=guest)["RoomVersion"]
        poll_path = "/JellyChat/Sync?" + urlencode({"roomVersion": version, "waitSeconds": 4})
        with ThreadPoolExecutor(max_workers=2) as workers:
            pending = [workers.submit(request, poll_path, auth=guest, expected=(401,)) for _ in range(2)]
            time.sleep(0.3)
            assert all(not poll.done() for poll in pending), "Expected two in-flight long polls"
            request(poll_path, auth=guest, expected=(429,))
            logout(guest)
            guest_is_active = False
            for poll in pending:
                poll.result(timeout=5)
        request("/JellyChat/Room", auth=guest, expected=(401,))
        print("Verified same-account device isolation, protected rooms, rejoin, payload limits, "
              "safe errors, poll limits, and revocation during polling.")
    finally:
        if guest_is_active:
            logout(guest)
        logout(second_device)
        logout(owner)


endpoint_lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
if not endpoint_lines:
    raise SystemExit("Expected the local Compose Jellyfin listener.")
endpoint = endpoint_lines[0]
host, port = endpoint.rsplit(":", 1)
if host != "127.0.0.1":
    raise SystemExit("Expected the local Compose Jellyfin listener.")
origin = f"http://127.0.0.1:{int(port)}"
admin, viewers = "lab-admin", ("lab-viewer-a", "lab-viewer-b")
expected_version = os.getenv("JELLYCHAT_LAB_VERSION", "12.4.0")
state_dir = Path(os.getenv("JELLYCHAT_LAB_STATE", ".local"))
info = wait_for_server()
credentials = load_credentials(info)
if sys.argv[1] == "seed":
    seed(info)
if sys.argv[1] == "security":
    security_smoke()
else:
    smoke()
