import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { assertNoUpstreamReferences } from "../scripts/security.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const PINNED_ACTION_RE = /^\s*(?:-\s*)?uses:\s*([^\s@]+)@([0-9a-f]{40})(?:\s+#.*)?$/;

function extractOnSection(yaml) {
  const lines = yaml.split("\n");
  const start = lines.findIndex((line) => /^on:\s*$/.test(line));
  assert.notEqual(start, -1, "Workflow must define top-level `on:` trigger block");
  const block = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i])) break;
    block.push(lines[i]);
  }
  return block.join("\n");
}

test("workflows only declare safe triggers, fail-closed guards, exact SHA checkouts, and verified 40-char action pins", () => {
  const releaseYaml = fs.readFileSync(path.join(REPO_ROOT, ".github", "workflows", "release.yaml"), "utf8");
  const checkYaml = fs.readFileSync(path.join(REPO_ROOT, ".github", "workflows", "calls-packaging-check.yml"), "utf8");

  for (const [name, content] of [
    ["release.yaml", releaseYaml],
    ["calls-packaging-check.yml", checkYaml]
  ]) {
    assertNoUpstreamReferences(content, name);

    const activeUsesLines = content
      .split("\n")
      .filter((line) => /^\s*(?:-\s*)?uses:/.test(line));
    assert.ok(activeUsesLines.length > 0, `${name} must declare pinned actions`);
    for (const line of activeUsesLines) {
      assert.match(line, PINNED_ACTION_RE, `${name} contains unpinned or non-40-char SHA uses: ${line.trim()}`);
    }

    assert.match(content, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/, `${name} must check out exact triggering github.sha`);
    assert.match(content, /persist-credentials:\s*false/, `${name} must disable git credential persistence`);
    const derive = content.indexOf("node packaging/scripts/version.mjs sync");
    const test = content.indexOf("node --test packaging/tests/");
    assert.ok(derive >= 0 && derive < test, `${name} must derive versions before running tests that require exact metadata`);
  }

  // Inspect only the `on:` trigger block (never treat deny-guard strings like `!= 'pull_request_target'` as a trigger!)
  const releaseOnBlock = extractOnSection(releaseYaml);
  assert.doesNotMatch(releaseOnBlock, /^\s+pull_request(_target)?:/m, "release.yaml `on:` must not trigger on pull_request or pull_request_target");
  assert.match(releaseOnBlock, /^\s+push:/m);
  assert.match(releaseOnBlock, /^\s+workflow_dispatch:/m);

  const checkOnBlock = extractOnSection(checkYaml);
  assert.doesNotMatch(checkOnBlock, /^\s+pull_request_target:/m, "calls-packaging-check.yml `on:` must never trigger on pull_request_target");

  assert.match(releaseYaml, /^permissions:\s*\{\s*\}\s*$/m, "release.yaml must set top-level permissions: {}");
  assert.match(releaseYaml, /github\.ref_protected\s*==\s*true/, "release.yaml must enforce github.ref_protected == true");
  assert.match(releaseYaml, /vars\.CALLS_RELEASE_ENABLED/, "release.yaml must gate on vars.CALLS_RELEASE_ENABLED");
  assert.match(releaseYaml, /vars\.CALLS_PUBLISH_ENABLED/, "release.yaml must gate publish on vars.CALLS_PUBLISH_ENABLED");
  assert.match(releaseYaml, /vars\.CALLS_CATALOG_PR_ENABLED/, "release.yaml must gate public catalog PR updates on vars.CALLS_CATALOG_PR_ENABLED");
  assert.match(releaseYaml, /refs\/heads\/main/, "release.yaml must enforce exact refs/heads/main");
  assert.match(releaseYaml, /environment:\s*calls-release-please/, "release-please job must use protected environment");
  assert.match(releaseYaml, /environment:\s*calls-build/, "guarded-build job must use protected environment");
  assert.match(releaseYaml, /environment:\s*calls-release/, "publish job must use protected environment");
  assert.match(releaseYaml, /Jellyfin\.Plugin\.JellyChat\.sln/, "release.yaml must build/test Jellyfin.Plugin.JellyChat.sln");
  assert.match(releaseYaml, /Jellyfin\.Plugin\.JellyChat\/Jellyfin\.Plugin\.JellyChat\.csproj/, "release.yaml must publish Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj");
  assert.match(releaseYaml, /16a9c90856f42705d54a6fda1823352bdc62cf38/, "release.yaml must pin release-please v4.4.0");
  assert.match(releaseYaml, /1e69f48acb82d1966a394da916b4c1698aa569d6/, "release.yaml must pin actions/attest v4");
  assert.match(releaseYaml, /cf430e030ddbb5b0abf93d22962f4752f3646cd9/, "release.yaml must pin actions/upload-artifact v7");
  assert.match(releaseYaml, /9000827ccba6bdab643e8b6fd33ac0654aef8333/, "release.yaml must pin actions/download-artifact v8");

  assert.match(checkYaml, /^permissions:\s*\n\s+contents:\s*read\s*$/m, "calls-packaging-check.yml must be read-only");
});

