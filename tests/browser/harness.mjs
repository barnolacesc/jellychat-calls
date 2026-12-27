import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import tls from "node:tls";
import { promisify } from "node:util";
import { chromium, firefox, webkit } from "playwright";

const execFileAsync = promisify(execFile);

export const base = "https://jellyfin-https:8443";
export const players = ".videoPlayerContainer video, video.htmlvideoplayer";
export const modeList = ["direct", "relay-udp", "relay-tls"];
export const engineList = ["chromium", "firefox", "webkit"];
export const labCaPath = process.env.JELLYCHAT_LAB_CA_CERT || "/usr/local/share/ca-certificates/jellychat-lab.crt";
export const allowFirefoxPinnedBypass = process.env.JELLYCHAT_FIREFOX_ALLOW_PINNED_LAB_BYPASS === "true";

const remoteVideoSelector = 'video.jc-call-remote, video[aria-label="Remote video"], video[aria-label*="remote" i], .jc-remote-video video';

export async function verifyStrictLabTls(caPath = labCaPath) {
  const caPem = await readFile(caPath, "utf8");
  const target = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: target.hostname,
        port: Number(target.port || 443),
        servername: target.hostname,
        ca: [caPem],
        rejectUnauthorized: true
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          assert.equal(socket.authorized, true, `Strict Node TLS verification failed: ${socket.authorizationError}`);
          resolve({
            verified: true,
            origin: base,
            subject: cert?.subject?.CN || null,
            issuer: cert?.issuer?.CN || null,
            fingerprint256: cert?.fingerprint256 || null
          });
        } catch (err) {
          reject(err);
        } finally {
          socket.end();
        }
      }
    );
    socket.setTimeout(10_000, () => {
      socket.destroy(new Error(`Timed out verifying strict TLS against ${base}`));
    });
    socket.on("error", reject);
  });
}

function firefoxUserPrefs(denyCapture = false) {
  return {
    "media.navigator.streams.fake": true,
    "media.navigator.permission.disabled": !denyCapture,
    "media.autoplay.default": 0,
    "full-screen-api.warning.timeout": 0,
    "security.enterprise_roots.enabled": true,
    "security.certerrors.permanentOverride": false
  };
}

async function seedFirefoxProfileCa(profileDir, caPath = labCaPath) {
  await execFileAsync("certutil", ["-N", "-d", `sql:${profileDir}`, "--empty-password"]);
  await execFileAsync("certutil", [
    "-A",
    "-d",
    `sql:${profileDir}`,
    "-n",
    "JellyChat isolated lab CA",
    "-t",
    "C,,",
    "-i",
    caPath
  ]);
}

export async function loadPasswords() {
  return JSON.parse(await readFile("credentials.json", "utf8"));
}

export function mediaHeader(session) {
  return `MediaBrowser Client="Jellyfin Web", Device="JellyChat lab", DeviceId="${session.device}", Version="12.4.0"`
    + (session.token ? `, Token="${session.token}"` : "");
}

