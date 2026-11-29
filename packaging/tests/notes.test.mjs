import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { extractNotesFromChangelog } from "../scripts/notes.mjs";

test("keeps the introductory paragraph after either release heading format", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jellychat-release-notes-"));
  try {
    const changelog = path.join(directory, "CHANGELOG.md");
    const warning = "Experimental software. Production use is not recommended.";
    for (const heading of [
      "## [0.1.0-alpha.1]",
      "## [calls-v0.1.0-alpha.1](https://example.com/release) (2026-01-01)"
    ]) {
      fs.writeFileSync(changelog, `${heading}\n\n${warning}\n\n### Changes\n\n- Example\n\n## [0.0.1]\n\nPrevious release.\n`);
      assert.equal(
        extractNotesFromChangelog(changelog, "0.1.0-alpha.1"),
        `${warning}\n\n### Changes\n\n- Example`
      );
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
