#!/usr/bin/env bash
# Frontend install, deterministic AST/format lint, tsc (run from web-src), unit tests, build, and drift checks.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

ci_require_cmd node "Install Node.js 22+."
ci_require_cmd npm "Install npm."

cd "$REPO_ROOT/web-src"

if [[ "${SKIP_NPM_CI:-0}" != "1" ]]; then
  ci_log "Installing frontend dependencies with npm ci..."
  npm ci
else
  ci_log "Skipping npm ci (SKIP_NPM_CI=1)."
fi

ci_log "Running TypeScript typecheck from web-src (tsc -b & tsc --noEmit)..."
npx tsc -b --pretty false
npx tsc --noEmit --pretty false

ci_log "Running deterministic TypeScript AST & format gate..."
node "$REPO_ROOT/scripts/ci/frontend-lint.mjs"

# Optional external lint/format scripts if packaging adds ESLint/Prettier to web-src/package.json.
if node -e 'const p = require("./package.json"); process.exit(p.scripts?.lint ? 0 : 1);'; then
  ci_log "Running package.json lint script..."
  npm run lint
fi

if node -e 'const p = require("./package.json"); process.exit(p.scripts?.["format:check"] ? 0 : 1);'; then
  ci_log "Running package.json format:check script..."
  npm run format:check
fi

ci_log "Running frontend unit tests (Vitest)..."
npm test

ci_log "Running release-notes script unit tests..."
node --test "$REPO_ROOT/scripts/release-notes.test.mjs"

ci_log "Building frontend assets from web-src..."
npm run build

cd "$REPO_ROOT"

if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  ci_log "Verifying committed Web assets match web-src build output..."
  git diff --exit-code -- Jellyfin.Plugin.JellyChat/Web/jellychat.js Jellyfin.Plugin.JellyChat/Web/jellychat.css

  ci_log "Checking whitespace and conflict markers..."
  git diff --check
else
  ci_warn "Git worktree not available; skipping git diff asset drift and whitespace checks."
fi

ci_log "Frontend CI checks passed."
