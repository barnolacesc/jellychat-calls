import assert from "node:assert/strict";
import {
  api,
  assertReleased,
  auditUiPrinciples,
  clickAccept,
  clickInvite,
  collectUiDiagnostics,
  dragCallLarger,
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
  waitForIncomingCall
} from "./harness.mjs";

const allowWebkitFallback = process.env.JELLYCHAT_ALLOW_WEBKIT_SYNTHETIC_CAPTURE !== "false";

const portraitTopPresets = [
  { id: "top-left", label: "Top left", horizontal: "left" },
  { id: "top-right", label: "Top right", horizontal: "right" }
];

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

function boxesOverlap(a, b) {
  const xOverlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const yOverlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return xOverlap > 2 && yOverlap > 2;
}

async function readActiveCaption(page, videoSelector) {
  return page.evaluate((selector) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const interactiveGuard =
      "button, a, input, select, textarea, [role='button'], [role='menu'], [role='menuitem'], [role='dialog'], .videoOsdBottom, .osdHeader, .actionSheet, .dialog";

    const isVisible = (el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") <= 0.05) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const domCandidates = [...document.querySelectorAll(".videoSubtitles, .videoSubtitlesInner")]
      .filter((el) => !el.closest(".jc") && !el.closest(interactiveGuard))
      .filter((el) => isVisible(el) && (el.textContent || "").trim().length > 0);

    for (const el of domCandidates) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const lineRects = [];
      let node = walker.nextNode();
      while (node) {
        if ((node.textContent || "").trim().length > 0) {
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) {
            if (r.width > 1 && r.height > 1) {
              lineRects.push({ x: r.left, y: r.top, width: r.width, height: r.height });
            }
          }
        }
        node = walker.nextNode();
      }
      const rects = lineRects.length > 0 ? lineRects : [el.getBoundingClientRect()];
      const validRects = rects.filter((r) => r.width > 1 && r.height > 1 && r.height < vh * 0.45);
      if (validRects.length > 0) {
        const minX = Math.min(...validRects.map((r) => r.x));
        const minY = Math.min(...validRects.map((r) => r.y));
        const maxX = Math.max(...validRects.map((r) => r.x + r.width));
        const maxY = Math.max(...validRects.map((r) => r.y + r.height));
        const samplePoints = validRects.slice(0, 4).map((r) => ({
          x: Math.min(vw - 2, Math.max(2, r.x + r.width / 2)),
          y: Math.min(vh - 2, Math.max(2, r.y + r.height / 2))
        }));
        const occluded = samplePoints.some((pt) => !!document.elementFromPoint(pt.x, pt.y)?.closest(".jc"));
        const text = (el.textContent || "").trim();
        const lineCount = Math.max(validRects.length, text.split(/\r?\n/).filter((l) => l.trim()).length);
        return {
          active: true,
          kind: "dom",
          text,
          lineCount,
          box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
          occluded
        };
      }
    }

    const video = document.querySelector(selector);
    if (video?.textTracks) {
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if ((track.kind === "subtitles" || track.kind === "captions" || !track.kind) && track.mode === "showing") {
          const cues = track.activeCues;
          if (cues && cues.length > 0) {
            const text = [...cues].map((c) => c.text || "").join("\n").trim();
            const vRect = video.getBoundingClientRect();
            const osd = document.querySelector(".videoOsdBottom");
            let osdTop = null;
            if (osd && isVisible(osd)) {
              const or = osd.getBoundingClientRect();
              if (or.top > vh * 0.45) osdTop = or.top;
            }
            const fillsBottom = vRect.bottom >= vh - 130;
            const bottomLimit = fillsBottom && osdTop !== null ? Math.min(vRect.bottom, osdTop) : vRect.bottom;
            const band = fillsBottom ? (osdTop !== null ? 96 : 120) : Math.min(90, Math.max(48, vRect.height * 0.35));
            const top = Math.max(vRect.top, bottomLimit - band);
            const samplePoints = [
              { x: vRect.left + vRect.width / 2, y: Math.min(vh - 2, top + band * 0.3) },
              { x: vRect.left + vRect.width / 2, y: Math.min(vh - 2, top + band * 0.7) }
            ];
            const occluded = samplePoints.some((pt) => !!document.elementFromPoint(pt.x, pt.y)?.closest(".jc"));
            return {
              active: true,
              kind: "textTrack",
              text,
              lineCount: Math.max(1, text.split(/\r?\n/).filter((l) => l.trim()).length),
              box: { x: vRect.left, y: top, width: vRect.width, height: bottomLimit - top },
              occluded
            };
          }
        }
      }
    }

    return { active: false };
  }, videoSelector);
}

