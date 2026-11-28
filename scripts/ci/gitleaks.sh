#!/usr/bin/env bash
# Gitleaks secret scanning across full Git history/all refs (default) or staged changes (--staged).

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
COMMON_ARGS=(--verbose --redact=100 --exit-code 1)
if [[ -f "$REPO_ROOT/.gitleaks.toml" ]]; then
  COMMON_ARGS+=(--config .gitleaks.toml)
fi

run_gitleaks() {
  if command -v "$GITLEAKS_BIN" >/dev/null 2>&1; then
    "$GITLEAKS_BIN" "$@"
  elif [[ -n "${GITLEAKS_IMAGE:-}" ]]; then
    ci_require_cmd docker "Install gitleaks locally or provide Docker."
    ci_verify_pinned_image_ref "$GITLEAKS_IMAGE"
    docker run --rm --user "$(id -u):$(id -g)" \
      -e GIT_CONFIG_COUNT=1 \
      -e GIT_CONFIG_KEY_0=safe.directory \
      -e GIT_CONFIG_VALUE_0=/repo \
      -v "$REPO_ROOT:/repo" -w /repo "$GITLEAKS_IMAGE" "$@"
  else
    ci_die "gitleaks binary not found on PATH and GITLEAKS_IMAGE not set. Install gitleaks or set GITLEAKS_IMAGE=<image>@sha256:<digest>."
  fi
}

if [[ "$MODE" == "staged" ]]; then
  ci_log "Running Gitleaks against staged git changes..."
  run_gitleaks protect --staged "${COMMON_ARGS[@]}"
else
  ci_log "Running mandatory Gitleaks scan across full Git history and all reachable refs (ensure fetch-depth: 0)..."
  run_gitleaks git --log-opts="--all" "${COMMON_ARGS[@]}" .
fi

ci_log "Gitleaks scan passed with no leaks detected."
