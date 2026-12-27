import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { CallClient, initialCallState, type CallRoute, type CallState } from "../core/call";
import { findVideo, isPhonePortrait } from "../core/host";

export type MediaKind = "audio" | "video";
export type DeviceSelection = { audio?: string; video?: string };
export type DeviceOption = { deviceId: string; label: string };
export type CallCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type CaptureIssue = "permission-denied" | "failed" | null;

export type CallPhase =
  | "idle"
  | "initiating"
  | "inviting"
  | "incoming"
  | "precapture"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "ended";

/** Bridges the planned CallClient extension while core/call.ts lands concurrently. */
type PlannedCallClient = CallClient & {
  startMedia(route: CallRoute, devices?: DeviceSelection): Promise<void>;
  toggle(kind: MediaKind, deviceId?: string): Promise<void>;
  selectDevice?: (kind: MediaKind, deviceId: string) => Promise<void>;
};

export type CallSession = {
  enabled: boolean;
  state: CallState;
  phase: CallPhase;
  peerName: string;
  badgeState: "incoming" | "active" | null;
  statusDismissed: boolean;
  invite: (sessionId: string, name?: string) => Promise<void>;
  accept: () => Promise<void>;
  end: (reject?: boolean, keepalive?: boolean) => Promise<void>;
  startMedia: (devices?: DeviceSelection) => Promise<void>;
  toggle: (kind: MediaKind, deviceId?: string) => Promise<void>;
  selectDevice: (kind: MediaKind, deviceId: string) => Promise<void>;
  dismissStatus: () => void;
};

const callVolumeKey = "jellychat.call.volume.v1";
const callMutedKey = "jellychat.call.muted.v1";
const callCornerKey = "jellychat.call.corner.v1";
const callWidthKey = "jellychat.call.width.v1";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 100)));
}

export function loadSavedCorner(): CallCorner | null {
  const value = readStorage(callCornerKey);
  if (value === "top-left" || value === "top-right" || value === "bottom-left" || value === "bottom-right") {
    return value;
  }
  return null;
}

export function saveCorner(corner: CallCorner): void {
  writeStorage(callCornerKey, corner);
}

export function loadSavedCallWidth(): number | null {
  const width = Number(readStorage(callWidthKey));
  return Number.isSafeInteger(width) && width > 0 ? width : null;
}

export function saveCallWidth(width: number | null): void {
  writeStorage(callWidthKey, width === null ? "" : String(width));
}

/** Normalize bottom corner presets to the top edge during portrait playback where captions and controls sit at the bottom. */
export function normalizeCallCorner(corner: CallCorner, portraitPlayback: boolean): CallCorner {
  if (!portraitPlayback || !corner.startsWith("bottom")) return corner;
  return corner.endsWith("left") ? "top-left" : "top-right";
}

/** Derive a UI phase from CallState and any in-flight invite target. */
export function deriveCallPhase(state: CallState, initiatingName: string | null): CallPhase {
  const { call, local, status } = state;
  if (!call) {
    if (initiatingName) return "initiating";
    return status ? "ended" : "idle";
  }
  if (!call.accepted) {
    return call.initiator ? "inviting" : "incoming";
  }
  if (!local) {
    return "precapture";
  }
  if (/reconnect/i.test(status)) {
    return "reconnecting";
  }
  if (/^connected$/i.test(status.trim())) {
    return "connected";
  }
  return "connecting";
}

export function statusLabel(phase: CallPhase, rawStatus: string, captureIssue: CaptureIssue = null): string {
  if (phase === "reconnecting") {
    return /reconnect/i.test(rawStatus) ? rawStatus : "Reconnecting…";
  }
  if (phase === "connected") return "Connected";
  if (phase === "connecting") return rawStatus || "Connecting…";
  if (phase === "incoming") return "Incoming call";
  if (phase === "inviting" || phase === "initiating") return rawStatus || "Calling…";
  if (phase === "precapture") {
    if (captureIssue === "permission-denied") return "Permission needed";
    if (captureIssue === "failed") return "Capture unavailable";
    if (rawStatus && /denied|permission|settings|failed|unable/i.test(rawStatus)) return "Permission needed";
    return rawStatus || "Ready to join";
  }
  return rawStatus;
}

