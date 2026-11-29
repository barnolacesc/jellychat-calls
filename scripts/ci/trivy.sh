#!/usr/bin/env bash
# Trivy filesystem scan and pinned optional container image report scans (vulnerabilities, misconfig, licenses).
# Follows explicit release policy for existing known base-image issues: report all findings, never silently ignore.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

TRIVY_BIN="${TRIVY_BIN:-trivy}"
TRIVY_SEVERITY="${TRIVY_SEVERITY:-HIGH,CRITICAL}"
TRIVY_SKIP_DIRS="${TRIVY_SKIP_DIRS:-web-src/node_modules,artifacts,out}"
REPORT_DIR="${TRIVY_REPORT_DIR:-$REPO_ROOT/artifacts/trivy}"
mkdir -p "$REPORT_DIR"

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

ci_log "Running Trivy filesystem vulnerability, misconfiguration, and license scan..."
run_trivy fs \
  --scanners vuln,misconfig,license \
  --ignorefile .trivyignore.yaml \
  --severity "$TRIVY_SEVERITY" \
  --skip-dirs "$TRIVY_SKIP_DIRS" \
  --exit-code 1 \
  "$REPO_ROOT"

# Pinned optional example images (e.g., digest-pinned Jellyfin or .NET SDK images) supplied via
# whitespace-separated TRIVY_EXAMPLE_IMAGES. Strict pinning requires @sha256: digests.
# Existing known base-image CVEs are reported in full (never suppressed via --ignore-unfixed).
if [[ -n "${TRIVY_EXAMPLE_IMAGES:-}" ]]; then
  IMAGE_EXIT_CODE="${TRIVY_STRICT_IMAGE_GATE:-0}"
  idx=0
  for img in $TRIVY_EXAMPLE_IMAGES; do
    ci_verify_pinned_image_ref "$img"
    idx=$((idx + 1))
    report_json="$REPORT_DIR/image-${idx}.json"
    ci_log "Generating full Trivy report scan for pinned optional image: $img -> $report_json"
    run_trivy image \
      --scanners vuln,license \
      --severity "$TRIVY_SEVERITY" \
      --format json \
      --output "$report_json" \
      "$img"
    run_trivy image \
      --scanners vuln,license \
      --severity "$TRIVY_SEVERITY" \
      --format table \
      --exit-code "$IMAGE_EXIT_CODE" \
      "$img"
  done
  ci_log "Trivy pinned image report(s) written under $REPORT_DIR (TRIVY_STRICT_IMAGE_GATE=$IMAGE_EXIT_CODE)."
else
  ci_warn "TRIVY_EXAMPLE_IMAGES not set; skipping pinned optional container image report scan."
fi

ci_log "Trivy checks passed."