export async function api(session, method, reqPath, body, expected = [200, 204]) {
  const headers = session ? { Authorization: mediaHeader(session) } : {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const result = await fetch(base + reqPath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.ok(
    expected.includes(result.status),
    `${method} ${reqPath.split("?")[0]} returned ${result.status}; expected ${expected}`
  );
  const raw = await result.text();
  return raw && result.headers.get("content-type")?.includes("json") ? JSON.parse(raw) : null;
}

export async function login(passwords, name) {
  const session = { name, device: randomUUID() };
  const result = await api(session, "POST", "/Users/AuthenticateByName", {
    Username: name,
    Pw: passwords[name]
  });
  return {
    ...session,
    token: result.AccessToken,
    userId: result.User.Id,
    serverId: result.ServerId
  };
}

export async function logout(session) {
  await api(session, "POST", "/Sessions/Logout", undefined, [204, 401]);
}

export async function readyMovie(admin, { requireSubtitles = false } = {}) {
  const folders = await api(admin, "GET", "/Library/VirtualFolders");
  if (!folders.some(folder => folder.Name === "JellyChat Lab")) {
    await api(
      admin,
      "POST",
      "/Library/VirtualFolders?name=JellyChat%20Lab&collectionType=movies&paths=%2Fmedia&refreshLibrary=true",
      { LibraryOptions: { EnableRealtimeMonitor: false, EnableInternetProviders: false } }
    );
  }
  let refreshedForSubtitles = false;
  for (let i = 0; i < 30; i++) {
    const items = await api(
      admin,
      "GET",
      "/Items?recursive=true&includeItemTypes=Movie&searchTerm=JellyChat&fields=MediaStreams"
    );
    const movie = items.Items[0];
    if (movie) {
      if (!requireSubtitles) return movie.Id;
      let streams = movie.MediaStreams;
      if (!Array.isArray(streams)) {
        const fullItem = await api(admin, "GET", `/Users/${admin.userId}/Items/${movie.Id}`);
        streams = fullItem?.MediaStreams;
      }
      if (Array.isArray(streams) && streams.some(stream => stream.Type === "Subtitle")) {
        return movie.Id;
      }
      if (!refreshedForSubtitles) {
        refreshedForSubtitles = true;
        await api(admin, "POST", "/Library/Refresh", undefined, [200, 204]);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(
    requireSubtitles
      ? "Jellyfin did not index the synthetic movie with external subtitles."
      : "Jellyfin did not index the synthetic movie."
  );
}

export async function launchEngine(engine) {
  if (engine === "chromium") {
    const browser = await chromium.launch({
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required"
      ]
    });
    browser.labTlsTrust = { mode: "nssdb-cert9-and-system-ca", ignoreHTTPSErrors: false };
    return browser;
  }
  if (engine === "firefox") {
    if (allowFirefoxPinnedBypass) {
      const strictNodeTls = await verifyStrictLabTls();
      const browser = await firefox.launch({
        firefoxUserPrefs: firefoxUserPrefs(false)
      });
      browser.labTlsTrust = {
        mode: "pinned-lab-bypass-with-strict-node-tls",
        ignoreHTTPSErrors: true,
        pinnedOrigin: base,
        strictNodeTls
      };
      return browser;
    }
    const strictNodeTls = await verifyStrictLabTls();
    return {
      isPersistentFirefox: true,
      labTlsTrust: {
        mode: "profile-nss-cert9",
        ignoreHTTPSErrors: false,
        caPath: labCaPath,
        strictNodeTls
      },
      close: async () => {}
    };
  }
  if (engine === "webkit") {
    const browser = await webkit.launch();
    browser.labTlsTrust = { mode: "system-ca-store", ignoreHTTPSErrors: false };
    return browser;
  }
  throw new Error(`Unsupported browser engine: ${engine}`);
}

/**
 * Open a Jellyfin Web viewer context with forced-relay, capture, renewal, and telemetry hooks.
 * Forced relay is enforced in the RTCPeerConnection wrapper so tests do not depend on a UI selector.
 */
export async function openViewer(browser, session, options = {}) {
  const {
    engine = "chromium",
    mode = "direct",
    viewportMode = "desktop",
    denyCapture = false,
    shortIceTtlSeconds = null,
    allowSyntheticCaptureFallback = true
  } = options;

  const viewport = viewportMode === "mobile"
    ? { width: 390, height: 844 }
    : { width: 1366, height: 900 };

  const contextOptions = {
    viewport,
    hasTouch: viewportMode === "mobile",
    ignoreHTTPSErrors: false
  };
  // Playwright rejects `permissions: ["camera", "microphone"]` on Firefox and WebKit.
  if (engine === "chromium" && !denyCapture) {
    contextOptions.permissions = ["camera", "microphone"];
  }

  let context;
  if (engine === "firefox" && browser?.isPersistentFirefox) {
    const profileDir = await mkdtemp(path.join(tmpdir(), "jc-ff-profile-"));
    try {
      await seedFirefoxProfileCa(profileDir);
      context = await firefox.launchPersistentContext(profileDir, {
        ...contextOptions,
        firefoxUserPrefs: firefoxUserPrefs(denyCapture)
      });
      const origClose = context.close.bind(context);
      context.close = async () => {
        try {
          await origClose();
        } finally {
          await rm(profileDir, { recursive: true, force: true });
        }
      };
    } catch (err) {
      await rm(profileDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  } else {
    if (engine === "firefox" && allowFirefoxPinnedBypass) {
      contextOptions.ignoreHTTPSErrors = true;
    }
    context = await browser.newContext(contextOptions);
    if (engine === "firefox" && allowFirefoxPinnedBypass) {
      await context.route("**/*", route => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith("http:") || reqUrl.startsWith("https:") || reqUrl.startsWith("ws:") || reqUrl.startsWith("wss:")) {
          const parsed = new URL(reqUrl);
          if (parsed.host !== new URL(base).host) {
            return route.abort("blockedbyclient");
          }
        }
        return route.continue();
      });
    }
  }

  if (engine === "chromium" && denyCapture) {
    try {
      const cdp = await context.newCDPSession(await context.newPage());
      await cdp.send("Browser.setPermission", {
        origin: base,
        permission: { name: "camera" },
        setting: "denied"
      });
      await cdp.send("Browser.setPermission", {
        origin: base,
        permission: { name: "microphone" },
        setting: "denied"
      });
      for (const page of context.pages()) await page.close();
    } catch {
      // Fallback handled by initScript getUserMedia rejection below.
    }
  }

  await context.addInitScript(({
    originBase,
    viewerSession,
    harnessMode,
    harnessEngine,
    shouldDenyCapture,
    ttlOverride,
    allowFallback
  }) => {
    if (location.origin !== originBase) return;
    localStorage.setItem("_deviceId2", viewerSession.device);
    localStorage.setItem("jellyfin_credentials", JSON.stringify({
      Servers: [{
        ManualAddress: originBase,
        Id: viewerSession.serverId,
        UserId: viewerSession.userId,
        AccessToken: viewerSession.token,
        DateLastAccessed: Date.now(),
        LastConnectionMode: 2
      }]
    }));

    window.labPeers = [];
    window.labTracks = [];
    window.labCaptureCalls = 0;
    window.labCaptureKind = null;
    window.labCaptureError = null;
    window.labIceRequests = [];
    window.labCallRequests = [];
    window.labSetConfigurationCalls = 0;
    window.labIceRestarts = 0;
    window.labPageErrors = [];
    window.addEventListener("error", event => {
      window.labPageErrors.push(String(event.error?.message || event.message || "error"));
    });

    function createSyntheticFallbackStream(constraints) {
      const stream = new MediaStream();
      if (constraints?.video) {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext("2d");
        let tick = 0;
        const timer = setInterval(() => {
          if (!ctx) return;
          tick = (tick + 1) % 360;
          ctx.fillStyle = `hsl(${tick}, 65%, 45%)`;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }, 100);
        const captureFn = canvas.captureStream || canvas.mozCaptureStream;
        if (!captureFn) throw new Error("Canvas captureStream is unavailable");
        const videoStream = captureFn.call(canvas, 15);
        for (const track of videoStream.getVideoTracks()) {
          const origStop = track.stop.bind(track);
          track.stop = () => {
            clearInterval(timer);
            origStop();
          };
          stream.addTrack(track);
        }
      }
      if (constraints?.audio) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) throw new Error("AudioContext is unavailable");
        const audioCtx = new AudioCtx();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        gain.gain.value = 0.02;
        const dest = audioCtx.createMediaStreamDestination();
        osc.frequency.value = 440;
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        for (const track of dest.stream.getAudioTracks()) {
          const origStop = track.stop.bind(track);
          track.stop = () => {
            try { osc.stop(); } catch {}
            try { audioCtx.close(); } catch {}
            origStop();
          };
          stream.addTrack(track);
        }
      }
      return stream;
    }

    const mediaDevices = navigator.mediaDevices;
    const nativeGetUserMedia = mediaDevices?.getUserMedia?.bind(mediaDevices);
    const wrappedGetUserMedia = async constraints => {
      window.labCaptureCalls++;
      if (shouldDenyCapture) {
        window.labCaptureKind = "denied";
        throw new DOMException("Permission denied by test harness", "NotAllowedError");
      }
      try {
        if (!nativeGetUserMedia) {
          throw new DOMException("navigator.mediaDevices.getUserMedia is unavailable", "NotSupportedError");
        }
        const media = await nativeGetUserMedia(constraints);
        window.labCaptureKind = "native";
        window.labTracks.push(...media.getTracks());
        return media;
      } catch (err) {
        window.labCaptureError = String(err?.message || err);
        if (harnessEngine === "webkit" && allowFallback) {
          const fallback = createSyntheticFallbackStream(constraints);
          window.labCaptureKind = "synthetic-fallback";
          window.labTracks.push(...fallback.getTracks());
          return fallback;
        }
        throw err;
      }
    };

    if (mediaDevices) {
      try {
        mediaDevices.getUserMedia = wrappedGetUserMedia;
      } catch {
        Object.defineProperty(mediaDevices, "getUserMedia", {
          configurable: true,
          value: wrappedGetUserMedia
        });
      }
    }

    function filterIceConfig(config) {
      if (!config || harnessMode === "direct") return config;
      const wantTls = harnessMode === "relay-tls";
      const matches = url => {
        if (typeof url !== "string") return false;
        if (wantTls) return url.startsWith("turns:");
        return url.startsWith("turn:") && !url.includes("transport=tcp");
      };
      const iceServers = (config.iceServers || [])
        .map(server => {
          const urls = Array.isArray(server.urls)
            ? server.urls
            : server.urls
              ? [server.urls]
              : [];
          const filtered = urls.filter(matches);
          if (!filtered.length) return null;
          return {
            ...server,
            urls: Array.isArray(server.urls) ? filtered : filtered[0]
          };
        })
        .filter(Boolean);
      return {
        ...config,
        iceServers,
        iceTransportPolicy: "relay"
      };
    }

    const NativeRTCPeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativeRTCPeerConnection {
      constructor(config) {
        super(filterIceConfig(config));
        this._labProbeState = null;
        this._labLastUfrag = null;
        window.labPeers.push(this);
      }

      setConfiguration(config) {
        window.labSetConfigurationCalls++;
        return super.setConfiguration(filterIceConfig(config));
      }

      restartIce() {
        window.labIceRestarts++;
        if (typeof super.restartIce === "function") {
          return super.restartIce();
        }
      }

      async createOffer(optionsArg) {
        if (optionsArg?.iceRestart) window.labIceRestarts++;
        return super.createOffer(optionsArg);
      }

      async setLocalDescription(desc) {
        const result = await super.setLocalDescription(desc);
        const sdp = this.localDescription?.sdp || desc?.sdp || "";
        const match = sdp.match(/a=ice-ufrag:([^\r\n]+)/);
        if (match) {
          if (this._labLastUfrag && this._labLastUfrag !== match[1]) {
            window.labIceRestarts++;
          }
          this._labLastUfrag = match[1];
        }
        return result;
      }
    };

    window.labProbeIceDisconnect = state => {
      const pc = window.labPeers.at(-1);
      if (!pc) return false;
      if (!state) {
        delete pc.iceConnectionState;
        delete pc.connectionState;
      } else {
        Object.defineProperty(pc, "iceConnectionState", {
          configurable: true,
          get: () => state
        });
        Object.defineProperty(pc, "connectionState", {
          configurable: true,
          get: () => state
        });
      }
      pc.dispatchEvent(new Event("iceconnectionstatechange"));
      pc.dispatchEvent(new Event("connectionstatechange"));
      return true;
    };

    const nativeSetTimeout = window.setTimeout.bind(window);
    let shortenedRenewalTimer = false;
    if (ttlOverride) {
      window.setTimeout = (fn, delay, ...args) => {
        if (!shortenedRenewalTimer && typeof delay === "number" && delay >= 45_000 && window.labIceRequests.length > 0) {
          shortenedRenewalTimer = true;
          return nativeSetTimeout(fn, ttlOverride * 1000, ...args);
        }
        return nativeSetTimeout(fn, delay, ...args);
      };
    }

    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input?.url || "";
      if (url.includes("/JellyChat/Calls")) {
        window.labCallRequests.push({
          url: url.replace(originBase, ""),
          method: init?.method || "GET",
          at: Date.now()
        });
      }
      const response = await nativeFetch(input, init);
      if (/\/JellyChat\/Calls\/[^/]+\/Ice(?:\?|$)/.test(url)) {
        const clone = response.clone();
        let data = null;
        try {
          data = await clone.json();
        } catch {
          data = null;
        }
        const servers = Array.isArray(data) ? data : Array.isArray(data?.iceServers) ? data.iceServers : [];
        window.labIceRequests.push({
          status: response.status,
          at: Date.now(),
          serverCount: servers.length
        });
      }
      return response;
    };
  }, {
    originBase: base,
    viewerSession: session,
    harnessMode: mode,
    harnessEngine: engine,
    shouldDenyCapture: denyCapture,
    ttlOverride: shortIceTtlSeconds,
    allowFallback: allowSyntheticCaptureFallback
  });

  const page = context.pages()[0] || await context.newPage();
  await page.goto(`${base}/web/#/home`);
  await page.waitForFunction(() => window.JellyChat?.debug().signedIn);
  return {
    context,
    page,
    engine,
    viewportMode,
    panel: callSurface(page)
  };
}

/**
 * Locate the JellyChat call overlay/container whether rendered as Phase 3 CallPanel (`aside.jc-call`)
 * or Phase 2 complementary panel.
 */
export function callSurface(page) {
  return page.locator(
    'aside.jc-call, '
    + '.jc-call, '
    + '[role="complementary"][aria-label*="call" i], '
    + '[role="region"][aria-label*="call" i], '
    + '[role="dialog"][aria-label*="call" i]'
  ).first();
}

export async function ensureChatOpen(page) {
  const dockOrCard = page.locator('.jc-dock:not([data-hidden="1"]), .jc-card[data-on="1"], .jc-head')
    .filter({ visible: true })
    .first();
  if (await dockOrCard.isVisible().catch(() => false)) return;

  // Wait until JellyChat sync detects group membership so HeaderButton is no longer idle.
  const trigger = page.locator(
    'button.jc-hbtn:not([data-idle]), '
    + 'button.jc-edge, '
    + '.jc-f[data-on="1"] button.jc-pill, '
    + 'button[aria-label*="JellyChat" i]:not([data-idle])'
  ).filter({ visible: true }).first();
  if (!(await trigger.isVisible().catch(() => false))) {
    const player = page.locator(players).filter({ visible: true }).first();
    if (await player.isVisible().catch(() => false)) {
      const box = await player.boundingBox().catch(() => null);
      if (box && box.width > 0 && box.height > 0) {
        const vp = page.viewportSize();
        const left = Math.max(0, box.x);
        const top = Math.max(0, box.y);
        const right = vp ? Math.min(vp.width, box.x + box.width) : box.x + box.width;
        const bottom = vp ? Math.min(vp.height, box.y + box.height) : box.y + box.height;
        if (right > left && bottom > top) {
          const x = left + (right - left) / 2;
          const y = top + (bottom - top) / 2;
          const dx = Math.min(12, (right - left) / 4);
          await page.mouse.move(x - dx, y);
          await page.mouse.move(x, y, { steps: 5 });
        }
      }
    }
  }
  await trigger.waitFor({ state: "visible", timeout: 15_000 });
  const pressed = await trigger.getAttribute("aria-pressed").catch(() => null);
  if (pressed !== "true") {
    await trigger.click();
  }
  await dockOrCard.waitFor({ state: "visible", timeout: 10_000 });
}

export async function ensureCallTrayOpen(page) {
  const tray = page.locator('.jc-call-tray, [role="region"][aria-label="Video call"]').first();
  if (await tray.isVisible().catch(() => false)) return tray;

  await ensureChatOpen(page);
  if (await tray.isVisible().catch(() => false)) return tray;

  const trayTrigger = page.locator(
    'button.jc-call-trigger, '
    + 'button[aria-label="Start a video call"], '
    + 'button[aria-label="Video call status"], '
    + 'button[aria-label="Incoming video call"]'
  ).first();
  await trayTrigger.waitFor({ state: "visible", timeout: 10_000 });
  const expanded = await trayTrigger.getAttribute("aria-pressed").catch(() => null);
  if (expanded !== "true") {
    await trayTrigger.click();
  }
  await tray.waitFor({ state: "visible", timeout: 10_000 });
  return tray;
}

export async function ensureCallSurfaceOpen(page) {
  const surface = callSurface(page);
  if (await surface.isVisible().catch(() => false)) return surface;
  await ensureCallTrayOpen(page).catch(() => {});
  return surface;
}

export async function clickInvite(view, targetUsername) {
  // Support legacy Phase 2 direct button if already rendered without opening the tray.
  const legacyBtn = view.page.getByRole("button", {
    name: new RegExp(`Invite\\s+${targetUsername}|Call\\s+${targetUsername}`, "i")
  }).first();
  if (await legacyBtn.isVisible().catch(() => false)) {
    await legacyBtn.click();
    return;
  }

  const tray = await ensureCallTrayOpen(view.page);
  const rowBtn = tray.locator(".jc-call-tray-row", { hasText: targetUsername })
    .getByRole("button", { name: /^(Call|Invite)$/i })
    .first();
  await rowBtn.waitFor({ state: "visible", timeout: 15_000 });
  await rowBtn.click();
}

export async function waitForIncomingCall(view, callerUsername) {
  const overlay = callSurface(view.page);
  await overlay.waitFor({ state: "visible", timeout: 15_000 });
  const callerText = overlay.getByText(callerUsername, { exact: false }).first();
  await callerText.waitFor({ state: "visible", timeout: 15_000 });
  await overlay.getByRole("button", { name: /^(Accept|Answer|Join call)$/i }).first().waitFor({
    state: "visible",
    timeout: 15_000
  });
}

export async function clickAccept(view) {
  const overlay = callSurface(view.page);
  const btn = overlay.getByRole("button", { name: /^(Accept|Answer|Join call)$/i }).first();
  await btn.waitFor({ state: "visible", timeout: 15_000 });
  await btn.click();
}

export async function clickDecline(view) {
  const overlay = callSurface(view.page);
  const btn = overlay.getByRole("button", { name: /^(Decline|Reject|Dismiss)$/i }).first();
  await btn.waitFor({ state: "visible", timeout: 15_000 });
  await btn.click();
}

/**
 * Supports both Phase 2 two-step (Accept -> Start camera and microphone) and Phase 3
 * CallPanel precapture ("Start camera & mic"), verifying capture starts only on explicit gesture.
 */
export async function startMediaGesture(view, mode) {
  const overlay = callSurface(view.page);
  const startBtn = overlay.getByRole("button", {
    name: /Start camera\s*(?:&|and)\s*mic(?:rophone)?|Enable camera and microphone|Start media|Join with camera/i
  }).first();

  const legacySelect = overlay.getByRole("combobox", { name: "Connection" }).first();
  if (await legacySelect.isVisible().catch(() => false)) {
    await legacySelect.selectOption(mode);
  }

  const hasStartBtn = await startBtn.waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);

  if (hasStartBtn) {
    assert.equal(
      await view.page.evaluate(() => window.labCaptureCalls),
      0,
      "Capture must not start before clicking Start camera & mic."
    );
    await startBtn.click();
  }
}

