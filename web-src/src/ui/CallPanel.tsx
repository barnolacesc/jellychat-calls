import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { visibleSubtitleTop } from "../core/host";
import type { Side } from "../core/types";
import { Avatar } from "./Avatar";
import { anchorCall, callOffsets, callSize, minimumCallWidth, type CallPosition } from "./callLayout";
import { CallResize } from "./CallResize";
import {
  loadSavedCallWidth,
  loadSavedCorner,
  normalizeCallCorner,
  saveCallWidth,
  saveCorner,
  statusLabel,
  useAudioVolumes,
  useCall,
  useMediaDevices,
  usePhonePortrait,
  useSeparatedStreams,
  useStreamTracks,
  type CallCorner,
  type CaptureIssue
} from "./callState";
import { Icon } from "./icons";

type Props = {
  chatOpen: boolean;
  dockSide: Side;
  dockWidth: number;
  docked: boolean;
  onVideo: boolean;
  nativeFullscreen: boolean;
};

const controlsIdleMs = 4000;

const cornerLabels: Array<{ id: CallCorner; label: string; short: string }> = [
  { id: "top-left", label: "Top left", short: "TL" },
  { id: "top-right", label: "Top right", short: "TR" },
  { id: "bottom-left", label: "Bottom left", short: "BL" },
  { id: "bottom-right", label: "Bottom right", short: "BR" }
];

function stopKey(event: React.KeyboardEvent): void {
  event.stopPropagation();
}

function syncMediaElement(el: HTMLMediaElement | null, stream: MediaStream | null): void {
  if (!el) return;
  if (el.srcObject !== stream) {
    el.srcObject = stream;
  }
  if (stream && el.paused) {
    void el.play().catch(() => undefined);
  }
}

function detachMediaElement(el: HTMLMediaElement | null): void {
  if (!el) return;
  try {
    el.pause();
  } catch {
    /* already paused */
  }
  if (el.srcObject) {
    el.srcObject = null;
  }
}

function applyAudioLevel(el: HTMLAudioElement | null, muted: boolean, volumePct: number): void {
  if (!el) return;
  el.muted = muted;
  try {
    el.volume = muted ? 0 : volumePct / 100;
  } catch {
    /* read-only on restricted mobile browsers */
  }
}

