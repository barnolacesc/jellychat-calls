import assert from "node:assert/strict";
import { test } from "node:test";
import { publishRelease } from "../scripts/publish-release.mjs";

const commit = "a".repeat(40);
const other = "b".repeat(40);
const files = [{ name: "plugin.zip", path: "out/plugin.zip", digest: `sha256:${"e".repeat(64)}` }];
const build = { commit, tag: "calls-v0.1.0-rc.1", channel: "preview", files };

function fakeGitHub({ ref = null, existing = [], assetError = false, immutable = true, retarget = false } = {}) {
  const calls = [];
  let release;
  const api = {
    calls,
    releases: () => existing,
    api(endpoint, fields, method) {
      calls.push({ endpoint, fields, method });
      if (endpoint.startsWith("git/matching-refs/")) {
        return ref ? [{ ref: `refs/tags/${build.tag}`, object: ref }] : [];
      }
      if (endpoint.startsWith("git/tags/")) return { object: { type: "commit", sha: commit } };
      if (endpoint === "git/refs") {
        ref = { type: "commit", sha: fields.sha };
        return {};
      }
      if (endpoint === "releases") {
        release = { ...fields, id: 31, assets: [] };
        return structuredClone(release);
      }
      if (endpoint === "releases/31") {
        if (method === "PATCH") release = { ...release, ...fields, immutable };
        return structuredClone(release);
      }
      throw new Error(`Unexpected endpoint ${endpoint}`);
    },
    upload(tag, paths) {
      assert.equal(tag, build.tag);
      assert.deepEqual(paths, [files[0].path]);
      release.assets = files.map(({ name, digest }) => ({ name, digest: assetError ? other : digest, state: "uploaded" }));
      if (retarget) ref = { type: "commit", sha: other };
    }
  };
  return api;
}

test("an exact tag and matching uploaded bytes are required before the preview becomes immutable", async () => {
  const github = fakeGitHub();
  const release = await publishRelease(github, build, "Reviewed notes");
  assert.equal(release.immutable, true);
  assert.deepEqual(github.calls.find(call => call.endpoint === "git/refs").fields, { ref: `refs/tags/${build.tag}`, sha: commit });
  assert.deepEqual(github.calls.find(call => call.method === "PATCH").fields, { draft: false, prerelease: true, make_latest: "false" });
});

test("a stable publication may use GitHub's version-aware latest policy and verifies annotated tags", async () => {
  const github = fakeGitHub({ ref: { type: "tag", sha: other } });
  await publishRelease(github, { ...build, channel: "stable" }, "Reviewed notes");
  assert.deepEqual(github.calls.find(call => call.method === "PATCH").fields, { draft: false, prerelease: false, make_latest: "legacy" });
});

test("existing releases, wrong tags, changed tags and altered assets fail before publishing", async () => {
  for (const [options, error] of [
    [{ existing: [{ tag_name: build.tag, draft: false }] }, /already exists/],
    [{ existing: [{ tag_name: build.tag, draft: true }] }, /already exists/],
    [{ ref: { type: "commit", sha: other } }, /does not match/],
    [{ retarget: true }, /does not match/],
    [{ assetError: true }, /digest mismatch/]
  ]) {
    const github = fakeGitHub(options);
    await assert.rejects(publishRelease(github, build, "Reviewed notes"), error);
    assert.ok(!github.calls.some(call => call.method === "PATCH"));
  }
});

test("a mutable published response is rejected before catalog automation", async () => {
  const github = fakeGitHub({ immutable: false });
  await assert.rejects(publishRelease(github, build, "Reviewed notes"), /must be immutable/);
});
