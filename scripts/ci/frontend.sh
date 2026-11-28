#!/usr/bin/env bash
# Frontend install, typecheck, unit tests, release-notes tests, asset build, and drift verification.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

ci_require_cmd node "Install Node.js 22+."
ci_require_cmd npm "Install npm."

if [[ "${SKIP_NPM_CI:-0}" != "1" ]]; then
  ci_log "Installing frontend dependencies with npm ci..."
  npm --prefix web-src ci
else
  ci_log "Skipping npm ci (SKIP_NPM_CI=1)."
fi

ci_log "Running TypeScript typecheck..."
npm --prefix web-src exec tsc -- -b --pretty false

# Optional lint/format hooks if packaging adds ESLint/Prettier scripts to web-src/package.json.
if node -e 'const p = require("./web-src/package.json"); process.exit(p.scripts?.lint ? 0 : 1);'; then
  ci_log "Running frontend lint script..."
  npm --prefix web-src run lint
else
  ci_warn "No 'lint' script in web-src/package.json (pending packaging lock-change request for ESLint/Prettier); skipping JS/TS linter."
fi

if node -e 'const p = require("./web-src/package.json"); process.exit(p.scripts?.["format:check"] ? 0 : 1);'; then
  ci_log "Running frontend format:check script..."
  npm --prefix web-src run format:check
else
  ci_warn "No 'format:check' script in web-src/package.json; relying on .editorconfig and git diff --check."
fi

ci_log "Running frontend unit tests (Vitest)..."
npm --prefix web-src test

ci_log "Running release-notes script unit tests..."
node --test scripts/release-notes.test.mjs

ci_log "Building frontend assets..."
npm --prefix web-src run build

if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  ci_log "Verifying committed Web assets match web-src build output..."
  git diff --exit-code -- Jellyfin.Plugin.JellyChat/Web/jellychat.js Jellyfin.Plugin.JellyChat/Web/jellychat.css

  ci_log "Checking whitespace and conflict markers..."
  git diff --check
else
  ci_warn "Git worktree not available; skipping git diff asset drift and whitespace checks."
fi

ci_log "Frontend CI checks passed."
