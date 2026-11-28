"""Check that a loopback UDP STUN request reaches the Compose Coturn listener."""
import base64
import hashlib
import hmac
import os
from pathlib import Path
import secrets
import socket
import struct
import sys
import time

endpoint_lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
if not endpoint_lines:
    raise SystemExit("Expected the local Compose TURN listener.")
endpoint = endpoint_lines[0]
host, port = endpoint.rsplit(":", 1)
if host != "127.0.0.1":
    raise SystemExit("Expected the local Compose TURN listener.")
cookie = 0x2112A442
transaction = secrets.token_bytes(12)
message = struct.pack("!HHI12s", 1, 0, cookie, transaction)
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
    client.settimeout(3)
    client.connect((host, int(port)))
    client.send(message)
    response = client.recv(1024)
assert len(response) >= 20, "Truncated STUN response"
kind, length, returned_cookie, returned_id = struct.unpack("!HHI12s", response[:20])
assert (kind, returned_cookie, returned_id) == (0x0101, cookie, transaction)
assert len(response) == 20 + length
print("Coturn answered a STUN Binding request over published UDP.")


# Standard long-term TURN authentication via a short-lived lab REST credential.
def attribute(kind, value):
    return struct.pack("!HH", kind, len(value)) + value + bytes(-len(value) % 4)


def exchange(client, kind, attrs, key=None):
    txid = secrets.token_bytes(12)
    header = struct.pack("!HHI12s", kind, len(attrs) + (24 if key else 0), cookie, txid)
    packet = header + attrs
    if key:
        packet += attribute(0x0008, hmac.digest(key, packet, "sha1"))
    client.send(packet)
    answer = client.recv(4096)
    response_kind, size, response_cookie, response_id = struct.unpack_from("!HHI12s", answer)
    assert (response_cookie, response_id, len(answer)) == (cookie, txid, 20 + size)
    values = {}
    offset = 20
    while offset < len(answer):
        code, length = struct.unpack_from("!HH", answer, offset)
        values[code] = answer[offset + 4:offset + 4 + length]
        offset += 4 + ((length + 3) // 4) * 4
    return response_kind, values


state_dir = Path(os.getenv("JELLYCHAT_LAB_STATE", ".local"))
secret = (state_dir / "turn-secret").read_text().strip().encode()
username = f"{int(time.time()) + 60}:lab-probe".encode()
password = base64.b64encode(hmac.digest(secret, username, "sha1"))
udp = attribute(0x0019, b"\x11\0\0\0")
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
    client.settimeout(3)
    client.connect((host, int(port)))
    kind, challenge = exchange(client, 0x0003, udp)
    assert kind == 0x0113 and 0x0014 in challenge and 0x0015 in challenge, "Expected TURN challenge"
    realm, nonce = challenge[0x0014], challenge[0x0015]
    key = hashlib.md5(b":".join((username, realm, password))).digest()
    auth = attribute(0x0006, username) + attribute(0x0014, realm) + attribute(0x0015, nonce)
    kind, allocation = exchange(client, 0x0003, udp + auth, key)
    assert kind == 0x0103 and 0x0016 in allocation, "TURN allocation failed"
    kind, _ = exchange(client, 0x0004, attribute(0x000D, bytes(4)) + auth, key)
    assert kind == 0x0104, "TURN allocation cleanup failed"
print("Coturn accepted a temporary lab credential and allocated and released a relay address.")
