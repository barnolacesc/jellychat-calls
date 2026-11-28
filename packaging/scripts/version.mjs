import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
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

export function parseFourPartVersion(version) {
  if (typeof version !== "string") {
    throw new Error("Four-part version must be a string.");
  }
  const match = FOUR_PART_RE.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid 4-part Jellyfin version "${version}".`);
  }
  const parts = [
    parsePart(match[1], "major"),
    parsePart(match[2], "minor"),
    parsePart(match[3], "patch"),
    parsePart(match[4], "revision")
  ];
  const rev = parts[3];
  const isStable = rev === STABLE_REVISION;
  const isPreview = rev >= 1 && rev < STABLE_REVISION;
  if (!isStable && !isPreview) {
    throw new Error(`Revision ${rev} in "${version}" is outside valid preview (1..9999) and stable (${STABLE_REVISION}) slots.`);
  }
  return {
    version: parts.join("."),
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

export function syncVersionFiles({ repoRoot, semver }) {
  const parsed = parseSemVer(semver);
  const versionJsonPath = path.join(repoRoot, "packaging", "version.json");
  const versionPropsPath = path.join(repoRoot, "packaging", "version.props");
  const manifestPath = path.join(repoRoot, ".release-please-manifest.json");

  const versionJson = {
    schemaVersion: 1,
    productName: PRODUCT_NAME,
    slug: PRODUCT_SLUG,
    guid: PLUGIN_GUID,
    assemblyName: PLUGIN_ASSEMBLY,
    targetAbi: TARGET_ABI,
    framework: TARGET_FRAMEWORK,
    tagPrefix: TAG_PREFIX,
    semver: parsed.semver,
    jellyfinVersion: parsed.jellyfinVersion,
    channel: parsed.channel
  };

  fs.mkdirSync(path.dirname(versionJsonPath), { recursive: true });
  fs.writeFileSync(versionJsonPath, JSON.stringify(versionJson, null, 2) + "\n", "utf8");
  fs.writeFileSync(versionPropsPath, buildVersionPropsXml(parsed), "utf8");
  fs.writeFileSync(manifestPath, JSON.stringify({ ".": parsed.semver }, null, 2) + "\n", "utf8");

  return {
    ...parsed,
    versionJsonPath,
    versionPropsPath,
    manifestPath
  };
}

export function readVersionSource(repoRoot) {
  const versionJsonPath = path.join(repoRoot, "packaging", "version.json");
  const data = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
  const parsed = parseSemVer(data.semver);
  if (data.jellyfinVersion !== parsed.jellyfinVersion) {
    throw new Error(
      `packaging/version.json mismatch: jellyfinVersion="${data.jellyfinVersion}" != expected "${parsed.jellyfinVersion}" for semver "${parsed.semver}".`
    );
  }
  if (data.channel !== parsed.channel) {
    throw new Error(
      `packaging/version.json mismatch: channel="${data.channel}" != expected "${parsed.channel}" for semver "${parsed.semver}".`
    );
  }
  if (data.guid !== PLUGIN_GUID || data.assemblyName !== PLUGIN_ASSEMBLY || data.targetAbi !== TARGET_ABI) {
    throw new Error("packaging/version.json product identity does not match expected JellyChat Calls constants.");
  }
  return { ...data, ...parsed };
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
  if (command === "show") {
    const info = readVersionSource(flags["repo-root"] ? path.resolve(flags["repo-root"]) : repoRoot);
    process.stdout.write(JSON.stringify(info, null, 2) + "\n");
  } else if (command === "compute") {
    if (typeof flags.semver !== "string") {
      throw new Error("compute requires --semver <version>");
    }
    process.stdout.write(JSON.stringify(parseSemVer(flags.semver), null, 2) + "\n");
  } else if (command === "sync") {
    if (typeof flags.semver !== "string") {
      throw new Error("sync requires --semver <version>");
    }
    const targetRoot = flags["repo-root"] ? path.resolve(flags["repo-root"]) : repoRoot;
    const result = syncVersionFiles({ repoRoot: targetRoot, semver: flags.semver });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    throw new Error(`Unknown command "${command}". Expected show, compute, or sync.`);
  }
}
