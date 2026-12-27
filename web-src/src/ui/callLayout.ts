import type { CallCorner } from "./callState";

type Size = { width: number; height: number };
export type CallPosition = { corner: CallCorner; x: number; y: number };

const aspect = 16 / 9;
export const minimumCallWidth = 216;

/** Store the distance to the nearest edges so the opposite corner can move freely. */
export function anchorCall(x: number, y: number, panel: Size, space: Size): CallPosition {
  const roomX = Math.max(0, space.width - panel.width);
  const roomY = Math.max(0, space.height - panel.height);
  const left = x <= roomX / 2;
  const top = y <= roomY / 2;
  return {
    corner: `${top ? "top" : "bottom"}-${left ? "left" : "right"}`,
    x: Math.max(0, Math.round(left ? x : roomX - x)),
    y: Math.max(0, Math.round(top ? y : roomY - y))
  };
}

/** Project the pointer onto the video diagonal, including drags from left and top edges. */
export function resizeWidth(width: number, dx: number, dy: number, anchor: CallCorner): number {
  const horizontal = anchor.endsWith("left") ? dx : -dx;
  const vertical = anchor.startsWith("top") ? dy : -dy;
  return Math.round(width + (horizontal + vertical / aspect) / (1 + 1 / aspect ** 2));
}

export function callSize(viewport: Size, space: Size, onVideo: boolean, preferred: number | null, controls: number) {
  const landscape = viewport.width > viewport.height;
  const compact = landscape && viewport.height <= 500;
  const phonePlayback = onVideo && !landscape && viewport.width <= 640;
  const initial = compact ? 236 : phonePlayback ? 232 : viewport.width <= 900 ? 280 : 320;
  // Leave room for the header, call buttons and the movie alongside the overlay.
  const horizontal = onVideo && landscape ? Math.floor(viewport.width * 0.6) : viewport.width;
  const min = Math.min(minimumCallWidth, space.width);
  const max = Math.max(min, Math.floor(Math.min(space.width, horizontal, (space.height - controls) * aspect)));
  const width = Math.max(min, Math.min(max, preferred ?? initial));
  return { min, max, width };
}

export function callOffsets(space: Size, position: CallPosition | null, fixed: Size, expanded: boolean) {
  const width = expanded ? minimumCallWidth : fixed.width;
  const height = fixed.height + (expanded ? Math.ceil(minimumCallWidth / aspect) : 0);
  return {
    x: Math.min(position?.x ?? 0, Math.max(0, space.width - width)),
    y: Math.min(position?.y ?? 0, Math.max(0, space.height - height))
  };
}
