import assert from "node:assert/strict";
import {
  api,
  assertReleased,
  auditUiPrinciples,
  checkPlaybackControls,
  clickAccept,
  clickDecline,
  clickInvite,
  collectUiDiagnostics,
  dragCallLarger,
  ensureChatOpen,
  exportScreenshot,
  hangUp,
  login,
  logout,
  mediaStats,
  openViewer,
  players,
  revealCallControls,
  startMediaGesture,
  startPlayback,
  toggleCamera,
  toggleMic,
  waitForIncomingCall
} from "./harness.mjs";

const allowWebkitFallback = process.env.JELLYCHAT_ALLOW_WEBKIT_SYNTHETIC_CAPTURE !== "false";

async function captureFailureDiagnostics(err, { screenshotDir, engine, label, left, right }) {
  const slug = label.replace(/[^a-z0-9_-]+/gi, "-");
  const [diagLeft, diagRight] = await Promise.all([
    left?.page ? collectUiDiagnostics(left.page) : null,
    right?.page ? collectUiDiagnostics(right.page) : null
  ]);
  const failureScreenshots = [];
  if (screenshotDir) {
    const leftShot = left?.page ? await exportScreenshot(left.page, screenshotDir, engine, `failure-${slug}-left`).catch(() => null) : null;
    const rightShot = right?.page ? await exportScreenshot(right.page, screenshotDir, engine, `failure-${slug}-right`).catch(() => null) : null;
    if (leftShot) failureScreenshots.push(leftShot);
    if (rightShot) failureScreenshots.push(rightShot);
  }
  const suffix = JSON.stringify({ left: diagLeft, right: diagRight, failureScreenshots });
  if (err instanceof Error) {
    err.message = `${err.message}\nDiagnostics: ${suffix}`;
  }
  throw err;
}

async function connectTwoViewers(left, right, a, b, mode, groupName) {
  const group = await api(a, "POST", "/SyncPlay/New", { GroupName: groupName });
  await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });
  await clickInvite(left, "lab-viewer-b");
  await waitForIncomingCall(right, "lab-viewer-a");
  await clickAccept(right);
  await Promise.all([
    startMediaGesture(left, mode),
    startMediaGesture(right, mode)
  ]);
  return group;
}

async function readAudioVideoBytes(page) {
  return page.evaluate(async () => {
    const pc = window.labPeers.at(-1);
    if (!pc) return null;
    const reports = [...(await pc.getStats()).values()];
    const audio = reports.find(r => r.type === "inbound-rtp" && r.kind === "audio");
    const video = reports.find(r => r.type === "inbound-rtp" && r.kind === "video");
    const remoteEl = document.querySelector(
      'video.jc-call-remote, video[aria-label="Remote video"], video[aria-label*="remote" i], .jc-remote-video video'
    );
    return {
      peerCount: window.labPeers.length,
      connectionState: pc.connectionState,
      iceConnectionState: pc.iceConnectionState,
      audioBytes: audio?.bytesReceived ?? 0,
      videoBytes: video?.bytesReceived ?? 0,
      framesDecoded: video?.framesDecoded ?? 0,
      remoteVideo: remoteEl ? {
        connected: remoteEl.isConnected,
        width: remoteEl.videoWidth,
        height: remoteEl.videoHeight,
        paused: remoteEl.paused,
        readyState: remoteEl.readyState
      } : null,
      fullscreenElement: document.fullscreenElement ? {
        tag: document.fullscreenElement.tagName,
        className: String(document.fullscreenElement.className || "")
      } : null
    };
  });
}

async function waitForInboundProgress(page, kind, previous) {
  await page.waitForFunction(async ({ kind, previous }) => {
    const pc = window.labPeers.at(-1);
    if (!pc) return false;
    const report = [...(await pc.getStats()).values()].find(item =>
      item.type === "inbound-rtp" && item.kind === kind
    );
    return (kind === "video" ? report?.framesDecoded : report?.bytesReceived) > previous;
  }, { kind, previous }, { timeout: 10_000 });
}

async function readPlaybackState(page) {
  return page.evaluate(selector => {
    const video = document.querySelector(selector);
    return {
      hash: location.hash,
      onVideo: /\/video(?:\?|$|\/)/i.test(location.hash || location.pathname),
      hasVideo: !!video,
      paused: video ? video.paused : null,
      ended: video ? video.ended : null,
      currentTime: video ? video.currentTime : 0
    };
  }, players);
}