const idleSession: CallSession = {
  enabled: false,
  state: initialCallState,
  phase: "idle",
  peerName: "",
  badgeState: null,
  statusDismissed: false,
  invite: async () => undefined,
  accept: async () => undefined,
  end: async () => undefined,
  startMedia: async () => undefined,
  toggle: async () => undefined,
  selectDevice: async () => undefined,
  dismissStatus: () => undefined
};

export const CallContext = createContext<CallSession>(idleSession);

export function useCall(): CallSession {
  return useContext(CallContext);
}

/** Manages the CallClient lifecycle above portal boundaries so fullscreen transitions keep media alive. */
export function useCallSession(enabled: boolean, groupId: string, requireRelay = false): CallSession {
  const [state, setState] = useState<CallState>(initialCallState);
  const [initiatingName, setInitiatingName] = useState<string | null>(null);
  const [dismissedFor, setDismissedFor] = useState<string>("");
  const clientRef = useRef<PlannedCallClient | null>(null);

  useEffect(() => {
    if (!enabled || !groupId) {
      setState(initialCallState);
      setInitiatingName(null);
      setDismissedFor("");
      return;
    }
    const instance = new CallClient((next) => {
      setState(next);
      if (next.call) setInitiatingName(null);
    }, { requireRelay }) as PlannedCallClient;
    clientRef.current = instance;
    void instance.run();
    const close = () => { void instance.end(false, true); };
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      clientRef.current = null;
      instance.dispose();
    };
  }, [enabled, groupId, requireRelay]);

  useEffect(() => {
    if (state.call) setDismissedFor("");
  }, [state.call]);

  const invite = useCallback(async (sessionId: string, name?: string) => {
    setDismissedFor("");
    setInitiatingName(name || "participant");
    try {
      await clientRef.current?.invite(sessionId);
    } finally {
      setInitiatingName(null);
    }
  }, []);

  const accept = useCallback(async () => {
    setDismissedFor("");
    await clientRef.current?.accept();
  }, []);

  const end = useCallback(async (reject = false, keepalive = false) => {
    setInitiatingName(null);
    await clientRef.current?.end(reject, keepalive);
  }, []);

  const startMedia = useCallback(async (devices?: DeviceSelection) => {
    await clientRef.current?.startMedia("auto", devices);
  }, []);

  const toggle = useCallback(async (kind: MediaKind, deviceId?: string) => {
    await clientRef.current?.toggle(kind, deviceId);
  }, []);

  const selectDevice = useCallback(async (kind: MediaKind, deviceId: string) => {
    await clientRef.current?.selectDevice?.(kind, deviceId);
  }, []);

  const dismissStatus = useCallback(() => {
    setDismissedFor(state.status);
  }, [state.status]);

  const phase = enabled ? deriveCallPhase(state, initiatingName) : "idle";
  const peerName = state.call?.peerName || initiatingName || "";
  const badgeState = !enabled
    ? null
    : phase === "incoming"
      ? "incoming"
      : state.call
        ? "active"
        : null;

  return {
    enabled,
    state,
    phase,
    peerName,
    badgeState,
    statusDismissed: !state.call && !!state.status && dismissedFor === state.status,
    invite,
    accept,
    end,
    startMedia,
    toggle,
    selectDevice,
    dismissStatus
  };
}

export type TrackSummary = {
  audioActive: boolean;
  videoActive: boolean;
  videoUnmuted: boolean;
};

function readTrackSummary(stream: MediaStream | null): TrackSummary {
  if (!stream) return { audioActive: false, videoActive: false, videoUnmuted: false };
  const audioTracks = stream.getAudioTracks();
  const videoTracks = stream.getVideoTracks();
  return {
    audioActive: audioTracks.some((track) => track.readyState === "live" && track.enabled),
    videoActive: videoTracks.some((track) => track.readyState === "live" && track.enabled),
    videoUnmuted: videoTracks.some((track) => track.readyState === "live" && track.enabled && !track.muted)
  };
}

export type SeparatedStreams = {
  audioStream: MediaStream | null;
  videoStream: MediaStream | null;
};

