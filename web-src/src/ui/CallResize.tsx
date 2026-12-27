import { useEffect, useRef } from "react";
import { resizeWidth } from "./callLayout";
import type { CallCorner } from "./callState";
import { Icon } from "./icons";

type Props = {
  anchor: CallCorner;
  width: number;
  min: number;
  max: number;
  onPreview: (width: number | null) => void;
  onCommit: (width: number | null) => void;
};

export function CallResize({ anchor, width, min, max, onPreview, onCommit }: Props) {
  const drag = useRef<{ id: number; x: number; y: number; start: number } | null>(null);
  const clamp = (value: number) => Math.max(min, Math.min(max, value));

  // Rotation, collapse or opening settings can remove the grip before pointerup.
  useEffect(() => () => {
    if (drag.current) onPreview(null);
  }, [onPreview]);

  const onDown = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone. The settings buttons remain available.
      return;
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: width };
    // Keep controls visible even while the pointer is held still.
    onPreview(width);
  };

  const onDrag = (event: React.PointerEvent<HTMLSpanElement>) => {
    const pointer = drag.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    event.stopPropagation();
    const next = clamp(resizeWidth(pointer.start, event.clientX - pointer.x, event.clientY - pointer.y, anchor));
    if (event.type === "pointermove") {
      onPreview(next);
    } else {
      drag.current = null;
      onPreview(null);
      if (next !== pointer.start) onCommit(next);
    }
  };

  const cancel = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    onPreview(null);
  };

  const onKey = (event: React.KeyboardEvent<HTMLSpanElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 48 : 16;
    let next: number | null;
    switch (event.key) {
      case "ArrowUp": case "ArrowRight": next = clamp(width + step); break;
      case "ArrowDown": case "ArrowLeft": next = clamp(width - step); break;
      case "Home": next = min; break;
      case "End": next = max; break;
      case "r": case "R": next = null; break;
      default: return;
    }
    event.stopPropagation();
    event.preventDefault();
    if (!drag.current) onCommit(next);
  };

  return (
    <span
      className="jc-call-resize"
      role="slider"
      tabIndex={0}
      aria-label="Resize call overlay"
      aria-keyshortcuts="R"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels wide`}
      title="Drag or use arrow keys to resize. Press R to reset."
      onPointerDown={onDown}
      onPointerMove={onDrag}
      onPointerUp={onDrag}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={onKey}
      onKeyUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon name="resize" />
    </span>
  );
}
