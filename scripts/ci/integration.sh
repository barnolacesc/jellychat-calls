#!/usr/bin/env bash
# Deprecated alias forwarding to scripts/ci/infra-dev.sh so callers use infra/dev consistently.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$SCRIPT_DIR/infra-dev.sh" "${@:-smoke-security}"
