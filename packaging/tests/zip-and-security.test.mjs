import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packagePlugin } from "../scripts/package.mjs";
import { assertNoUpstreamReferences, assertSafeArchivePath, assertSafeUrl, PLUGIN_ASSEMBLY } from "../scripts/security.mjs";
import { createDeterministicZip, extractZipSafely, readZipEntries } from "../scripts/zip.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function makeFakePeDll(label = "calls-dll") {
  return Buffer.concat([Buffer.from("MZ\x90\x00", "latin1"), Buffer.from(label, "utf8")]);
}

function buildRawZipWithUnsafeEntry(entryName, dataBuf) {
  const nameBytes = Buffer.from(entryName, "utf8");
  const local = Buffer.alloc(30 + nameBytes.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt32LE(0, 14);
  local.writeUInt32LE(dataBuf.length, 18);
  local.writeUInt32LE(dataBuf.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(local, 30);

  const cd = Buffer.alloc(46 + nameBytes.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE((3 << 8) | 20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0x0800, 8);
  cd.writeUInt16LE(0, 10);
  cd.writeUInt32LE(0, 16);
  cd.writeUInt32LE(dataBuf.length, 20);
  cd.writeUInt32LE(dataBuf.length, 24);
  cd.writeUInt16LE(nameBytes.length, 28);
  cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  cd.writeUInt32LE(0, 42);
  nameBytes.copy(cd, 46);

  const cdOffset = local.length + dataBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([local, dataBuf, cd, eocd]);
}

test("packagePlugin produces bit-for-bit reproducible ZIPs with root notices, licenses/, source revision, and digests", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jc-pack-repro-"));
  try {
    const publishDir = path.join(tmpRoot, "publish");
    const out1 = path.join(tmpRoot, "out1");
    const out2 = path.join(tmpRoot, "out2");
    fs.mkdirSync(path.join(publishDir, "Web"), { recursive: true });
    fs.writeFileSync(path.join(publishDir, PLUGIN_ASSEMBLY), makeFakePeDll("v0.1.0-preview.1"));
    fs.writeFileSync(path.join(publishDir, "Web", "calls.js"), "console.log('calls');\n");

    const commonArgs = {
      repoRoot: REPO_ROOT,
      publishDir,
      semver: "0.1.0-preview.1",
      notes: "Initial preview build for JellyChat Calls.",
      timestamp: "2026-11-28T12:00:00Z",
      sourceCommit: "e3c57b3000000000000000000000000000000000",
      repoUrl: "https://github.com/example-org/jellychat-calls",
      requirePeDll: true
    };

    for (const outputDir of [publishDir, path.join(publishDir, "dist")]) {
      assert.throws(() => packagePlugin({ ...commonArgs, outputDir }), /outside the published input directory/);
    }

    const res1 = packagePlugin({ ...commonArgs, outputDir: out1 });
    const res2 = packagePlugin({ ...commonArgs, outputDir: out2 });

    const bytes1 = fs.readFileSync(res1.zipPath);
    const bytes2 = fs.readFileSync(res2.zipPath);
    assert.equal(Buffer.compare(bytes1, bytes2), 0, "Repeated builds must produce byte-identical ZIPs");
    assert.equal(res1.md5, res2.md5);
    assert.equal(res1.sha256, res2.sha256);

    const actualMd5 = crypto.createHash("md5").update(bytes1).digest("hex");
    const actualSha256 = crypto.createHash("sha256").update(bytes1).digest("hex");
    assert.equal(res1.md5, actualMd5);
    assert.equal(res1.sha256, actualSha256);
    assert.equal(fs.readFileSync(res1.sha256Path, "utf8"), `${actualSha256}  ${res1.zipName}\n`);
    assert.equal(fs.readFileSync(res1.md5Path, "utf8"), `${actualMd5}  ${res1.zipName}\n`);

    const expectedMitNotices = [
      "licenses/MIT-AbhayVAshokan-2026.txt",
      "licenses/MIT-react-19.2.7.txt",
      "licenses/MIT-react-dom-19.2.7.txt",
      "licenses/MIT-scheduler-0.27.0.txt"
    ];

    const entries = new Map(readZipEntries(bytes1).map((e) => [e.name, e.data]));
    assert.ok(entries.has(PLUGIN_ASSEMBLY));
    assert.ok(entries.has("LICENSE"));
    assert.ok(entries.has("ATTRIBUTION.md"));
    assert.ok(entries.has("THIRD_PARTY_NOTICES.md"));
    assert.ok(!entries.has("licenses/GPL-3.0.txt"), "Root LICENSE is the bundled GPL file; avoid duplicate licenses/GPL-3.0.txt");
    for (const noticeRel of expectedMitNotices) {
      assert.ok(entries.has(noticeRel), `Missing bundled notice ${noticeRel}`);
      assert.equal(Buffer.compare(entries.get(noticeRel), fs.readFileSync(path.join(REPO_ROOT, noticeRel))), 0);
    }
    assert.ok(entries.has("SOURCE.json"));
    assert.ok(entries.has("meta.json"));
    assert.ok(entries.has("Web/calls.js"));

    assert.equal(Buffer.compare(entries.get("LICENSE"), fs.readFileSync(path.join(REPO_ROOT, "LICENSE"))), 0);
    assert.match(entries.get("LICENSE").toString("utf8"), /GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
    assert.equal(Buffer.compare(entries.get("ATTRIBUTION.md"), fs.readFileSync(path.join(REPO_ROOT, "ATTRIBUTION.md"))), 0);
    assert.equal(
      Buffer.compare(entries.get("THIRD_PARTY_NOTICES.md"), fs.readFileSync(path.join(REPO_ROOT, "THIRD_PARTY_NOTICES.md"))),
      0
    );

    const sourceJson = JSON.parse(entries.get("SOURCE.json").toString("utf8"));
    assert.equal(sourceJson.sourceCommit, "e3c57b3000000000000000000000000000000000");
    assert.equal(sourceJson.tag, "calls-v0.1.0-preview.1");
    assert.equal(sourceJson.jellyfinVersion, "0.1.0.3001");
    assert.deepEqual(sourceJson.noticeFiles, ["LICENSE", "ATTRIBUTION.md", "THIRD_PARTY_NOTICES.md", ...expectedMitNotices]);

    const sourceMap = JSON.parse(fs.readFileSync(res1.sourceMapPath, "utf8"));
    assert.equal(sourceMap.artifact.md5, actualMd5);
    assert.equal(sourceMap.artifact.sha256, actualSha256);
    assert.equal(sourceMap.sourceCommit, "e3c57b3000000000000000000000000000000000");
    assert.ok(sourceMap.legalDigestsSha256.LICENSE);
    assert.ok(sourceMap.legalDigestsSha256["ATTRIBUTION.md"]);
    assert.ok(sourceMap.legalDigestsSha256["THIRD_PARTY_NOTICES.md"]);

    const sourceName = `jellychat-calls-${commonArgs.semver}-source.tar.gz`;
    const source = Buffer.from("source archive fixture");
    const sourceSha256 = crypto.createHash("sha256").update(source).digest("hex");
    fs.writeFileSync(path.join(out1, sourceName), source);
    fs.writeFileSync(path.join(out1, `${sourceName}.sha256`), `${sourceSha256}  ${sourceName}\n`);
    const verifier = path.join(REPO_ROOT, "packaging/scripts/verify-release.mjs");
    const verify = (...digests) => spawnSync(process.execPath, [verifier, out1, commonArgs.semver, commonArgs.sourceCommit, ...digests], { encoding: "utf8" });
    assert.equal(verify(actualSha256, sourceSha256).status, 0);
    for (const [digests, error] of [
      [["", sourceSha256], /valid ZIP SHA-256 from the build job is required/],
      [[actualSha256], /valid source archive SHA-256 from the build job is required/],
      [[actualSha256, ""], /valid source archive SHA-256 from the build job is required/],
      [[actualSha256, "bad"], /valid source archive SHA-256 from the build job is required/],
      [[actualSha256, "0".repeat(64)], /Source archive digest does not match the build job/]
    ]) {
      const result = verify(...digests);
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("defends locally against path traversal, Zip Slip, and duplicate or case-colliding entries", () => {
  for (const unsafe of ["../evil.dll", "sub/../../evil.dll", "/etc/passwd", "C:\\evil.dll", "dir\\file.dll", "a\0b"]) {
    assert.throws(() => assertSafeArchivePath(unsafe), `Expected rejection for "${unsafe}"`);
    assert.throws(
      () => createDeterministicZip({ entries: [{ name: unsafe, data: Buffer.from("x") }] }),
      `Expected ZIP writer rejection for "${unsafe}"`
    );
  }

  assert.throws(
    () =>
      createDeterministicZip({
        entries: [
          { name: "License", data: Buffer.from("a") },
          { name: "LICENSE", data: Buffer.from("b") }
        ]
      }),
    /case-colliding/i
  );

  const tmpDest = fs.mkdtempSync(path.join(os.tmpdir(), "jc-zipslip-"));
  try {
    const zipSlipBuf = buildRawZipWithUnsafeEntry("../../escaped.dll", Buffer.from("evil"));
    assert.throws(() => extractZipSafely(zipSlipBuf, tmpDest), /unsafe segment|escapes/i);
    assert.equal(fs.existsSync(path.resolve(tmpDest, "../../escaped.dll")), false);
  } finally {
    fs.rmSync(tmpDest, { recursive: true, force: true });
  }
});

test("enforces safe raw URLs (before normalization) and rejects upstream distribution references", () => {
  assert.throws(() => assertSafeUrl("http://example.com/a.zip"), /https:\/\//i);
  assert.throws(() => assertSafeUrl("file:///tmp/a.zip"), /https:\/\//i);
  assert.throws(() => assertSafeUrl("https://user:pass@example.com/a.zip"), /credentials/i);
  assert.throws(() => assertSafeUrl("https://example.com/releases/../secret/a.zip"), /traversal/i);
  assert.throws(() => assertSafeUrl("https://example.com/releases/%2e%2e/secret/a.zip"), /traversal/i);
  assert.throws(() => assertSafeUrl("https://example.com/releases/./a.zip"), /traversal/i);
  assert.throws(() => assertSafeUrl("https://example.com/a.zip?token=1"), /query/i);

  assert.ok(assertSafeUrl("http://127.0.0.1:8096/catalog/a.zip", { allowLocalHttp: true }));

  for (const upstream of [
    "https://github.com/itsmeares/jellychat/releases/download/v3.0.0/Jellyfin.Plugin.JellyChat_3.0.0.zip",
    "a69744cc-2281-48bf-adef-8e451a16ff71",
    "Jellyfin.Plugin.JellyChat.dll"
  ]) {
    assert.throws(() => assertNoUpstreamReferences(upstream, "test"), /upstream/i);
  }
});