export async function toggleMic(view, targetState) {
  const overlay = callSurface(view.page);
  const pattern = targetState === "off"
    ? /Turn microphone off|Mute microphone|Mute mic|^Mute$/i
    : /Turn microphone on|Unmute microphone|Unmute mic|^Unmute$/i;
  const nextPattern = targetState === "off"
    ? /Turn microphone on|Unmute microphone|Unmute mic|^Unmute$/i
    : /Turn microphone off|Mute microphone|Mute mic|^Mute$/i;
  await overlay.getByRole("button", { name: pattern }).first().click();
  await overlay.getByRole("button", { name: nextPattern }).first().waitFor({ state: "visible", timeout: 10_000 });
}

export async function toggleCamera(view, targetState) {
  const overlay = callSurface(view.page);
  const pattern = targetState === "off"
    ? /Turn camera off|Stop camera|Disable camera|Hide video/i
    : /Turn camera on|Start camera|Enable camera|Show video/i;
  const nextPattern = targetState === "off"
    ? /Turn camera on|Start camera|Enable camera|Show video/i
    : /Turn camera off|Stop camera|Disable camera|Hide video/i;
  await overlay.getByRole("button", { name: pattern }).first().click();
  await overlay.getByRole("button", { name: nextPattern }).first().waitFor({ state: "visible", timeout: 10_000 });
}

