import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractNotesFromChangelog } from "./notes.mjs";
import { verifyRelease } from "./verify-release.mjs";

const repository = "barnolacesc/jellychat-calls";

async function assertTag(github, tag, commit, { create = false } = {}) {
  const ref = `refs/tags/${tag}`;
  const references = await github.api(`git/matching-refs/tags/${tag}`);
  const existing = references.find(entry => entry.ref === ref);
  if (!existing && create) {
    await github.api("git/refs", { ref, sha: commit });
    return assertTag(github, tag, commit);
  }

  let object = existing?.object;
  const seen = new Set();
  while (object?.type === "tag") {
    assert.ok(!seen.has(object.sha) && seen.size < 8, "Invalid or excessively nested tag");
    assert.match(object.sha, /^[a-f0-9]{40}$/);
    seen.add(object.sha);
    object = (await github.api(`git/tags/${object.sha}`)).object;
  }
  assert.equal(object?.type, "commit", `Tag ${tag} is missing or does not resolve to a commit`);
  assert.equal(object.sha, commit, `Tag ${tag} does not match the build commit`);
}

function assertAssets(release, expected) {
  assert.equal(release.assets.length, expected.length, "Unexpected GitHub release assets");
  const assets = new Map(release.assets.map(asset => [asset.name, asset]));
  for (const file of expected) {
    const asset = assets.get(file.name);
    assert.equal(asset?.state, "uploaded", `Asset ${file.name} did not finish uploading`);
    assert.equal(asset.digest, file.digest, `GitHub digest mismatch for ${file.name}`);
  }
}

export async function publishRelease(github, build, notes) {
  const { tag, commit, channel, files } = build;
  const prerelease = channel === "preview";
  const makeLatest = prerelease ? "false" : "legacy";
  const releases = await github.releases();
  assert.ok(!releases.some(release => release.tag_name === tag), `Release ${tag} already exists. Published assets are immutable; remove an incomplete draft manually before retrying.`);

  await assertTag(github, tag, commit, { create: true });
  const draft = await github.api("releases", {
    tag_name: tag,
    target_commitish: commit,
    name: tag,
    body: notes,
    draft: true,
    prerelease,
    make_latest: makeLatest
  });
  assert.equal(draft.tag_name, tag);
  assert.equal(draft.draft, true);
  assert.equal(draft.prerelease, prerelease);
  assert.equal(draft.assets.length, 0);

  await github.upload(tag, files.map(file => file.path));
  const draftPath = `releases/${draft.id}`;
  const uploaded = await github.api(draftPath);
  assert.equal(uploaded.tag_name, tag);
  assert.equal(uploaded.draft, true);
  assertAssets(uploaded, files);
  await assertTag(github, tag, commit);

  const published = await github.api(draftPath, { draft: false, prerelease, make_latest: makeLatest }, "PATCH");
  assert.equal(published.tag_name, tag);
  assert.equal(published.draft, false);
  assert.equal(published.prerelease, prerelease);
  assert.equal(published.immutable, true, "GitHub release must be immutable before advertising it");
  assertAssets(published, files);
  await assertTag(github, tag, commit);
  return published;
}

function githubClient() {
  function gh(args, input) {
    return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
  }
  return {
    api(endpoint, fields, method = "POST") {
      const args = ["api", "-H", "X-GitHub-Api-Version: 2026-03-10", `repos/${repository}/${endpoint}`];
      return JSON.parse(fields ? gh([...args, "--method", method, "--input", "-"], JSON.stringify(fields)) : gh(args));
    },
    releases() {
      return JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repository}/releases?per_page=100`])).flat();
    },
    upload(tag, files) {
      gh(["release", "upload", tag, "--repo", repository, ...files]);
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.env.GITHUB_REPOSITORY.toLowerCase(), repository);
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  const [directory, semver, commit, digest, expectedSourceDigest] = process.argv.slice(2);
  assert.equal(commit, process.env.GITHUB_SHA);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.match(expectedSourceDigest, /^[a-f0-9]{64}$/);
  const build = verifyRelease(directory, semver, commit, digest, { expectedSourceDigest });
  const notes = extractNotesFromChangelog("packaging/CHANGELOG.md", build.semver);
  await publishRelease(githubClient(), build, notes);
}
