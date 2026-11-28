import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addCatalogEntry } from "../scripts/catalog.mjs";
import {
  assertDisposableTargetUrl,
  findActivePlugin,
  getPackageGuid,
  getPluginId,
  getPluginStatus,
  getPluginVersion,
  normalizeGuid,
  runCatalogLifecycleHarness
} from "../scripts/jellyfin-disposable-harness.mjs";
import { packagePlugin } from "../scripts/package.mjs";
import { PLUGIN_ASSEMBLY, PLUGIN_GUID, PRODUCT_NAME } from "../scripts/security.mjs";
import { compareNumericFourPartVersions } from "../scripts/version.mjs";
import { extractZipSafely } from "../scripts/zip.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const COMPACT_GUID = normalizeGuid(PLUGIN_GUID);

function createIsolatedJellyfin12_4Server({ dataDir, staticFiles, asyncRestartDelayMs = 80 }) {
  const pluginsDir = path.join(dataDir, "plugins");
  const stagingDir = path.join(dataDir, "staging");
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  let repositories = [];
  const activePlugins = new Map();
  let configuration = { DefaultTheme: "violet" };
  let stagedInstall = null;
  const pendingDeletions = new Set();
  let restarting = false;
  const serverVersion = "12.4.0";

  async function fetchRepositoryCatalog(repoUrl) {
    const res = await fetch(repoUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch repository ${repoUrl}: HTTP ${res.status}`);
    }
    return res.json();
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : null);
      });
      req.on("error", reject);
    });
  }

  function sendJson(res, status, payload) {
    const body = payload === null ? "" : JSON.stringify(payload);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body);
  }

  function applyPendingRestartState() {
    for (const ver of pendingDeletions) {
      const entry = activePlugins.get(ver);
      if (entry) {
        fs.rmSync(entry.dir, { recursive: true, force: true });
        activePlugins.delete(ver);
      }
    }
    pendingDeletions.clear();

    if (stagedInstall) {
      for (const [oldVer, existing] of activePlugins) {
        if (oldVer !== stagedInstall.version) {
          // Simulate an inactive superseded entry remaining until next cleanup or replacement
          existing.meta = { ...existing.meta, Status: "Superceded" };
        }
      }
      const finalDir = path.join(pluginsDir, `${PRODUCT_NAME}_${stagedInstall.version}`);
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(stagedInstall.stageTarget, finalDir);
      activePlugins.set(stagedInstall.version, {
        dir: finalDir,
        meta: { ...stagedInstall.meta, Status: "Active" }
      });
      stagedInstall = null;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");

      if (req.method === "GET" && staticFiles.has(url.pathname)) {
        const filePath = staticFiles.get(url.pathname);
        const bytes = fs.readFileSync(filePath);
        res.writeHead(200, { "Content-Type": filePath.endsWith(".json") ? "application/json" : "application/zip" });
        res.end(bytes);
        return;
      }

      if (restarting) {
        sendJson(res, 503, { error: "Server restarting" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/System/Info/Public") {
        sendJson(res, 200, {
          Version: serverVersion,
          ProductName: "Jellyfin Server (Disposable Harness)",
          StartupWizardCompleted: true
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/System/Info") {
        sendJson(res, 200, {
          Version: serverVersion,
          ProductName: "Jellyfin Server (Disposable Harness)",
          CanSelfRestart: true,
          StartupWizardCompleted: true
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/Repositories") {
        sendJson(res, 200, repositories);
        return;
      }

      if (req.method === "POST" && url.pathname === "/Repositories") {
        const body = await readBody(req);
        repositories = Array.isArray(body) ? body : [];
        sendJson(res, 204, null);
        return;
      }

      if (req.method === "GET" && url.pathname === "/Packages") {
        const merged = [];
        for (const repo of repositories) {
          if (repo.Enabled === false) continue;
          const items = await fetchRepositoryCatalog(repo.Url);
          for (const item of items) {
            // Live Jellyfin 12.4 returns compact 32-hex GUID spelling in /Packages
            merged.push({ ...item, guid: normalizeGuid(item.guid) || item.guid });
          }
        }
        sendJson(res, 200, merged);
        return;
      }

      if (req.method === "POST" && url.pathname.startsWith("/Packages/Installed/")) {
        const name = decodeURIComponent(url.pathname.slice("/Packages/Installed/".length));
        const assemblyGuid = normalizeGuid(url.searchParams.get("assemblyGuid"));
        const version = url.searchParams.get("version");
        const repositoryUrl = url.searchParams.get("repositoryUrl");

        const repo = repositories.find((r) => r.Url === repositoryUrl && r.Enabled !== false);
        if (!repo) {
          sendJson(res, 404, { error: "Repository not registered" });
          return;
        }
        const catalog = await fetchRepositoryCatalog(repo.Url);
        const pkg = catalog.find((p) => normalizeGuid(p.guid) === assemblyGuid && p.name === name);
        const verEntry = pkg?.versions?.find((v) => v.version === version);
        if (!pkg || !verEntry) {
          sendJson(res, 404, { error: `Version ${version} not found in repository` });
          return;
        }

        if (compareNumericFourPartVersions(verEntry.targetAbi, `${serverVersion}.0`) > 0) {
          sendJson(res, 400, { error: `Incompatible targetAbi ${verEntry.targetAbi} for Jellyfin ${serverVersion}` });
          return;
        }

        const zipRes = await fetch(verEntry.sourceUrl);
        if (!zipRes.ok) {
          sendJson(res, 502, { error: `Failed to download ${verEntry.sourceUrl}` });
          return;
        }
        const zipBytes = Buffer.from(await zipRes.arrayBuffer());
        const actualMd5 = crypto.createHash("md5").update(zipBytes).digest("hex");
        if (actualMd5 !== verEntry.checksum) {
          sendJson(res, 400, { error: `MD5 checksum mismatch: expected ${verEntry.checksum}, got ${actualMd5}` });
          return;
        }

        const stageTarget = path.join(stagingDir, `${PRODUCT_NAME}_${verEntry.version}`);
        fs.rmSync(stageTarget, { recursive: true, force: true });
        extractZipSafely(zipBytes, stageTarget);

        stagedInstall = {
          version: verEntry.version,
          stageTarget,
          meta: {
            // Live Jellyfin 12.4 returns compact 32-hex Id in /Plugins
            Id: normalizeGuid(pkg.guid),
            Name: pkg.name,
            Version: verEntry.version,
            Description: pkg.description,
            Status: "Restart"
          }
        };
        sendJson(res, 204, null);
        return;
      }

      if (req.method === "POST" && url.pathname === "/System/Restart") {
        // Simulate asynchronous Jellyfin restart: old process stays up briefly, then restarts.
        sendJson(res, 204, null);
        setTimeout(() => {
          restarting = true;
          setTimeout(() => {
            applyPendingRestartState();
            restarting = false;
          }, asyncRestartDelayMs);
        }, 25);
        return;
      }

      if (req.method === "GET" && url.pathname === "/Plugins") {
        const list = [...activePlugins.values()].map((item) => item.meta);
        if (stagedInstall) {
          list.push(stagedInstall.meta);
        }
        sendJson(res, 200, list);
        return;
      }

      if (url.pathname === `/Plugins/${PLUGIN_GUID}/Configuration` && activePlugins.size > 0) {
        if (req.method === "GET") {
          sendJson(res, 200, configuration);
          return;
        }
        if (req.method === "POST") {
          configuration = await readBody(req);
          sendJson(res, 204, null);
          return;
        }
      }

      const deleteMatch = /^\/Plugins\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (req.method === "DELETE" && deleteMatch) {
        const guid = normalizeGuid(decodeURIComponent(deleteMatch[1]));
        const version = decodeURIComponent(deleteMatch[2]);
        if (guid !== COMPACT_GUID || !activePlugins.has(version)) {
          sendJson(res, 404, { error: "Plugin version not installed" });
          return;
        }
        pendingDeletions.add(version);
        sendJson(res, 204, null);
        return;
      }

      sendJson(res, 404, { error: `Unhandled ${req.method} ${url.pathname}` });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  return server;
}

test("normalizes compact/dashed GUIDs and PascalCase/camelCase plugin payloads, ignoring inactive versions", () => {
  assert.equal(normalizeGuid("8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8"), COMPACT_GUID);
  assert.equal(normalizeGuid("8cad27a936a64fa482a995a77ecf9ee8"), COMPACT_GUID);
  assert.equal(normalizeGuid("8CAD27A9-36A6-4FA4-82A9-95A77ECF9EE8"), COMPACT_GUID);
  assert.equal(normalizeGuid("not-a-guid"), null);

  assert.equal(getPackageGuid({ guid: "8cad27a936a64fa482a995a77ecf9ee8" }), COMPACT_GUID);
  assert.equal(getPackageGuid({ Guid: "8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8" }), COMPACT_GUID);

  const mixedPlugins = [
    { Id: COMPACT_GUID, Version: "0.1.0.3001", Status: "Superceded" },
    { id: PLUGIN_GUID.toUpperCase(), version: "0.1.0.3002", status: "Restart" },
    { id: COMPACT_GUID, version: "0.1.0.10000", status: "Active" }
  ];

  assert.equal(getPluginId(mixedPlugins[1]), COMPACT_GUID);
  assert.equal(findActivePlugin(mixedPlugins, PLUGIN_GUID, "0.1.0.3001"), null);
  assert.equal(findActivePlugin(mixedPlugins, PLUGIN_GUID, "0.1.0.3002"), null);
  const active = findActivePlugin(mixedPlugins, PLUGIN_GUID, "0.1.0.10000");
  assert.ok(active);
  assert.equal(getPluginVersion(active), "0.1.0.10000");
  assert.equal(getPluginStatus(active), "active");
});

test("disposable Jellyfin 12.4 API harness handles compact GUIDs and async restart readiness across install, upgrade, rollback, and uninstall", async () => {
  assert.throws(() => assertDisposableTargetUrl("https://jellyfin.prod.internal"), /refusing non-loopback/i);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jc-jf-harness-"));
  const serverDataDir = path.join(tmpRoot, "jellyfin-data");
  const distDir = path.join(tmpRoot, "dist");
  const previewCatalogPath = path.join(tmpRoot, "preview-manifest.json");
  const stableCatalogPath = path.join(tmpRoot, "stable-manifest.json");
  const staticFiles = new Map();

  const server = createIsolatedJellyfin12_4Server({ dataDir: serverDataDir, staticFiles, asyncRestartDelayMs: 80 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const mkPublish = (label) => {
      const dir = path.join(tmpRoot, `pub-${label}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, PLUGIN_ASSEMBLY), Buffer.concat([Buffer.from("MZ\x90\x00", "latin1"), Buffer.from(label)]));
      return dir;
    };

    const p1 = packagePlugin({
      repoRoot: REPO_ROOT,
      publishDir: mkPublish("p1"),
      outputDir: distDir,
      semver: "0.1.0-preview.1",
      notes: "Preview 1",
      sourceCommit: "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111"
    });
    const p2 = packagePlugin({
      repoRoot: REPO_ROOT,
      publishDir: mkPublish("p2"),
      outputDir: distDir,
      semver: "0.1.0-preview.2",
      notes: "Preview 2",
      sourceCommit: "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222"
    });
    const s1 = packagePlugin({
      repoRoot: REPO_ROOT,
      publishDir: mkPublish("s1"),
      outputDir: distDir,
      semver: "0.1.0",
      notes: "Stable 0.1.0",
      sourceCommit: "cccc3333cccc3333cccc3333cccc3333cccc3333"
    });

    staticFiles.set(`/downloads/${p1.zipName}`, p1.zipPath);
    staticFiles.set(`/downloads/${p2.zipName}`, p2.zipPath);
    staticFiles.set(`/downloads/${s1.zipName}`, s1.zipPath);
    staticFiles.set("/catalog/preview/manifest.json", previewCatalogPath);
    staticFiles.set("/catalog/stable/manifest.json", stableCatalogPath);

    addCatalogEntry({
      repoRoot: REPO_ROOT,
      catalogPath: previewCatalogPath,
      channel: "preview",
      zipPath: p1.zipPath,
      sha256Path: p1.sha256Path,
      sourceUrl: `${baseUrl}/downloads/${p1.zipName}`,
      semver: "0.1.0-preview.1",
      notes: "Preview 1",
      allowLocalHttp: true
    });
    addCatalogEntry({
      repoRoot: REPO_ROOT,
      catalogPath: previewCatalogPath,
      channel: "preview",
      zipPath: p2.zipPath,
      sha256Path: p2.sha256Path,
      sourceUrl: `${baseUrl}/downloads/${p2.zipName}`,
      semver: "0.1.0-preview.2",
      notes: "Preview 2",
      allowLocalHttp: true
    });
    addCatalogEntry({
      repoRoot: REPO_ROOT,
      catalogPath: stableCatalogPath,
      channel: "stable",
      zipPath: s1.zipPath,
      sha256Path: s1.sha256Path,
      sourceUrl: `${baseUrl}/downloads/${s1.zipName}`,
      semver: "0.1.0",
      notes: "Stable 0.1.0",
      allowLocalHttp: true
    });

    const result = await runCatalogLifecycleHarness({
      jellyfinUrl: baseUrl,
      previewRepoUrl: `${baseUrl}/catalog/preview/manifest.json`,
      stableRepoUrl: `${baseUrl}/catalog/stable/manifest.json`,
      previewV1: "0.1.0.3001",
      previewV2: "0.1.0.3002",
      stableV1: "0.1.0.10000",
      restartTimeoutMs: 10000,
      pollMs: 30,
      restartMinDelayMs: 5
    });

    assert.deepEqual(result.verifiedSequence, [
      "0.1.0.3001",
      "0.1.0.3002",
      "0.1.0.10000",
      "rollback:0.1.0.3002",
      "uninstalled"
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