function sanitizeReceiveStats(stats) {
  return {
    audioBytes: Number(stats.audioBytes),
    audioSamplesReceived: typeof stats.audioSamplesReceived === "number" ? stats.audioSamplesReceived : null,
    audioPacketsReceived: typeof stats.audioPacketsReceived === "number" ? stats.audioPacketsReceived : null,
    videoBytes: Number(stats.videoBytes),
    framesDecoded: Number(stats.framesDecoded)
  };
}

export async function runCoreMediaAndAuthMatrix({
  browser,
  engine,
  mode,
  passwords,
  admin,
  movie,
  screenshotDir
}) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, { engine, mode, allowSyntheticCaptureFallback: allowWebkitFallback }),
    openViewer(browser, b, { engine, mode, allowSyntheticCaptureFallback: allowWebkitFallback })
  ]);

  try {
    const group = await api(a, "POST", "/SyncPlay/New", { GroupName: `Browser lab ${engine} ${mode}` });
    await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });

    await clickInvite(left, "lab-viewer-b");
    await waitForIncomingCall(right, "lab-viewer-a");

    if (mode === "direct") {
      const first = (await api(a, "GET", "/JellyChat/Calls")).call;
      await api(a, "GET", `/JellyChat/Calls/${first.id}/Ice`, undefined, [404]);
      await clickDecline(right);
      await clickInvite(left, "lab-viewer-b");
      await waitForIncomingCall(right, "lab-viewer-a");
    }

    await clickAccept(right);
    await Promise.all([
      startMediaGesture(left, mode),
      startMediaGesture(right, mode)
    ]);

    const [statsA, statsB] = await Promise.all([
      mediaStats(left.page, mode, engine),
      mediaStats(right.page, mode, engine)
    ]);

    const shots = [];
    const leftShot = await exportScreenshot(left.page, screenshotDir, engine, `${mode}-connected-left`);
    const rightShot = await exportScreenshot(right.page, screenshotDir, engine, `${mode}-connected-right`);
    if (leftShot) shots.push(leftShot);
    if (rightShot) shots.push(rightShot);

    const active = (await api(a, "GET", "/JellyChat/Calls")).call;
    assert.equal(active.accepted, true);
    await api(admin, "GET", `/JellyChat/Calls/${active.id}/Ice`, undefined, [403]);
    await api(admin, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });
    try {
      const outsider = await api(admin, "GET", `/JellyChat/Calls?callId=${active.id}&after=0`);
      assert.equal(outsider.call, null);
      assert.deepEqual(outsider.signals, []);
      await api(admin, "POST", "/JellyChat/Calls", { kind: "accept", callId: active.id }, [404]);
      await api(admin, "GET", `/JellyChat/Calls/${active.id}/Ice`, undefined, [404]);
    } finally {
      await api(admin, "POST", "/SyncPlay/Leave");
    }

    await api(a, "POST", "/JellyChat/Events", { type: "chat.message", text: "Ordinary chat during call" });
    const sync = await api(b, "GET", "/JellyChat/Sync");
    assert.ok(sync.Events.some(event => event.Text === "Ordinary chat during call"));
    assert.ok(sync.Events.every(event =>
      ["chat.message", "playback.play", "playback.start", "playback.pause", "playback.seek"].includes(event.Type)
    ));

    let playbackAfterHangup = null;
    let cameraOffAvatars = false;
    if (mode === "direct") {
      await toggleMic(left, "off");
      assert.equal(
        await left.page.evaluate(() => window.labTracks.find(track => track.kind === "audio")?.readyState),
        "ended"
      );
      await toggleMic(left, "on");

      await toggleCamera(left, "off");
      assert.equal(
        await left.page.evaluate(() => window.labTracks.find(track => track.kind === "video")?.readyState),
        "ended"
      );
      const ownAvatar = left.panel.getByRole("img", { name: "Your camera is off" });
      const peerAvatar = right.panel.getByRole("img", { name: "Camera off for lab-viewer-a" });
      await Promise.all([
        ownAvatar.waitFor({ state: "visible", timeout: 5000 }),
        peerAvatar.waitFor({ state: "visible", timeout: 5000 })
      ]);
      assert.equal(await ownAvatar.locator(".jc-av").textContent(), "Y");
      assert.equal(await peerAvatar.locator(".jc-av").textContent(), "L");
      const peerVideo = right.panel.locator("video.jc-call-remote");
      assert.equal(await peerVideo.getAttribute("aria-hidden"), "true");
      const offStats = await readAudioVideoBytes(right.page);
      await waitForInboundProgress(right.page, "audio", offStats.audioBytes);
      for (const [view, role] of [[left, "local"], [right, "peer"]]) {
        const shot = await exportScreenshot(view.page, screenshotDir, engine, `camera-off-${role}`);
        if (shot) shots.push(shot);
      }
      await toggleCamera(left, "on");
      await Promise.all([
        ownAvatar.waitFor({ state: "hidden" }),
        peerAvatar.waitFor({ state: "hidden" }),
        peerVideo.waitFor({ state: "visible" })
      ]);
      assert.equal(await peerVideo.getAttribute("aria-hidden"), null);
      const resumed = await readAudioVideoBytes(right.page);
      await waitForInboundProgress(right.page, "video", resumed.framesDecoded);
      cameraOffAvatars = true;

      await startPlayback(a, movie, left.page, right.page);
      await checkPlaybackControls(a, b, left.page, right.page);
      const [beforeLeft, beforeRight] = await Promise.all([
        left.page.locator(players).first().evaluate(video => video.currentTime),
        right.page.locator(players).first().evaluate(video => video.currentTime)
      ]);
      await revealCallControls(left.page);
      const endCall = left.panel.getByRole("button", { name: "End call", exact: true });
      const expandedTarget = await endCall.boundingBox();
      assert.ok(
        expandedTarget && expandedTarget.width >= 40 && expandedTarget.height >= 40,
        `Expanded hang-up target must be at least 40×40: ${JSON.stringify(expandedTarget)}`
      );
      await left.panel.getByRole("button", { name: "Collapse call overlay" }).click();
      await left.panel.getByRole("button", { name: "Expand call overlay" }).waitFor({ state: "visible" });
      const collapsedTarget = await endCall.boundingBox();
      assert.ok(
        collapsedTarget && collapsedTarget.width >= 40 && collapsedTarget.height >= 40,
        `Collapsed hang-up target must be at least 40×40: ${JSON.stringify(collapsedTarget)}`
      );
      await endCall.focus();
      await endCall.press("Enter");
      await Promise.all([assertReleased(left.page), assertReleased(right.page)]);
      await Promise.all([
        left.page.waitForFunction(({ selector, prev }) => {
          const video = document.querySelector(selector);
          return video && !video.paused && !video.ended && video.currentTime > prev + 0.25;
        }, { selector: players, prev: beforeLeft }),
        right.page.waitForFunction(({ selector, prev }) => {
          const video = document.querySelector(selector);
          return video && !video.paused && !video.ended && video.currentTime > prev + 0.25;
        }, { selector: players, prev: beforeRight })
      ]);
      const [afterLeft, afterRight] = await Promise.all([
        readPlaybackState(left.page),
        readPlaybackState(right.page)
      ]);
      assert.equal(afterLeft.hasVideo && !afterLeft.paused && !afterLeft.ended, true);
      assert.equal(afterRight.hasVideo && !afterRight.paused && !afterRight.ended, true);
      assert.ok(
        afterLeft.currentTime > beforeLeft + 0.25,
        `Left playback did not advance after hangup (${beforeLeft} -> ${afterLeft.currentTime})`
      );
      assert.ok(
        afterRight.currentTime > beforeRight + 0.25,
        `Right playback did not advance after hangup (${beforeRight} -> ${afterRight.currentTime})`
      );
      const driftSeconds = Math.abs(afterLeft.currentTime - afterRight.currentTime);
      assert.ok(
        driftSeconds < 1.5,
        `Left and right playback diverged after hangup (drift=${driftSeconds.toFixed(2)}s)`
      );
      playbackAfterHangup = {
        leftAdvanced: afterLeft.currentTime > beforeLeft + 0.25,
        rightAdvanced: afterRight.currentTime > beforeRight + 0.25,
        synchronized: driftSeconds < 1.5,
        leftBeforeSeconds: Number(beforeLeft.toFixed(3)),
        leftAfterSeconds: Number(afterLeft.currentTime.toFixed(3)),
        rightBeforeSeconds: Number(beforeRight.toFixed(3)),
        rightAfterSeconds: Number(afterRight.currentTime.toFixed(3)),
        driftSeconds: Number(driftSeconds.toFixed(3))
      };
      assert.equal((await api(a, "GET", "/JellyChat/Room")).InGroup, true);
      assert.equal((await api(b, "GET", "/JellyChat/Room")).InGroup, true);
    } else if (mode === "relay-tls") {
      await logout(b);
      await api(b, "GET", `/JellyChat/Calls/${active.id}/Ice`, undefined, [401]);
      await api(b, "POST", "/JellyChat/Calls", { kind: "end", callId: active.id }, [401]);
      await Promise.all([assertReleased(left.page), assertReleased(right.page)]);
      await api(a, "GET", `/JellyChat/Calls/${active.id}/Ice`, undefined, [404]);
    } else {
      await hangUp(left);
      await Promise.all([assertReleased(left.page), assertReleased(right.page)]);
    }

    return {
      status: "passed",
      captureLeft: statsA.captureKind,
      captureRight: statsB.captureKind,
      transportLeft: `${statsA.local}/${statsA.relayProtocol ?? "direct"}`,
      transportRight: `${statsB.local}/${statsB.relayProtocol ?? "direct"}`,
      receiveStats: {
        left: sanitizeReceiveStats(statsA),
        right: sanitizeReceiveStats(statsB)
      },
      ...(playbackAfterHangup ? { cameraOffAvatars, playbackAfterHangup } : {}),
      screenshots: shots
    };
  } catch (err) {
    await captureFailureDiagnostics(err, {
      screenshotDir,
      engine,
      label: `media-${mode}`,
      left,
      right
    });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}

