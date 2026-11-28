"""Verify Compose isolation/loopback invariants and render local lab config."""
import ipaddress
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys


def verify_compose_isolation(compose_doc: dict, repo_root: Path, state_dir: Path) -> None:
    project_name = compose_doc.get("name") or ""
    if project_name == "jellychat-video-dev":
        raise SystemExit("Refusing legacy Compose project name 'jellychat-video-dev'.")

    resolved_repo = Path(os.path.realpath(repo_root))
    resolved_local = Path(os.path.realpath(resolved_repo / ".local"))
    resolved_state = Path(os.path.realpath(state_dir))
    if resolved_state != resolved_local and resolved_local not in resolved_state.parents:
        raise SystemExit(
            f"Refusing JELLYCHAT_LAB_STATE={resolved_state}; it must resolve within {resolved_local}."
        )

    services = compose_doc.get("services") or {}
    for svc_name, service in services.items():
        for port in service.get("ports") or []:
            if isinstance(port, dict):
                host_ip = port.get("host_ip")
                if host_ip != "127.0.0.1":
                    raise SystemExit(
                        f"Service {svc_name} publishes port {port.get('published')} to {host_ip!r}; "
                        "expected loopback-only 127.0.0.1."
                    )
        for vol in service.get("volumes") or []:
            if isinstance(vol, dict) and vol.get("type") == "bind":
                source = Path(os.path.realpath(vol["source"]))
                if not (source == resolved_repo or resolved_repo in source.parents
                        or source == resolved_state or resolved_state in source.parents):
                    raise SystemExit(
                        f"Service {svc_name} binds host path {source} outside repo/state dir."
                    )


repo_root = Path(os.path.realpath(Path.cwd()))
raw_state = Path(os.environ.get("JELLYCHAT_LAB_STATE", ".local"))
state_dir = Path(os.path.realpath(raw_state if raw_state.is_absolute() else (repo_root / raw_state)))

compose_doc = json.load(sys.stdin)
verify_compose_isolation(compose_doc, repo_root, state_dir)

if "--check-only" in sys.argv[1:]:
    print(
        f"Verified project {compose_doc.get('name')}, loopback-only ports, "
        f"and isolated state dir {state_dir}."
    )
    raise SystemExit(0)

settings = compose_doc["services"]["coturn"]["environment"]
value = settings["LAB_TURN_EXTERNAL_IP"]
address = ipaddress.IPv4Address(value) if value else None
first = int(settings["LAB_TURN_RELAY_MIN"])
last = int(settings["LAB_TURN_RELAY_MAX"])
if not 1024 <= first <= last <= 65535 or last - first >= 100:
    raise SystemExit("Choose a relay range of at most 100 unprivileged UDP ports.")

state_dir.mkdir(parents=True, exist_ok=True)
secret_path = state_dir / "turn-secret"
if not secret_path.exists():
    with secret_path.open("x") as secret_file:
        secret_file.write(secrets.token_hex(32) + "\n")

template = Path("infra/turnserver.conf.example").read_text()
config = (template.replace("@EXTERNAL_IP_DIRECTIVE@", f"external-ip={address}" if address else "")
          .replace("@MIN_PORT@", str(first))
          .replace("@MAX_PORT@", str(last))
          .replace("@TURN_SECRET@", secret_path.read_text().strip()))
(state_dir / "turnserver.conf").write_text(config)

tls = state_dir / "lab-tls"
tls.mkdir(exist_ok=True)


def openssl(*args):
    subprocess.run(["openssl", *args], cwd=tls, check=True, stdout=subprocess.DEVNULL,
                   stderr=subprocess.PIPE)


if not (tls / "ca.crt").exists():
    openssl("req", "-new", "-x509", "-newkey", "rsa:3072", "-nodes", "-days", "365",
            "-subj", "/CN=JellyChat isolated lab CA", "-keyout", "ca.key", "-out", "ca.crt",
            "-addext", "basicConstraints=critical,CA:TRUE",
            "-addext", "keyUsage=critical,keyCertSign,cRLSign")

server_cert = tls / "server.crt"
if not server_cert.exists() or subprocess.run(
        ["openssl", "x509", "-checkend", "86400", "-noout", "-in", str(server_cert)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
    (tls / "server.ext").write_text(
        "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
        "extendedKeyUsage=serverAuth\n"
        "subjectAltName=DNS:localhost,DNS:coturn,DNS:jellyfin-https,IP:127.0.0.1\n")
    openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=jellyfin-https",
            "-keyout", "server.key", "-out", "server.csr")
    openssl("x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key",
            "-CAcreateserial", "-days", "90", "-extfile", "server.ext", "-out", "server.crt")
