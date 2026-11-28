import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCurrentNotes } from "./notes.mjs";
import { loadPluginMetadata, resolveDeterministicTimestamp } from "./package.mjs";
import {
  assertNoUpstreamReferences,
  assertSafeUrl,
  PLUGIN_ASSEMBLY,
  PLUGIN_GUID,
  PRODUCT_NAME,
  TARGET_ABI
} from "./security.mjs";
import { compareFourPartVersions, parseFourPartVersion, parseSemVer } from "./version.mjs";
import { readZipEntries } from "./zip.mjs";

const MD5_RE = /^[a-f0-9]{32}$/;
const SHA256_RE = /^([a-f0-9]{64})\s{2}(.+)$/;
const REQUIRED_ARCHIVE_FILES = [
  PLUGIN_ASSEMBLY,
  "LICENSE",
  "ATTRIBUTION.md",
  "THIRD_PARTY_NOTICES.md",
  "SOURCE.json",
  "meta.json"
];

export function buildEmptyCatalog(repoRoot) {
  const meta = loadPluginMetadata(repoRoot);
  return [
    {
      guid: meta.guid,
      name: meta.productName || meta.name || PRODUCT_NAME,
      overview: meta.overview,
      description: meta.description,
      owner: meta.owner,
      category: meta.category,
      versions: []
    }
  ];
}

export function validateCatalog(catalog, options = {}) {
  const { expectedChannel = null, allowLocalHttp = false } = options;
  assertNoUpstreamReferences(catalog, "catalog");

  if (!Array.isArray(catalog) || catalog.length !== 1) {
    throw new Error("Catalog must be a JSON array containing exactly one plugin object.");
  }
  const plugin = catalog[0];
  if (!plugin || typeof plugin !== "object") {
    throw new Error("Catalog plugin entry must be an object.");
  }
  if (plugin.guid !== PLUGIN_GUID) {
    throw new Error(`Catalog guid "${plugin.guid}" must equal "${PLUGIN_GUID}".`);
  }
  if (plugin.name !== PRODUCT_NAME) {
    throw new Error(`Catalog name "${plugin.name}" must equal "${PRODUCT_NAME}".`);
  }
  for (const field of ["overview", "description", "owner", "category"]) {
    if (typeof plugin[field] !== "string" || !plugin[field].trim()) {
      throw new Error(`Catalog plugin.${field} must be a non-empty string.`);
    }
  }
  if (plugin.imageUrl !== undefined) {
    assertSafeUrl(plugin.imageUrl, { allowLocalHttp, label: "catalog imageUrl" });
  }
  if (!Array.isArray(plugin.versions)) {
    throw new Error("Catalog plugin.versions must be an array.");
  }

  const seenVersions = new Set();
  const seenUrls = new Set();

  for (let i = 0; i < plugin.versions.length; i += 1) {
    const entry = plugin.versions[i];
    if (!entry || typeof entry !== "object") {
      throw new Error(`Catalog version entry at index ${i} must be an object.`);
    }
    const parsedVersion = parseFourPartVersion(entry.version);
    if (expectedChannel && parsedVersion.channel !== expectedChannel) {
      throw new Error(
        `Catalog entry ${entry.version} belongs to "${parsedVersion.channel}" channel, expected "${expectedChannel}".`
      );
    }
    if (seenVersions.has(parsedVersion.version)) {
      throw new Error(`Duplicate version detected in catalog: ${parsedVersion.version}`);
    }
    seenVersions.add(parsedVersion.version);

    if (entry.targetAbi !== TARGET_ABI) {
      throw new Error(`Catalog entry ${entry.version} targetAbi "${entry.targetAbi}" must equal "${TARGET_ABI}".`);
    }
    if (typeof entry.checksum !== "string" || !MD5_RE.test(entry.checksum)) {
      throw new Error(`Catalog entry ${entry.version} checksum must be 32 lowercase MD5 hex chars.`);
    }
    if (typeof entry.changelog !== "string" || !entry.changelog.trim()) {
      throw new Error(`Catalog entry ${entry.version} changelog must be non-empty.`);
    }
    if (typeof entry.timestamp !== "string" || !Number.isFinite(Date.parse(entry.timestamp))) {
      throw new Error(`Catalog entry ${entry.version} has invalid ISO timestamp "${entry.timestamp}".`);
    }

    const safeUrl = assertSafeUrl(entry.sourceUrl, {
      allowLocalHttp,
      label: `sourceUrl for ${entry.version}`
    });
    if (seenUrls.has(safeUrl)) {
      throw new Error(`Duplicate sourceUrl detected in catalog: ${safeUrl}`);
    }
    seenUrls.add(safeUrl);
  }

  return catalog;
}

