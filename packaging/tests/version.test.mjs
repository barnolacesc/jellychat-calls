import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  channelOfSemVer,
  compareFourPartVersions,
  compareNumericFourPartVersions,
  formatMsbuildVersionArgs,
  parseNumericFourPartVersion,
  parseSemVer,
  syncVersionFiles,
  tagOfSemVer,
  toJellyfinVersion,
  verifyVersionSync
} from "../scripts/version.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("maps SemVer to namespaced calls-v tags and monotonic distinct 4-part versions", () => {
  const sequence = [
    "0.1.0-1",
    "0.1.0-alpha.1",
    "0.1.0-alpha.2",
    "0.1.0-beta.1",
    "0.1.0-preview.1",
    "0.1.0-preview.2",
    "0.1.0-rc.1",
    "0.1.0",
    "0.1.1-preview.1",
    "0.1.1",
    "0.2.0-preview.1",
    "0.2.0",
    "1.0.0-rc.1",
    "1.0.0"
  ];

  const mapped = sequence.map((sv) => parseSemVer(sv));
  for (let i = 1; i < mapped.length; i += 1) {
    assert.ok(
      compareFourPartVersions(mapped[i].jellyfinVersion, mapped[i - 1].jellyfinVersion) > 0,
      `Expected ${mapped[i].jellyfinVersion} (${mapped[i].semver}) > ${mapped[i - 1].jellyfinVersion} (${mapped[i - 1].semver})`
    );
  }

  assert.equal(tagOfSemVer("0.1.0-preview.1"), "calls-v0.1.0-preview.1");
  assert.equal(tagOfSemVer("0.1.0"), "calls-v0.1.0");
  assert.equal(channelOfSemVer("0.1.0-preview.1"), "preview");
  assert.equal(channelOfSemVer("0.1.0"), "stable");
  assert.equal(toJellyfinVersion("0.1.0-preview.1"), "0.1.0.3001");
  assert.equal(toJellyfinVersion("0.1.0"), "0.1.0.10000");

  assert.deepEqual(formatMsbuildVersionArgs("0.2.0-preview.3"), [
    "-p:Version=0.2.0.3003",
    "-p:AssemblyVersion=0.2.0.3003",
    "-p:FileVersion=0.2.0.3003"
  ]);
});

test("ABI 12.0.0.0 uses numeric 4-part comparison without plugin revision slot validation", () => {
  const abi = parseNumericFourPartVersion("12.0.0.0");
  assert.deepEqual(abi.parts, [12, 0, 0, 0]);
  assert.ok(compareNumericFourPartVersions("12.0.0.0", "12.4.0.0") < 0);
  assert.ok(compareNumericFourPartVersions("13.0.0.0", "12.4.0.0") > 0);
  assert.equal(compareNumericFourPartVersions("12.0.0.0", "12.0.0.0"), 0);
});

test("rejects invalid, overflowing, or unsupported SemVer formats", () => {
  for (const bad of ["", "v1.0.0", "1.0", "70000.0.0", "1.0.0-unknown.1", "1.0.0-preview.1000"]) {
    assert.throws(() => parseSemVer(bad), `Expected rejection for "${bad}"`);
  }
});

test("repo version files are synchronized across props, build.yaml, version.json, and release-please manifest", () => {
  const verified = verifyVersionSync(REPO_ROOT);
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ".release-please-manifest.json"), "utf8"));
  assert.equal(verified.semver, manifest["."]);
  assert.equal(verified.jellyfinVersion, toJellyfinVersion(manifest["."]));
});

test("syncVersionFiles updates all version targets deterministically in an isolated workspace", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jc-version-sync-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "packaging", "metadata"), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, "packaging", "metadata", "plugin.json"),
      path.join(tmpRoot, "packaging", "metadata", "plugin.json")
    );

    const synced = syncVersionFiles({
      repoRoot: tmpRoot,
      semver: "0.1.0-preview.2",
      changelog: "Preview release with WebRTC signaling over Jellyfin."
    });

    assert.equal(synced.jellyfinVersion, "0.1.0.3002");
    assert.equal(synced.channel, "preview");
    const verified = verifyVersionSync(tmpRoot);
    assert.equal(verified.semver, "0.1.0-preview.2");
    assert.equal(verified.jellyfinVersion, "0.1.0.3002");

    const dirBuildProps = fs.readFileSync(path.join(tmpRoot, "Directory.Build.props"), "utf8");
    assert.match(dirBuildProps, /<Version>0\.1\.0\.3002<\/Version>/);
    assert.match(dirBuildProps, /<AssemblyVersion>0\.1\.0\.3002<\/AssemblyVersion>/);
    assert.match(dirBuildProps, /<FileVersion>0\.1\.0\.3002<\/FileVersion>/);

    const buildYaml = fs.readFileSync(path.join(tmpRoot, "build.yaml"), "utf8");
    assert.match(buildYaml, /^version:\s*"0\.1\.0\.3002"/m);
    assert.match(buildYaml, /^guid:\s*"8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8"/m);
    assert.match(buildYaml, /- "Jellyfin\.Plugin\.JellyChatCalls\.dll"/m);

    // Ensure artifact parser inspects the `artifacts:` list specifically rather than the `---` YAML header
    fs.writeFileSync(
      path.join(tmpRoot, "build.yaml"),
      buildYaml.replace('Jellyfin.Plugin.JellyChatCalls.dll', 'Wrong.Plugin.dll'),
      "utf8"
    );
    assert.throws(() => verifyVersionSync(tmpRoot), /build\.yaml artifact/i);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("derives preview then stable versions from Release Please edits and rejects drift or rollback", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jc-release-delta-"));
  try {
    const metadataDir = path.join(tmpRoot, "packaging", "metadata");
    fs.mkdirSync(metadataDir, { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, "packaging", "metadata", "plugin.json"), path.join(metadataDir, "plugin.json"));
    syncVersionFiles({ repoRoot: tmpRoot, semver: "0.0.0" });
    const versionPath = path.join(tmpRoot, "packaging", "version.json");
    const manifestPath = path.join(tmpRoot, ".release-please-manifest.json");
    const releasePleaseUpdate = (semver) => {
      const previous = JSON.parse(fs.readFileSync(versionPath, "utf8"));
      fs.writeFileSync(versionPath, JSON.stringify({ ...previous, semver }));
      fs.writeFileSync(manifestPath, JSON.stringify({ ".": semver }));
    };
    for (const [semver, channel, revision] of [["0.1.0-rc.1", "preview", 4001], ["0.1.0", "stable", 10000]]) {
      releasePleaseUpdate(semver);
      assert.throws(() => verifyVersionSync(tmpRoot), /do not match canonical/);
      assert.deepEqual(
        [verifyVersionSync(tmpRoot, { allowReleaseDelta: true }).channel, toJellyfinVersion(semver)],
        [channel, `0.1.0.${revision}`]
      );
      syncVersionFiles({ repoRoot: tmpRoot, semver });
      assert.equal(verifyVersionSync(tmpRoot).releaseDelta, false);
    }
    fs.writeFileSync(manifestPath, JSON.stringify({ ".": "0.2.0" }));
    assert.throws(() => verifyVersionSync(tmpRoot, { allowReleaseDelta: true }), /manifest/);
    releasePleaseUpdate("0.1.0-rc.2");
    assert.throws(() => verifyVersionSync(tmpRoot, { allowReleaseDelta: true }), /strictly greater/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
