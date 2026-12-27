// @vitest-environment jsdom
import { createElement, useContext } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallPanel } from "../ui/CallPanel";
import { CallContext, loadSavedCallWidth } from "../ui/callState";

function ActiveCall({ onVideo = true, phase = "connected" }: { onVideo?: boolean; phase?: "connected" | "reconnecting" }) {
  const session = useContext(CallContext);
  return createElement(CallContext.Provider, {
    value: { ...session, phase, enabled: true, peerName: "Viewer" }
  }, createElement(CallPanel, {
    chatOpen: false, dockSide: "right", docked: true, dockWidth: 360, onVideo, nativeFullscreen: false
  }));
}

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const grip = () => container.querySelector<HTMLElement>('[role="slider"][aria-label="Resize call overlay"]')!;
const width = () => Number(grip().getAttribute("aria-valuenow"));

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  });
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  document.body.append(container);
  root = createRoot(container);
  flushSync(() => root.render(createElement(ActiveCall)));
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const advance = (ms: number) => flushSync(() => { vi.advanceTimersByTime(ms); });
const hidden = () => container.querySelector("aside")!.hasAttribute("data-controls-hidden");
const wake = (type: string) => flushSync(() => {
  container.querySelector(".jc-call-stage")!.dispatchEvent(new MouseEvent(type, { bubbles: true }));
});

it("hides controls only during connected playback, keeping the media and size intact", () => {
  vi.useFakeTimers();
  const media = [...container.querySelectorAll("audio, video")];
  wake("pointermove");
  advance(3999);
  expect(hidden()).toBe(false);
  wake("pointermove");
  advance(3999);
  expect(hidden()).toBe(false);
  advance(1);
  expect(hidden()).toBe(true);
  wake("pointerdown");
  expect(hidden()).toBe(false);
  advance(4000);
  expect(hidden()).toBe(true);
  expect(width()).toBe(320);
  media.forEach(node => expect(node.isConnected).toBe(true));
  flushSync(() => root.render(createElement(ActiveCall, { phase: "reconnecting" })));
  advance(5000);
  expect(hidden()).toBe(false);
  flushSync(() => root.render(createElement(ActiveCall, { onVideo: false })));
  advance(5000);
  expect(hidden()).toBe(false);
});

it("reveals controls for keyboard focus and suspends the timer for settings and collapse", () => {
  vi.useFakeTimers();
  const click = (name: string) => flushSync(() => {
    container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click();
  });
  wake("pointermove");
  advance(4000);
  expect(hidden()).toBe(true);
  flushSync(() => grip().focus());
  advance(5000);
  expect(hidden()).toBe(false);
  flushSync(() => grip().blur());
  advance(4000);
  expect(hidden()).toBe(true);
  wake("pointerdown");
  const settings = "Audio levels, devices, and placement";
  click(settings);
  advance(5000);
  expect(hidden()).toBe(false);
  click(settings);
  click("Collapse call overlay");
  advance(5000);
  expect(hidden()).toBe(false);
  click("Expand call overlay");
  advance(4000);
  expect(hidden()).toBe(true);
});

it("keeps the resize grip available during a long press and restarts the timer on release", () => {
  vi.useFakeTimers();
  grip().setPointerCapture = vi.fn();
  const pointer = (type: string) => flushSync(() => {
    const event = new MouseEvent(type, { bubbles: true });
    grip().dispatchEvent(Object.assign(event, { pointerId: 7, isPrimary: true }));
  });
  pointer("pointerdown");
  advance(5000);
  expect(hidden()).toBe(false);
  pointer("pointerup");
  advance(4000);
  expect(hidden()).toBe(true);
  expect(loadSavedCallWidth()).toBeNull();
});

it("marks the call stage for a fullscreen background only during playback, even when collapsed", () => {
  const stage = container.querySelector(".jc-call-stage");
  const playing = () => container.querySelector('.jc-call-stage[data-on-video="1"]');
  expect(stage).not.toBeNull();
  expect(playing()).toBe(stage);
  flushSync(() => { container.querySelector<HTMLButtonElement>('[aria-label="Collapse call overlay"]')!.click(); });
  expect(playing()).toBe(stage);
  flushSync(() => root.render(createElement(ActiveCall, { onVideo: false })));
  expect(playing()).toBeNull();
  expect(container.querySelector(".jc-call-stage")).toBe(stage);
  flushSync(() => root.render(createElement(ActiveCall, { onVideo: true })));
  expect(playing()).toBe(stage);
});

it("follows only the captured pointer, discards cancellations and saves on release", async () => {
  const capture = vi.fn();
  grip().setPointerCapture = capture;
  const pointer = (type: string, id: number, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.assign(event, { pointerId: id, isPrimary: true });
    flushSync(() => { grip().dispatchEvent(event); });
  };
  pointer("pointerdown", 1, 200, 200);
  expect(capture).toHaveBeenCalledWith(1);
  pointer("pointermove", 2, 360, 290);
  expect(width()).toBe(320);
  pointer("pointermove", 1, 360, 290);
  await vi.waitFor(() => expect(width()).toBe(480));
  expect(loadSavedCallWidth()).toBeNull();
  pointer("pointercancel", 1, 360, 290);
  await vi.waitFor(() => expect(width()).toBe(320));
  pointer("pointerdown", 3, 200, 200);
  pointer("pointerup", 3, 360, 290);
  expect(width()).toBe(480);
  expect(loadSavedCallWidth()).toBe(480);
});

it("offers tap controls and reset even when the browser blocks storage", () => {
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("Storage unavailable"); });
  const click = (name: string) => flushSync(() => {
    container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click();
  });
  const settings = "Audio levels, devices, and placement";
  click(settings);
  expect(grip()).toBeNull();
  click("Make call larger");
  click("Make call larger");
  click("Make call smaller");
  click(settings);
  expect(width()).toBe(352);
  expect(loadSavedCallWidth()).toBeNull();
  click(settings);
  click("Reset call size");
  click(settings);
  expect(width()).toBe(320);
});

it("keeps the same media nodes, restores the preference after rotation and isolates player keys", async () => {
  const listener = vi.fn();
  document.addEventListener("keydown", listener);
  const key = (key: string) => flushSync(() => { grip().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  const audio = container.querySelector("audio");
  const remote = container.querySelector("video");
  try {
    key("ArrowUp");
    expect(width()).toBe(336);
    key("End");
    const preferred = width();
    expect(preferred).toBeGreaterThan(336);
    vi.stubGlobal("innerWidth", 420);
    flushSync(() => { window.dispatchEvent(new Event("resize")); });
    await vi.waitFor(() => expect(width()).toBeLessThan(preferred));
    expect(loadSavedCallWidth()).toBe(preferred);
    vi.stubGlobal("innerWidth", 1024);
    flushSync(() => { window.dispatchEvent(new Event("resize")); });
    await vi.waitFor(() => expect(width()).toBe(preferred));
    key("Home");
    expect(width()).toBe(216);
    key("r");
    expect(width()).toBe(320);
    expect(loadSavedCallWidth()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    expect(container.querySelector("audio")).toBe(audio);
    expect(container.querySelector("video")).toBe(remote);
  } finally {
    document.removeEventListener("keydown", listener);
  }
});