export function verifyPackagedArtifact({ zipPath, sha256Path, expectedSemver }) {
  const resolvedZip = path.resolve(zipPath);
  const resolvedSha256 = path.resolve(sha256Path || `${resolvedZip}.sha256`);
  if (!fs.existsSync(resolvedZip)) {
    throw new Error(`Packaged ZIP does not exist: ${resolvedZip}`);
  }
  if (!fs.existsSync(resolvedSha256)) {
    throw new Error(`SHA-256 sidecar file is missing: ${resolvedSha256}`);
  }

  const zipBuffer = fs.readFileSync(resolvedZip);
  const actualMd5 = crypto.createHash("md5").update(zipBuffer).digest("hex");
  const actualSha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");

  const sidecarRaw = fs.readFileSync(resolvedSha256, "utf8").trim();
  const shaMatch = SHA256_RE.exec(sidecarRaw);
  if (!shaMatch) {
    throw new Error(`Malformed SHA-256 sidecar format in ${resolvedSha256}.`);
  }
  if (shaMatch[1] !== actualSha256) {
    throw new Error(`SHA-256 sidecar mismatch for ${path.basename(resolvedZip)}.`);
  }
  if (shaMatch[2] !== path.basename(resolvedZip)) {
    throw new Error(`SHA-256 sidecar filename "${shaMatch[2]}" does not match "${path.basename(resolvedZip)}".`);
  }

  const entries = readZipEntries(zipBuffer);
  const entryMap = new Map(entries.map((e) => [e.name, e]));

  for (const requiredFile of REQUIRED_ARCHIVE_FILES) {
    if (!entryMap.has(requiredFile)) {
      throw new Error(`Packaged ZIP is missing required file "${requiredFile}".`);
    }
  }
  if (!entries.some((e) => e.name.startsWith("licenses/") && e.size > 0)) {
    throw new Error('Packaged ZIP is missing non-empty license entries under "licenses/".');
  }

  const sourceJson = JSON.parse(entryMap.get("SOURCE.json").data.toString("utf8"));
  const metaJson = JSON.parse(entryMap.get("meta.json").data.toString("utf8"));
  assertNoUpstreamReferences(sourceJson, "ZIP SOURCE.json");
  assertNoUpstreamReferences(metaJson, "ZIP meta.json");

  if (sourceJson.guid !== PLUGIN_GUID || metaJson.guid !== PLUGIN_GUID) {
    throw new Error("Packaged ZIP GUID does not match JellyChat Calls.");
  }
  if (typeof sourceJson.sourceCommit !== "string" || !sourceJson.sourceCommit.trim()) {
    throw new Error("Packaged ZIP SOURCE.json must record exact revision sourceCommit.");
  }

  const parsedVersion = parseSemVer(expectedSemver || sourceJson.semver);
  if (sourceJson.semver !== parsedVersion.semver || sourceJson.jellyfinVersion !== parsedVersion.jellyfinVersion) {
    throw new Error("Packaged ZIP SOURCE.json version does not match expected SemVer/Jellyfin version.");
  }
  if (metaJson.version !== parsedVersion.jellyfinVersion) {
    throw new Error("Packaged ZIP meta.json version does not match 4-part Jellyfin version.");
  }

  return {
    zipPath: resolvedZip,
    zipName: path.basename(resolvedZip),
    md5: actualMd5,
    sha256: actualSha256,
    parsedVersion,
    sourceJson,
    metaJson
  };
}

