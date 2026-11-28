#!/usr/bin/env bash
# Integration and Playwright CI entrypoint awaiting lab consolidation worker commands.
# Never targets production or k3s environments.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

# Safety guard: reject any non-local Jellyfin URL to avoid touching real/production servers.
if [[ -n "${JELLYFIN_URL:-}" ]]; then
  case "$JELLYFIN_URL" in
    http://localhost*|http://127.0.0.1*|http://[::1]*|http://jellyfin*)
      ;;
    *)
      ci_die "Refusing non-local JELLYFIN_URL '$JELLYFIN_URL'. Integration/Playwright tests must run against an isolated throwaway local/container lab only."
      ;;
  esac
fi

if [[ -n "${KUBECONFIG:-}" || -n "${KUBERNETES_SERVICE_HOST:-}" ]]; then
  ci_warn "Kubernetes environment variables detected; JellyChat CI must never touch k3s/production clusters."
fi

# Lab consolidation worker contract:
#   - Either provide scripts/lab/ci-integration.sh in the repo, OR
#   - Supply LAB_INFRA_UP_CMD, LAB_INTEGRATION_CMD, LAB_PLAYWRIGHT_CMD, and LAB_INFRA_DOWN_CMD.
if [[ -f "$REPO_ROOT/scripts/lab/ci-integration.sh" ]]; then
  ci_log "Delegating to lab consolidation entrypoint scripts/lab/ci-integration.sh..."
  exec bash "$REPO_ROOT/scripts/lab/ci-integration.sh"
fi

if [[ -z "${LAB_INTEGRATION_CMD:-}" && -z "${LAB_PLAYWRIGHT_CMD:-}" ]]; then
  if [[ "${ALLOW_UNCONFIGURED_LAB:-0}" == "1" ]]; then
    ci_warn "Lab consolidation integration/Playwright commands are not configured yet; skipping (ALLOW_UNCONFIGURED_LAB=1)."
    exit 0
  fi
  ci_die "Lab consolidation integration/Playwright commands are not configured yet. Provide scripts/lab/ci-integration.sh or set LAB_INTEGRATION_CMD / LAB_PLAYWRIGHT_CMD (or ALLOW_UNCONFIGURED_LAB=1)."
fi

cleanup() {
  if [[ -n "${LAB_INFRA_DOWN_CMD:-}" ]]; then
    ci_log "Tearing down throwaway lab environment..."
    bash -c "$LAB_INFRA_DOWN_CMD"
  fi
}
trap cleanup EXIT

if [[ -n "${LAB_INFRA_UP_CMD:-}" ]]; then
  ci_log "Starting throwaway lab environment..."
  bash -c "$LAB_INFRA_UP_CMD"
fi

if [[ -n "${LAB_INTEGRATION_CMD:-}" ]]; then
  ci_log "Running integration tests..."
  bash -c "$LAB_INTEGRATION_CMD"
fi

if [[ -n "${LAB_PLAYWRIGHT_CMD:-}" ]]; then
  ci_log "Running Playwright end-to-end tests..."
  bash -c "$LAB_PLAYWRIGHT_CMD"
fi

ci_log "Lab integration and Playwright checks passed."