export async function revealCallControls(page, { touch = false } = {}) {
  const stage = page.locator(".jc-call[data-controls-hidden] .jc-call-stage");
  if (!await stage.count()) return;
  if (touch) {
    const box = await stage.boundingBox();
    const client = await page.context().newCDPSession(page);
    try {
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await client.detach();
    }
  } else {
    await stage.hover();
  }
  await stage.waitFor({ state: "detached", timeout: 3000 });
}

export async function dragCallLarger(page, panel, { pixels = 80, touch = false } = {}) {
  await revealCallControls(page, { touch });
  const grip = panel.getByRole("slider", { name: "Resize call overlay" });
  const start = await panel.boundingBox();
  const handle = await grip.boundingBox();
  assert.ok(start && handle && handle.width >= 40 && handle.height >= 40);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  // Wrapped subtitle rows leave different amounts of room above the movie in each engine.
  const maximum = Number(await grip.getAttribute("aria-valuemax"));
  const expected = Math.min(start.width + pixels, maximum);
  assert.ok(expected >= start.width + 32, "Expected room to enlarge the call by at least one size step");
  const dx = x > start.x + start.width / 2 ? pixels : -pixels;
  const dy = y > start.y + start.height / 2 ? pixels * 9 / 16 : -pixels * 9 / 16;
  if (touch) {
    const client = await page.context().newCDPSession(page);
    try {
      await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await client.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
  }
  await page.waitForFunction(w => Math.abs(document.querySelector(".jc-call")?.offsetWidth - w) <= 2,
    expected, { timeout: 5000 });
  const resized = await panel.boundingBox();
  const stage = await panel.locator(".jc-call-stage").boundingBox();
  assert.ok(Math.abs(resized.width - expected) <= 2);
  assert.ok(Math.abs(stage.width * 9 / 16 - stage.height) <= 1);
  const fixedX = box => dx > 0 ? box.x : box.x + box.width;
  const fixedY = box => dy > 0 ? box.y : box.y + box.height;
  assert.ok(Math.abs(fixedX(resized) - fixedX(start)) <= 2, "The anchored side moved horizontally");
  assert.ok(Math.abs(fixedY(resized) - fixedY(start)) <= 2, "The anchored side moved vertically");
  return { start, resized };
}

export async function hangUp(view) {
  await revealCallControls(view.page);
  const surface = callSurface(view.page);
  const btn = surface.getByRole("button", { name: /Hang up|End call|Leave call|^End$|^Cancel$/i }).first();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    return;
  }
  await ensureCallTrayOpen(view.page).catch(() => {});
  const fallbackBtn = view.page.getByRole("button", { name: /Hang up|End call|Leave call|^End$|^Cancel$/i }).first();
  await fallbackBtn.waitFor({ state: "visible", timeout: 10_000 });
  await fallbackBtn.click();
}