test("Release Please prepares versions only, with a calls-v tag namespace and separate legal notices", () => {
  const rpConfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "release-please-config.json"), "utf8"));
  assert.equal(rpConfig["skip-github-release"], true);
  assert.deepEqual(rpConfig.packages["."]["extra-files"], [
    { type: "json", path: "packaging/version.json", jsonpath: "$.semver" }
  ]);
  const pkg = rpConfig.packages["."];
  assert.equal(pkg["package-name"], "jellychat-calls");
  assert.equal(pkg.component, "calls");
  assert.equal(pkg["include-component-in-tag"], true);
  assert.equal(pkg["include-v-in-tag"], true);
  assert.equal(pkg["tag-separator"], "-");

  for (const rel of [
    "Directory.Build.props",
    "build.yaml",
    "manifest.json",
    "catalog/stable/manifest.json",
    "catalog/preview/manifest.json",
    "packaging/version.json",
    "packaging/version.props",
    "packaging/metadata/plugin.json",
    "packaging/CHANGELOG.md"
  ]) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assertNoUpstreamReferences(content, rel);
  }

  for (const file of ["LICENSE", "ATTRIBUTION.md", "THIRD_PARTY_NOTICES.md"]) {
    assert.ok(fs.statSync(path.join(REPO_ROOT, file)).size, `Missing legal notice: ${file}`);
  }
  const release = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/release.yaml"), "utf8");
  assert.match(release, /CALLS_IMMUTABILITY_READ_TOKEN/);
  assert.match(release, /node packaging\/scripts\/publish-release\.mjs/);
  assert.match(release, /github\.repository == 'barnolacesc\/jellychat-calls'/);
  assert.doesNotMatch(release, /--clobber|--force-with-lease/);
});

test("release verifies both build digest outputs before approval and again before publication", () => {
  const release = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/release.yaml"), "utf8");
  const [, build, verify, publish] = release.split(/^  (?:guarded-build|verify-build-artifacts|publish):\s*$/m);
  assert.match(verify, /^    needs: guarded-build$/m);
  assert.match(verify, /^    permissions:\n      contents: read$/m);
  assert.doesNotMatch(verify, /environment:|secrets\.|:\s*write$/m);
  assert.match(publish, /^    needs:\n      - preflight\n      - guarded-build\n      - verify-build-artifacts$/m);
  assert.match(publish, /^    environment: calls-release$/m);

  for (const digest of ["zip_sha256", "source_sha256"]) {
    assert.ok(build.includes(digest + ": ${{ steps.package.outputs." + digest + " }}"));
    assert.match(build, new RegExp('echo "' + digest + '=\\$\\{' + digest.toUpperCase() + '\\}"'));
    const binding = digest.toUpperCase() + ": ${{ needs.guarded-build.outputs." + digest + " }}";
    assert.ok(verify.includes(binding), binding);
    assert.equal(publish.split(binding).length - 1, 2, binding);
  }
  const verifyCommand = 'node packaging/scripts/verify-release.mjs out/calls-dist "${SEMVER}" "${GITHUB_SHA}" "${ZIP_SHA256}" "${SOURCE_SHA256}"';
  assert.ok(verify.includes(verifyCommand));
  assert.ok(publish.includes(verifyCommand));
  assert.ok(publish.indexOf(verifyCommand) < publish.indexOf("uses: actions/attest@"));
  assert.ok(publish.includes(verifyCommand.replace("verify-release.mjs", "publish-release.mjs")));
});