async function ensureRealTwoLineCaptionActive(page, videoSelector) {
  let caption = await readActiveCaption(page, videoSelector);
  if (caption.active && caption.lineCount >= 2) return caption;

  await page.evaluate((selector) => {
    const video = document.querySelector(selector);
    if (!video?.textTracks) return;
    const tracks = [...video.textTracks];
    if (!tracks.some((t) => t.mode === "showing")) {
      const candidate = tracks.find((t) => t.kind === "subtitles" || t.kind === "captions") || tracks[0];
      if (candidate) candidate.mode = "showing";
    }
  }, videoSelector);

  const deadline = Date.now() + 12_000;
  let triedMenu = false;
  while (Date.now() < deadline) {
    caption = await readActiveCaption(page, videoSelector);
    if (caption.active && caption.lineCount >= 2) return caption;

    if (!triedMenu && Date.now() + 9_000 < deadline) {
      triedMenu = true;
      const subBtn = page.locator('.videoOsdBottom .btnSubtitles, button[aria-label*="Subtitle" i], button[title*="Subtitle" i]').first();
      if (await subBtn.isVisible().catch(() => false)) {
        await subBtn.click().catch(() => {});
        const trackOption = page.locator('.actionSheet [role="menuitemradio"], .actionSheet button, [role="menu"] [role="menuitem"]')
          .filter({ hasNotText: /^Off$|^None$/i })
          .first();
        if (await trackOption.isVisible().catch(() => false)) {
          await trackOption.click().catch(() => {});
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `Expected an active two-line Jellyfin subtitle/caption during playback; observed ${JSON.stringify(caption)}`
  );
}

async function openPlacementPopover(panel) {
  await revealCallControls(panel.page());
  const settingsBtn = panel.getByRole("button", { name: /Audio levels, devices, and placement/i }).first();
  await settingsBtn.waitFor({ state: "visible", timeout: 10_000 });
  if ((await settingsBtn.getAttribute("aria-expanded")) !== "true") {
    await settingsBtn.click();
  }
  return settingsBtn;
}

async function verifyResize(page, panel, { touch = false } = {}) {
  const grip = panel.getByRole("slider", { name: "Resize call overlay" });
  const local = panel.locator("video.jc-call-local");
  const preview = await local.boundingBox();
  const self = await local.elementHandle();
  const audio = await panel.locator("audio.jc-call-remote-audio").elementHandle();
  const remote = await panel.locator("video.jc-call-remote").elementHandle();
  const movie = await page.locator(players).first().elementHandle();
  const position = await movie.evaluate(video => video.currentTime);
  const { start, resized } = await dragCallLarger(page, panel, { touch });
  const previewWidth = (await local.boundingBox()).width;
  assert.ok(Math.abs(previewWidth - preview.width * resized.width / start.width) <= 1,
    "Self preview did not scale with the call");
  if (page.viewportSize().height > page.viewportSize().width) {
    const caption = await readActiveCaption(page, players);
    assert.ok(caption.active && !caption.occluded && !boxesOverlap(resized, caption.box),
      "Resizing the call covered the active portrait subtitles");
  }
  await panel.getByRole("button", { name: "Collapse call overlay" }).click();
  assert.equal(await grip.count(), 0);
  await panel.getByRole("button", { name: "Expand call overlay" }).click();
  assert.equal((await panel.boundingBox()).width, resized.width);
  await grip.press("ArrowLeft");
  assert.equal((await panel.boundingBox()).width, resized.width - 16);
  await grip.press("r");
  assert.equal((await panel.boundingBox()).width, start.width);
  for (const media of [audio, remote, self]) {
    assert.ok(await media.evaluate(el => el.isConnected && el.srcObject?.active), "Resizing detached live media");
    await media.dispose();
  }
  await page.waitForFunction(({ movie, position }) =>
    movie.isConnected && !movie.paused && !movie.ended && movie.currentTime > position,
    { movie, position }, { timeout: 5000 });
  await movie.dispose();
  return { before: start.width, after: resized.width, touch };
}

async function verifyHandleDragAndKeyboard(page, panel, { portraitMobile = false } = {}) {
  const handle = panel.locator('button.jc-call-drag[aria-label*="Move call overlay"]').first();
  await handle.waitFor({ state: "visible", timeout: 10_000 });

  const vp = page.viewportSize();
  const beforeBox = await panel.boundingBox();
  const handleBox = await handle.boundingBox();
  assert.ok(beforeBox && handleBox, "Expected call overlay and move handle bounding boxes.");

  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  const dx = portraitMobile ? 0 : (beforeBox.x > vp.width / 2 ? -120 : 120);
  const dy = beforeBox.y > vp.height / 2 ? -120 : 120;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 10 });
  await page.mouse.up();

  const afterDragBox = await panel.boundingBox();
  assert.ok(afterDragBox, "Expected overlay bounding box after handle pointer drag.");
  if (portraitMobile) {
    const captionAfterDrag = await readActiveCaption(page, players);
    assert.equal(captionAfterDrag.active, true, "Caption disappeared during mobile handle drag.");
    const travel = afterDragBox.y - beforeBox.y;
    const gap = captionAfterDrag.box.y - afterDragBox.y - afterDragBox.height;
    // A shorter drag must still move a full keyboard step and stop at the 12px subtitle margin.
    assert.ok(travel >= 40 || (travel >= 24 && Math.abs(gap - 12) <= 1),
      `Expected a downward drag to reach the subtitle clearance or move 40px. Moved ${travel}px with ${gap}px left.`);
    assert.equal(captionAfterDrag.occluded, false, `Mobile vertical drag occluded active caption: overlay=${JSON.stringify(afterDragBox)} caption=${JSON.stringify(captionAfterDrag.box)}`);
    assert.equal(
      boxesOverlap(afterDragBox, captionAfterDrag.box),
      false,
      `Mobile vertical drag overlapped caption: overlay=${JSON.stringify(afterDragBox)} caption=${JSON.stringify(captionAfterDrag.box)}`
    );
  } else {
    assert.ok(
      Math.abs(afterDragBox.x - beforeBox.x) >= 40 && Math.abs(afterDragBox.y - beforeBox.y) >= 40,
      `Dragging labeled Move handle did not reposition overlay: before=${JSON.stringify(beforeBox)} after=${JSON.stringify(afterDragBox)}`
    );
  }
  assert.equal(await panel.getAttribute("data-custom-pos"), "1");
  assert.equal(await panel.evaluate((el) => el.classList.contains("collapsed")), false);

  await handle.focus();
  const beforeKeyBox = await panel.boundingBox();
  const moveVert = portraitMobile ? (dy > 0 ? "ArrowUp" : "ArrowDown") : (afterDragBox.y > vp.height / 2 ? "ArrowUp" : "ArrowDown");
  if (portraitMobile) {
    await page.keyboard.press(moveVert);
    await page.keyboard.press(moveVert);
    const afterKeyBox = await panel.boundingBox();
    assert.ok(afterKeyBox && beforeKeyBox, "Expected bounding boxes for mobile keyboard movement.");
    assert.ok(
      Math.abs(afterKeyBox.y - beforeKeyBox.y) >= 24,
      `Arrow keys on Move handle did not move mobile overlay vertically: before=${JSON.stringify(beforeKeyBox)} after=${JSON.stringify(afterKeyBox)}`
    );
    const captionAfterKey = await readActiveCaption(page, players);
    assert.equal(captionAfterKey.occluded, false, "Mobile keyboard move occluded active caption.");
  } else {
    const moveHoriz = afterDragBox.x > vp.width / 2 ? "ArrowLeft" : "ArrowRight";
    await page.keyboard.press(moveHoriz);
    await page.keyboard.press(moveHoriz);
    await page.keyboard.press(moveVert);
    await page.keyboard.press(moveVert);
    const afterKeyBox = await panel.boundingBox();
    assert.ok(afterKeyBox && beforeKeyBox, "Expected bounding boxes for desktop keyboard movement.");
    assert.ok(
      Math.abs(afterKeyBox.x - beforeKeyBox.x) >= 24 && Math.abs(afterKeyBox.y - beforeKeyBox.y) >= 24,
      `Arrow keys on Move handle did not move overlay: before=${JSON.stringify(beforeKeyBox)} after=${JSON.stringify(afterKeyBox)}`
    );
  }

  await page.keyboard.press("Home");
  assert.equal(await panel.getAttribute("data-custom-pos"), "0");
  return { beforeBox, afterDragBox };
}

async function assertTopPortraitCaptionClearance(page, panel, horizontal, label) {
  const vp = page.viewportSize();
  const box = await panel.boundingBox();
  assert.ok(box, `Missing bounding box for ${label}`);
  assert.ok(box.y < 140, `Expected ${label} in caption-safe top region: ${JSON.stringify(box)}`);
  if (horizontal === "left") {
    assert.ok(box.x < 40, `Expected ${label} aligned left: ${JSON.stringify(box)}`);
  } else {
    assert.ok(box.x + box.width > vp.width - 40, `Expected ${label} aligned right: ${JSON.stringify(box)}`);
  }
  await auditUiPrinciples(page, { viewportMode: "mobile", duringPlayback: true });

  const caption = await readActiveCaption(page, players);
  assert.equal(caption.active, true, `Active caption missing during ${label}`);
  assert.equal(caption.occluded, false, `Overlay occluded active two-line caption during ${label}`);
  assert.equal(
    boxesOverlap(box, caption.box),
    false,
    `Overlay overlapped caption during ${label}: overlay=${JSON.stringify(box)} caption=${JSON.stringify(caption.box)}`
  );
  return box;
}

export async function runQaOverlayScenario({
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
    // Seed saved bottom-left preference before joining/mounting CallPanel to verify portrait normalization.
    await right.page.evaluate(() => localStorage.setItem("jellychat.call.corner.v1", "bottom-left"));

    const group = await api(a, "POST", "/SyncPlay/New", { GroupName: `Browser qa-overlay ${engine}` });
    await api(b, "POST", "/SyncPlay/Join", { GroupId: group.GroupId });
    await clickInvite(left, "lab-viewer-b");
    await waitForIncomingCall(right, "lab-viewer-a");
    await clickAccept(right);
    await Promise.all([
      startMediaGesture(left, "direct"),
      startMediaGesture(right, "direct")
    ]);
    await Promise.all([
      mediaStats(left.page, "direct", engine),
      mediaStats(right.page, "direct", engine)
    ]);

    await startPlayback(a, movie, left.page, right.page);

    const desktopResize = await verifyResize(left.page, left.panel);
    // QA-01: Labeled Move handle pointer drag (actual x/y) + keyboard movement on desktop.
    const desktopDrag = await verifyHandleDragAndKeyboard(left.page, left.panel, { portraitMobile: false });
    const shots = [];
    const desktopShot = await exportScreenshot(left.page, screenshotDir, engine, "qa-overlay-desktop-handle");
    if (desktopShot) shots.push(desktopShot);

    // QA-03: 390x844 portrait playback with saved bottom-left normalized to top-left and two-line caption readable.
    assert.deepEqual(right.page.viewportSize(), { width: 390, height: 844 });
    const initialCaption = await ensureRealTwoLineCaptionActive(right.page, players);

    // Verify saved bottom-left is normalized to top-left in both expanded and collapsed states without clobbering storage.
    assert.equal(await right.panel.getAttribute("data-corner"), "top-left");
    assert.equal(await right.page.evaluate(() => localStorage.getItem("jellychat.call.corner.v1")), "bottom-left");
    await revealCallControls(right.page, { touch: engine === "chromium" });
    const savedExpandedBox = await assertTopPortraitCaptionClearance(right.page, right.panel, "left", "saved-bottom-normalized-expanded");
    await right.panel.getByRole("button", { name: "Collapse call overlay" }).first().click();
    await right.page.locator("aside.jc-call.collapsed").waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await right.panel.getAttribute("data-corner"), "top-left");
    const savedCollapsedBox = await assertTopPortraitCaptionClearance(right.page, right.panel, "left", "saved-bottom-normalized-collapsed");
    await right.panel.getByRole("button", { name: "Expand call overlay" }).first().click();
    await right.page.locator("aside.jc-call:not(.collapsed)").waitFor({ state: "visible", timeout: 10_000 });

    // Verify portrait playback popover advertises only Top left / Top right (no Bottom left / Bottom right).
    const settingsBtn = await openPlacementPopover(right.panel);
    assert.equal(await right.panel.getByRole("button", { name: "Top left", exact: true }).getAttribute("aria-pressed"), "true");
    assert.equal(await right.panel.getByRole("button", { name: "Bottom left", exact: true }).count(), 0);
    assert.equal(await right.panel.getByRole("button", { name: "Bottom right", exact: true }).count(), 0);
    await settingsBtn.click();

    const presetResults = [];
    for (const preset of portraitTopPresets) {
      const btn = await openPlacementPopover(right.panel);
      await right.panel.getByRole("button", { name: preset.label, exact: true }).click();
      await btn.click();

      const expandedBox = await assertTopPortraitCaptionClearance(right.page, right.panel, preset.horizontal, `${preset.id}-expanded`);
      await right.panel.getByRole("button", { name: "Collapse call overlay" }).first().click();
      await right.page.locator("aside.jc-call.collapsed").waitFor({ state: "visible", timeout: 10_000 });

      const collapsedBox = await assertTopPortraitCaptionClearance(right.page, right.panel, preset.horizontal, `${preset.id}-collapsed`);
      if (preset.id === "top-left") {
        const shot = await exportScreenshot(right.page, screenshotDir, engine, "qa-overlay-portrait-tl-collapsed");
        if (shot) shots.push(shot);
      }

      presetResults.push({ id: preset.id, expandedBox, collapsedBox });
      await right.panel.getByRole("button", { name: "Expand call overlay" }).first().click();
      await right.page.locator("aside.jc-call:not(.collapsed)").waitFor({ state: "visible", timeout: 10_000 });
    }

    const portraitResize = await verifyResize(right.page, right.panel, { touch: engine === "chromium" });
    // Verify mobile vertical handle drag & keyboard movement stay clear of active captions.
    const portraitDrag = await verifyHandleDragAndKeyboard(right.page, right.panel, { portraitMobile: true });

    await hangUp(left);
    await Promise.all([assertReleased(left.page), assertReleased(right.page)]);

    return {
      status: "passed",
      captionKind: initialCaption.kind,
      captionLineCount: initialCaption.lineCount,
      desktopResize,
      portraitResize,
      desktopDrag,
      portraitDrag,
      savedNormalized: { expandedBox: savedExpandedBox, collapsedBox: savedCollapsedBox },
      presetsVerified: presetResults.map((p) => p.id),
      screenshots: shots
    };
  } catch (err) {
    await captureFailureDiagnostics(err, { screenshotDir, engine, label: "qa-overlay", left, right });
  } finally {
    await Promise.all([left.context.close(), right.context.close()]);
    await Promise.all([logout(a), logout(b)]);
  }
}
