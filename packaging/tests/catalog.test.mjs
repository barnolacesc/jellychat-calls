import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addCatalogEntry, validateCatalog } from "../scripts/catalog.mjs";
import { packagePlugin } from "../scripts/package.mjs";
import { PLUGIN_ASSEMBLY } from "../scripts/security.mjs";
import { createDeterministicZip } from "../scripts/zip.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function makePublishDir(baseDir, label) {
  const dir = path.join(baseDir, `publish-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, PLUGIN_ASSEMBLY), Buffer.concat([Buffer.from("MZ\x90\x00", "latin1"), Buffer.from(label)]));
  return dir;
}

test("default committed catalogs are empty valid catalogs with zero upstream references", () => {
  const stable = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "catalog", "stable", "manifest.json"), "utf8"));
  const preview = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "catalog", "preview", "manifest.json"), "utf8"));
  const rootManifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "manifest.json"), "utf8"));

  validateCatalog(stable, { expectedChannel: "stable" });
  validateCatalog(preview, { expectedChannel: "preview" });
  validateCatalog(rootManifest, { expectedChannel: "stable" });

  assert.equal(stable[0].versions.length, 0);
  assert.equal(preview[0].versions.length, 0);
  assert.equal(rootManifest[0].versions.length, 0);
});

test("catalog generator enforces channel separation, no duplicates, monotonicity, and real sidecar verification", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jc-catalog-"));
  try {
    const previewCatalog = path.join(tmpRoot, "preview.json");
    const stableCatalog = path.join(tmpRoot, "stable.json");
    const distDir = path.join(tmpRoot, "dist");

    const p1 = packagePlugin({
      repoRoot: REPO_ROOT,
      publishDir: makePublishDir(tmpRoot, "p1"),
      outputDir: distDir,
      semver: "0.1.0-preview.1",
      notes: "First preview release.",
      sourceCommit: "1111111111111111111111111111111111111111"
    });

    const addedP1 = addCatalogEntry({
      repoRoot: REPO_ROOT,
      catalogPath: previewCatalog,
      channel: "preview",
      zipPath: p1.zipPath,
      sha256Path: p1.sha256Path,
      sourceUrl: `https://example.invalid/downloads/calls-v0.1.0-preview.1/${p1.zipName}`,
      semver: "0.1.0-preview.1",
      notes: "First preview release."
    });
    assert.equal(addedP1.entry.version, "0.1.0.3001");
    assert.equal(addedP1.entry.checksum, p1.md5);

    // Reject duplicate version
    assert.throws(
      () =>
        addCatalogEntry({
          repoRoot: REPO_ROOT,
          catalogPath: previewCatalog,
          channel: "preview",
          zipPath: p1.zipPath,
          sha256Path: p1.sha256Path,
          sourceUrl: `https://example.invalid/downloads/calls-v0.1.0-preview.1-dup/${p1.zipName}`,
          semver: "0.1.0-preview.1",
          notes: "Duplicate attempt."
        }),
      /duplicate version/i
    );

    // Reject preview artifact into stable channel
    assert.throws(
      () =>
        addCatalogEntry({
          repoRoot: REPO_ROOT,
          catalogPath: stableCatalog,
          channel: "stable",
          zipPath: p1.zipPath,
          sha256Path: p1.sha256Path,
          sourceUrl: `https://example.invalid/downloads/calls-v0.1.0-preview.1/${p1.zipName}`,
          semver: "0.1.0-preview.1",
          notes: "Wrong channel."
        }),
      /channel mismatch/i
    );

    // Reject tampered SHA-256 sidecar
    const tamperedShaPath = path.join(tmpRoot, "tampered.sha256");
    fs.writeFileSync(tamperedShaPath, `${"0".repeat(64)}  ${p1.zipName}\n`, "utf8");
    assert.throws(
      () =>
        addCatalogEntry({
          repoRoot: REPO_ROOT,
          catalogPath: path.join(tmpRoot, "preview-other.json"),
          channel: "preview",
          zipPath: p1.zipPath,
          sha256Path: tamperedShaPath,
          sourceUrl: `https://example.invalid/downloads/calls-v0.1.0-preview.1/${p1.zipName}`,
          semver: "0.1.0-preview.1",
          notes: "Should fail."
        }),
      /sha-256 sidecar mismatch/i
    );

    // Reject ZIP missing ATTRIBUTION.md / THIRD_PARTY_NOTICES.md / LICENSE / licenses/
    const incompleteZipPath = path.join(tmpRoot, "incomplete.zip");
    const incompleteZip = createDeterministicZip({
      entries: [{ name: PLUGIN_ASSEMBLY, data: Buffer.from("MZ") }]
    });
    fs.writeFileSync(incompleteZipPath, incompleteZip);
    const incompleteSha = path.join(tmpRoot, "incomplete.zip.sha256");
    const digest = crypto.createHash("sha256").update(incompleteZip).digest("hex");
    fs.writeFileSync(incompleteSha, `${digest}  incomplete.zip\n`, "utf8");
    assert.throws(
      () =>
        addCatalogEntry({
          repoRoot: REPO_ROOT,
          catalogPath: path.join(tmpRoot, "preview-incomplete.json"),
          channel: "preview",
          zipPath: incompleteZipPath,
          sha256Path: incompleteSha,
          sourceUrl: "https://example.invalid/downloads/incomplete.zip",
          semver: "0.1.0-preview.2",
          notes: "Incomplete archive."
        }),
      /missing required file/i
    );

    // Stable entry succeeds in stable catalog
    const s1 = packagePlugin({
      repoRoot: REPO_ROOT,
      publishDir: makePublishDir(tmpRoot, "s1"),
      outputDir: distDir,
      semver: "0.1.0",
      notes: "First stable release.",
      sourceCommit: "2222222222222222222222222222222222222222"
    });
    const addedS1 = addCatalogEntry({
      repoRoot: REPO_ROOT,
      catalogPath: stableCatalog,
      channel: "stable",
      zipPath: s1.zipPath,
      sha256Path: s1.sha256Path,
      sourceUrl: `https://example.invalid/downloads/calls-v0.1.0/${s1.zipName}`,
      semver: "0.1.0",
      notes: "First stable release."
    });
    assert.equal(addedS1.entry.version, "0.1.0.10000");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