function useStreamObserver(stream: MediaStream | null, onUpdate: () => void): void {
  const trackKey = stream ? stream.getTracks().map((track) => track.id).join(",") : "";

  useEffect(() => {
    if (!stream) return;
    const tracked = new Set<MediaStreamTrack>();
    const bindTracks = () => {
      for (const track of stream.getTracks()) {
        if (tracked.has(track)) continue;
        tracked.add(track);
        track.addEventListener("mute", onUpdate);
        track.addEventListener("unmute", onUpdate);
        track.addEventListener("ended", onUpdate);
      }
    };
    const onChange = () => {
      bindTracks();
      onUpdate();
    };
    bindTracks();
    stream.addEventListener("addtrack", onChange);
    stream.addEventListener("removetrack", onChange);

    return () => {
      stream.removeEventListener("addtrack", onChange);
      stream.removeEventListener("removetrack", onChange);
      tracked.forEach((track) => {
        track.removeEventListener("mute", onUpdate);
        track.removeEventListener("unmute", onUpdate);
        track.removeEventListener("ended", onUpdate);
      });
    };
  }, [stream, trackKey, onUpdate]);
}

function syncKindStream(
  cache: { key: string; value: MediaStream | null },
  tracks: MediaStreamTrack[]
): MediaStream | null {
  const active = tracks.filter((track) => track.readyState !== "ended");
  const key = active.map((track) => track.id).join(",");
  if (cache.key !== key) {
    cache.key = key;
    cache.value = active.length > 0 && typeof MediaStream !== "undefined" ? new MediaStream(active) : null;
  }
  return cache.value;
}

/** Splits a remote MediaStream into stable per-kind streams so WebKit attaches late tracks cleanly. */
export function useSeparatedStreams(stream: MediaStream | null): SeparatedStreams {
  const [, bump] = useState(0);
  const sync = useCallback(() => bump((value) => value + 1), []);
  useStreamObserver(stream, sync);

  const audioCache = useRef<{ key: string; value: MediaStream | null }>({ key: "", value: null });
  const videoCache = useRef<{ key: string; value: MediaStream | null }>({ key: "", value: null });

  return {
    audioStream: syncKindStream(audioCache.current, stream ? stream.getAudioTracks() : []),
    videoStream: syncKindStream(videoCache.current, stream ? stream.getVideoTracks() : [])
  };
}

/** Subscribes to MediaStream and track events while reading live tracks each render after script-driven updates. */
export function useStreamTracks(stream: MediaStream | null): TrackSummary {
  const [, bump] = useState(0);
  const sync = useCallback(() => bump((value) => value + 1), []);
  useStreamObserver(stream, sync);
  return readTrackSummary(stream);
}

/** Enumerates camera and microphone inputs and refreshes when devices or permissions change. */
export function useMediaDevices(active: boolean, refreshSignal: unknown): {
  audioInputs: DeviceOption[];
  videoInputs: DeviceOption[];
  refresh: () => void;
} {
  const [audioInputs, setAudioInputs] = useState<DeviceOption[]>([]);
  const [videoInputs, setVideoInputs] = useState<DeviceOption[]>([]);

  const refresh = useCallback(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    void media.enumerateDevices().then((devices) => {
      const audio: DeviceOption[] = [];
      const video: DeviceOption[] = [];
      devices.forEach((device) => {
        if (!device.deviceId) return;
        if (device.kind === "audioinput") {
          audio.push({ deviceId: device.deviceId, label: device.label || `Microphone ${audio.length + 1}` });
        } else if (device.kind === "videoinput") {
          video.push({ deviceId: device.deviceId, label: device.label || `Camera ${video.length + 1}` });
        }
      });
      setAudioInputs(audio);
      setVideoInputs(video);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!active) return;
    refresh();
    const media = navigator.mediaDevices;
    media?.addEventListener?.("devicechange", refresh);
    return () => media?.removeEventListener?.("devicechange", refresh);
  }, [active, refreshSignal, refresh]);

  return { audioInputs, videoInputs, refresh };
}

function detectVolumeSupport(): boolean {
  try {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    return Math.abs(probe.volume - 0.5) < 0.05;
  } catch {
    return true;
  }
}

export type AudioVolumes = {
  callVolume: number;
  callMuted: boolean;
  canAdjustVolume: boolean;
  hasMovie: boolean;
  movieVolume: number;
  movieMuted: boolean;
  setCallVolume: (pct: number) => void;
  toggleCallMute: () => void;
  setMovieVolume: (pct: number) => void;
  toggleMovieMute: () => void;
};

