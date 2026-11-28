import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertNoUpstreamReferences,
  PLUGIN_ASSEMBLY,
  PLUGIN_GUID,
  PRODUCT_NAME,
  PRODUCT_SLUG,
  TAG_PREFIX,
  TARGET_ABI,
  TARGET_FRAMEWORK
} from "./security.mjs";

const MAX_VERSION_PART = 65535;
const STABLE_REVISION = 10000;
const PRERELEASE_OFFSETS = new Map([
  ["alpha", 1000],
  ["beta", 2000],
  ["pre", 3000],
  ["preview", 3000],
  ["rc", 4000]
]);

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;
const FOUR_PART_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parsePart(raw, label) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > MAX_VERSION_PART) {
    throw new Error(`${label} must be an integer between 0 and ${MAX_VERSION_PART} (got ${raw}).`);
  }
  return value;
}

export function parseSemVer(semver) {
  if (typeof semver !== "string") {
    throw new Error("SemVer must be a string.");
  }
  const trimmed = semver.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid SemVer "${semver}". Expected MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-<stage>.<num>.`);
  }

  const major = parsePart(match[1], "major");
  const minor = parsePart(match[2], "minor");
  const patch = parsePart(match[3], "patch");
  const prerelease = match[4] ?? null;

  let revision = STABLE_REVISION;
  let channel = "stable";

  if (prerelease !== null) {
    channel = "preview";
    const segments = prerelease.split(".");
    if (segments.length === 1 && /^\d+$/.test(segments[0])) {
      const n = parsePart(segments[0], "prerelease number");
      if (n < 1 || n > 999) {
        throw new Error(`Numeric prerelease "${prerelease}" must be in 1..999.`);
      }
      revision = n;
    } else if (segments.length === 1 && PRERELEASE_OFFSETS.has(segments[0].toLowerCase())) {
      revision = PRERELEASE_OFFSETS.get(segments[0].toLowerCase()) + 1;
    } else if (segments.length === 2 && PRERELEASE_OFFSETS.has(segments[0].toLowerCase()) && /^\d+$/.test(segments[1])) {
      const stage = segments[0].toLowerCase();
      const n = parsePart(segments[1], "prerelease ordinal");
      if (n < 1 || n > 999) {
        throw new Error(`Prerelease ordinal in "${prerelease}" must be in 1..999.`);
      }
      revision = PRERELEASE_OFFSETS.get(stage) + n;
    } else {
      throw new Error(
        `Unsupported prerelease identifier "${prerelease}". Use <1..999>, alpha.<n>, beta.<n>, pre.<n>, preview.<n>, or rc.<n>.`
      );
    }
  }

  const jellyfinVersion = `${major}.${minor}.${patch}.${revision}`;
  return {
    semver: trimmed,
    major,
    minor,
    patch,
    prerelease,
    revision,
    channel,
    tag: `${TAG_PREFIX}${trimmed}`,
    jellyfinVersion
  };
}

export function toJellyfinVersion(semver) {
  return parseSemVer(semver).jellyfinVersion;
}

export function channelOfSemVer(semver) {
  return parseSemVer(semver).channel;
}

export function tagOfSemVer(semver) {
  return parseSemVer(semver).tag;
}

// General 4-part numeric version parser (for Jellyfin targetAbi such as 12.0.0.0 where revision 0 is valid).
export function parseNumericFourPartVersion(version) {
  if (typeof version !== "string") {
    throw new Error("Four-part version must be a string.");
  }
  const match = FOUR_PART_RE.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid 4-part numeric version "${version}".`);
  }
  const parts = [
    parsePart(match[1], "major"),
    parsePart(match[2], "minor"),
    parsePart(match[3], "patch"),
    parsePart(match[4], "revision")
  ];
  return {
    version: parts.join("."),
    parts
  };
}

export function compareNumericFourPartVersions(a, b) {
  const pa = parseNumericFourPartVersion(a).parts;
  const pb = parseNumericFourPartVersion(b).parts;
  for (let i = 0; i < 4; i += 1) {
    if (pa[i] !== pb[i]) {
      return pa[i] - pb[i];
    }
  }
  return 0;
}

// Plugin release 4-part version parser enforcing distinct preview (1..9999) and stable (10000) revision slots.
export function parseFourPartVersion(version) {
  const { version: normalized, parts } = parseNumericFourPartVersion(version);
  const rev = parts[3];
  const isStable = rev === STABLE_REVISION;
  const isPreview = rev >= 1 && rev < STABLE_REVISION;
  if (!isStable && !isPreview) {
    throw new Error(`Revision ${rev} in "${version}" is outside valid preview (1..9999) and stable (${STABLE_REVISION}) slots.`);
  }
  return {
    version: normalized,
    parts,
    channel: isStable ? "stable" : "preview"
  };
}

