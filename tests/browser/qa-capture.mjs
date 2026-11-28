import assert from "node:assert/strict";
import {
  api,
  assertReleased,
  callSurface,
  clickAccept,
  clickInvite,
  collectUiDiagnostics,
  exportScreenshot,
  hangUp,
  login,
  logout,
  mediaStats,
  openViewer,
  startMediaGesture,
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

export async function runQaCaptureScenario({ browser, engine, passwords, screenshotDir }) {
  const [a, b] = await Promise.all([login(passwords, "lab-viewer-a"), login(passwords, "lab-viewer-b")]);
  assert.equal((await api(a, "GET", "/JellyChat/Config")).CallsEnabled, true);

  const [left, right] = await Promise.all([
    openViewer(browser, a, { engine, mode: "direct", allowSyntheticCaptureFallback: allowWebkitFallback }),
    openViewer(browser, b, { engine, mode: "direct", allowSyntheticCaptureFallback: allowWebkitFallback })
  ]);

  try {
    // Deterministically deny only the first getUserMedia attempt on the callee while
    // allowing a later deliberate retry to invoke the real/lab media capture path.
    await right.page.evaluate(() => {
      const mediaDevices = navigator.mediaDevices;
      const harnessGetUserMedia = mediaDevices.getUserMedia.bind(mediaDevices);
      let attempt = 0;
      window.qaCaptureAttempts = [];

      const wrapped = async (constraints) => {
        attempt += 1;
        const callCount = (window.labCaptureCalls ?? 0) + 1;
        if (attempt === 1) {
          window.labCaptureCalls = callCount;
          window.labCaptureKind = "denied";
          window.qaCaptureAttempts.push({ attempt, outcome: "denied", at: Date.now() });
          throw new DOMException(
            "Permission denied for camera Synthetic-Cam-01 (deviceId=qa-secret-device-01)",
            "NotAllowedError"
          );
        }
        const stream = await harnessGetUserMedia(constraints);
        window.qaCaptureAttempts.push({
          attempt,
          outcome: window.labCaptureKind || "native",
          at: Date.now()
        });
        return stream;
      };

      try {
        mediaDevices.getUserMedia = wrapped;
      } catch {
        Object.defineProperty(mediaDevices, "getUserMedia", {
          configurable: true,
          value: wrapped
        });
      }
    });

    const group = await api(a, "POST", "/SyncPlay/New", { GroupName: `Browser qa-capture ${engine}` });
    await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });

    await clickInvite(left, "lab-viewer-b");
    await waitForIncomingCall(right, "lab-viewer-a");

    // Invite arrival must not trigger capture on either side.
    assert.equal(await left.page.evaluate(() => window.labCaptureCalls), 0);
    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 0);

    await clickAccept(right);

    const rightOverlay = callSurface(right.page);
    const startCaptureBtn = rightOverlay.getByRole("button", {
      name: /^Start camera & mic$/i
    }).first();
    await startCaptureBtn.waitFor({ state: "visible", timeout: 15_000 });

    // Acceptance alone must never trigger capture or peer creation.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.equal(await left.page.evaluate(() => window.labCaptureCalls), 0, "Initiator captured before explicit gesture.");
    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 0, "Callee captured on accept before explicit gesture.");
    assert.equal(await right.page.evaluate(() => window.labPeers.length), 0);
    assert.equal(await right.page.evaluate(() => window.labTracks.length), 0);

    // First deliberate capture attempt on callee is denied.
    const denyClickedAt = Date.now();
    await startCaptureBtn.click();
    await right.page.waitForFunction(() => window.labCaptureCalls === 1, undefined, { timeout: 10_000 });

    const alertLocator = rightOverlay.locator('.jc-call-alert, [role="alert"], output[aria-live="polite"]').last();
    await alertLocator.waitFor({ state: "visible", timeout: 10_000 });
    const deniedStatusText = ((await alertLocator.textContent()) || "").trim();

    assert.ok(deniedStatusText.length > 0, "Expected accessible recovery guidance after capture denial.");
    assert.notEqual(deniedStatusText, "Unable to complete the call action.");
    assert.match(deniedStatusText, /blocked|permission/i);
    assert.match(deniedStatusText, /browser settings/i);
    assert.match(deniedStatusText, /try again/i);
    assert.ok(!/NotAllowedError|DOMException|Synthetic-Cam-01|qa-secret-device-01/i.test(deniedStatusText));

    const retryCaptureBtn = rightOverlay.getByRole("button", {
      name: /^Retry camera & mic$/i
    }).first();
    await retryCaptureBtn.waitFor({ state: "visible", timeout: 10_000 });

    assert.equal(await rightOverlay.getAttribute("data-phase"), "precapture");
    assert.equal(await right.page.evaluate(() => window.labTracks.length), 0);
    assert.equal(await right.page.evaluate(() => window.labPeers.length), 0);
    assert.deepEqual(await right.page.evaluate(() => window.labPageErrors), []);

    const shots = [];
    const deniedShot = await exportScreenshot(right.page, screenshotDir, engine, "qa-capture-denied-right");
    if (deniedShot) shots.push(deniedShot);

    // Trigger environment/device events and wait 1.5s to ensure denial handling never auto-retries.
    await right.page.evaluate(() => {
      navigator.mediaDevices?.dispatchEvent?.(new Event("devicechange"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 1, "Capture auto-retried without explicit user gesture.");
    assert.equal(await right.page.evaluate(() => window.labTracks.length), 0);
    assert.equal(await right.page.evaluate(() => window.labPeers.length), 0);

    // Deliberate retry on callee and capture start on initiator establish a real call.
    await right.page.waitForFunction(() => {
      const btn = [...document.querySelectorAll(".jc-call button")].find((el) =>
        /Retry camera & mic/i.test(el.textContent || el.getAttribute("aria-label") || "")
      );
      return !!btn && !btn.hasAttribute("disabled");
    }, undefined, { timeout: 5_000 });

    const retryClickedAt = Date.now();
    await Promise.all([
      retryCaptureBtn.click(),
      startMediaGesture(left, "direct")
    ]);

    await right.page.waitForFunction(() => window.labCaptureCalls === 2, undefined, { timeout: 10_000 });
    const [statsLeft, statsRight] = await Promise.all([
      mediaStats(left.page, "direct", engine),
      mediaStats(right.page, "direct", engine)
    ]);

    const attempts = await right.page.evaluate(() => window.qaCaptureAttempts);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].outcome, "denied");
    assert.notEqual(attempts[1].outcome, "denied");
    assert.ok(attempts[1].at > attempts[0].at, "Expected explicit retry timestamp to follow initial denial.");
    assert.ok(retryClickedAt - denyClickedAt >= 1500, "Expected post-denial idle window before explicit retry.");
    assert.equal(await left.page.evaluate(() => window.labCaptureCalls), 1);
    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 2);
    assert.ok(await right.page.evaluate(() => window.labTracks.length >= 2));

    const connectedShot = await exportScreenshot(right.page, screenshotDir, engine, "qa-capture-retry-connected-right");
    if (connectedShot) shots.push(connectedShot);

    // Hang up and verify timely cleanup of tracks, peers, and final capture counts.
    const cleanupStartedAt = Date.now();
    await hangUp(left);
    await Promise.all([assertReleased(left.page), assertReleased(right.page)]);
    const cleanupDurationMs = Date.now() - cleanupStartedAt;

    assert.ok(cleanupDurationMs < 15_000, `Call cleanup took too long (${cleanupDurationMs}ms).`);
    assert.equal(await left.page.evaluate(() => window.labCaptureCalls), 1);
    assert.equal(await right.page.evaluate(() => window.labCaptureCalls), 2);
    assert.deepEqual(await left.page.evaluate(() => window.labPageErrors), []);
    assert.deepEqual(await right.page.evaluate(() => window.labPageErrors), []);

    return {
      status: "passed",
      deniedStatusText,
      captureCounts: { left: 1, right: 2 },
      captureRightRetryKind: statsRight.captureKind,
      captureLeftKind: statsLeft.captureKind,
      cleanupDurationMs,
      screenshots: shots
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "qa-capture", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}