export function addCatalogEntry(options) {
  const {
    repoRoot,
    catalogPath,
    channel,
    zipPath,
    sha256Path,
    sourceUrl,
    semver,
    notes,
    notesFile,
    changelogPath,
    timestamp,
    allowLocalHttp = false,
    allowOutOfOrder = false
  } = options;

  if (channel !== "stable" && channel !== "preview") {
    throw new Error(`--channel must be "stable" or "preview" (got "${channel}").`);
  }

  const resolvedCatalogPath = path.resolve(catalogPath);
  const verified = verifyPackagedArtifact({ zipPath, sha256Path, expectedSemver: semver });
  const { parsedVersion, md5, sha256, zipName } = verified;

  if (parsedVersion.channel !== channel) {
    throw new Error(
      `Channel mismatch: SemVer "${parsedVersion.semver}" belongs to "${parsedVersion.channel}", cannot publish into "${channel}" catalog.`
    );
  }

  const safeSourceUrl = assertSafeUrl(sourceUrl, {
    allowLocalHttp,
    expectedFilename: zipName,
    label: "sourceUrl"
  });

  const resolvedNotes = resolveCurrentNotes({
    notes,
    notesFile,
    changelogPath: changelogPath || path.join(path.resolve(repoRoot), "packaging", "CHANGELOG.md"),
    semver: parsedVersion.semver
  });
  const resolvedTimestamp = resolveDeterministicTimestamp(timestamp || verified.metaJson.timestamp);

  let catalog;
  if (fs.existsSync(resolvedCatalogPath)) {
    catalog = JSON.parse(fs.readFileSync(resolvedCatalogPath, "utf8"));
  } else {
    catalog = buildEmptyCatalog(path.resolve(repoRoot));
  }

  validateCatalog(catalog, { expectedChannel: channel, allowLocalHttp });

  const plugin = catalog[0];
  const duplicate = plugin.versions.find((v) => v.version === parsedVersion.jellyfinVersion);
  if (duplicate) {
    throw new Error(`Refusing duplicate version ${parsedVersion.jellyfinVersion} in ${resolvedCatalogPath}.`);
  }

  if (!allowOutOfOrder && plugin.versions.length > 0) {
    const highestExisting = plugin.versions.reduce((max, item) =>
      compareFourPartVersions(item.version, max) > 0 ? item.version : max,
    plugin.versions[0].version);
    if (compareFourPartVersions(parsedVersion.jellyfinVersion, highestExisting) <= 0) {
      throw new Error(
        `Version ${parsedVersion.jellyfinVersion} is not strictly greater than existing catalog version ${highestExisting}.`
      );
    }
  }

  const meta = loadPluginMetadata(path.resolve(repoRoot));
  plugin.overview = meta.overview;
  plugin.description = meta.description;
  plugin.owner = meta.owner;
  plugin.category = meta.category;

  const newEntry = {
    version: parsedVersion.jellyfinVersion,
    changelog: resolvedNotes,
    targetAbi: TARGET_ABI,
    sourceUrl: safeSourceUrl,
    checksum: md5,
    timestamp: resolvedTimestamp
  };

  plugin.versions.unshift(newEntry);
  plugin.versions.sort((a, b) => compareFourPartVersions(b.version, a.version));
  validateCatalog(catalog, { expectedChannel: channel, allowLocalHttp });

  fs.mkdirSync(path.dirname(resolvedCatalogPath), { recursive: true });
  fs.writeFileSync(resolvedCatalogPath, JSON.stringify(catalog, null, 2) + "\n", "utf8");

  return {
    catalogPath: resolvedCatalogPath,
    channel,
    entry: newEntry,
    sha256
  };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const repoRoot = path.resolve(flags["repo-root"] || defaultRoot);

  if (command === "init") {
    const catalog = buildEmptyCatalog(repoRoot);
    const outPath = path.resolve(flags.catalog);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(catalog, null, 2) + "\n", "utf8");
    process.stdout.write(JSON.stringify({ initialized: outPath }, null, 2) + "\n");
  } else if (command === "validate") {
    const catalogPath = path.resolve(flags.catalog);
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    validateCatalog(catalog, {
      expectedChannel: flags.channel || null,
      allowLocalHttp: Boolean(flags["allow-local-http"])
    });
    process.stdout.write(JSON.stringify({ valid: catalogPath, versions: catalog[0].versions.length }, null, 2) + "\n");
  } else if (command === "add") {
    const result = addCatalogEntry({
      repoRoot,
      catalogPath: flags.catalog,
      channel: flags.channel,
      zipPath: flags.zip,
      sha256Path: flags.sha256,
      sourceUrl: flags["source-url"],
      semver: flags.semver,
      notes: flags.notes,
      notesFile: flags["notes-file"],
      changelogPath: flags.changelog,
      timestamp: flags.timestamp,
      allowLocalHttp: Boolean(flags["allow-local-http"]),
      allowOutOfOrder: Boolean(flags["allow-out-of-order"])
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    throw new Error(`Unknown command "${command}". Expected init, validate, or add.`);
  }
}
