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

function collectFilesRecursively(rootDir, currentDir = rootDir, prefix = "") {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to package symlink: ${fullPath}`);
    }
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(rootDir, fullPath, prefix));
    } else if (entry.isFile()) {
      const relRaw = path.relative(rootDir, fullPath).split(path.sep).join("/");
      const rel = prefix ? `${prefix}/${relRaw}` : relRaw;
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
    repoUrl = null,
    requirePeDll = false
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
  const relativeOutput = path.relative(resolvedPublishDir, resolvedOutputDir);
  if (relativeOutput === "" || (!relativeOutput.startsWith(`..${path.sep}`) && relativeOutput !== ".." && !path.isAbsolute(relativeOutput))) {
    throw new Error("Release output must be outside the published input directory.");
  }

  const licensePath = path.join(resolvedRepoRoot, "LICENSE");
  const attributionPath = path.join(resolvedRepoRoot, "ATTRIBUTION.md");
  const thirdPartyPath = path.join(resolvedRepoRoot, "THIRD_PARTY_NOTICES.md");
  const licensesDir = path.join(resolvedRepoRoot, "licenses");

  for (const [label, filePath] of [
    ["LICENSE", licensePath],
    ["ATTRIBUTION.md", attributionPath],
    ["THIRD_PARTY_NOTICES.md", thirdPartyPath]
  ]) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Required root legal/notice file ${label} not found at ${filePath}.`);
    }
  }
  if (!fs.existsSync(licensesDir) || !fs.statSync(licensesDir).isDirectory()) {
    throw new Error(`Required root licenses/ directory not found at ${licensesDir}.`);
  }
  const licenseDirFiles = collectFilesRecursively(licensesDir, licensesDir, "licenses");
  if (licenseDirFiles.length === 0) {
    throw new Error(`Root licenses/ directory at ${licensesDir} must contain at least one license file.`);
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
  const primaryDllEntry = collected.find((file) => file.rel === PLUGIN_ASSEMBLY);
  if (!primaryDllEntry) {
    throw new Error(`Publish directory ${resolvedPublishDir} is missing required assembly ${PLUGIN_ASSEMBLY}.`);
  }

  const primaryDllBytes = fs.readFileSync(primaryDllEntry.fullPath);
  if (primaryDllBytes.length === 0) {
    throw new Error(`Assembly ${PLUGIN_ASSEMBLY} must not be empty.`);
  }
  if (requirePeDll && (primaryDllBytes.length < 2 || primaryDllBytes[0] !== 0x4d || primaryDllBytes[1] !== 0x5a)) {
    throw new Error(`Assembly ${PLUGIN_ASSEMBLY} is not a valid PE/COFF .NET DLL (missing MZ header).`);
  }

  for (const file of collected) {
    assertNoUpstreamReferences(file.rel, `publish file ${file.rel}`);
  }

  const RESERVED_IN_ZIP = new Set([
    "license",
    "attribution.md",
    "third_party_notices.md",
    "meta.json",
    "source.json"
  ]);
  const entries = [];
  for (const file of collected) {
    const lower = file.rel.toLowerCase();
    if (RESERVED_IN_ZIP.has(lower) || lower.startsWith("licenses/")) {
      continue;
    }
    entries.push({
      name: file.rel,
      data: file.rel === PLUGIN_ASSEMBLY ? primaryDllBytes : fs.readFileSync(file.fullPath)
    });
  }

  const licenseBytes = fs.readFileSync(licensePath);
  const attributionBytes = fs.readFileSync(attributionPath);
  const thirdPartyBytes = fs.readFileSync(thirdPartyPath);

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
    noticeFiles: [
      "LICENSE",
      "ATTRIBUTION.md",
      "THIRD_PARTY_NOTICES.md",
      ...licenseDirFiles.map((f) => f.rel).sort()
    ],
    sourceCommit,
    sourceRepository: repoUrl || null,
    reproducibleTimestamp: timestamp
  };

  entries.push(
    { name: "LICENSE", data: licenseBytes },
    { name: "ATTRIBUTION.md", data: attributionBytes },
    { name: "THIRD_PARTY_NOTICES.md", data: thirdPartyBytes },
    ...licenseDirFiles.map((f) => ({ name: f.rel, data: fs.readFileSync(f.fullPath) })),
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
    legalDigestsSha256: {
      LICENSE: crypto.createHash("sha256").update(licenseBytes).digest("hex"),
      "ATTRIBUTION.md": crypto.createHash("sha256").update(attributionBytes).digest("hex"),
      "THIRD_PARTY_NOTICES.md": crypto.createHash("sha256").update(thirdPartyBytes).digest("hex")
    },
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
    sourceCommit,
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
    repoUrl: flags["repo-url"] || null,
    requirePeDll: Boolean(flags["require-pe-dll"])
  });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
