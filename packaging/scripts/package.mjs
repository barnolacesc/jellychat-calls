import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCurrentNotes } from "./notes.mjs";
import {
  assertNoUpstreamReferences,
  assertSafeArchivePath,
  assertSafeUrl,
  PLUGIN_ASSEMBLY,
  PLUGIN_GUID,
  PRODUCT_NAME,
  PRODUCT_SLUG,
  TARGET_ABI,
  TARGET_FRAMEWORK
} from "./security.mjs";
import { parseSemVer, readVersionSource } from "./version.mjs";
import { createDeterministicZip } from "./zip.mjs";

const DEFAULT_TIMESTAMP = "2026-01-01T00:00:00Z";

function collectFilesRecursively(rootDir, currentDir = rootDir) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to package symlink in publish directory: ${fullPath}`);
    }
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(rootDir, fullPath));
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join("/");
      assertSafeArchivePath(rel);
      files.push({ rel, fullPath });
    }
  }
  return files;
}

export function loadPluginMetadata(repoRoot) {
  const metadataPath = path.join(repoRoot, "packaging", "metadata", "plugin.json");
  const meta = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  assertNoUpstreamReferences(meta, "packaging/metadata/plugin.json");
  if (meta.guid !== PLUGIN_GUID || meta.assemblyName !== PLUGIN_ASSEMBLY || meta.targetAbi !== TARGET_ABI) {
    throw new Error("packaging/metadata/plugin.json identity fields do not match JellyChat Calls constants.");
  }
  return meta;
}

export function resolveDeterministicTimestamp(explicitTimestamp) {
  if (typeof explicitTimestamp === "string" && explicitTimestamp.trim()) {
    const ms = Date.parse(explicitTimestamp);
    if (!Number.isFinite(ms)) {
      throw new Error(`Invalid ISO timestamp: ${explicitTimestamp}`);
    }
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  if (process.env.SOURCE_DATE_EPOCH && /^\d+$/.test(process.env.SOURCE_DATE_EPOCH)) {
    return new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  return DEFAULT_TIMESTAMP;
}

export function packagePlugin(options) {
  const {
    repoRoot,
    publishDir,
    outputDir,
    semver: rawSemver,
    notes,
    notesFile,
    changelogPath,
    timestamp: explicitTimestamp,
    sourceCommit = "local-uncommitted",
    repoUrl = null
  } = options;

  if (!publishDir) {
    throw new Error("--publish-dir is required.");
  }
  if (!outputDir) {
    throw new Error("--output-dir is required.");
  }

  const resolvedRepoRoot = path.resolve(repoRoot);
  const resolvedPublishDir = path.resolve(publishDir);
  const resolvedOutputDir = path.resolve(outputDir);
  const licensePath = path.join(resolvedRepoRoot, "LICENSE");
  if (!fs.existsSync(licensePath)) {
    throw new Error(`Upstream LICENSE file must exist at ${licensePath}.`);
  }

  const semver = rawSemver || readVersionSource(resolvedRepoRoot).semver;
  const parsedVersion = parseSemVer(semver);
  const metadata = loadPluginMetadata(resolvedRepoRoot);
  const resolvedNotes = resolveCurrentNotes({
    notes,
    notesFile,
    changelogPath: changelogPath || path.join(resolvedRepoRoot, "packaging", "CHANGELOG.md"),
    semver: parsedVersion.semver
  });
  const timestamp = resolveDeterministicTimestamp(explicitTimestamp);

  if (repoUrl) {
    assertSafeUrl(repoUrl, { label: "source repository URL" });
  }
  if (typeof sourceCommit !== "string" || !sourceCommit.trim() || /[\s\0]/.test(sourceCommit)) {
    throw new Error("sourceCommit must be a non-empty identifier without whitespace.");
  }

  const collected = collectFilesRecursively(resolvedPublishDir);
  const hasPrimaryAssembly = collected.some((file) => file.rel === PLUGIN_ASSEMBLY);
  if (!hasPrimaryAssembly) {
    throw new Error(`Publish directory ${resolvedPublishDir} is missing required assembly ${PLUGIN_ASSEMBLY}.`);
  }

  for (const file of collected) {
    assertNoUpstreamReferences(file.rel, `publish file ${file.rel}`);
  }

  const RESERVED_IN_ZIP = new Set(["license", "meta.json", "source.json"]);
  const entries = [];
  for (const file of collected) {
    if (RESERVED_IN_ZIP.has(file.rel.toLowerCase())) {
      continue;
    }
    entries.push({
      name: file.rel,
      data: fs.readFileSync(file.fullPath)
    });
  }

  const licenseBytes = fs.readFileSync(licensePath);
  const metaJson = {
    guid: PLUGIN_GUID,
    name: PRODUCT_NAME,
    overview: metadata.overview,
    description: metadata.description,
    owner: metadata.owner,
    category: metadata.category,
    version: parsedVersion.jellyfinVersion,
    targetAbi: TARGET_ABI,
    changelog: resolvedNotes,
    timestamp,
    status: "Active"
  };

  const sourceJson = {
    schemaVersion: 1,
    productName: PRODUCT_NAME,
    slug: PRODUCT_SLUG,
    guid: PLUGIN_GUID,
    assemblyName: PLUGIN_ASSEMBLY,
    targetAbi: TARGET_ABI,
    framework: TARGET_FRAMEWORK,
    semver: parsedVersion.semver,
    jellyfinVersion: parsedVersion.jellyfinVersion,
    channel: parsedVersion.channel,
    tag: parsedVersion.tag,
    license: metadata.license || "GPL-3.0-only",
    licenseFile: "LICENSE",
    sourceCommit,
    sourceRepository: repoUrl || null,
    reproducibleTimestamp: timestamp
  };

  entries.push(
    { name: "LICENSE", data: licenseBytes },
    { name: "meta.json", data: Buffer.from(JSON.stringify(metaJson, null, 2) + "\n", "utf8") },
    { name: "SOURCE.json", data: Buffer.from(JSON.stringify(sourceJson, null, 2) + "\n", "utf8") }
  );

  const zipBuffer = createDeterministicZip({ entries, timestamp });
  const zipName = `Jellyfin.Plugin.JellyChatCalls_${parsedVersion.semver}.zip`;
  const zipPath = path.join(resolvedOutputDir, zipName);
  const sha256Path = `${zipPath}.sha256`;
  const md5Path = `${zipPath}.md5`;
  const sourceMapPath = path.join(resolvedOutputDir, `Jellyfin.Plugin.JellyChatCalls_${parsedVersion.semver}.source-map.json`);

  const md5 = crypto.createHash("md5").update(zipBuffer).digest("hex");
  const sha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
  const licenseSha256 = crypto.createHash("sha256").update(licenseBytes).digest("hex");

  fs.mkdirSync(resolvedOutputDir, { recursive: true });
  fs.writeFileSync(zipPath, zipBuffer);
  fs.writeFileSync(sha256Path, `${sha256}  ${zipName}\n`, "utf8");
  fs.writeFileSync(md5Path, `${md5}  ${zipName}\n`, "utf8");

  const sourceMap = {
    ...sourceJson,
    artifact: {
      filename: zipName,
      sizeBytes: zipBuffer.length,
      md5,
      sha256
    },
    licenseDigestSha256: licenseSha256,
    contents: entries
      .map((entry) => ({
        path: entry.name,
        sizeBytes: entry.data.length,
        sha256: crypto.createHash("sha256").update(entry.data).digest("hex")
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  };
  fs.writeFileSync(sourceMapPath, JSON.stringify(sourceMap, null, 2) + "\n", "utf8");

  return {
    productName: PRODUCT_NAME,
    guid: PLUGIN_GUID,
    semver: parsedVersion.semver,
    jellyfinVersion: parsedVersion.jellyfinVersion,
    channel: parsedVersion.channel,
    tag: parsedVersion.tag,
    timestamp,
    changelog: resolvedNotes,
    zipName,
    zipPath,
    sha256Path,
    md5Path,
    sourceMapPath,
    md5,
    sha256,
    sizeBytes: zipBuffer.length
  };
}

function parseCliArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const flags = parseCliArgs(process.argv.slice(2));
  const result = packagePlugin({
    repoRoot: flags["repo-root"] || defaultRoot,
    publishDir: flags["publish-dir"],
    outputDir: flags["output-dir"],
    semver: flags.semver,
    notes: flags.notes,
    notesFile: flags["notes-file"],
    changelogPath: flags.changelog,
    timestamp: flags.timestamp,
    sourceCommit: flags["source-commit"] || process.env.GITHUB_SHA || "local-uncommitted",
    repoUrl: flags["repo-url"] || null
  });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
