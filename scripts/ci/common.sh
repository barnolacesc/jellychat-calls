#!/usr/bin/env bash
# Shared helpers for JellyChat CI and local verification scripts.

set -euo pipefail

ci_repo_root() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  cd "$script_dir/../.." && pwd
}

ci_log() {
  printf '[ci] %s\n' "$*"
}

ci_warn() {
  printf '[ci][warn] %s\n' "$*" >&2
}

ci_die() {
  printf '[ci][error] %s\n' "$*" >&2
  exit 1
}

# Ensures container image references use immutable sha256 digests when strict pinning is enabled.
ci_verify_pinned_image_ref() {
  local image_ref="$1"
  local require_pinned="${REQUIRE_PINNED_IMAGES:-1}"

  if [[ -z "$image_ref" ]]; then
    ci_die "Container image reference must not be empty."
  fi

  if [[ "$require_pinned" == "1" && "$image_ref" != *"@sha256:"* ]]; then
    ci_die "Image reference '$image_ref' must be pinned with an immutable @sha256: digest (or set REQUIRE_PINNED_IMAGES=0 for local non-strict runs)."
  fi
}

ci_require_cmd() {
  local cmd="$1"
  local hint="${2:-}"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    if [[ -n "$hint" ]]; then
      ci_die "Missing required command '$cmd'. $hint"
    fi
    ci_die "Missing required command '$cmd'."
  fi
}