export async function collectUiDiagnostics(page) {
  return page.evaluate(() => {
    const header = document.querySelector("button.jc-hbtn, button.jc-edge");
    const trayTrigger = document.querySelector("button.jc-call-trigger");
    const callAside = document.querySelector("aside.jc-call, .jc-call");
    const tray = document.querySelector(".jc-call-tray");
    const visibleButtons = [...document.querySelectorAll(".jc button, button.jc-hbtn, button.jc-edge")]
      .filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .slice(0, 20)
      .map(el => (el.getAttribute("aria-label") || el.textContent || "").trim())
      .filter(Boolean);

    return {
      hash: location.hash,
      signedIn: !!window.JellyChat?.debug().signedIn,
      headerButton: header ? {
        label: header.getAttribute("aria-label"),
        idle: header.hasAttribute("data-idle"),
        pressed: header.getAttribute("aria-pressed"),
        call: header.getAttribute("data-call")
      } : null,
      trayTrigger: trayTrigger ? {
        label: trayTrigger.getAttribute("aria-label"),
        pressed: trayTrigger.getAttribute("aria-pressed")
      } : null,
      trayText: tray?.textContent?.trim().slice(0, 160) || null,
      callPhase: callAside?.getAttribute("data-phase") || null,
      callStatus: callAside?.querySelector("output")?.textContent?.trim() || null,
      visibleButtons,
      captureCalls: window.labCaptureCalls ?? 0,
      captureKind: window.labCaptureKind ?? null,
      peerStates: (window.labPeers || []).map(p => [p.connectionState, p.iceConnectionState]),
      pageErrors: (window.labPageErrors || []).slice(0, 5)
    };
  }).catch(err => ({ diagnosticError: String(err?.message || err) }));
}

