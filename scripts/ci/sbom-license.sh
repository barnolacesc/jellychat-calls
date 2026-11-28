#!/usr/bin/env bash
# SPDX and CycloneDX SBOM generation plus license gate checks (provenance belongs to release.yaml).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

OUT_DIR="${SBOM_OUT_DIR:-$REPO_ROOT/artifacts/sbom}"
mkdir -p "$OUT_DIR"

TRIVY_BIN="${TRIVY_BIN:-trivy}"
TRIVY_SKIP_DIRS="${TRIVY_SKIP_DIRS:-web-src/node_modules,artifacts,out}"

run_trivy() {
  if command -v "$TRIVY_BIN" >/dev/null 2>&1; then
    "$TRIVY_BIN" "$@"
  elif [[ -n "${TRIVY_IMAGE:-}" ]]; then
    ci_require_cmd docker "Install trivy locally or provide Docker."
    ci_verify_pinned_image_ref "$TRIVY_IMAGE"
    docker run --rm -v "$REPO_ROOT:/src" -w /src "$TRIVY_IMAGE" "$@"
  else
    ci_die "trivy not found on PATH and TRIVY_IMAGE not set. Install trivy or set TRIVY_IMAGE=<image>@sha256:<digest>."
  fi
}

ci_log "Generating CycloneDX SBOM at $OUT_DIR/jellychat.cdx.json..."
run_trivy fs \
  --format cyclonedx \
  --output "$OUT_DIR/jellychat.cdx.json" \
  --skip-dirs "$TRIVY_SKIP_DIRS" \
  "$REPO_ROOT"

ci_log "Generating SPDX SBOM at $OUT_DIR/jellychat.spdx.json..."
run_trivy fs \
  --format spdx-json \
  --output "$OUT_DIR/jellychat.spdx.json" \
  --skip-dirs "$TRIVY_SKIP_DIRS" \
  "$REPO_ROOT"

# License gate: JellyChat is GPL-3.0 (LICENSE). Fail on proprietary/restricted or unknown-forbidden
# license classifications reported by Trivy; never silently ignore restricted licenses.
LICENSE_SEVERITY="${TRIVY_LICENSE_SEVERITY:-HIGH,CRITICAL}"
ci_log "Running license gate check (severity=${LICENSE_SEVERITY})..."
run_trivy fs \
  --scanners license \
  --license-full \
  --severity "$LICENSE_SEVERITY" \
  --skip-dirs "$TRIVY_SKIP_DIRS" \
  --exit-code 1 \
  "$REPO_ROOT"

ci_log "SPDX & CycloneDX SBOMs and license gate passed. Release provenance attestation is owned by packaging (release.yaml)."
