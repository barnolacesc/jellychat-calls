import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_GUID, PRODUCT_NAME } from "./security.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function normalizeGuid(raw) {
  if (typeof raw !== "string") return null;
  const compact = raw.trim().replace(/-/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(compact) ? compact : null;
}

export function pickField(obj, ...names) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const name of names) {
    if (obj[name] !== undefined && obj[name] !== null) {
      return obj[name];
    }
  }
  return undefined;
}

export function getPackageGuid(pkg) {
  return normalizeGuid(pickField(pkg, "guid", "Guid"));
}

export function getPluginId(plugin) {
  return normalizeGuid(pickField(plugin, "Id", "id"));
}

export function getPluginVersion(plugin) {
  return pickField(plugin, "Version", "version");
}

export function getPluginStatus(plugin) {
  const raw = pickField(plugin, "Status", "status");
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function findActivePlugin(plugins, guid = PLUGIN_GUID, expectedVersion = null) {
  if (!Array.isArray(plugins)) return null;
  const targetGuid = normalizeGuid(guid);
  if (!targetGuid) return null;

  const matching = plugins.filter((plugin) => getPluginId(plugin) === targetGuid);
  const active = matching.filter((plugin) => getPluginStatus(plugin) === "active");
  if (expectedVersion !== null) {
    const exactActive = active.find((plugin) => getPluginVersion(plugin) === expectedVersion);
    if (!exactActive) return null;
    // Ensure no stale other version is simultaneously active.
    if (active.some((plugin) => getPluginVersion(plugin) !== expectedVersion)) {
      return null;
    }
    return exactActive;
  }
  return active[0] ?? null;
}

export function assertDisposableTargetUrl(rawUrl, label = "Jellyfin URL") {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http or https (got ${parsed.protocol}).`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing non-loopback ${label} "${rawUrl}": disposable lifecycle harness must never target production servers.`
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

export class JellyfinDisposableClient {
  constructor({ baseUrl, apiKey = process.env.JELLYFIN_API_KEY || null, clientName = "JellyChatCallsHarness", deviceId = "calls-harness" }) {
    this.baseUrl = assertDisposableTargetUrl(baseUrl, "Jellyfin server URL");
    this.apiKey = apiKey;
    this.clientName = clientName;
    this.deviceId = deviceId;
  }

  headers() {
    const auth = `MediaBrowser Client="${this.clientName}", Device="DisposableHarness", DeviceId="${this.deviceId}", Version="1.0.0"` +
      (this.apiKey ? `, Token="${this.apiKey}"` : "");
    return {
      Authorization: auth,
      "Content-Type": "application/json"
    };
  }

  async request(method, route, body = undefined) {
    const response = await fetch(`${this.baseUrl}${route}`, {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
    }
    return { ok: response.ok, status: response.status, data: json };
  }

  async getSystemInfoPublic() {
    return this.request("GET", "/System/Info/Public");
  }

  async getSystemInfo() {
    return this.request("GET", "/System/Info");
  }

  async getRepositories() {
    return this.request("GET", "/Repositories");
  }

  async setRepositories(repositories) {
    return this.request("POST", "/Repositories", repositories);
  }

  async getPackages() {
    return this.request("GET", "/Packages");
  }

  async installPackage({ name = PRODUCT_NAME, assemblyGuid = PLUGIN_GUID, version, repositoryUrl }) {
    const params = new URLSearchParams({
      assemblyGuid,
      version,
      repositoryUrl
    });
    return this.request("POST", `/Packages/Installed/${encodeURIComponent(name)}?${params.toString()}`);
  }

  async getPlugins() {
    return this.request("GET", "/Plugins");
  }

  async getPluginConfiguration() {
    return this.request("GET", `/Plugins/${PLUGIN_GUID}/Configuration`);
  }

  async setPluginConfiguration(configuration) {
    return this.request("POST", `/Plugins/${PLUGIN_GUID}/Configuration`, configuration);
  }

  async deletePluginVersion({ guid = PLUGIN_GUID, version }) {
    return this.request("DELETE", `/Plugins/${encodeURIComponent(guid)}/${encodeURIComponent(version)}`);
  }

  async restartServer() {
    return this.request("POST", "/System/Restart");
  }

  async waitForReady({ timeoutMs = 60000, pollMs = 250, minDelayMs = 0, predicate = null, description = "ready" } = {}) {
    if (minDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, minDelayMs));
    }
    const deadline = Date.now() + timeoutMs;
    let lastReason = "timeout";

    while (Date.now() < deadline) {
      try {
        const publicInfo = await this.getSystemInfoPublic();
        if (!publicInfo.ok) {
          lastReason = `/System/Info/Public HTTP ${publicInfo.status}`;
        } else if (pickField(publicInfo.data, "StartupWizardCompleted", "startupWizardCompleted") === false) {
          lastReason = "startup wizard incomplete";
        } else {
          // Verify authenticated /System/Info when available so we don't accept half-booted HTTP.
          const authInfo = await this.getSystemInfo();
          if (authInfo.status >= 500) {
            lastReason = `/System/Info HTTP ${authInfo.status}`;
          } else {
            const pluginsRes = await this.getPlugins();
            if (!pluginsRes.ok || !Array.isArray(pluginsRes.data)) {
              lastReason = `/Plugins HTTP ${pluginsRes.status}`;
            } else if (!predicate || predicate(pluginsRes.data)) {
              return {
                systemInfo: authInfo.ok ? authInfo.data : publicInfo.data,
                plugins: pluginsRes.data
              };
            } else {
              lastReason = `awaiting ${description} (plugins=${JSON.stringify(
                pluginsRes.data
                  .filter((p) => getPluginId(p) === normalizeGuid(PLUGIN_GUID))
                  .map((p) => ({ version: getPluginVersion(p), status: getPluginStatus(p) }))
              )})`;
            }
          }
        }
      } catch (err) {
        lastReason = err?.message || String(err);
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }

    throw new Error(`Disposable Jellyfin server did not converge on ${description} within ${timeoutMs}ms: ${lastReason}`);
  }
}

export async function runCatalogLifecycleHarness({
  jellyfinUrl,
  previewRepoUrl,
  stableRepoUrl,
  previewV1,
  previewV2,
  stableV1,
  restartTimeoutMs = 60000,
  pollMs = 250,
  restartMinDelayMs = 150
}) {
  const client = new JellyfinDisposableClient({
    baseUrl: jellyfinUrl,
    apiKey: process.env.JELLYFIN_API_KEY || null
  });
  assertDisposableTargetUrl(previewRepoUrl, "preview repository URL");
  assertDisposableTargetUrl(stableRepoUrl, "stable repository URL");

  const sysPublic = await client.getSystemInfoPublic();
  assert.equal(sysPublic.ok, true, "Expected disposable Jellyfin /System/Info/Public to respond 200");

  const sysInfo = await client.getSystemInfo();
  if (sysInfo.ok) {
    const canSelfRestart = pickField(sysInfo.data, "CanSelfRestart", "canSelfRestart");
    assert.notEqual(canSelfRestart, false, "Disposable Jellyfin /System/Info reported CanSelfRestart=false");
  }

  const targetGuid = normalizeGuid(PLUGIN_GUID);

  // 1. Register preview + stable repositories via POST /Repositories
  const setRepos = await client.setRepositories([
    { Name: "JellyChat Calls Preview", Url: previewRepoUrl, Enabled: true },
    { Name: "JellyChat Calls Stable", Url: stableRepoUrl, Enabled: true }
  ]);
  assert.equal(setRepos.ok, true, `POST /Repositories failed with ${setRepos.status}`);

  const reposRes = await client.getRepositories();
  assert.equal(reposRes.ok, true);
  assert.equal(reposRes.data.length, 2);

  // 2. Discover packages via GET /Packages (accepting compact or dashed GUID)
  const packagesRes = await client.getPackages();
  assert.equal(packagesRes.ok, true);
  const pkg = packagesRes.data.find((item) => getPackageGuid(item) === targetGuid);
  assert.ok(pkg, "JellyChat Calls package must appear in GET /Packages");
  const packageGuidArg = pickField(pkg, "guid", "Guid") || PLUGIN_GUID;
  const packageNameArg = pickField(pkg, "name", "Name") || PRODUCT_NAME;

  // 3. Install preview v1 using real Jellyfin API query parameters
  const installPreview1 = await client.installPackage({
    name: packageNameArg,
    assemblyGuid: packageGuidArg,
    version: previewV1,
    repositoryUrl: previewRepoUrl
  });
  assert.equal(installPreview1.ok, true, `Install ${previewV1} failed: ${JSON.stringify(installPreview1.data)}`);

  const restart1 = await client.restartServer();
  assert.equal(restart1.ok, true);
  const ready1 = await client.waitForReady({
    timeoutMs: restartTimeoutMs,
    pollMs,
    minDelayMs: restartMinDelayMs,
    description: `active plugin ${previewV1}`,
    predicate: (plugins) => Boolean(findActivePlugin(plugins, PLUGIN_GUID, previewV1))
  });
  const active1 = findActivePlugin(ready1.plugins, PLUGIN_GUID, previewV1);
  assert.ok(active1, "Plugin must be Active in GET /Plugins after restart");
  assert.equal(getPluginVersion(active1), previewV1);

  const initialConfig = await client.getPluginConfiguration();
  assert.ok(initialConfig.ok, "The installed plugin configuration must be readable");
  const themeKey = Object.hasOwn(initialConfig.data, "DefaultTheme") ? "DefaultTheme" : "defaultTheme";
  const theme = initialConfig.data[themeKey] === "glass" ? "violet" : "glass";
  const saveConfig = await client.setPluginConfiguration({ ...initialConfig.data, [themeKey]: theme });
  assert.ok(saveConfig.ok, "Saving a synthetic plugin preference must succeed");
  const assertConfigPreserved = async (version) => {
    const config = await client.getPluginConfiguration();
    assert.ok(config.ok, `Plugin config should be readable on ${version}`);
    assert.equal(config.data[themeKey], theme, `Plugin preference should be preserved on ${version}`);
  };
  await assertConfigPreserved(previewV1);

  // 4. Upgrade preview v1 -> preview v2
  const installPreview2 = await client.installPackage({
    name: packageNameArg,
    assemblyGuid: packageGuidArg,
    version: previewV2,
    repositoryUrl: previewRepoUrl
  });
  assert.equal(installPreview2.ok, true, `Upgrade to ${previewV2} failed`);

  const restart2 = await client.restartServer();
  assert.equal(restart2.ok, true);
  const ready2 = await client.waitForReady({
    timeoutMs: restartTimeoutMs,
    pollMs,
    minDelayMs: restartMinDelayMs,
    description: `active plugin ${previewV2}`,
    predicate: (plugins) => Boolean(findActivePlugin(plugins, PLUGIN_GUID, previewV2))
  });
  assert.equal(getPluginVersion(findActivePlugin(ready2.plugins, PLUGIN_GUID, previewV2)), previewV2);

  await assertConfigPreserved(previewV2);

  // 5. Upgrade preview v2 -> stable v1 across channels
  const installStable = await client.installPackage({
    name: packageNameArg,
    assemblyGuid: packageGuidArg,
    version: stableV1,
    repositoryUrl: stableRepoUrl
  });
  assert.equal(installStable.ok, true, `Upgrade to stable ${stableV1} failed`);

  const restart3 = await client.restartServer();
  assert.equal(restart3.ok, true);
  const ready3 = await client.waitForReady({
    timeoutMs: restartTimeoutMs,
    pollMs,
    minDelayMs: restartMinDelayMs,
    description: `active plugin ${stableV1}`,
    predicate: (plugins) => Boolean(findActivePlugin(plugins, PLUGIN_GUID, stableV1))
  });
  const activeStable = findActivePlugin(ready3.plugins, PLUGIN_GUID, stableV1);
  assert.equal(getPluginVersion(activeStable), stableV1);
  await assertConfigPreserved(stableV1);
  const installedPluginId = pickField(activeStable, "Id", "id") || PLUGIN_GUID;

  // 6. Rollback: delete stableV1 via DELETE /Plugins/{guid}/{version} and re-install previewV2
  const deleteStable = await client.deletePluginVersion({ guid: installedPluginId, version: stableV1 });
  assert.equal(deleteStable.ok, true, `DELETE /Plugins/${installedPluginId}/${stableV1} failed`);

  const rollbackInstall = await client.installPackage({
    name: packageNameArg,
    assemblyGuid: packageGuidArg,
    version: previewV2,
    repositoryUrl: previewRepoUrl
  });
  assert.equal(rollbackInstall.ok, true, `Rollback install to ${previewV2} failed`);

  const restart4 = await client.restartServer();
  assert.equal(restart4.ok, true);
  const ready4 = await client.waitForReady({
    timeoutMs: restartTimeoutMs,
    pollMs,
    minDelayMs: restartMinDelayMs,
    description: `active rollback plugin ${previewV2}`,
    predicate: (plugins) => Boolean(findActivePlugin(plugins, PLUGIN_GUID, previewV2))
  });
  const activeRollback = findActivePlugin(ready4.plugins, PLUGIN_GUID, previewV2);
  assert.equal(getPluginVersion(activeRollback), previewV2, "Rollback must restore previous version as Active");

  await assertConfigPreserved(previewV2);

  // 7. Final uninstall cleanup via DELETE /Plugins/{guid}/{version}
  const rollbackPluginId = pickField(activeRollback, "Id", "id") || PLUGIN_GUID;
  const cleanupDelete = await client.deletePluginVersion({ guid: rollbackPluginId, version: previewV2 });
  assert.equal(cleanupDelete.ok, true);
  const restart5 = await client.restartServer();
  assert.equal(restart5.ok, true);
  const ready5 = await client.waitForReady({
    timeoutMs: restartTimeoutMs,
    pollMs,
    minDelayMs: restartMinDelayMs,
    description: "plugin removal",
    predicate: (plugins) => !plugins.some((p) => getPluginId(p) === targetGuid && getPluginStatus(p) === "active") &&
      !plugins.some((p) => getPluginId(p) === targetGuid && getPluginVersion(p) === previewV2)
  });

  assert.equal(
    ready5.plugins.some((p) => getPluginId(p) === targetGuid && getPluginStatus(p) === "active"),
    false,
    "Plugin must not remain Active after DELETE + restart"
  );

  return {
    verifiedSequence: [previewV1, previewV2, stableV1, `rollback:${previewV2}`, "uninstalled"]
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
    if (key === "api-key" || key === "token") {
      throw new Error("Lab API token must be provided via JELLYFIN_API_KEY env var only, never via CLI flags.");
    }
    const next = restValue(argv, i);
    flags[key] = next.value;
    i = next.nextIndex;
  }
  return flags;
}

function restValue(argv, i) {
  const next = argv[i + 1];
  if (next === undefined || next.startsWith("--")) {
    return { value: true, nextIndex: i };
  }
  return { value: next, nextIndex: i + 1 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flags = parseCliArgs(process.argv.slice(2));
  const result = await runCatalogLifecycleHarness({
    jellyfinUrl: flags["jellyfin-url"],
    previewRepoUrl: flags["preview-repo-url"],
    stableRepoUrl: flags["stable-repo-url"],
    previewV1: flags["preview-v1"],
    previewV2: flags["preview-v2"],
    stableV1: flags["stable-v1"]
  });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