export async function mediaStats(page, mode, engine = "chromium", timeoutMs = 30_000) {
  let stats;
  const deadline = Date.now() + timeoutMs;
  while (!stats && Date.now() < deadline) {
    stats = await page.evaluate(async ({ videoSel, browserEngine }) => {
      const pc = window.labPeers.at(-1);
      if (pc?.connectionState !== "connected") return null;
      const reports = await pc.getStats();
      const list = [...reports.values()];
      const audio = list.find(r => r.type === "inbound-rtp" && r.kind === "audio");
      const video = list.find(r => r.type === "inbound-rtp" && r.kind === "video");
      const remoteVideo = document.querySelector(videoSel);
      const remoteAudio = document.querySelector(".jc-call-remote-audio");

      const playingAudio = remoteAudio?.srcObject?.getAudioTracks().some(track => track.readyState === "live")
        && !remoteAudio.paused && remoteAudio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
      const audioReady = playingAudio && audio && audio.bytesReceived > 0 && (
        browserEngine === "chromium"
          ? audio.totalSamplesReceived > 0
          : (audio.totalSamplesReceived > 0 || audio.packetsReceived > 0)
      );
      const videoReady = video && video.framesDecoded > 0 && video.bytesReceived > 0
        && remoteVideo && remoteVideo.videoWidth > 0;

      if (!audioReady || !videoReady) return null;

      const transport = list.find(r => r.type === "transport" && r.selectedCandidatePairId);
      const pair = (transport && reports.get(transport.selectedCandidatePairId))
        || list.find(r => r.type === "candidate-pair" && (r.selected === true || r.nominated === true) && r.state === "succeeded");
      if (!pair) return null;
      const local = reports.get(pair.localCandidateId);
      const remote = reports.get(pair.remoteCandidateId);
      if (!local || !remote) return null;

      return {
        local: local.candidateType,
        remote: remote.candidateType,
        relayProtocol: local.relayProtocol ?? null,
        url: local.url ?? null,
        audioBytes: audio.bytesReceived,
        audioSamplesReceived: typeof audio.totalSamplesReceived === "number" ? audio.totalSamplesReceived : null,
        audioPacketsReceived: typeof audio.packetsReceived === "number" ? audio.packetsReceived : null,
        videoBytes: video.bytesReceived,
        framesDecoded: video.framesDecoded,
        captureKind: window.labCaptureKind
      };
    }, { videoSel: remoteVideoSelector, browserEngine: engine });
    if (!stats) await new Promise(resolve => setTimeout(resolve, 250));
  }

  if (!stats) {
    const diagnosis = await page.evaluate(async videoSel => {
      const pc = window.labPeers.at(-1);
      const reports = pc ? [...(await pc.getStats()).values()] : [];
      const el = document.querySelector(videoSel);
      const audioEl = document.querySelector(".jc-call-remote-audio");
      return {
        elements: el && {
          width: el.videoWidth,
          height: el.videoHeight,
          paused: el.paused,
          muted: el.muted,
          ready: el.readyState,
          tracks: el.srcObject?.getTracks().map(track => [track.kind, track.readyState, track.muted])
        },
        audioElement: audioEl && {
          paused: audioEl.paused,
          muted: audioEl.muted,
          ready: audioEl.readyState,
          tracks: audioEl.srcObject?.getTracks().map(track => [track.kind, track.readyState, track.muted])
        },
        rtp: reports
          .filter(r => r.type === "inbound-rtp" || r.type === "outbound-rtp")
          .map(r => [r.type, r.kind, r.bytesReceived ?? r.bytesSent, r.packetsReceived, r.totalSamplesReceived, r.framesDecoded]),
        senders: pc?.getSenders().map(sender => [sender.track?.kind, sender.track?.readyState]),
        receivers: pc?.getReceivers().map(({ track }) => [track.kind, track.readyState, track.muted]),
        peerCount: window.labPeers.length,
        states: window.labPeers.map(p => [p.connectionState, p.iceConnectionState, p.signalingState]),
        captures: window.labCaptureCalls,
        captureKind: window.labCaptureKind,
        captureError: window.labCaptureError,
        status: document.querySelector(".jc-call output, .jc-root [role='status']")?.textContent
      };
    }, remoteVideoSelector);
    throw new Error(`No decoded audio/video for ${engine}/${mode}: ${JSON.stringify(diagnosis)}`);
  }

  if (mode === "direct") {
    assert.notEqual(stats.local, "relay");
    assert.notEqual(stats.remote, "relay");
  } else {
    assert.equal(stats.local, "relay");
    assert.equal(stats.remote, "relay");
    if (engine === "chromium" || stats.relayProtocol) {
      assert.equal(stats.relayProtocol, mode === "relay-tls" ? "tls" : "udp");
    }
    if (engine === "chromium" || stats.url) {
      assert.ok(stats.url?.startsWith(mode === "relay-tls" ? "turns:" : "turn:"));
    }
  }
  return stats;
}