export function compareFourPartVersions(a, b) {
  const pa = parseFourPartVersion(a).parts;
  const pb = parseFourPartVersion(b).parts;
  for (let i = 0; i < 4; i += 1) {
    if (pa[i] !== pb[i]) {
      return pa[i] - pb[i];
    }
  }
  return 0;
}

export function buildVersionPropsXml(parsed) {
  return `<Project>
    <PropertyGroup>
        <JellyChatCallsSemVer>${parsed.semver}</JellyChatCallsSemVer>
        <Version>${parsed.jellyfinVersion}</Version>
        <AssemblyVersion>${parsed.jellyfinVersion}</AssemblyVersion>
        <FileVersion>${parsed.jellyfinVersion}</FileVersion>
        <JellyfinTargetAbi>${TARGET_ABI}</JellyfinTargetAbi>
        <JellyfinPluginGuid>${PLUGIN_GUID}</JellyfinPluginGuid>
    </PropertyGroup>
</Project>
`;
}

export function buildBuildYaml({ parsed, metadata, changelog }) {
  const safeChangelog = (
    changelog ||
    "Initial JellyChat Calls packaging baseline. Catalog entries are published only from tested release builds."
  )
    .replace(/\r\n/g, " ")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const safeOverview = metadata.overview.replace(/"/g, '\\"');
  const safeDescription = metadata.description.replace(/\s+/g, " ").trim();
  const safeOwner = metadata.owner.replace(/"/g, '\\"');
  const safeCategory = metadata.category.replace(/"/g, '\\"');

  return `---
name: "${PRODUCT_NAME}"
guid: "${PLUGIN_GUID}"
version: "${parsed.jellyfinVersion}"
targetAbi: "${TARGET_ABI}"
framework: "${TARGET_FRAMEWORK}"
overview: "${safeOverview}"
description: >
  ${safeDescription}
category: "${safeCategory}"
owner: "${safeOwner}"
artifacts:
- "${PLUGIN_ASSEMBLY}"
changelog: >
  ${safeChangelog}
`;
}

export function formatMsbuildVersionArgs(semver) {
  const parsed = parseSemVer(semver);
  return [
    `-p:Version=${parsed.jellyfinVersion}`,
    `-p:AssemblyVersion=${parsed.jellyfinVersion}`,
    `-p:FileVersion=${parsed.jellyfinVersion}`
  ];
}

export function syncVersionFiles({ repoRoot, semver, changelog = null }) {
  const resolvedRoot = path.resolve(repoRoot);
  const parsed = parseSemVer(semver);
  const versionJsonPath = path.join(resolvedRoot, "packaging", "version.json");
  const versionPropsPath = path.join(resolvedRoot, "packaging", "version.props");
  const dirBuildPropsPath = path.join(resolvedRoot, "Directory.Build.props");
  const buildYamlPath = path.join(resolvedRoot, "build.yaml");
  const manifestPath = path.join(resolvedRoot, ".release-please-manifest.json");
  const metadataPath = path.join(resolvedRoot, "packaging", "metadata", "plugin.json");

  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  assertNoUpstreamReferences(metadata, "packaging/metadata/plugin.json");

  const versionJson = {
    schemaVersion: 1,
    productName: PRODUCT_NAME,
    slug: PRODUCT_SLUG,
    guid: PLUGIN_GUID,
    assemblyName: PLUGIN_ASSEMBLY,
    targetAbi: TARGET_ABI,
    framework: TARGET_FRAMEWORK,
    tagPrefix: TAG_PREFIX,
    semver: parsed.semver
  };

  const propsXml = buildVersionPropsXml(parsed);
  const buildYaml = buildBuildYaml({ parsed, metadata, changelog });

  fs.mkdirSync(path.dirname(versionJsonPath), { recursive: true });
  fs.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2) + "\n", "utf8");
  fs.writeFileSync(versionPropsPath, propsXml, "utf8");
  fs.writeFileSync(dirBuildPropsPath, propsXml, "utf8");
  fs.writeFileSync(buildYamlPath, buildYaml, "utf8");
  fs.writeFileSync(manifestPath, JSON.stringify({ ".": parsed.semver }, null, 2) + "\n", "utf8");

  return {
    ...parsed,
    msbuildArgs: formatMsbuildVersionArgs(parsed.semver),
    versionJsonPath,
    versionPropsPath,
    dirBuildPropsPath,
    buildYamlPath,
    manifestPath
  };
}

export function readVersionSource(repoRoot) {
  const resolvedRoot = path.resolve(repoRoot);
  const versionJsonPath = path.join(resolvedRoot, "packaging", "version.json");
  const manifestPath = path.join(resolvedRoot, ".release-please-manifest.json");
  const data = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
  const parsed = parseSemVer(data.semver);
  if (data.jellyfinVersion !== undefined && data.jellyfinVersion !== parsed.jellyfinVersion) {
    throw new Error(
      `packaging/version.json mismatch: jellyfinVersion="${data.jellyfinVersion}" != expected "${parsed.jellyfinVersion}" for semver "${parsed.semver}".`
    );
  }
  if (data.channel !== undefined && data.channel !== parsed.channel) {
    throw new Error(
      `packaging/version.json mismatch: channel="${data.channel}" != expected "${parsed.channel}" for semver "${parsed.semver}".`
    );
  }
  if (
    data.productName !== PRODUCT_NAME ||
    data.slug !== PRODUCT_SLUG ||
    data.guid !== PLUGIN_GUID ||
    data.assemblyName !== PLUGIN_ASSEMBLY ||
    data.targetAbi !== TARGET_ABI ||
    data.framework !== TARGET_FRAMEWORK ||
    data.tagPrefix !== TAG_PREFIX
  ) {
    throw new Error("packaging/version.json product identity does not match expected JellyChat Calls constants.");
  }
  if (fs.existsSync(manifestPath)) {
    const rpManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (rpManifest["."] !== parsed.semver) {
      throw new Error(
        `.release-please-manifest.json "." (${rpManifest["."]}) != packaging/version.json semver (${parsed.semver}).`
      );
    }
  }
  return { ...data, ...parsed };
}

function extractXmlTag(xml, tagName, fileLabel) {
  const match = new RegExp(`<${tagName}>([^<]+)</${tagName}>`).exec(xml);
  if (!match) {
    throw new Error(`${fileLabel} is missing <${tagName}>.`);
  }
  return match[1].trim();
}

export function verifyVersionSync(repoRoot, options = {}) {
  const { allowReleaseDelta = false } = options;
  const resolvedRoot = path.resolve(repoRoot);
  const source = readVersionSource(resolvedRoot);

  const manifestPath = path.join(resolvedRoot, ".release-please-manifest.json");
  const rpManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (rpManifest["."] !== source.semver) {
    throw new Error(`.release-please-manifest.json "." (${rpManifest["."]}) != packaging/version.json semver (${source.semver}).`);
  }

  let derivedSemver = null;
  let derivedParsed = null;

  for (const relProps of ["packaging/version.props", "Directory.Build.props"]) {
    const propsXml = fs.readFileSync(path.join(resolvedRoot, relProps), "utf8");
    assertNoUpstreamReferences(propsXml, relProps);
    const semverTag = extractXmlTag(propsXml, "JellyChatCallsSemVer", relProps);
    const parsedProps = parseSemVer(semverTag);
    if (derivedSemver === null) {
      derivedSemver = parsedProps.semver;
      derivedParsed = parsedProps;
    } else if (parsedProps.semver !== derivedSemver) {
      throw new Error(`${relProps} <JellyChatCallsSemVer> (${parsedProps.semver}) != ${derivedSemver}.`);
    }

    for (const tag of ["Version", "AssemblyVersion", "FileVersion"]) {
      const actual = extractXmlTag(propsXml, tag, relProps);
      if (actual !== parsedProps.jellyfinVersion) {
        throw new Error(`${relProps} <${tag}> (${actual}) != ${parsedProps.jellyfinVersion}.`);
      }
    }
    const guid = extractXmlTag(propsXml, "JellyfinPluginGuid", relProps);
    const abi = extractXmlTag(propsXml, "JellyfinTargetAbi", relProps);
    if (guid !== PLUGIN_GUID || abi !== TARGET_ABI) {
      throw new Error(`${relProps} GUID/TargetAbi mismatch.`);
    }
  }

  const buildYamlRaw = fs.readFileSync(path.join(resolvedRoot, "build.yaml"), "utf8");
  assertNoUpstreamReferences(buildYamlRaw, "build.yaml");
  const yamlNameMatch = /^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(buildYamlRaw);
  const yamlVersionMatch = /^version:\s*["']?([^"'\s]+)["']?\s*$/m.exec(buildYamlRaw);
  const yamlGuidMatch = /^guid:\s*["']?([^"'\s]+)["']?\s*$/m.exec(buildYamlRaw);
  const yamlAbiMatch = /^targetAbi:\s*["']?([^"'\s]+)["']?\s*$/m.exec(buildYamlRaw);
  const yamlFrameworkMatch = /^framework:\s*["']?([^"'\s]+)["']?\s*$/m.exec(buildYamlRaw);
  const artifactsBlockMatch = /^artifacts:\s*\n((?:[ \t]*-\s*[^\n]*(?:\n|$))+)/m.exec(buildYamlRaw);
  const artifactItems = artifactsBlockMatch
    ? [...artifactsBlockMatch[1].matchAll(/^[ \t]*-\s*["']?([^"'\s]+)["']?\s*$/gm)].map((m) => m[1])
    : [];

  if (!yamlNameMatch || yamlNameMatch[1] !== PRODUCT_NAME) {
    throw new Error(`build.yaml name (${yamlNameMatch?.[1]}) != ${PRODUCT_NAME}.`);
  }
  if (!yamlVersionMatch || yamlVersionMatch[1] !== derivedParsed.jellyfinVersion) {
    throw new Error(`build.yaml version (${yamlVersionMatch?.[1]}) != ${derivedParsed.jellyfinVersion}.`);
  }
  if (!yamlGuidMatch || yamlGuidMatch[1] !== PLUGIN_GUID) {
    throw new Error(`build.yaml guid (${yamlGuidMatch?.[1]}) != ${PLUGIN_GUID}.`);
  }
  if (!yamlAbiMatch || yamlAbiMatch[1] !== TARGET_ABI) {
    throw new Error(`build.yaml targetAbi (${yamlAbiMatch?.[1]}) != ${TARGET_ABI}.`);
  }
  if (!yamlFrameworkMatch || yamlFrameworkMatch[1] !== TARGET_FRAMEWORK) {
    throw new Error(`build.yaml framework (${yamlFrameworkMatch?.[1]}) != ${TARGET_FRAMEWORK}.`);
  }
  if (artifactItems.length !== 1 || artifactItems[0] !== PLUGIN_ASSEMBLY) {
    throw new Error(`build.yaml artifact (${artifactItems.join(", ") || "none"}) != ${PLUGIN_ASSEMBLY}.`);
  }

  const exactMatch =
    derivedParsed.semver === source.semver &&
    derivedParsed.jellyfinVersion === source.jellyfinVersion;

  if (!exactMatch) {
    if (!allowReleaseDelta) {
      throw new Error(
        `Derived .NET version props (${derivedParsed.semver} / ${derivedParsed.jellyfinVersion}) do not match canonical SemVer (${source.semver} / ${source.jellyfinVersion}).`
      );
    }
    if (compareFourPartVersions(source.jellyfinVersion, derivedParsed.jellyfinVersion) <= 0) {
      throw new Error(
        `Invalid release version delta: canonical SemVer ${source.semver} (${source.jellyfinVersion}) must be strictly greater than derived props ${derivedParsed.semver} (${derivedParsed.jellyfinVersion}).`
      );
    }
  }

  return {
    ...source,
    releaseDelta: !exactMatch,
    derivedSemver: derivedParsed.semver,
    derivedJellyfinVersion: derivedParsed.jellyfinVersion
  };
}

function parseCliArgs(argv) {
  const [command = "show", ...rest] = argv;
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
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const targetRoot = flags["repo-root"] ? path.resolve(flags["repo-root"]) : repoRoot;

  if (command === "show") {
    const info = readVersionSource(targetRoot);
    if (typeof flags.field === "string") {
      if (!(flags.field in info)) {
        throw new Error(`Unknown version field "${flags.field}".`);
      }
      process.stdout.write(`${info[flags.field]}\n`);
    } else {
      process.stdout.write(JSON.stringify(info, null, 2) + "\n");
    }
  } else if (command === "compute") {
    if (typeof flags.semver !== "string") {
      throw new Error("compute requires --semver <version>");
    }
    const parsed = parseSemVer(flags.semver);
    process.stdout.write(JSON.stringify({ ...parsed, msbuildArgs: formatMsbuildVersionArgs(parsed.semver) }, null, 2) + "\n");
  } else if (command === "msbuild-args") {
    const semver = typeof flags.semver === "string" ? flags.semver : readVersionSource(targetRoot).semver;
    process.stdout.write(formatMsbuildVersionArgs(semver).join(" ") + "\n");
  } else if (command === "sync") {
    if (typeof flags.semver !== "string") {
      throw new Error("sync requires --semver <version>");
    }
    const result = syncVersionFiles({
      repoRoot: targetRoot,
      semver: flags.semver,
      changelog: typeof flags.changelog === "string" ? flags.changelog : null
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else if (command === "verify") {
    const verified = verifyVersionSync(targetRoot, {
      allowReleaseDelta: Boolean(flags["allow-release-delta"])
    });
    process.stdout.write(
      JSON.stringify(
        {
          synchronized: !verified.releaseDelta,
          releaseDelta: verified.releaseDelta,
          semver: verified.semver,
          jellyfinVersion: verified.jellyfinVersion,
          derivedSemver: verified.derivedSemver,
          derivedJellyfinVersion: verified.derivedJellyfinVersion
        },
        null,
        2
      ) + "\n"
    );
  } else {
    throw new Error(`Unknown command "${command}". Expected show, compute, msbuild-args, sync, or verify.`);
  }
}
