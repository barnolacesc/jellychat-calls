#!/usr/bin/env bash
# Disposable infra/dev smoke, security, ABI verification, and split disabled/enabled Playwright CI runner.
# Invokes the repository's infra/dev executable with an isolated COMPOSE_PROJECT_NAME and mktemp state under .local/.
# Never targets production servers or k3s clusters, and never logs synthetic lab credentials.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

INFRA_DEV="$REPO_ROOT/infra/dev"
if [[ ! -f "$INFRA_DEV" ]]; then
  ci_die "Missing required executable '$INFRA_DEV'."
fi

ACTION="${1:-}"
PLAYWRIGHT_MODE="${2:-${INFRA_DEV_PLAYWRIGHT_MODE:-}}"

# Safety guard: reject any non-local Jellyfin URL to avoid touching real/production servers.
if [[ -n "${JELLYFIN_URL:-}" ]]; then
  case "$JELLYFIN_URL" in
    http://localhost*|http://127.0.0.1*|http://[::1]*|http://jellyfin*)
      ;;
    *)
      ci_die "Refusing non-local JELLYFIN_URL '$JELLYFIN_URL'. Disposable infra/dev checks must run locally only."
      ;;
  esac
fi

if [[ -n "${KUBECONFIG:-}" || -n "${KUBERNETES_SERVICE_HOST:-}" ]]; then
  ci_warn "Kubernetes environment variables detected; JellyChat CI must never touch k3s/production clusters."
fi

mkdir -p "$REPO_ROOT/.local"
LOCAL_ROOT="$(python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$REPO_ROOT/.local")"

# Always allocate an isolated state directory under .local/ via mktemp unless a validated path inside .local/ is provided.
CREATED_STATE_DIR=""
if [[ -n "${JELLYCHAT_LAB_STATE:-}" ]]; then
  RESOLVED_STATE="$(python3 - "$LOCAL_ROOT" "$JELLYCHAT_LAB_STATE" <<'PY'
import os, sys
from pathlib import Path
local_root = Path(os.path.realpath(sys.argv[1]))
raw = Path(sys.argv[2])
candidate = raw if raw.is_absolute() else (Path.cwd() / raw)
resolved = Path(os.path.realpath(candidate))
if resolved == local_root or local_root not in resolved.parents:
    raise SystemExit(f"Refusing JELLYCHAT_LAB_STATE={resolved}; must be a dedicated subdirectory inside {local_root}.")
print(resolved)
PY
)"
  mkdir -p "$RESOLVED_STATE"
  chmod 700 "$RESOLVED_STATE"
  export JELLYCHAT_LAB_STATE="$RESOLVED_STATE"
else
  CREATED_STATE_DIR="$(mktemp -d "$LOCAL_ROOT/ci-infra-dev.XXXXXX")"
  chmod 700 "$CREATED_STATE_DIR"
  export JELLYCHAT_LAB_STATE="$CREATED_STATE_DIR"
fi

# Always use a unique explicit COMPOSE_PROJECT_NAME (and reject the legacy name).
if [[ -z "${COMPOSE_PROJECT_NAME:-}" ]]; then
  state_slug="$(basename "$JELLYCHAT_LAB_STATE" | tr '[:upper:].' '[:lower:]-' | tr -cd 'a-z0-9_-')"
  export COMPOSE_PROJECT_NAME="jellychat-calls-ci-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-0}-$$-${state_slug}"
fi

case "$COMPOSE_PROJECT_NAME" in
  jellychat-video-dev)
    ci_die "Refusing legacy Compose project name '$COMPOSE_PROJECT_NAME'."
    ;;
esac

run_infra_dev() {
  /bin/sh "$INFRA_DEV" "$@"
}