/** Manages independent call audio level alongside Jellyfin's active playback video volume. */
export function useAudioVolumes(onVideo: boolean): AudioVolumes {
  const [canAdjustVolume] = useState(detectVolumeSupport);
  const [callVolume, setCallVolumeState] = useState<number>(() => {
    const saved = Number(readStorage(callVolumeKey));
    return Number.isFinite(saved) && readStorage(callVolumeKey) !== null ? clampPct(saved) : 100;
  });
  const [callMuted, setCallMuted] = useState<boolean>(() => readStorage(callMutedKey) === "1");
  const [movieState, setMovieState] = useState<{ hasMovie: boolean; volume: number; muted: boolean }>({
    hasMovie: false,
    volume: 100,
    muted: false
  });

  useEffect(() => {
    let attached: HTMLVideoElement | null = null;
    const syncMovie = () => {
      const video = findVideo();
      if (video !== attached) {
        attached?.removeEventListener("volumechange", syncMovie);
        attached = video;
        attached?.addEventListener("volumechange", syncMovie);
      }
      if (!video) {
        setMovieState((prev) => (prev.hasMovie ? { hasMovie: false, volume: 100, muted: false } : prev));
        return;
      }
      const next = { hasMovie: true, volume: clampPct(video.volume * 100), muted: video.muted };
      setMovieState((prev) => (prev.hasMovie === next.hasMovie && prev.volume === next.volume && prev.muted === next.muted ? prev : next));
    };
    syncMovie();
    const timer = setInterval(syncMovie, 1000);
    return () => {
      clearInterval(timer);
      attached?.removeEventListener("volumechange", syncMovie);
    };
  }, [onVideo]);

  const setCallVolume = useCallback((pct: number) => {
    const next = clampPct(pct);
    setCallVolumeState(next);
    writeStorage(callVolumeKey, String(next));
    if (next > 0) {
      setCallMuted(false);
      writeStorage(callMutedKey, "0");
    }
  }, []);

  const toggleCallMute = useCallback(() => {
    setCallMuted((prev) => {
      const next = !prev;
      writeStorage(callMutedKey, next ? "1" : "0");
      return next;
    });
  }, []);

  const setMovieVolume = useCallback((pct: number) => {
    const video = findVideo();
    if (!video) return;
    const next = clampPct(pct);
    try {
      video.volume = next / 100;
      if (next > 0 && video.muted) video.muted = false;
    } catch {
      /* read-only on restricted mobile browsers */
    }
  }, []);

  const toggleMovieMute = useCallback(() => {
    const video = findVideo();
    if (!video) return;
    video.muted = !video.muted;
  }, []);

  return {
    callVolume,
    callMuted,
    canAdjustVolume,
    hasMovie: movieState.hasMovie,
    movieVolume: movieState.volume,
    movieMuted: movieState.muted,
    setCallVolume,
    toggleCallMute,
    setMovieVolume,
    toggleMovieMute
  };
}

type WebKitVideoElement = HTMLVideoElement & { webkitDisplayingFullscreen?: boolean };

/** Detects native video-only fullscreen (such as iOS Safari) where HTML overlays cannot render. */
export function useNativeVideoFullscreen(onVideo: boolean): boolean {
  const [nativeFull, setNativeFull] = useState(false);

  useEffect(() => {
    let attached: WebKitVideoElement | null = null;
    const sync = () => {
      const video = findVideo() as WebKitVideoElement | null;
      if (video !== attached) {
        attached?.removeEventListener("webkitbeginfullscreen", sync);
        attached?.removeEventListener("webkitendfullscreen", sync);
        attached = video;
        attached?.addEventListener("webkitbeginfullscreen", sync);
        attached?.addEventListener("webkitendfullscreen", sync);
      }
      const elementFull = document.fullscreenElement instanceof HTMLVideoElement;
      const webkitFull = !!video?.webkitDisplayingFullscreen;
      setNativeFull(elementFull || webkitFull);
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      attached?.removeEventListener("webkitbeginfullscreen", sync);
      attached?.removeEventListener("webkitendfullscreen", sync);
    };
  }, [onVideo]);

  return nativeFull;
}

/** Tracks whether the viewport matches the narrow portrait phone layout. */
export function usePhonePortrait(): boolean {
  const [portrait, setPortrait] = useState(isPhonePortrait);

  useEffect(() => {
    const sync = () => setPortrait(isPhonePortrait());
    const media = window.matchMedia?.("(max-width: 640px) and (orientation: portrait)");
    sync();
    media?.addEventListener?.("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      media?.removeEventListener?.("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);

  return portrait;
}
