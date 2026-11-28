#!/usr/bin/env bash
# Local CI orchestrator running fast build/test/audit checks and optional security scanners.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

bash "$SCRIPT_DIR/frontend.sh"
bash "$SCRIPT_DIR/dotnet.sh"

if [[ "${RUN_AUDITS:-1}" == "1" ]]; then
  bash "$SCRIPT_DIR/audit.sh"
fi

if command -v gitleaks >/dev/null 2>&1 || [[ -n "${GITLEAKS_IMAGE:-}" ]]; then
  bash "$SCRIPT_DIR/gitleaks.sh"
else
  ci_warn "Skipping gitleaks.sh (gitleaks not installed and GITLEAKS_IMAGE unset)."
fi

if command -v trivy >/dev/null 2>&1 || [[ -n "${TRIVY_IMAGE:-}" ]]; then
  bash "$SCRIPT_DIR/sbom-license.sh"
  bash "$SCRIPT_DIR/trivy.sh"
else
  ci_warn "Skipping sbom-license.sh and trivy.sh (trivy not installed and TRIVY_IMAGE unset)."
fi

if command -v osv-scanner >/dev/null 2>&1 || [[ -n "${OSV_IMAGE:-}" ]]; then
  bash "$SCRIPT_DIR/osv.sh"
else
  ci_warn "Skipping osv.sh (osv-scanner not installed and OSV_IMAGE unset)."
fi

ci_log "All configured local CI checks completed."