export function CallPanel({ chatOpen, dockSide, dockWidth, docked, onVideo, nativeFullscreen }: Props) {
  const session = useCall();
  const { state, phase, peerName, statusDismissed } = session;
  const call = state.call;
  const activeCall = phase === "connecting" || phase === "connected" || phase === "reconnecting";

  const [collapsed, setCollapsed] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [audioId, setAudioId] = useState("");
  const [videoId, setVideoId] = useState("");
  const [corner, setCorner] = useState<CallCorner>(() => loadSavedCorner() || (dockSide === "right" ? "top-left" : "top-right"));
  const [coords, setCoords] = useState<CallPosition | null>(null);
  const [preferredWidth, setPreferredWidth] = useState(loadSavedCallWidth);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [subtitleTop, setSubtitleTop] = useState<number | null>(null);
  const [fixed, setFixed] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);

  const rootRef = useRef<HTMLElement>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const dragRef = useRef<{
    pointerId: number | undefined;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    lastCoords: CallPosition | null;
    captureTarget: HTMLElement | null;
  } | null>(null);

  const localTracks = useStreamTracks(state.local);
  const remoteTracks = useStreamTracks(state.remote);
  const peerCameraOff = state.remoteCameraOn === false;
  const showPeerAvatar = peerCameraOff || !remoteTracks.videoUnmuted;
  const { audioStream: remoteAudioStream, videoStream: remoteVideoStream } = useSeparatedStreams(state.remote);
  const devices = useMediaDevices(phase === "precapture" || !!state.local, state.local);
  const volumes = useAudioVolumes(onVideo);
  const portrait = usePhonePortrait();
  const portraitPlayback = portrait && onVideo;
  const effectiveCorner = normalizeCallCorner(corner, portraitPlayback);
  const remoteMediaRef = useRef({
    audioStream: remoteAudioStream,
    videoStream: remoteVideoStream,
    callMuted: volumes.callMuted,
    callVolume: volumes.callVolume
  });
  remoteMediaRef.current = {
    audioStream: remoteAudioStream,
    videoStream: remoteVideoStream,
    callMuted: volumes.callMuted,
    callVolume: volumes.callVolume
  };

  const expanded = activeCall && !collapsed;
  const [controlsIdle, setControlsIdle] = useState(false);
  const controlsTimer = useRef<number | undefined>(undefined);
  const canHideControls = onVideo && phase === "connected" && !nativeFullscreen
    && !collapsed && !trayOpen && !dragging && previewWidth === null;
  const showControls = useCallback(() => {
    window.clearTimeout(controlsTimer.current);
    setControlsIdle(false);
    if (!canHideControls) return;
    controlsTimer.current = window.setTimeout(() => {
      if (!rootRef.current?.querySelector(":focus-visible")) setControlsIdle(true);
    }, controlsIdleMs);
  }, [canHideControls]);

  useEffect(() => {
    showControls();
    return () => window.clearTimeout(controlsTimer.current);
  }, [showControls, call?.id]);

  const commitWidth = (width: number | null) => {
    setPreferredWidth(width);
    saveCallWidth(width);
  };

  const mobile = viewport.width <= 640;
  const margin = mobile ? 12 : 16;
  const dock = docked && chatOpen && !mobile ? Math.min(dockWidth, viewport.width - 2 * margin - minimumCallWidth) : 0;
  const left = margin + (dockSide === "left" ? dock : 0);
  const right = margin + (dockSide === "right" ? dock : 0);
  const top = mobile ? 60 : 64;
  const reservedBottom = onVideo ? (portrait ? 184 : mobile ? 104 : 116) : margin;
  const bottom = !portraitPlayback || subtitleTop === null ? reservedBottom : Math.max(reservedBottom, viewport.height - subtitleTop + margin);
  const width = Math.max(0, viewport.width - left - right);
  const height = Math.max(0, Math.floor(viewport.height - top - bottom));
  const positionAt = useCallback((x: number, y: number, panel: DOMRect) =>
    anchorCall(x - left, y - top, panel, { width, height }), [left, top, width, height]);

  // Measure only the non-video rows. Their height depends on the theme and touch controls.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rows = expanded
      ? Array.from(root.querySelectorAll<HTMLElement>(".jc-call-head, .jc-call-controls, .jc-call-banner"))
      : [root];
    const measure = () => {
      const width = expanded ? 0 : root.offsetWidth;
      const height = rows.reduce((sum, row) => sum + row.offsetHeight, 0);
      setFixed(prev => prev.width === width && prev.height === height ? prev : { width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    rows.forEach(row => observer.observe(row));
    return () => observer.disconnect();
  }, [expanded, nativeFullscreen, phase, statusDismissed]);

  // Reset transient UI state when returning to idle.
  useEffect(() => {
    if (!call) {
      setCollapsed(false);
      setTrayOpen(false);
    }
  }, [call]);

  // Sync active track device IDs after capture starts so dropdowns reflect the live devices.
  useEffect(() => {
    if (!state.local) return;
    const activeAudio = state.local.getAudioTracks()[0]?.getSettings?.().deviceId;
    const activeVideo = state.local.getVideoTracks()[0]?.getSettings?.().deviceId;
    if (activeAudio && !audioId) setAudioId(activeAudio);
    if (activeVideo && !videoId) setVideoId(activeVideo);
  }, [state.local, audioId, videoId]);

  // Auto-dismiss ended status notices after a calm interval.
  useEffect(() => {
    if (phase !== "ended" || statusDismissed || !state.status) return;
    const isError = /fail|unavailable|unable|closed/i.test(state.status);
    const timer = setTimeout(() => session.dismissStatus(), isError ? 9000 : 5000);
    return () => clearTimeout(timer);
  }, [phase, statusDismissed, state.status, session]);

  // Notify snapped and freely positioned panels when the usable video area changes.
  useLayoutEffect(() => {
    if (phase === "idle") return;
    const sync = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", sync);
    sync();
    return () => window.removeEventListener("resize", sync);
  }, [phase]);

  useLayoutEffect(() => {
    if (!portraitPlayback || !activeCall) return;
    const sync = () => setSubtitleTop(visibleSubtitleTop());
    sync();
    const timer = window.setInterval(sync, 250);
    return () => window.clearInterval(timer);
  }, [portraitPlayback, activeCall, viewport]);

  // Keep the persistent remote audio sink synced with independent call volume & mute controls.
  useEffect(() => {
    const el = remoteAudioRef.current;
    if (!el) return;
    applyAudioLevel(el, volumes.callMuted, volumes.callVolume);
    syncMediaElement(el, remoteAudioStream);
  }, [remoteAudioStream, volumes.callVolume, volumes.callMuted]);

  useEffect(() => {
    if (localVideoRef.current && localVideoRef.current.srcObject !== state.local) {
      localVideoRef.current.srcObject = state.local;
    }
  }, [state.local, collapsed, localTracks.videoActive]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    el.muted = true;
    syncMediaElement(el, remoteVideoStream);
  }, [remoteVideoStream, collapsed, remoteTracks.videoUnmuted]);

  useEffect(() => () => {
    detachMediaElement(remoteVideoRef.current);
    detachMediaElement(remoteAudioRef.current);
  }, []);

  const bindLocalVideo = useCallback((el: HTMLVideoElement | null) => {
    localVideoRef.current = el;
    if (el && el.srcObject !== state.local) el.srcObject = state.local;
  }, [state.local]);

  const bindRemoteVideo = useCallback((el: HTMLVideoElement | null) => {
    const prev = remoteVideoRef.current;
    if (prev && prev !== el) detachMediaElement(prev);
    remoteVideoRef.current = el;
    if (!el) return;
    el.muted = true;
    syncMediaElement(el, remoteMediaRef.current.videoStream);
  }, []);

  const bindRemoteAudio = useCallback((el: HTMLAudioElement | null) => {
    const prev = remoteAudioRef.current;
    if (prev && prev !== el) detachMediaElement(prev);
    remoteAudioRef.current = el;
    if (!el) return;
    const { audioStream, callMuted, callVolume } = remoteMediaRef.current;
    applyAudioLevel(el, callMuted, callVolume);
    syncMediaElement(el, audioStream);
  }, []);

  const chooseCorner = useCallback((next: CallCorner) => {
    setCorner(next);
    setCoords(null);
    saveCorner(next);
  }, []);

  const applyDragMove = useCallback((clientX: number, clientY: number, pointerId?: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.pointerId !== undefined && pointerId !== undefined && pointerId !== drag.pointerId) return;
    const dx = clientX - drag.startX;
    const dy = clientY - drag.startY;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = positionAt(drag.originX + dx, drag.originY + dy, rect);
    drag.lastCoords = next;
    setCoords(next);
  }, [positionAt]);

  const finishDrag = useCallback((pointerId?: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.pointerId !== undefined && pointerId !== undefined && pointerId !== drag.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (drag.captureTarget && drag.pointerId !== undefined) {
      try {
        drag.captureTarget.releasePointerCapture?.(drag.pointerId);
      } catch {
        /* already released */
      }
    }
    const position = drag.lastCoords;
    if (position && position.x < 22 && position.y < 22 && (!portraitPlayback || position.corner.startsWith("top"))) {
      chooseCorner(position.corner);
    }
  }, [chooseCorner, portraitPlayback]);

  useEffect(() => {
    if (!dragging) return;
    const onWinMove = (event: PointerEvent) => applyDragMove(event.clientX, event.clientY, event.pointerId);
    const onWinUp = (event: PointerEvent) => finishDrag(event.pointerId);
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinUp);
    return () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinUp);
    };
  }, [dragging, applyDragMove, finishDrag]);

  const onDragDown = (event: React.PointerEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    const interactive = target?.closest("button, a, input, select, textarea, [role='slider']");
    if (event.button !== 0 || !event.isPrimary || dragRef.current || (interactive && interactive !== event.currentTarget && !interactive.classList.contains("jc-call-drag"))) {
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.stopPropagation();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: rect.left,
      originY: rect.top,
      lastCoords: null,
      captureTarget: event.currentTarget
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      /* synthetic or unsupported pointer */
    }
  };

  const onDragMove = (event: React.PointerEvent<HTMLElement>) => {
    applyDragMove(event.clientX, event.clientY, event.pointerId);
  };

  const onDragUp = (event: React.PointerEvent<HTMLElement>) => {
    finishDrag(event.pointerId);
  };

  const onHandleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const key = event.key;
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home"].includes(key) && key.toLowerCase() !== "r") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (key === "Home" || key.toLowerCase() === "r") {
      chooseCorner(dockSide === "right" ? "top-left" : "top-right");
      return;
    }
    if (event.shiftKey) {
      const top = effectiveCorner.startsWith("top");
      const left = effectiveCorner.endsWith("left");
      const nextTop = key === "ArrowUp" ? true : key === "ArrowDown" ? false : top;
      const nextLeft = key === "ArrowLeft" ? true : key === "ArrowRight" ? false : left;
      chooseCorner(normalizeCallCorner(`${nextTop ? "top" : "bottom"}-${nextLeft ? "left" : "right"}` as CallCorner, portraitPlayback));
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const step = 24;
    const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
    const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
    setCoords(positionAt(rect.left + dx, rect.top + dy, rect));
  };

  if (!session.enabled) return null;
  if (phase === "idle" || (phase === "ended" && statusDismissed)) return null;

  const anchor = coords?.corner ?? effectiveCorner;
  const { x, y } = callOffsets({ width, height }, coords, fixed, expanded);
  const space = { width: width - x, height: height - y };
  const size = callSize(viewport, space, onVideo, previewWidth ?? preferredWidth, fixed.height);
  const sideTray = trayOpen && space.height < 330 && space.width - size.width >= 248;
  const canResize = expanded && !trayOpen && size.max > size.min;
  const placementStyle: CSSProperties = {
    top: anchor.startsWith("top") ? top + y : "auto",
    bottom: anchor.startsWith("bottom") ? bottom + y : "auto",
    left: anchor.endsWith("left") ? left + x : "auto",
    right: anchor.endsWith("right") ? right + x : "auto",
    ...(expanded && { width: size.width, maxHeight: space.height }),
    ...(sideTray && { "--jc-tray-height": space.height + "px" })
  };

  if (phase === "ended") {
    return (
      <aside
        ref={rootRef}
        className="jc-call jc-surface jc-call-notice"
        data-corner={effectiveCorner}
        data-on-video={onVideo ? "1" : "0"}
        data-custom-pos={coords ? "1" : "0"}
        style={placementStyle}
        aria-label="Call status"
      >
        <output className="jc-call-status-text" aria-live="polite">{state.status}</output>
        <button className="jc-ib" type="button" aria-label="Dismiss call notice" onClick={session.dismissStatus}>
          <Icon name="x" />
        </button>
      </aside>
    );
  }

  const captureIssue = (state as typeof state & { captureIssue?: CaptureIssue }).captureIssue ?? null;
  const label = statusLabel(phase, state.status, captureIssue);
  const visibleCorners = portraitPlayback ? cornerLabels.filter((item) => item.id.startsWith("top")) : cornerLabels;

  return (
    <aside
      ref={rootRef}
      className={"jc-call jc-surface" + (collapsed && activeCall ? " collapsed" : "")}
      data-phase={phase}
      data-corner={effectiveCorner}
      data-on-video={onVideo ? "1" : "0"}
      data-custom-pos={coords ? "1" : "0"}
      data-dragging={dragging ? "1" : "0"}
      data-controls-hidden={canHideControls && controlsIdle ? "1" : undefined}
      data-anchor={anchor}
      data-resizable={canResize ? "1" : undefined}
      data-side-tray={sideTray ? "1" : undefined}
      data-compact={expanded && size.width < 260 ? "1" : undefined}
      style={placementStyle}
      aria-label="Video call"
      onPointerEnter={showControls}
      onPointerMoveCapture={showControls}
      onPointerDownCapture={showControls}
      onFocusCapture={showControls}
      onBlurCapture={showControls}
      onKeyDown={(event) => {
        if (event.key === "Escape" && trayOpen) {
          event.stopPropagation();
          setTrayOpen(false);
        }
      }}
    >
      {nativeFullscreen && (
        <div className="jc-call-banner" role="status">
          Native video fullscreen hides call controls on this browser. Exit fullscreen to adjust camera, mic, or call volume.
        </div>
      )}

      {phase === "incoming" && (
        <div className="jc-call-invite">
          <div className="jc-call-peer" onPointerDown={onDragDown} onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}>
            <Avatar name={peerName || "?"} />
            <div className="jc-call-meta">
              <b>{peerName || "Someone"}</b>
              <output aria-live="polite">Incoming video call</output>
            </div>
          </div>
          <div className="jc-call-actions">
            <button className="jc-call-btn accept" type="button" disabled={state.busy} onClick={() => void session.accept()}>
              <Icon name="phone" />
              <span>Accept</span>
            </button>
            <button className="jc-call-btn decline" type="button" disabled={state.busy} onClick={() => void session.end(true)}>
              <Icon name="phoneOff" />
              <span>Decline</span>
            </button>
          </div>
        </div>
      )}

      {(phase === "initiating" || phase === "inviting") && (
        <div className="jc-call-invite">
          <div className="jc-call-peer" onPointerDown={onDragDown} onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}>
            <Avatar name={peerName || "?"} />
            <div className="jc-call-meta">
              <b>Calling {peerName}</b>
              <output aria-live="polite">{label}</output>
            </div>
          </div>
          <div className="jc-call-actions">
            <button className="jc-call-btn decline" type="button" onClick={() => void session.end(false)}>
              <Icon name="phoneOff" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {phase === "precapture" && (
        <div className="jc-call-setup">
          <div className="jc-call-head" onPointerDown={onDragDown} onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}>
            <div className="jc-call-title">
              <span className="jc-call-dot" data-state="precapture" aria-hidden="true" />
              <b>{peerName}</b>
              <output className="jc-call-badge" aria-live="polite">{label}</output>
            </div>
            <button
              className="jc-ib jc-call-drag"
              type="button"
              aria-label="Move call overlay. Use arrow keys to reposition."
              title="Drag or use arrow keys to move"
              onPointerDown={onDragDown}
              onPointerMove={onDragMove}
              onPointerUp={onDragUp}
              onPointerCancel={onDragUp}
              onKeyDown={onHandleKeyDown}
              onKeyUp={stopKey}
            >
              <Icon name="move" />
            </button>
          </div>

          <p className="jc-call-note">
            Camera and microphone are off. Choose your devices and allow access to share audio and video.
          </p>

          {state.status && (
            <output className="jc-call-alert" aria-live="polite">
              {state.status}
            </output>
          )}

          {(devices.audioInputs.length > 0 || devices.videoInputs.length > 0) && (
            <div className="jc-call-devices">
              {devices.audioInputs.length > 0 && (
                <label className="jc-call-field">
                  <span>Microphone</span>
                  <select
                    aria-label="Microphone"
                    value={audioId}
                    disabled={state.busy}
                    onKeyDown={stopKey}
                    onKeyUp={stopKey}
                    onChange={(event) => setAudioId(event.target.value)}
                  >
                    <option value="">Default microphone</option>
                    {devices.audioInputs.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {devices.videoInputs.length > 0 && (
                <label className="jc-call-field">
                  <span>Camera</span>
                  <select
                    aria-label="Camera"
                    value={videoId}
                    disabled={state.busy}
                    onKeyDown={stopKey}
                    onKeyUp={stopKey}
                    onChange={(event) => setVideoId(event.target.value)}
                  >
                    <option value="">Default camera</option>
                    {devices.videoInputs.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="jc-call-actions">
            <button
              className="jc-call-btn primary"
              type="button"
              disabled={state.busy}
              onClick={() => void session.startMedia({ audio: audioId || undefined, video: videoId || undefined })}
            >
              <Icon name="video" />
              <span>{state.busy ? "Starting…" : captureIssue ? "Retry camera & mic" : "Start camera & mic"}</span>
            </button>
            <button className="jc-call-btn decline" type="button" onClick={() => void session.end(false)}>
              <Icon name="phoneOff" />
              <span>End</span>
            </button>
          </div>
        </div>
      )}

      {activeCall && (
        <>
          {/* Keep the remote video stage and persistent audio sink mounted across collapse. */}
          <div
            className={"jc-call-stage" + (collapsed ? " is-hidden" : "")}
            data-on-video={onVideo ? "1" : "0"}
            aria-hidden={collapsed || undefined}
          >
            <video
              className="jc-call-remote"
              ref={bindRemoteVideo}
              aria-label={`Remote video from ${peerName}`}
              aria-hidden={showPeerAvatar || undefined}
              autoPlay muted playsInline
            />
            {showPeerAvatar && (
              <div
                className="jc-call-placeholder"
                role="img"
                aria-label={peerCameraOff ? `Camera off for ${peerName || "the other participant"}` : "Waiting for remote video"}
              >
                <Avatar name={peerName || "?"} />
                <span aria-hidden="true">{peerCameraOff ? "Camera off" : "Waiting for video…"}</span>
              </div>
            )}
            {localTracks.videoActive ? (
              <video className="jc-call-local" ref={bindLocalVideo} aria-label="Local camera preview" autoPlay muted playsInline />
            ) : (
              <div className="jc-call-local jc-call-local-off" role="img" aria-label="Your camera is off">
                <Avatar name="You" small />
                <span aria-hidden="true">Camera off</span>
              </div>
            )}
          </div>

          {collapsed ? (
            <div className="jc-call-pill" onPointerDown={onDragDown} onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}>
              <span className="jc-call-dot" data-state={phase} aria-hidden="true" />
              <div className="jc-call-pill-info">
                <b>{peerName}</b>
                <output aria-live="polite">
                  {phase === "reconnecting" ? label : `${localTracks.audioActive ? "Mic on" : "Mic muted"} · ${localTracks.videoActive ? "Cam on" : "Cam off"}`}
                </output>
              </div>
              <button
                className="jc-call-icon"
                type="button"
                aria-label={localTracks.audioActive ? "Turn microphone off" : "Turn microphone on"}
                aria-pressed={localTracks.audioActive}
                data-active={localTracks.audioActive ? "1" : "0"}
                disabled={state.busy}
                onClick={() => void session.toggle("audio", audioId || undefined)}
              >
                <Icon name={localTracks.audioActive ? "mic" : "micOff"} />
              </button>
              <button
                className="jc-call-icon"
                type="button"
                aria-label={localTracks.videoActive ? "Turn camera off" : "Turn camera on"}
                aria-pressed={localTracks.videoActive}
                data-active={localTracks.videoActive ? "1" : "0"}
                disabled={state.busy}
                onClick={() => void session.toggle("video", videoId || undefined)}
              >
                <Icon name={localTracks.videoActive ? "video" : "videoOff"} />
              </button>
              <button
                className="jc-call-icon"
                type="button"
                aria-label="Expand call overlay"
                aria-expanded="false"
                onClick={() => setCollapsed(false)}
              >
                <Icon name="maximize" />
              </button>
              <button className="jc-call-icon danger" type="button" aria-label="End call" title="End call" onClick={() => void session.end()}>
                <Icon name="phoneOff" />
              </button>
            </div>
          ) : (
            <>
              <div className="jc-call-bars">
                <div>
                  <div className="jc-call-head" onPointerDown={onDragDown} onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}>
                    <div className="jc-call-title">
                      <span className="jc-call-dot" data-state={phase} aria-hidden="true" />
                      <b>{peerName}</b>
                      <output className="jc-call-badge" data-state={phase} aria-live="polite">{label}</output>
                    </div>
                    <div className="jc-call-head-actions">
                      <span className="jc-call-cap" data-live={localTracks.audioActive ? "1" : "0"} title={localTracks.audioActive ? "Microphone live" : "Microphone off"}>
                        <Icon name={localTracks.audioActive ? "mic" : "micOff"} />
                      </span>
                      <span className="jc-call-cap" data-live={localTracks.videoActive ? "1" : "0"} title={localTracks.videoActive ? "Camera live" : "Camera off"}>
                        <Icon name={localTracks.videoActive ? "video" : "videoOff"} />
                      </span>
                      <button
                        className="jc-ib jc-call-drag"
                        type="button"
                        aria-label="Move call overlay. Use arrow keys to reposition."
                        title="Drag or use arrow keys to move"
                        onPointerDown={onDragDown}
                        onPointerMove={onDragMove}
                        onPointerUp={onDragUp}
                        onPointerCancel={onDragUp}
                        onKeyDown={onHandleKeyDown}
                        onKeyUp={stopKey}
                      >
                        <Icon name="move" />
                      </button>
                      <button
                        className="jc-ib"
                        type="button"
                        aria-label="Collapse call overlay"
                        aria-expanded="true"
                        title="Collapse"
                        onClick={() => { setTrayOpen(false); setCollapsed(true); }}
                      >
                        <Icon name="minimize" />
                      </button>
                    </div>
                  </div>

                  <div className="jc-call-controls">
                    <button
                      className="jc-call-icon"
                      type="button"
                      aria-label={localTracks.audioActive ? "Turn microphone off" : "Turn microphone on"}
                      aria-pressed={localTracks.audioActive}
                      data-active={localTracks.audioActive ? "1" : "0"}
                      disabled={state.busy}
                      onClick={() => void session.toggle("audio", audioId || undefined)}
                    >
                      <Icon name={localTracks.audioActive ? "mic" : "micOff"} />
                    </button>
                    <button
                      className="jc-call-icon"
                      type="button"
                      aria-label={localTracks.videoActive ? "Turn camera off" : "Turn camera on"}
                      aria-pressed={localTracks.videoActive}
                      data-active={localTracks.videoActive ? "1" : "0"}
                      disabled={state.busy}
                      onClick={() => void session.toggle("video", videoId || undefined)}
                    >
                      <Icon name={localTracks.videoActive ? "video" : "videoOff"} />
                    </button>
                    <button
                      className="jc-call-icon"
                      type="button"
                      aria-label="Audio levels, devices, and placement"
                      aria-expanded={trayOpen}
                      data-active={trayOpen ? "1" : undefined}
                      onClick={() => setTrayOpen((open) => !open)}
                    >
                      <Icon name={volumes.callMuted || volumes.callVolume === 0 ? "volumeOff" : "volume"} />
                    </button>
                    <button className="jc-call-icon danger" type="button" aria-label="End call" title="End call" onClick={() => void session.end()}>
                      <Icon name="phoneOff" />
                    </button>
                  </div>
                </div>
              </div>

              {canResize && (
                <CallResize
                  anchor={anchor}
                  {...size}
                  onPreview={setPreviewWidth}
                  onCommit={commitWidth}
                />
              )}

              {trayOpen && (
                <div className="jc-call-popover" role="region" aria-label="Call audio, devices, and placement">
                  <div className="jc-call-vol">
                    <button
                      className="jc-ib"
                      type="button"
                      aria-label={volumes.callMuted ? "Unmute call audio" : "Mute call audio"}
                      aria-pressed={volumes.callMuted}
                      onClick={volumes.toggleCallMute}
                    >
                      <Icon name={volumes.callMuted || volumes.callVolume === 0 ? "volumeOff" : "volume"} />
                    </button>
                    <label>
                      <span>Call</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={volumes.callMuted ? 0 : volumes.callVolume}
                        aria-label="Call volume"
                        disabled={!volumes.canAdjustVolume}
                        onKeyDown={stopKey}
                        onKeyUp={stopKey}
                        onChange={(event) => volumes.setCallVolume(Number(event.target.value))}
                      />
                    </label>
                    <span className="jc-call-pct">{volumes.callMuted ? "Muted" : `${volumes.callVolume}%`}</span>
                  </div>

                  {volumes.hasMovie ? (
                    <div className="jc-call-vol">
                      <button
                        className="jc-ib"
                        type="button"
                        aria-label={volumes.movieMuted ? "Unmute movie audio" : "Mute movie audio"}
                        aria-pressed={volumes.movieMuted}
                        onClick={volumes.toggleMovieMute}
                      >
                        <Icon name="film" />
                      </button>
                      <label>
                        <span>Movie</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={volumes.movieMuted ? 0 : volumes.movieVolume}
                          aria-label="Movie volume"
                          disabled={!volumes.canAdjustVolume}
                          onKeyDown={stopKey}
                          onKeyUp={stopKey}
                          onChange={(event) => volumes.setMovieVolume(Number(event.target.value))}
                        />
                      </label>
                      <span className="jc-call-pct">{volumes.movieMuted ? "Muted" : `${volumes.movieVolume}%`}</span>
                    </div>
                  ) : (
                    <p className="jc-call-hint">Movie volume appears here during video playback.</p>
                  )}

                  {!volumes.canAdjustVolume && (
                    <p className="jc-call-hint">This browser restricts volume sliders; use mute or hardware volume buttons.</p>
                  )}

                  {devices.audioInputs.length > 0 && (
                    <label className="jc-call-field">
                      <span>Microphone</span>
                      <select
                        aria-label="Microphone"
                        value={audioId}
                        disabled={state.busy}
                        onKeyDown={stopKey}
                        onKeyUp={stopKey}
                        onChange={(event) => {
                          const next = event.target.value;
                          setAudioId(next);
                          void session.selectDevice("audio", next);
                        }}
                      >
                        <option value="">Default microphone</option>
                        {devices.audioInputs.map((device) => (
                          <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {devices.videoInputs.length > 0 && (
                    <label className="jc-call-field">
                      <span>Camera</span>
                      <select
                        aria-label="Camera"
                        value={videoId}
                        disabled={state.busy}
                        onKeyDown={stopKey}
                        onKeyUp={stopKey}
                        onChange={(event) => {
                          const next = event.target.value;
                          setVideoId(next);
                          void session.selectDevice("video", next);
                        }}
                      >
                        <option value="">Default camera</option>
                        {devices.videoInputs.map((device) => (
                          <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  <div className="jc-call-corners" role="group" aria-label="Overlay corner placement">
                    <span>Corner</span>
                    <div className="jc-seg">
                      {visibleCorners.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={item.label}
                          aria-pressed={!coords && effectiveCorner === item.id}
                          onClick={() => chooseCorner(item.id)}
                        >
                          {item.short}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="jc-call-corners" role="group" aria-label="Overlay size">
                    <span>Size</span>
                    <div className="jc-seg jc-call-size">
                      <button type="button" aria-label="Make call smaller" disabled={size.width <= size.min} onClick={() => commitWidth(Math.max(size.min, size.width - 32))}>−</button>
                      <button type="button" aria-label="Reset call size" onClick={() => commitWidth(null)}>Reset</button>
                      <button type="button" aria-label="Make call larger" disabled={size.width >= size.max} onClick={() => commitWidth(Math.min(size.max, size.width + 32))}>+</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          <audio className="jc-call-remote-audio" ref={bindRemoteAudio} autoPlay playsInline />
        </>
      )}
    </aside>
  );
}
