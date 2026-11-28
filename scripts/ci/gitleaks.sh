#!/usr/bin/env bash
# Gitleaks secret scanning across full Git history (default) or staged changes (--staged).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

MODE="git"
if [[ "${1:-}" == "--staged" ]]; then
  MODE="staged"
fi

GITLEAKS_BIN="${GITLEAKS_BIN:-gitleaks}"
EXTRA_ARGS=(--verbose --redact --exit-code 1)
if [[ -f "$REPO_ROOT/.gitleaks.toml" ]]; then
  EXTRA_ARGS+=(--config "$REPO_ROOT/.gitleaks.toml")
fi

run_gitleaks() {
  if command -v "$GITLEAKS_BIN" >/dev/null 2>&1; then
    "$GITLEAKS_BIN" "$@"
  elif [[ -n "${GITLEAKS_IMAGE:-}" ]]; then
    ci_require_cmd docker "Install gitleaks locally or provide Docker."
    ci_verify_pinned_image_ref "$GITLEAKS_IMAGE"
    docker run --rm -v "$REPO_ROOT:/repo" -w /repo "$GITLEAKS_IMAGE" "$@"
  else
    ci_die "gitleaks binary not found on PATH and GITLEAKS_IMAGE not set. Install gitleaks or set GITLEAKS_IMAGE=<image>@sha256:<digest>."
  fi
}

if [[ "$MODE" == "staged" ]]; then
  ci_log "Running Gitleaks against staged git changes..."
  run_gitleaks protect --staged "${EXTRA_ARGS[@]}"
else
  ci_log "Running Gitleaks across full Git history (ensure fetch-depth: 0 in CI)..."
  run_gitleaks git "${EXTRA_ARGS[@]}" "$REPO_ROOT"
fi

ci_log "Gitleaks scan passed with no leaks detected."
