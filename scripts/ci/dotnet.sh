#!/usr/bin/env bash
# .NET restore, format verification, Release analyzer build, and unit tests.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

SLN="Jellyfin.Plugin.JellyChat.sln"
SKIP_WEB_BUILD="${SKIP_WEB_BUILD:-true}"
RUN_FORMAT_CHECK="${RUN_FORMAT_CHECK:-1}"

run_dotnet() {
  if command -v dotnet >/dev/null 2>&1 && [[ "${DOTNET_IN_CONTAINER:-0}" != "1" ]]; then
    dotnet "$@"
  else
    ci_require_cmd docker "Install .NET 10 SDK or Docker."
    local sdk_image="${DOTNET_SDK_IMAGE:-mcr.microsoft.com/dotnet/sdk:10.0}"
    if [[ -z "${DOTNET_SDK_IMAGE:-}" ]]; then
      ci_warn "DOTNET_SDK_IMAGE not set; using unpinned tag '$sdk_image'. Set DOTNET_SDK_IMAGE with @sha256:... for strict supply-chain pinning."
      REQUIRE_PINNED_IMAGES=0 ci_verify_pinned_image_ref "$sdk_image"
    else
      ci_verify_pinned_image_ref "$sdk_image"
    fi
    docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$REPO_ROOT:/src" -w /src "$sdk_image" dotnet "$@"
  fi
}

ci_log "Restoring .NET packages..."
run_dotnet restore "$SLN"

if [[ "$RUN_FORMAT_CHECK" == "1" ]]; then
  ci_log "Verifying .NET formatting and style rules (dotnet format --verify-no-changes)..."
  run_dotnet format "$SLN" --no-restore --verify-no-changes --verbosity diagnostic
fi

ci_log "Building .NET solution in Release (TreatWarningsAsErrors + Roslyn/StyleCop/Multithreading analyzers)..."
run_dotnet build "$SLN" -c Release --no-restore "-p:SkipWebBuild=${SKIP_WEB_BUILD}"

ci_log "Running .NET tests in Release..."
run_dotnet test "$SLN" -c Release --no-build "-p:SkipWebBuild=${SKIP_WEB_BUILD}"

ci_log ".NET CI checks passed."
