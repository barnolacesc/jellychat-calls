#!/usr/bin/env bash
# Disposable infra/dev smoke, security, and split disabled/enabled Playwright CI runner.
# Never targets production or k3s environments.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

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

cleanup() {
  if [[ -n "${INFRA_DEV_DOWN_CMD:-}" ]]; then
    ci_log "Tearing down disposable infra/dev environment..."
    bash -c "$INFRA_DEV_DOWN_CMD"
  elif [[ -f "$REPO_ROOT/infra/dev/down.sh" ]]; then
    ci_log "Tearing down disposable infra/dev via infra/dev/down.sh..."
    bash "$REPO_ROOT/infra/dev/down.sh"
  fi
}
trap cleanup EXIT

run_smoke_security() {
  if [[ -f "$REPO_ROOT/infra/dev/smoke-security.sh" ]]; then
    ci_log "Running infra/dev/smoke-security.sh..."
    bash "$REPO_ROOT/infra/dev/smoke-security.sh"
    return 0
  fi

  local ran=0
  if [[ -f "$REPO_ROOT/infra/dev/up.sh" ]]; then
    ci_log "Starting disposable infra/dev via infra/dev/up.sh..."
    bash "$REPO_ROOT/infra/dev/up.sh"
  elif [[ -n "${INFRA_DEV_UP_CMD:-}" ]]; then
    ci_log "Starting disposable infra/dev via INFRA_DEV_UP_CMD..."
    bash -c "$INFRA_DEV_UP_CMD"
  fi

  if [[ -f "$REPO_ROOT/infra/dev/smoke.sh" ]]; then
    ci_log "Running infra/dev/smoke.sh..."
    bash "$REPO_ROOT/infra/dev/smoke.sh"
    ran=1
  elif [[ -n "${INFRA_DEV_SMOKE_CMD:-}" ]]; then
    ci_log "Running INFRA_DEV_SMOKE_CMD..."
    bash -c "$INFRA_DEV_SMOKE_CMD"
    ran=1
  fi

  if [[ -f "$REPO_ROOT/infra/dev/security.sh" ]]; then
    ci_log "Running infra/dev/security.sh..."
    bash "$REPO_ROOT/infra/dev/security.sh"
    ran=1
  elif [[ -n "${INFRA_DEV_SECURITY_CMD:-}" ]]; then
    ci_log "Running INFRA_DEV_SECURITY_CMD..."
    bash -c "$INFRA_DEV_SECURITY_CMD"
    ran=1
  fi

  if [[ "$ran" == "0" ]]; then
    if [[ "${ALLOW_UNCONFIGURED_INFRA_DEV:-0}" == "1" ]]; then
      ci_warn "infra/dev smoke/security entrypoints not yet imported in this branch; skipping (ALLOW_UNCONFIGURED_INFRA_DEV=1)."
      return 0
    fi
    ci_die "infra/dev smoke/security entrypoints not found. Import infra/dev/* or set INFRA_DEV_SMOKE_CMD / INFRA_DEV_SECURITY_CMD."
  fi
}

run_playwright() {
  local mode="$1"
  if [[ "$mode" != "disabled" && "$mode" != "enabled" ]]; then
    ci_die "Playwright mode must be 'disabled' or 'enabled' (got '$mode')."
  fi

  export INFRA_DEV_PLAYWRIGHT_MODE="$mode"

  if [[ -f "$REPO_ROOT/infra/dev/playwright.sh" ]]; then
    ci_log "Running infra/dev/playwright.sh (mode=$mode)..."
    bash "$REPO_ROOT/infra/dev/playwright.sh" "$mode"
    return 0
  fi

  if [[ "$mode" == "disabled" && -n "${INFRA_DEV_PLAYWRIGHT_DISABLED_CMD:-}" ]]; then
    ci_log "Running INFRA_DEV_PLAYWRIGHT_DISABLED_CMD..."
    bash -c "$INFRA_DEV_PLAYWRIGHT_DISABLED_CMD"
    return 0
  fi

  if [[ "$mode" == "enabled" && -n "${INFRA_DEV_PLAYWRIGHT_ENABLED_CMD:-}" ]]; then
    ci_log "Running INFRA_DEV_PLAYWRIGHT_ENABLED_CMD..."
    bash -c "$INFRA_DEV_PLAYWRIGHT_ENABLED_CMD"
    return 0
  fi

  if [[ -n "${INFRA_DEV_PLAYWRIGHT_CMD:-}" ]]; then
    ci_log "Running INFRA_DEV_PLAYWRIGHT_CMD (mode=$mode)..."
    bash -c "$INFRA_DEV_PLAYWRIGHT_CMD"
    return 0
  fi

  if [[ "${ALLOW_UNCONFIGURED_INFRA_DEV:-0}" == "1" ]]; then
    ci_warn "infra/dev Playwright entrypoint not yet imported in this branch (mode=$mode); skipping (ALLOW_UNCONFIGURED_INFRA_DEV=1)."
    return 0
  fi
  ci_die "infra/dev Playwright entrypoint not found for mode='$mode'. Import infra/dev/playwright.sh or set INFRA_DEV_PLAYWRIGHT_*_CMD."
}

case "$ACTION" in
  smoke-security)
    run_smoke_security
    ;;
  playwright)
    run_playwright "$PLAYWRIGHT_MODE"
    ;;
  *)
    ci_die "Usage: $0 <smoke-security | playwright <disabled|enabled>>"
    ;;
esac