export async function runRenewalScenario({ browser, engine, passwords, screenshotDir }) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, {
      engine,
      mode: "relay-udp",
      shortIceTtlSeconds: 6,
      allowSyntheticCaptureFallback: allowWebkitFallback
    }),
    openViewer(browser, b, {
      engine,
      mode: "relay-udp",
      shortIceTtlSeconds: 6,
      allowSyntheticCaptureFallback: allowWebkitFallback
    })
  ]);

  try {
    await connectTwoViewers(left, right, a, b, "relay-udp", `Browser renewal ${engine}`);
    await Promise.all([
      mediaStats(left.page, "relay-udp", engine),
      mediaStats(right.page, "relay-udp", engine)
    ]);

    const beforeBytes = await readAudioVideoBytes(left.page);
    await Promise.all([left.page, right.page].map(page =>
      page.waitForFunction(
        () => window.labIceRequests.filter(req => req.status === 200).length >= 2 || window.labSetConfigurationCalls >= 1,
        { timeout: 20_000 }
      )
    ));

    await new Promise(resolve => setTimeout(resolve, 1500));
    const afterBytes = await readAudioVideoBytes(left.page);
    assert.ok(
      afterBytes && beforeBytes && afterBytes.videoBytes > beforeBytes.videoBytes,
      "Media bytes stopped advancing after TURN credential renewal."
    );

    const renewalTelemetry = await Promise.all([left.page, right.page].map(page =>
      page.evaluate(() => ({
        iceFetches: window.labIceRequests.length,
        setConfigCalls: window.labSetConfigurationCalls
      }))
    ));

    const active = (await api(a, "GET", "/JellyChat/Calls")).call;
    await api(b, "POST", "/SyncPlay/Leave");
    await api(b, "GET", `/JellyChat/Calls/${active.id}/Ice`, undefined, [403, 404]);

    const shot = await exportScreenshot(left.page, screenshotDir, engine, "renewal-verified-left");
    await Promise.all([assertReleased(left.page), assertReleased(right.page)]);

    return {
      status: "passed",
      renewalTelemetry,
      screenshots: shot ? [shot] : []
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "renewal", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}

export async function runReconnectScenario({ browser, engine, passwords, movie, screenshotDir }) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, { engine, mode: "direct", allowSyntheticCaptureFallback: allowWebkitFallback }),
    openViewer(browser, b, { engine, mode: "direct", allowSyntheticCaptureFallback: allowWebkitFallback })
  ]);

  try {
    await connectTwoViewers(left, right, a, b, "direct", `Browser reconnect ${engine}`);
    await Promise.all([
      mediaStats(left.page, "direct", engine),
      mediaStats(right.page, "direct", engine)
    ]);
    await startPlayback(a, movie, left.page, right.page);

    const beforeRecovery = await readAudioVideoBytes(left.page);
    await right.context.setOffline(true);
    await new Promise(resolve => setTimeout(resolve, 1500));

    const iceStateDuringOffline = await right.page.evaluate(() => window.labPeers.at(-1)?.iceConnectionState);
    let probedDisconnect = false;
    if (iceStateDuringOffline === "connected" || iceStateDuringOffline === "completed") {
      probedDisconnect = await right.page.evaluate(() => window.labProbeIceDisconnect("disconnected"));
      // Wait past defaultIceDisconnectGraceMs (2500 ms) so CallClient initiates ICE restart.
      await new Promise(resolve => setTimeout(resolve, 3000));
    }

    const shots = [];
    const reconnectShot = await exportScreenshot(right.page, screenshotDir, engine, "reconnecting-right");
    if (reconnectShot) shots.push(reconnectShot);

    await right.context.setOffline(false);
    if (probedDisconnect) {
      await right.page.evaluate(() => window.labProbeIceDisconnect(null));
    }

    await right.page.waitForFunction(
      () => {
        const pc = window.labPeers.at(-1);
        return pc && pc.connectionState === "connected";
      },
      { timeout: 20_000 }
    );

    const statsAfter = await mediaStats(left.page, "direct", engine, 20_000);
    await new Promise(resolve => setTimeout(resolve, 1500));
    const afterRecovery = await readAudioVideoBytes(left.page);
    assert.ok(
      afterRecovery && beforeRecovery && afterRecovery.videoBytes > beforeRecovery.videoBytes,
      "Remote video bytes did not continue advancing after reconnect."
    );

    const iceRestartsObserved = (await left.page.evaluate(() => window.labIceRestarts))
      + (await right.page.evaluate(() => window.labIceRestarts));
    const recoveredShot = await exportScreenshot(right.page, screenshotDir, engine, "reconnected-right");
    if (recoveredShot) shots.push(recoveredShot);

    await hangUp(left);
    await Promise.all([assertReleased(left.page), assertReleased(right.page)]);

    return {
      status: "passed",
      probedDisconnect,
      iceRestartsObserved,
      transportAfter: `${statsAfter.local}/${statsAfter.remote}`,
      screenshots: shots
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "reconnect", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}

export async function runLayoutsAndFullscreenScenario({
  browser,
  engine,
  passwords,
  movie,
  screenshotDir
}) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, {
      engine,
      mode: "direct",
      viewportMode: "desktop",
      allowSyntheticCaptureFallback: allowWebkitFallback
    }),
    openViewer(browser, b, {
      engine,
      mode: "direct",
      viewportMode: "mobile",
      allowSyntheticCaptureFallback: allowWebkitFallback
    })
  ]);

  try {
    await connectTwoViewers(left, right, a, b, "direct", `Browser layout ${engine}`);
    await Promise.all([
      mediaStats(left.page, "direct", engine),
      mediaStats(right.page, "direct", engine)
    ]);
    // A transcoding player's duration can initially describe the available segments.
    const fixture = await api(a, "GET", `/Users/${a.userId}/Items/${movie}`);
    assert.ok(
      fixture.RunTimeTicks >= 600_000_000,
      "The indexed synthetic playback fixture must be at least 60 seconds. Regenerate it with infra/dev fixture."
    );
    await startPlayback(a, movie, left.page, right.page);

    const desktopAudit = await auditUiPrinciples(left.page, { viewportMode: "desktop", duringPlayback: true });
    const mobileAudit = await auditUiPrinciples(right.page, { viewportMode: "mobile", duringPlayback: true });

    // Open the audio/devices/placement popover if present to verify independent call vs movie volume.
    const popoverBtn = left.panel.getByRole("button", {
      name: /Audio levels, devices, and placement|Audio.*placement|Call settings/i
    }).first();
    let openedPopover = false;
    if (await popoverBtn.isVisible().catch(() => false)) {
      await popoverBtn.click();
      openedPopover = true;
    }

    const callVolumeSlider = left.page.locator(
      '.jc-call input[type="range"][aria-label*="Call volume" i], '
      + '.jc-call input[type="range"][aria-label*="volume" i], '
      + '.jc-call [role="slider"][aria-label*="volume" i]'
    ).first();
    let volumeIndependent = null;
    if (await callVolumeSlider.isVisible().catch(() => false)) {
      const movieVolBefore = await left.page.locator(players).first().evaluate(v => v.volume);
      await callVolumeSlider.evaluate(el => {
        if (el instanceof HTMLInputElement && el.type === "range") {
          const min = parseFloat(el.min || "0");
          const max = parseFloat(el.max || "1");
          el.value = String((min + max) / 2);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      const movieVolAfter = await left.page.locator(players).first().evaluate(v => v.volume);
      assert.equal(movieVolAfter, movieVolBefore, "Adjusting call volume altered movie playback volume.");
      volumeIndependent = true;
    }
    if (openedPopover) {
      await popoverBtn.click().catch(() => {});
    }

    // Verify wheel events over the JellyChat surface do not alter movie volume or pause playback.
    const movieStateBefore = await left.page.locator(players).first().evaluate(v => ({
      volume: v.volume,
      paused: v.paused
    }));
    const surfaceBox = await left.panel.boundingBox();
    if (surfaceBox) {
      await left.page.mouse.move(surfaceBox.x + surfaceBox.width / 2, surfaceBox.y + surfaceBox.height / 2);
      await left.page.mouse.wheel(0, 120);
      await new Promise(resolve => setTimeout(resolve, 250));
      const movieStateAfter = await left.page.locator(players).first().evaluate(v => ({
        volume: v.volume,
        paused: v.paused
      }));
      assert.equal(movieStateAfter.volume, movieStateBefore.volume, "Wheel inside call surface changed movie volume.");
      assert.equal(movieStateAfter.paused, movieStateBefore.paused, "Wheel inside call surface toggled movie playback.");
    }

    const shots = [];
    const desktopShot = await exportScreenshot(left.page, screenshotDir, engine, "desktop-playback-left");
    const mobileShot = await exportScreenshot(right.page, screenshotDir, engine, "mobile-playback-right");
    if (desktopShot) shots.push(desktopShot);
    if (mobileShot) shots.push(mobileShot);

    // Tablet landscape with the chat dock closed, so its background cannot mask a gap.
    const closeChat = left.page.getByRole("button", { name: "Close chat", exact: true });
    if (await closeChat.isVisible()) await closeChat.click();
    await left.page.setViewportSize({ width: 1180, height: 820 });
    await left.page.waitForFunction(() => !document.documentElement.hasAttribute("data-jc-dock"));
    const pageColor = () => left.page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    const beforeColor = await pageColor();
    // SyncPlay can briefly pause either viewer while the player layout settles.
    await Promise.all([left.page, right.page].map(page => page.waitForFunction(selector => {
      const video = document.querySelector(selector);
      return video && !video.paused && !video.ended;
    }, players, { timeout: 12_000 })));

    // Fullscreen verification via Jellyfin's player fullscreen button (no HTML fallback).
    const [beforeFs, beforeFsRight, movieBeforeFsLeft, movieBeforeFsRight] = await Promise.all([
      readAudioVideoBytes(left.page),
      readAudioVideoBytes(right.page),
      readPlaybackState(left.page),
      readPlaybackState(right.page)
    ]);
    assert.equal(
      movieBeforeFsLeft.onVideo && !movieBeforeFsLeft.paused && !movieBeforeFsLeft.ended,
      true,
      `Expected left viewer to be actively playing before fullscreen: ${JSON.stringify(movieBeforeFsLeft)}`
    );
    assert.equal(
      movieBeforeFsRight.onVideo && !movieBeforeFsRight.paused && !movieBeforeFsRight.ended,
      true,
      `Expected right viewer to be actively playing before fullscreen: ${JSON.stringify(movieBeforeFsRight)}`
    );

    const fsBtn = left.page.locator(
      '.videoOsdBottom .btnFullscreen:visible, .btnFullscreen:visible, button[aria-label*="fullscreen" i]:visible, button[title*="fullscreen" i]:visible'
    ).first();
    const playerBox = await left.page.locator(".videoPlayerContainer").first().boundingBox().catch(() => null);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (playerBox) {
        await left.page.mouse.move(
          playerBox.x + playerBox.width * (0.55 + attempt * 0.05),
          playerBox.y + playerBox.height * 0.65
        );
      }
      if (await fsBtn.isVisible().catch(() => false)) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await fsBtn.waitFor({ state: "visible", timeout: 5000 });
    await fsBtn.click({ timeout: 5000 });
    const fullscreenEntered = await left.page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    assert.equal(fullscreenEntered, true, "Clicking Jellyfin player fullscreen button did not enter fullscreen.");
    const fullscreenStart = await left.page.evaluate(() => performance.now());
    await left.page.mouse.move(600, 400);

    let inFs = null;
    let inFsRight = null;
    let movieInFsLeft = null;
    let movieInFsRight = null;
    let advanced = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      [inFs, inFsRight, movieInFsLeft, movieInFsRight] = await Promise.all([
        readAudioVideoBytes(left.page),
        readAudioVideoBytes(right.page),
        readPlaybackState(left.page),
        readPlaybackState(right.page)
      ]);
      const leftMediaAdvancing = !!(
        inFs && beforeFs
        && inFs.peerCount === beforeFs.peerCount
        && inFs.connectionState === "connected"
        && inFs.videoBytes > beforeFs.videoBytes
        && inFs.framesDecoded > beforeFs.framesDecoded
        && inFs.audioBytes > beforeFs.audioBytes
        && inFs.remoteVideo?.connected
        && inFs.remoteVideo.width > 0
      );
      const rightMediaAdvancing = !!(
        inFsRight && beforeFsRight
        && inFsRight.peerCount === beforeFsRight.peerCount
        && inFsRight.connectionState === "connected"
        && inFsRight.videoBytes > beforeFsRight.videoBytes
        && inFsRight.framesDecoded > beforeFsRight.framesDecoded
        && inFsRight.audioBytes > beforeFsRight.audioBytes
      );
      const bothPlaying = !!(
        movieInFsLeft?.onVideo && !movieInFsLeft.paused && !movieInFsLeft.ended
        && movieInFsLeft.currentTime > movieBeforeFsLeft.currentTime + 0.1
        && movieInFsRight?.onVideo && !movieInFsRight.paused && !movieInFsRight.ended
        && movieInFsRight.currentTime > movieBeforeFsRight.currentTime + 0.1
      );
      if (leftMediaAdvancing && rightMediaAdvancing && bothPlaying) {
        advanced = true;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }

    if (!advanced) {
      const fsFailureShot = await exportScreenshot(left.page, screenshotDir, engine, "fullscreen-failure-left")
        .catch(() => null);
      throw new Error(
        `Call audio/video and simultaneous playback did not keep advancing on the same RTCPeerConnection in fullscreen: ${JSON.stringify({
          beforeFs,
          inFs,
          beforeFsRight,
          inFsRight,
          movieBeforeFsLeft,
          movieInFsLeft,
          movieBeforeFsRight,
          movieInFsRight,
          fsFailureShot
        })}`
      );
    }

    const fullscreenSamePeer = inFs.peerCount === beforeFs.peerCount;
    const fullscreenFramesDelta = inFs.framesDecoded - beforeFs.framesDecoded;
    const fullscreenOverlayVisible = await left.panel.isVisible().catch(() => false);
    assert.equal(fullscreenOverlayVisible, true, "Expected call overlay to remain visible in fullscreen.");
    // The reported gap appeared several seconds after entry, as the controls faded.
    await left.page.waitForFunction(start => {
      if (performance.now() - start < 7000) return false;
      const controls = document.querySelector(".videoOsdBottom");
      return !controls || !controls.getBoundingClientRect().height || Number(getComputedStyle(controls).opacity) < 0.1;
    }, fullscreenStart, { polling: 150, timeout: 15_000 });
    await left.page.waitForFunction(() => {
      const panel = document.querySelector(".jc-call[data-controls-hidden]");
      if (!panel) return false;
      const stage = panel.querySelector(".jc-call-stage");
      const grip = panel.querySelector(".jc-call-resize");
      return stage && grip && getComputedStyle(grip).pointerEvents === "none"
        && Math.abs(panel.offsetHeight - stage.offsetHeight) <= 1;
    }, null, { timeout: 6000 });
    const fullscreenLayout = await left.page.evaluate(() => {
      const player = document.querySelector(".videoPlayerContainer").getBoundingClientRect();
      return {
        fullscreen: document.fullscreenElement === document.documentElement,
        top: player.top,
        bottom: player.bottom,
        height: window.innerHeight,
        overlay: document.querySelector(".jc-call-stage")?.getBoundingClientRect().height > 1
      };
    });
    assert.ok(fullscreenLayout.fullscreen && fullscreenLayout.overlay);
    assert.ok(Math.abs(fullscreenLayout.top) <= 1 && Math.abs(fullscreenLayout.bottom - fullscreenLayout.height) <= 1,
      `Fullscreen player left a gap after the controls faded: ${JSON.stringify(fullscreenLayout)}`);
    assert.equal(await pageColor(), "rgb(0, 0, 0)");
    const fsShot = await exportScreenshot(left.page, screenshotDir, engine, "fullscreen-left");
    if (fsShot) shots.push(fsShot);

    // Drag after the player goes idle, when a stray tap or swipe could dismiss fullscreen.
    const { start, resized } = await dragCallLarger(left.page, left.panel, { pixels: 160, touch: engine === "chromium" });
    assert.ok(Math.abs(resized.width - start.width - 160) <= 2, "Fullscreen drag did not reach its target width");
    assert.ok(await left.page.evaluate(() => !!document.fullscreenElement), "Resizing closed fullscreen");
    assert.equal(await pageColor(), "rgb(0, 0, 0)");
    await left.page.evaluate(() => document.exitFullscreen?.().catch(() => {}));
    const fullscreenExited = await left.page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    assert.equal(fullscreenExited, true, "Expected fullscreen exit to clear document.fullscreenElement.");
    assert.equal(await pageColor(), beforeColor, "Fullscreen background remained after exit.");
    assert.equal((await left.panel.boundingBox()).width, resized.width, "Leaving fullscreen reset the call width");
    await Promise.all([mediaStats(left.page, "direct", engine), mediaStats(right.page, "direct", engine)]);

    const [movieAfterFsLeft, movieAfterFsRight] = await Promise.all([
      readPlaybackState(left.page),
      readPlaybackState(right.page)
    ]);
    assert.equal(
      movieAfterFsLeft.onVideo && !movieAfterFsLeft.paused && !movieAfterFsLeft.ended,
      true,
      `Expected left viewer playback to remain active after fullscreen: ${JSON.stringify(movieAfterFsLeft)}`
    );
    assert.equal(
      movieAfterFsRight.onVideo && !movieAfterFsRight.paused && !movieAfterFsRight.ended,
      true,
      `Expected right viewer playback to remain active after fullscreen: ${JSON.stringify(movieAfterFsRight)}`
    );

    await hangUp(left);
    await Promise.all([assertReleased(left.page), assertReleased(right.page)]);

    return {
      status: "passed",
      desktopAudit: {
        controlCount: desktopAudit.controlCount,
        themeVarCount: desktopAudit.themeVarCount,
        transitionAllElements: desktopAudit.transitionAllElements
      },
      mobileAudit: {
        controlCount: mobileAudit.controlCount,
        themeVarCount: mobileAudit.themeVarCount,
        transitionAllElements: mobileAudit.transitionAllElements
      },
      volumeIndependent,
      fullscreenEntered,
      fullscreenOverlayVisible,
      fullscreenSamePeer,
      fullscreenFramesDelta,
      fullscreenResize: { before: start.width, after: resized.width },
      screenshots: shots
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "layouts", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}

export async function runPermissionDeniedScenario({ browser, engine, passwords, screenshotDir }) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, { engine, mode: "direct", allowSyntheticCaptureFallback: allowWebkitFallback }),
    openViewer(browser, b, { engine, mode: "direct", denyCapture: true, allowSyntheticCaptureFallback: false })
  ]);

  try {
    const group = await api(a, "POST", "/SyncPlay/New", { GroupName: `Browser denied ${engine}` });
    await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });

    await clickInvite(left, "lab-viewer-b");
    await waitForIncomingCall(right, "lab-viewer-a");
    await clickAccept(right);
    await startMediaGesture(right, "direct");

    await right.page.waitForFunction(() => window.labCaptureCalls >= 1, { timeout: 10_000 });
    assert.equal(await right.page.evaluate(() => window.labTracks.length), 0);
    assert.deepEqual(await right.page.evaluate(() => window.labPageErrors), []);

    const statusText = await right.page.locator(
      '.jc-call .jc-call-alert, .jc-call output, .jc-call [role="alert"], .jc-call [role="status"]'
    ).first().textContent().catch(() => "");
    assert.ok(statusText && statusText.trim().length > 0, "Expected accessible status message after permission denial.");

    const shot = await exportScreenshot(right.page, screenshotDir, engine, "permission-denied-right");

    await hangUp(left).catch(() => {});
    await right.page.waitForFunction(() => window.labPeers.every(pc => pc.connectionState === "closed"));

    return {
      status: "passed",
      statusText: statusText.trim(),
      screenshots: shot ? [shot] : []
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "permission-denied", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}