export async function assertReleased(page) {
  await page.waitForFunction(() => window.labTracks.length >= 2
    && window.labTracks.every(track => track.readyState === "ended")
    && window.labPeers.every(pc => pc.connectionState === "closed"));
}

export async function startPlayback(session, movie, leftPage, rightPage) {
  await api(session, "POST", "/SyncPlay/SetNewQueue", {
    PlayingQueue: [movie],
    PlayingItemPosition: 0,
    StartPositionTicks: 0
  });
  await Promise.all([leftPage, rightPage].map(page => page.waitForFunction(selector => {
    const video = document.querySelector(selector);
    return !!video && !video.paused && video.currentTime > 0.5;
  }, players, { timeout: 45_000 })));
}

export async function checkPlaybackControls(host, guest, leftPage, rightPage) {
  const pages = [leftPage, rightPage];
  await api(guest, "POST", "/SyncPlay/Pause");
  await Promise.all(pages.map(page => page.waitForFunction(
    selector => document.querySelector(selector)?.paused === true,
    players
  )));
  await api(host, "POST", "/SyncPlay/Seek", { PositionTicks: 70_000_000 });
  await Promise.all(pages.map(page => page.waitForFunction(selector => {
    const video = document.querySelector(selector);
    return video?.paused && Math.abs(video.currentTime - 7) < 1.5;
  }, players)));
  await api(guest, "POST", "/SyncPlay/Unpause");
  await Promise.all(pages.map(page => page.waitForFunction(selector => {
    const video = document.querySelector(selector);
    return video && !video.paused && video.currentTime > 7.25;
  }, players)));
}

/**
 * Audit Phase 3 UI principles: theme variables (--jc-*), naturally sized accessible hit
 * regions, scoped transitions, and unobtrusive overlay placement relative to playback controls.
 */
