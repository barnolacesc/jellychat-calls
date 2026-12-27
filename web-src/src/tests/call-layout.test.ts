import { describe, expect, it } from "vitest";
import { anchorCall, callOffsets, callSize, resizeWidth } from "../ui/callLayout";

describe("call panel resizing", () => {
  const tablet = { width: 1180, height: 820 };
  const space = { width: 1148, height: 640 };
  const panel = { width: 320, height: 282 };

  it.each([
    ["top-left", 40, 30, 160, 90],
    ["top-right", 788, 30, -160, 90],
    ["bottom-left", 40, 328, 160, -90],
    ["bottom-right", 788, 328, -160, -90]
  ] as const)("keeps %s in place when dragging in either direction", (corner, x, y, dx, dy) => {
    expect(anchorCall(x, y, panel, space)).toEqual({ corner, x: 40, y: 30 });
    expect(resizeWidth(320, dx, dy, corner)).toBe(480);
    expect(resizeWidth(320, -dx, -dy, corner)).toBe(160);
  });

  it("makes room for the real controls after moving a collapsed call", () => {
    const moved = { corner: "top-left", x: 140, y: 120 } as const;
    const narrow = { width: 320, height: 260 };
    expect(callOffsets(narrow, moved, { width: 240, height: 54 }, false)).toEqual({ x: 80, y: 120 });
    expect(callOffsets(narrow, moved, { width: 0, height: 102 }, true)).toEqual({ x: 104, y: 36 });
  });

  it("limits the panel to the current dock and subtitle clearance", () => {
    expect(callSize(tablet, space, true, null, 102).width).toBe(320);
    expect(callSize(tablet, space, true, 1, 102).width).toBe(216);
    expect(callSize(tablet, { ...space, width: 360 }, true, 600, 102).width).toBe(360);
    expect(callSize(tablet, { ...space, height: 327 }, true, 600, 102).width).toBe(400);
    expect(callSize(tablet, space, true, 600, 102).width).toBe(600);
  });

  it("keeps the portrait playback default and fits a short landscape viewport", () => {
    const phone = { width: 390, height: 844 };
    const portrait = { width: 366, height: 440 };
    expect(callSize(phone, portrait, true, null, 102).width).toBe(232);
    expect(callSize(phone, portrait, false, null, 102).width).toBe(280);
    expect(callSize(phone, portrait, true, 560, 102).width).toBe(366);
    expect(callSize({ width: 844, height: 390 }, { width: 812, height: 210 }, true, 560, 98).width).toBe(216);
  });
});
