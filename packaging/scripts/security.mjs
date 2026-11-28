import path from "node:path";

export const PRODUCT_NAME = "JellyChat Calls";
export const PRODUCT_SLUG = "jellychat-calls";
export const PLUGIN_GUID = "8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8";
export const PLUGIN_ASSEMBLY = "Jellyfin.Plugin.JellyChatCalls.dll";
export const TARGET_ABI = "12.0.0.0";
export const TARGET_FRAMEWORK = "net10.0";
export const TAG_PREFIX = "calls-v";

const UPSTREAM_FORBIDDEN_PATTERNS = [
  /itsmeares\/jellychat/i,
  /a69744cc-2281-48bf-adef-8e451a16ff71/i,
  /Jellyfin\.Plugin\.JellyChat\.dll/i,
  /Jellyfin\.Plugin\.JellyChat_/i,
  /Jellyfin\.Plugin\.SyncPlayChat_/i
];

export function assertNoUpstreamReferences(value, context = "input") {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const pattern of UPSTREAM_FORBIDDEN_PATTERNS) {
    if (pattern.test(text)) {
      throw new Error(`Forbidden upstream distribution reference detected in ${context} (${pattern}).`);
    }
  }
}

export function assertSafeUrl(rawUrl, options = {}) {
  const { allowLocalHttp = false, expectedFilename = null, label = "URL" } = options;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  if (/[\s\u0000-\u001f\u007f]/.test(rawUrl)) {
    throw new Error(`${label} contains whitespace or control characters.`);
  }

  // Inspect the raw authority/path before `new URL()` collapses dot segments like `/../`.
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(rawUrl);
  if (!schemeMatch) {
    throw new Error(`${label} is not a valid hierarchical URL: ${rawUrl}`);
  }
  const rawPath = schemeMatch[3] || "";
  if (rawPath.includes("\\")) {
    throw new Error(`${label} contains backslash path separators.`);
  }
  const rawSegments = rawPath.split("/");
  for (const seg of rawSegments) {
    if (!seg) continue;
    let decoded;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      throw new Error(`${label} contains malformed percent-encoding.`);
    }
    if (
      seg === "." ||
      seg === ".." ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      throw new Error(`${label} contains path traversal segments.`);
    }
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} is not a valid URL: ${rawUrl}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not embed credentials.`);
  }

  const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]";
  if (parsed.protocol === "https:") {
    // Allowed everywhere.
  } else if (allowLocalHttp && parsed.protocol === "http:" && isLoopback) {
    // Allowed only in explicit local test harness mode.
  } else {
    throw new Error(`${label} must use https:// (got ${parsed.protocol}//${parsed.hostname}).`);
  }

  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must not contain query parameters or fragments.`);
  }

  assertNoUpstreamReferences(rawUrl, label);

  if (expectedFilename) {
    const normalizedSegments = parsed.pathname.split("/").filter(Boolean);
    const baseName = normalizedSegments[normalizedSegments.length - 1] || "";
    if (baseName !== expectedFilename) {
      throw new Error(`${label} filename "${baseName}" does not match expected "${expectedFilename}".`);
    }
  }

  return parsed.toString();
}

export function assertSafeArchivePath(entryPath) {
  if (typeof entryPath !== "string" || !entryPath) {
    throw new Error("Archive entry path must be a non-empty string.");
  }
  if (/[\u0000-\u001f\u007f]/.test(entryPath)) {
    throw new Error(`Archive entry path contains control characters: ${JSON.stringify(entryPath)}`);
  }
  if (entryPath.includes("\\")) {
    throw new Error(`Archive entry path must use POSIX '/' separators: ${entryPath}`);
  }
  if (entryPath.startsWith("/") || /^[A-Za-z]:/.test(entryPath)) {
    throw new Error(`Archive entry path must be relative: ${entryPath}`);
  }
  if (entryPath.endsWith("/")) {
    throw new Error(`Archive entry path must refer to a file, not a directory: ${entryPath}`);
  }

  const segments = entryPath.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Archive entry path contains unsafe segment: ${entryPath}`);
    }
  }

  return entryPath;
}

export function assertSafeFilePath(candidatePath, baseDir, label = "path") {
  if (typeof candidatePath !== "string" || !candidatePath.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  if (candidatePath.includes("\0")) {
    throw new Error(`${label} contains a null byte.`);
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, candidatePath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`${label} escapes base directory (${resolvedBase}): ${candidatePath}`);
  }
  return resolvedTarget;
}