export async function auditUiPrinciples(page, { viewportMode = "desktop", duringPlayback = false } = {}) {
  if (duringPlayback) await revealCallControls(page);
  const audit = await page.evaluate(({ movieSelector, isPlayback }) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const root = document.querySelector(
      'aside.jc-call, '
      + '.jc-call, '
      + '[role="complementary"][aria-label*="call" i], '
      + '[role="region"][aria-label*="call" i], '
      + '[role="dialog"][aria-label*="call" i]'
    );
    if (!root) {
      return { found: false, viewport: { vw, vh } };
    }

    const rootRect = root.getBoundingClientRect();
    const rootStyle = getComputedStyle(root);
    const docStyle = getComputedStyle(document.documentElement);
    const jcVars = new Set();
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules || []) {
          const text = rule.cssText || "";
          const matches = text.match(/--jc-[a-z0-9-]+/gi);
          if (matches) matches.forEach(name => jcVars.add(name));
        }
      } catch {
        // Ignore cross-origin sheets if any.
      }
    }
    const resolvedVars = [...jcVars].filter(
      name => rootStyle.getPropertyValue(name).trim() || docStyle.getPropertyValue(name).trim()
    );

    const interactive = [...root.querySelectorAll('button, [role="button"], input, select, [role="slider"]')];
    const controls = [];
    const missingNames = [];
    const clippedControls = [];
    const undersizedControls = [];
    const transitionAllElements = [];

    for (const el of interactive) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || rect.width === 0 || rect.height === 0) {
        continue;
      }
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim();
      if (!name) missingNames.push(el.tagName);
      if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) {
        clippedControls.push({ name, rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } });
      }
      if (rect.width < 24 || rect.height < 24) {
        undersizedControls.push({ name, width: rect.width, height: rect.height });
      }
      if (style.transitionProperty === "all") {
        transitionAllElements.push(name || el.className);
      }
      controls.push({
        name,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      });
    }

    const overlaps = [];
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i];
        const b = controls[j];
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (xOverlap > 2 && yOverlap > 2) {
          overlaps.push([a.name, b.name]);
        }
      }
    }

    let osdOverlap = false;
    let overlayAreaRatio = (rootRect.width * rootRect.height) / (vw * vh);
    if (isPlayback) {
      const osdBottom = document.querySelector(".videoOsdBottom");
      if (osdBottom) {
        const osdStyle = getComputedStyle(osdBottom);
        const osdRect = osdBottom.getBoundingClientRect();
        if (osdStyle.display !== "none" && osdStyle.visibility !== "hidden"
            && parseFloat(osdStyle.opacity || "1") > 0.1 && osdRect.height > 0) {
          const xOverlap = Math.min(rootRect.right, osdRect.right) - Math.max(rootRect.left, osdRect.left);
          const yOverlap = Math.min(rootRect.bottom, osdRect.bottom) - Math.max(rootRect.top, osdRect.top);
          if (xOverlap > 4 && yOverlap > 4) osdOverlap = true;
        }
      }
      const movieEl = document.querySelector(movieSelector);
      if (movieEl && movieEl.getBoundingClientRect().width === 0) {
        overlayAreaRatio = 1;
      }
    }

    return {
      found: true,
      viewport: { vw, vh },
      rootBounds: {
        left: rootRect.left,
        top: rootRect.top,
        width: rootRect.width,
        height: rootRect.height
      },
      themeVarCount: resolvedVars.length,
      controlCount: controls.length,
      missingNames,
      clippedControls,
      undersizedControls,
      overlaps,
      transitionAllElements,
      osdOverlap,
      overlayAreaRatio
    };
  }, { movieSelector: players, isPlayback: duringPlayback });

  assert.equal(audit.found, true, `Expected visible JellyChat call container on ${viewportMode}`);
  assert.ok(audit.controlCount > 0, `Expected visible call controls on ${viewportMode}`);
  assert.deepEqual(audit.missingNames, [], `Controls missing accessible name: ${JSON.stringify(audit.missingNames)}`);
  assert.deepEqual(audit.clippedControls, [], `Controls clipped outside viewport: ${JSON.stringify(audit.clippedControls)}`);
  assert.deepEqual(audit.undersizedControls, [], `Controls below 24x24 hit target minimum: ${JSON.stringify(audit.undersizedControls)}`);
  assert.deepEqual(audit.overlaps, [], `Overlapping call controls: ${JSON.stringify(audit.overlaps)}`);
  if (duringPlayback) {
    assert.equal(audit.osdOverlap, false, "Call overlay overlaps Jellyfin bottom playback controls");
    assert.ok(audit.overlayAreaRatio < 0.5, `Call overlay too obtrusive during playback (${audit.overlayAreaRatio.toFixed(2)})`);
  }
  return audit;
}

export async function exportScreenshot(page, screenshotDir, engine, name) {
  if (!screenshotDir) return null;
  const dir = path.join(screenshotDir, engine);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${name}.png`);
  await page.screenshot({ path: target });
  return target;
}

export async function writeReport(screenshotDir, report) {
  if (!screenshotDir) return null;
  await mkdir(screenshotDir, { recursive: true });
  const target = path.join(screenshotDir, "report.json");
  await writeFile(target, JSON.stringify(report, null, 2) + "\n", "utf8");
  return target;
}