export async function runDisabledChatOnlyScenario({ browser, engine, passwords, movie, screenshotDir }) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  const config = await api(a, "GET", "/JellyChat/Config");
  if (config.CallsEnabled) {
    await Promise.all([logout(a), logout(b)]);
    return {
      status: "skipped",
      reason: "CallsEnabled is true; run with JELLYCHAT_CALLS_ENABLED=false to verify disabled chat-only mode."
    };
  }

  const [left, right] = await Promise.all([
    openViewer(browser, a, { engine, mode: "direct" }),
    openViewer(browser, b, { engine, mode: "direct" })
  ]);

  try {
    const group = await api(a, "POST", "/SyncPlay/New", { GroupName: `Browser chat-only ${engine}` });
    await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });
    await startPlayback(a, movie, left.page, right.page);

    await ensureChatOpen(left.page);
    await api(a, "POST", "/JellyChat/Events", { type: "chat.message", text: "Chat works with calls disabled" });
    const sync = await api(b, "GET", "/JellyChat/Sync");
    assert.ok(sync.Events.some(event => event.Text === "Chat works with calls disabled"));

    assert.equal(await left.page.evaluate(() => window.labCaptureCalls), 0);
    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 0);
    assert.equal(await left.page.evaluate(() => window.labCallRequests.length), 0);
    assert.equal(await right.page.evaluate(() => window.labCallRequests.length), 0);
    assert.equal(await left.page.locator("button.jc-call-trigger, aside.jc-call").count(), 0);
    assert.equal(
      await left.page.getByRole("button", { name: /Invite\s+lab-viewer-b|Start a video call|Start camera/i }).count(),
      0
    );

    const shot = await exportScreenshot(left.page, screenshotDir, engine, "calls-disabled-chat-only");
    return {
      status: "passed",
      screenshots: shot ? [shot] : []
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "disabled", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}