cleanup() {
  local exit_code=$?
  set +e
  if [[ -f "$INFRA_DEV" ]]; then
    ci_log "Tearing down disposable Compose stack ($COMPOSE_PROJECT_NAME)..."
    run_infra_dev destroy >/dev/null 2>&1 || run_infra_dev destroy || true
  fi
  if [[ -n "$CREATED_STATE_DIR" && "$CREATED_STATE_DIR" == "$LOCAL_ROOT"/* && "$CREATED_STATE_DIR" != "$LOCAL_ROOT" ]]; then
    rm -rf -- "$CREATED_STATE_DIR"
  fi
  exit "$exit_code"
}
trap cleanup EXIT

run_smoke_security() {
  ci_log "Running infra/dev check, start, smoke, and security (project=$COMPOSE_PROJECT_NAME)..."
  run_infra_dev check
  run_infra_dev start
  run_infra_dev smoke
  run_infra_dev security

  if [[ "${RUN_VERIFY_ABI:-0}" == "1" ]]; then
    ci_log "Running optional infra/dev verify-abi..."
    run_infra_dev verify-abi
  fi
}

run_playwright() {
  local mode="$1"
  if [[ "$mode" != "disabled" && "$mode" != "enabled" ]]; then
    ci_die "Playwright mode must be 'disabled' or 'enabled' (got '$mode')."
  fi

  if [[ "$mode" == "disabled" ]]; then
    export JELLYCHAT_CALLS_ENABLED="false"
    export JELLYCHAT_BROWSER_ENGINE="${JELLYCHAT_BROWSER_ENGINE:-chromium,firefox}"
    export JELLYCHAT_BROWSER_MODE="${JELLYCHAT_BROWSER_MODE:-direct}"
    export JELLYCHAT_BROWSER_SCENARIO="${JELLYCHAT_BROWSER_SCENARIO:-disabled}"
  else
    export JELLYCHAT_CALLS_ENABLED="true"
    export JELLYCHAT_BROWSER_ENGINE="${JELLYCHAT_BROWSER_ENGINE:-chromium,firefox}"
    export JELLYCHAT_BROWSER_MODE="${JELLYCHAT_BROWSER_MODE:-direct,relay-udp,relay-tls}"
    export JELLYCHAT_BROWSER_SCENARIO="${JELLYCHAT_BROWSER_SCENARIO:-media,renewal,reconnect,layouts,permission-denied}"
  fi

  ci_log "Running gating Playwright suite (mode=$mode, calls=$JELLYCHAT_CALLS_ENABLED, engines=$JELLYCHAT_BROWSER_ENGINE, mediaModes=$JELLYCHAT_BROWSER_MODE)..."
  run_infra_dev check
  run_infra_dev start
  run_infra_dev smoke
  run_infra_dev calls-browser
}

run_webkit_compat() {
  # Linux WebKit in the synthetic lab cannot establish TURN TLS cleanly (diagnostics only, not real Safari).
  # Run WebKit direct media compatibility separately and non-blockingly.
  export JELLYCHAT_CALLS_ENABLED="true"
  export JELLYCHAT_BROWSER_ENGINE="${JELLYCHAT_BROWSER_ENGINE:-webkit}"
  export JELLYCHAT_BROWSER_MODE="${JELLYCHAT_BROWSER_MODE:-direct}"
  export JELLYCHAT_BROWSER_SCENARIO="${JELLYCHAT_BROWSER_SCENARIO:-media}"
  export JELLYCHAT_ALLOW_WEBKIT_SYNTHETIC_CAPTURE="${JELLYCHAT_ALLOW_WEBKIT_SYNTHETIC_CAPTURE:-true}"

  ci_log "Running non-blocking Linux WebKit media compatibility smoke (engines=$JELLYCHAT_BROWSER_ENGINE, mediaModes=$JELLYCHAT_BROWSER_MODE)..."
  run_infra_dev check
  run_infra_dev start
  run_infra_dev calls-browser
}

case "$ACTION" in
  smoke-security)
    run_smoke_security
    ;;
  playwright)
    run_playwright "$PLAYWRIGHT_MODE"
    ;;
  webkit-compat)
    run_webkit_compat
    ;;
  *)
    ci_die "Usage: $0 <smoke-security | playwright <disabled|enabled> | webkit-compat>"
    ;;
esac
