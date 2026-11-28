#!/usr/bin/env bash
# OpenSpec validation gate for proposals, specs, and governance invariants.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

OPENSPEC_DIR="$REPO_ROOT/openspec"

if [[ ! -d "$OPENSPEC_DIR" ]]; then
  if [[ "${REQUIRE_OPENSPEC:-0}" == "1" ]]; then
    ci_die "openspec/ directory not found and REQUIRE_OPENSPEC=1."
  fi
  ci_warn "openspec/ directory not present yet; skipping OpenSpec validation."
  exit 0
fi

if command -v openspec >/dev/null 2>&1; then
  ci_log "Running openspec CLI validation..."
  openspec validate --all
else
  ci_warn "openspec CLI not installed; running deterministic structural OpenSpec checks."
fi

ci_require_cmd node "Install Node.js 22+."

node - "$OPENSPEC_DIR" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");

const root = process.argv[2];
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile()) files.push(full);
  }
}

walk(root);

if (files.length === 0) {
  console.error("[openspec] openspec/ directory exists but contains no files.");
  process.exit(1);
}

const errors = [];
for (const file of files.sort()) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) {
    errors.push(`${rel}: file is empty`);
    continue;
  }
  if (/^(?:<<<<<<<|=======|>>>>>>>)(?:\s|$)/m.test(text)) {
    errors.push(`${rel}: unresolved git merge conflict marker`);
  }
  if (file.endsWith(".md") && !/^#\s+\S/m.test(text)) {
    errors.push(`${rel}: markdown spec/proposal must contain a level-1 heading`);
  }
}

if (errors.length > 0) {
  console.error("[openspec] Validation failed:");
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`[openspec] Structural checks passed across ${files.length} file(s).`);
EOF
