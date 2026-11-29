import fs from "node:fs";
import path from "node:path";
import { assertNoUpstreamReferences, TAG_PREFIX } from "./security.mjs";

const PLACEHOLDER_RE = /^(?:todo|tbd|placeholder|wip|none|n\/a)\.?$/i;

export function normalizeNotes(rawText, label = "release notes") {
  if (typeof rawText !== "string") {
    throw new Error(`${label} must be a string.`);
  }
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error(`${label} must not be empty.`);
  }
  if (PLACEHOLDER_RE.test(normalized)) {
    throw new Error(`${label} cannot be a placeholder value ("${normalized}").`);
  }
  assertNoUpstreamReferences(normalized, label);
  return normalized;
}

export function extractNotesFromChangelog(changelogPath, semver) {
  const raw = fs.readFileSync(changelogPath, "utf8").replace(/\r\n/g, "\n");
  const escapedSemver = semver.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headingRe = new RegExp(
    `^##[ \\t]+(?:\\[?${TAG_PREFIX}${escapedSemver}\\]?|\\[?${escapedSemver}\\]?)(?:\\([^\\r\\n)]*\\))?(?:[ \\t]+.*)?$`,
    "m"
  );
  const match = headingRe.exec(raw);
  if (!match) {
    throw new Error(`No changelog section found for ${TAG_PREFIX}${semver} in ${changelogPath}.`);
  }

  const afterHeading = raw.slice(match.index + match[0].length);
  const nextHeading = /^##\s+/m.exec(afterHeading);
  const body = (nextHeading ? afterHeading.slice(0, nextHeading.index) : afterHeading).trim();
  return normalizeNotes(body, `changelog section ${TAG_PREFIX}${semver}`);
}

export function resolveCurrentNotes({ notes, notesFile, changelogPath, semver }) {
  if (typeof notes === "string" && notes.trim()) {
    return normalizeNotes(notes, "--notes");
  }
  if (typeof notesFile === "string" && notesFile.trim()) {
    const content = fs.readFileSync(path.resolve(notesFile), "utf8");
    return normalizeNotes(content, "--notes-file");
  }
  if (typeof changelogPath === "string" && changelogPath.trim()) {
    return extractNotesFromChangelog(path.resolve(changelogPath), semver);
  }
  throw new Error("Current release notes are required (--notes, --notes-file, or --changelog).");
}
