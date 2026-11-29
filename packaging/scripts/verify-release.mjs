import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyPackagedArtifact } from "./catalog.mjs";
import { parseSemVer } from "./version.mjs";

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function verifyRelease(directory, semver, commit, expectedZipDigest, { zipOnly = false, expectedSourceDigest } = {}) {
  assert.match(commit, /^[a-f0-9]{40}$/);
  const version = parseSemVer(semver);
  const baseName = `Jellyfin.Plugin.JellyChatCalls_${version.semver}`;
  const zipName = `${baseName}.zip`;
  const sourceName = `jellychat-calls-${version.semver}-source.tar.gz`;
  const artifact = verifyPackagedArtifact({ zipPath: path.join(directory, zipName), expectedSemver: version.semver });
  assert.equal(artifact.sourceJson.sourceCommit, commit, "ZIP provenance does not match the build commit");
  if (expectedZipDigest !== undefined) {
    assert.equal(artifact.sha256, expectedZipDigest, "ZIP digest does not match the build job");
  }

  const read = (name) => fs.readFileSync(path.join(directory, name));
  assert.equal(read(`${zipName}.md5`).toString().trim(), `${artifact.md5}  ${zipName}`);
  const sourceMap = JSON.parse(read(`${baseName}.source-map.json`));
  assert.equal(sourceMap.sourceCommit, commit, "Source map does not match the build commit");
  assert.equal(sourceMap.artifact.filename, zipName);
  assert.equal(sourceMap.artifact.sha256, artifact.sha256);
  assert.equal(sourceMap.artifact.md5, artifact.md5);

  const files = [zipName, `${zipName}.sha256`, `${zipName}.md5`, `${baseName}.source-map.json`];
  if (!zipOnly) {
    const sourceDigest = sha256(read(sourceName));
    assert.equal(read(`${sourceName}.sha256`).toString().trim(), `${sourceDigest}  ${sourceName}`);
    if (expectedSourceDigest !== undefined) {
      assert.equal(sourceDigest, expectedSourceDigest, "Source archive digest does not match the build job");
    }
    files.push(sourceName, `${sourceName}.sha256`);
  }

  return {
    ...version,
    commit,
    files: files.map(name => ({ name, path: path.join(directory, name), digest: `sha256:${sha256(read(name))}` }))
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, semver, commit, digest, expectedSourceDigest] = process.argv.slice(2);
  const zipOnly = digest === "--zip-only";
  if (!zipOnly) {
    assert.match(digest ?? "", /^[a-f0-9]{64}$/, "A valid ZIP SHA-256 from the build job is required");
    assert.match(expectedSourceDigest ?? "", /^[a-f0-9]{64}$/, "A valid source archive SHA-256 from the build job is required");
  }
  verifyRelease(directory, semver, commit, zipOnly ? undefined : digest, { zipOnly, expectedSourceDigest });
}
