// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallState } from "../core/call";

type PollResponse = {
  call: { id: string; initiator: boolean; accepted: boolean; peerName: string; version: number; generation?: number } | null;
  peers: Array<{ sessionId: string; name: string }>;
  signals: Array<Record<string, unknown>>;
};

type PollQuery = { callId?: string; version?: number; after?: number };

const requestCalls: Array<{ path: string; query?: PollQuery; body?: Record<string, unknown> }> = [];
let pollHandler: ((query: PollQuery | undefined, signal?: AbortSignal) => Promise<PollResponse>) | null = null;
let iceServersResponse: RTCIceServer[] = [];

vi.mock("../core/api", () => {
  class ApiError extends Error {
    readonly status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }

  return {
    ApiError,
    request: async (
      reqPath: string,
      options: { query?: PollQuery; body?: Record<string, unknown>; signal?: AbortSignal } = {}
    ) => {
      requestCalls.push({ path: reqPath, query: options.query, body: options.body });
      if (reqPath === "/JellyChat/Calls" && options.body === undefined) {
        if (pollHandler) return pollHandler(options.query, options.signal);
        return new Promise((_resolve, reject) => {
          if (options.signal?.aborted) {
            reject(new Error("aborted"));
            return;
          }
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      }
      if (reqPath.endsWith("/Ice")) {
        return iceServersResponse;
      }
      return {};
    }
  };
});

const {
  CallClient,
  classifyCaptureError,
  fallbackCallActionStatus,
  initialCallState,
  isCapturePermissionDeniedError
} = await import("../core/call");

class FakeTrack {
  readonly kind: "audio" | "video";
  readonly id: string;
  readyState: "live" | "ended" = "live";
  enabled = true;
  private readonly deviceId: string;

  constructor(kind: "audio" | "video", deviceId = `${kind}-default`) {
    this.kind = kind;
    this.id = `${kind}-${Math.random().toString(36).slice(2, 8)}`;
    this.deviceId = deviceId;
  }

  stop(): void {
    this.readyState = "ended";
  }

  getSettings(): MediaTrackSettings {
    return { deviceId: this.deviceId };
  }
}

class FakeMediaStream {
  private readonly items: FakeTrack[];

  constructor(tracks: FakeTrack[] = []) {
    this.items = [...tracks];
  }

  getTracks(): FakeTrack[] {
    return [...this.items];
  }

  getAudioTracks(): FakeTrack[] {
    return this.items.filter((track) => track.kind === "audio");
  }

  getVideoTracks(): FakeTrack[] {
    return this.items.filter((track) => track.kind === "video");
  }

  addTrack(track: FakeTrack): void {
    this.items.push(track);
  }

  removeTrack(track: FakeTrack): void {
    const idx = this.items.indexOf(track);
    if (idx >= 0) this.items.splice(idx, 1);
  }
}

class FakeDataChannel {
  readyState: RTCDataChannelState = "connecting";
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly send = vi.fn();
  readonly close = vi.fn(() => { this.readyState = "closed"; });

  constructor(readonly label: string) {}

  open(): void {
    this.readyState = "open";
    this.onopen?.();
  }
}

class FakeRTCPeerConnection {
  static instances: FakeRTCPeerConnection[] = [];
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  ontrack: ((event: { track: MediaStreamTrack }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onicecandidate: ((event: { candidate: RTCIceCandidate | null }) => void) | null = null;
  readonly senders: Array<{ track: FakeTrack | null; replaceTrack: (next: FakeTrack | null) => Promise<void> }> = [];
  cameraChannel: FakeDataChannel | null = null;

  constructor(_config?: RTCConfiguration) {
    FakeRTCPeerConnection.instances.push(this);
  }

  addTrack(track: FakeTrack): { track: FakeTrack | null; replaceTrack: (next: FakeTrack | null) => Promise<void> } {
    const sender = {
      track: track as FakeTrack | null,
      replaceTrack: async (next: FakeTrack | null) => {
        sender.track = next;
      }
    };
    this.senders.push(sender);
    return sender;
  }

  createDataChannel(label: string): FakeDataChannel {
    this.cameraChannel = new FakeDataChannel(label);
    return this.cameraChannel;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "v=0\r\n" };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: "v=0\r\n" };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
  }

  async addIceCandidate(): Promise<void> {}

  close(): void {
    this.connectionState = "closed";
    this.iceConnectionState = "closed";
  }
}

const createdTracks: FakeTrack[] = [];
const originalMediaStream = globalThis.MediaStream;
const originalRtcPeerConnection = globalThis.RTCPeerConnection;
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, "permissions");

function installMediaStubs(getUserMediaImpl: (constraints?: MediaStreamConstraints) => Promise<MediaStream>) {
  const listeners = new Map<string, Set<EventListener>>();
  const stub = {
    getUserMedia: vi.fn(getUserMediaImpl),
    enumerateDevices: vi.fn(async () => []),
    addEventListener: (type: string, listener: EventListener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent: (event: Event) => {
      listeners.get(event.type)?.forEach((fn) => fn(event));
      return true;
    }
  };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: stub });
  return stub;
}

function makeStream(constraints?: MediaStreamConstraints): MediaStream {
  const tracks: FakeTrack[] = [];
  if (constraints?.audio) tracks.push(new FakeTrack("audio"));
  if (constraints?.video) tracks.push(new FakeTrack("video"));
  createdTracks.push(...tracks);
  return new FakeMediaStream(tracks) as unknown as MediaStream;
}

async function startClientWithCall(accepted: boolean, initiator = false) {
  const states: CallState[] = [];
  let latest: CallState = initialCallState;
  let releaseNextPoll: ((next: PollResponse) => void) | null = null;
  let pollIndex = 0;

  pollHandler = (query, signal) => {
    pollIndex += 1;
    if (pollIndex === 1) {
      expect(query).toEqual({ callId: undefined, version: undefined, after: 0 });
      return Promise.resolve({
        call: { id: "call-1", initiator, accepted, peerName: "Viewer B", version: 1, generation: 1 },
        peers: [{ sessionId: "peer-b", name: "Viewer B" }],
        signals: []
      });
    }
    expect(query?.callId).toBe("call-1");
    return new Promise<PollResponse>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("aborted"));
        return;
      }
      releaseNextPoll = resolve;
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  };

  const client = new CallClient((next) => {
    latest = next;
    states.push(next);
  });
  const running = client.run();
  await vi.waitFor(() => expect(latest.call?.id).toBe("call-1"));
  return {
    client,
    states,
    getState: () => latest,
    pushPoll: (next: PollResponse) => releaseNextPoll?.(next),
    stop: async () => {
      client.dispose();
      await running;
    }
  };
}

beforeEach(() => {
  requestCalls.length = 0;
  createdTracks.length = 0;
  pollHandler = null;
  iceServersResponse = [];
  FakeRTCPeerConnection.instances = [];
  globalThis.MediaStream = FakeMediaStream as unknown as typeof MediaStream;
  globalThis.RTCPeerConnection = FakeRTCPeerConnection as unknown as typeof RTCPeerConnection;
  if (!globalThis.crypto?.randomUUID) {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { randomUUID: () => "00000000-0000-4000-8000-000000000001" }
    });
  }
});

afterEach(() => {
  globalThis.MediaStream = originalMediaStream;
  globalThis.RTCPeerConnection = originalRtcPeerConnection;
  if (originalMediaDevices) Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
  else delete (navigator as unknown as Record<string, unknown>).mediaDevices;
  if (originalPermissions) Object.defineProperty(navigator, "permissions", originalPermissions);
  else delete (navigator as unknown as Record<string, unknown>).permissions;
});

describe("capture permission classification", () => {
  it("classifies NotAllowedError and PermissionDeniedError narrowly without leaking raw details", () => {
    const rawDetail = "Denied USB Camera 046d:0825 deviceId=secret-cam-42";
    expect(isCapturePermissionDeniedError(new DOMException(rawDetail, "NotAllowedError"))).toBe(true);
    expect(isCapturePermissionDeniedError(new DOMException(rawDetail, "PermissionDeniedError"))).toBe(true);

    const mediaDenied = classifyCaptureError(new DOMException(rawDetail, "NotAllowedError"), "media");
    expect(mediaDenied.issue).toBe("permission-denied");
    expect(mediaDenied.status).toMatch(/blocked/i);
    expect(mediaDenied.status).toMatch(/browser settings/i);
    expect(mediaDenied.status).toMatch(/try again/i);
    expect(mediaDenied.status).not.toContain("NotAllowedError");
    expect(mediaDenied.status).not.toContain("USB Camera");
    expect(mediaDenied.status).not.toContain("secret-cam-42");

    const micDenied = classifyCaptureError(new DOMException(rawDetail, "PermissionDeniedError"), "audio");
    expect(micDenied.issue).toBe("permission-denied");
    expect(micDenied.status).toMatch(/microphone/i);

    const camDenied = classifyCaptureError(new DOMException(rawDetail, "NotAllowedError"), "video");
    expect(camDenied.issue).toBe("permission-denied");
    expect(camDenied.status).toMatch(/camera/i);
  });

  it("preserves safe fallback for non-permission failures", () => {
    for (const name of ["NotFoundError", "NotReadableError", "OverconstrainedError", "SecurityError", "AbortError"]) {
      const err = new DOMException("Front Camera deviceId=cam-999 failed", name);
      expect(isCapturePermissionDeniedError(err)).toBe(false);
      const classified = classifyCaptureError(err, "media");
      expect(classified).toEqual({ issue: "failed", status: fallbackCallActionStatus });
      expect(classified.status).not.toContain("cam-999");
      expect(classified.status).not.toContain(name);
    }
    expect(classifyCaptureError(new Error("boom"), "media")).toEqual({
      issue: "failed",
      status: fallbackCallActionStatus
    });
  });
});

describe("CallClient capture gesture and permission denial recovery", () => {
  it("shares only camera state inside the call and ignores messages after hang-up", async () => {
    const media = installMediaStubs(async (constraints) => makeStream(constraints));
    const { client, getState, stop } = await startClientWithCall(true, true);

    try {
      expect(media.getUserMedia).not.toHaveBeenCalled();
      await client.startMedia("direct");
      const channel = FakeRTCPeerConnection.instances[0].cameraChannel!;
      channel.open();
      expect(channel.send).toHaveBeenLastCalledWith("on");

      channel.onmessage?.({ data: { camera: "off" } });
      expect(getState().remoteCameraOn).toBeNull();
      channel.onmessage?.({ data: "off" });
      expect(getState().remoteCameraOn).toBe(false);
      channel.onmessage?.({ data: "on" });
      expect(getState().remoteCameraOn).toBe(true);
      expect(media.getUserMedia).toHaveBeenCalledTimes(1);

      await client.toggle("video");
      expect(channel.send).toHaveBeenLastCalledWith("off");
      expect(getState().local?.getVideoTracks()).toHaveLength(0);
      expect(media.getUserMedia).toHaveBeenCalledTimes(1);

      await client.toggle("video");
      expect(channel.send).toHaveBeenLastCalledWith("on");
      expect(media.getUserMedia).toHaveBeenCalledTimes(2);

      const lateMessage = channel.onmessage;
      await client.end();
      expect(channel.close).toHaveBeenCalledOnce();
      expect(channel.onmessage).toBeNull();
      expect(getState().remoteCameraOn).toBeNull();
      lateMessage?.({ data: "off" });
      expect(getState().remoteCameraOn).toBeNull();
    } finally {
      await stop();
    }
  });

  it("never triggers capture on incoming invite or invite acceptance", async () => {
    const media = installMediaStubs(async (c) => makeStream(c));
    const { client, getState, pushPoll, stop } = await startClientWithCall(false, false);

    try {
      await client.accept();
      pushPoll({
        call: { id: "call-1", initiator: false, accepted: true, peerName: "Viewer A", version: 2, generation: 1 },
        peers: [{ sessionId: "peer-a", name: "Viewer A" }],
        signals: []
      });
      await vi.waitFor(() => expect(getState().call?.accepted).toBe(true));
      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(media.getUserMedia).not.toHaveBeenCalled();
      expect(FakeRTCPeerConnection.instances).toHaveLength(0);
      expect(getState().local).toBeNull();
      expect(getState().captureIssue).toBeNull();
    } finally {
      await stop();
    }
  });

  it("surfaces actionable copy on denied initial request, does not auto-retry on permission/device changes, and succeeds on explicit retry", async () => {
    let attempt = 0;
    const media = installMediaStubs(async (constraints) => {
      attempt += 1;
      if (attempt === 1) {
        throw new DOMException("Permission denied for Integrated Camera (deviceId=cam-id-123)", "NotAllowedError");
      }
      return makeStream(constraints);
    });

    const permissionListeners = new Set<() => void>();
    const permissionStatus = {
      state: "denied",
      addEventListener: (_type: string, fn: () => void) => permissionListeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => permissionListeners.delete(fn)
    };
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: vi.fn(async () => permissionStatus) }
    });

    const { client, getState, stop } = await startClientWithCall(true, true);

    try {
      await client.startMedia("direct");

      expect(media.getUserMedia).toHaveBeenCalledTimes(1);
      expect(FakeRTCPeerConnection.instances).toHaveLength(0);
      expect(createdTracks).toHaveLength(0);
      expect(getState().local).toBeNull();
      expect(getState().busy).toBe(false);
      expect(getState().call?.accepted).toBe(true);
      expect(getState().captureIssue).toBe("permission-denied");
      expect(getState().status).not.toBe(fallbackCallActionStatus);
      expect(getState().status).toMatch(/Camera and microphone access is blocked/i);
      expect(getState().status).toMatch(/browser settings/i);
      expect(getState().status).not.toContain("NotAllowedError");
      expect(getState().status).not.toContain("Integrated Camera");
      expect(getState().status).not.toContain("cam-id-123");

      // Simulate permission state flip and environment/device changes; capture must stay idle.
      permissionStatus.state = "granted";
      permissionListeners.forEach((fn) => fn());
      media.dispatchEvent(new Event("devicechange"));
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(media.getUserMedia).toHaveBeenCalledTimes(1);
      expect(FakeRTCPeerConnection.instances).toHaveLength(0);
      expect(getState().captureIssue).toBe("permission-denied");

      // Deliberate retry starts capture and transitions cleanly to Connecting…
      await client.startMedia("direct");

      expect(media.getUserMedia).toHaveBeenCalledTimes(2);
      expect(FakeRTCPeerConnection.instances).toHaveLength(1);
      expect(getState().captureIssue).toBeNull();
      expect(getState().local?.getTracks()).toHaveLength(2);
      expect(getState().status).toBe("Connecting…");
    } finally {
      await stop();
    }

    expect(createdTracks.every((track) => track.readyState === "ended")).toBe(true);
    expect(FakeRTCPeerConnection.instances[0].connectionState).toBe("closed");
  });

  it("preserves safe fallback and cleans up on non-permission getUserMedia failures", async () => {
    installMediaStubs(async () => {
      throw new DOMException("Device in use: Studio Mic (deviceId=mic-secret-77)", "NotReadableError");
    });

    const { client, getState, stop } = await startClientWithCall(true, false);

    try {
      await client.startMedia("direct");
      expect(getState().captureIssue).toBe("failed");
      expect(getState().status).toBe(fallbackCallActionStatus);
      expect(getState().status).not.toContain("Studio Mic");
      expect(getState().status).not.toContain("mic-secret-77");
      expect(getState().local).toBeNull();
      expect(FakeRTCPeerConnection.instances).toHaveLength(0);
    } finally {
      await stop();
    }
  });

  it("classifies permission denial during in-call toggle and clears issue upon explicit retry", async () => {
    let allowVideoReenable = false;
    let videoCalls = 0;
    const media = installMediaStubs(async (constraints) => {
      if (constraints?.video && !constraints?.audio) {
        videoCalls += 1;
        if (!allowVideoReenable) {
          throw new DOMException("Camera permission blocked (deviceId=cam-hidden)", "NotAllowedError");
        }
      }
      return makeStream(constraints);
    });

    const { client, getState, stop } = await startClientWithCall(true, true);

    try {
      await client.startMedia("direct");
      const pc = FakeRTCPeerConnection.instances[0];
      pc.connectionState = "connected";
      pc.onconnectionstatechange?.();
      expect(getState().status).toBe("Connected");

      await client.toggle("video");
      expect(getState().local?.getVideoTracks()).toHaveLength(0);

      await client.toggle("video", "cam-hidden");
      expect(videoCalls).toBe(1);
      expect(getState().captureIssue).toBe("permission-denied");
      expect(getState().status).toMatch(/Camera access is blocked/i);
      expect(getState().status).not.toContain("cam-hidden");
      expect(media.getUserMedia).toHaveBeenCalledTimes(2);

      allowVideoReenable = true;
      await client.toggle("video");
      expect(videoCalls).toBe(2);
      expect(getState().captureIssue).toBeNull();
      expect(getState().status).toBe("Connected");
      expect(getState().local?.getVideoTracks()).toHaveLength(1);
    } finally {
      await stop();
    }
  });

  it("does not overwrite ended call status if pending getUserMedia rejects after hangup", async () => {
    let rejectCapture!: (reason?: unknown) => void;
    installMediaStubs(() => new Promise((_resolve, reject) => {
      rejectCapture = reject;
    }));

    const { client, getState, stop } = await startClientWithCall(true, false);

    try {
      const pending = client.startMedia("direct");
      await vi.waitFor(() => expect(typeof rejectCapture).toBe("function"));

      await client.end();
      expect(getState().call).toBeNull();
      expect(getState().status).toBe("Call ended.");

      rejectCapture(new DOMException("Denied late", "NotAllowedError"));
      await pending;

      expect(getState().call).toBeNull();
      expect(getState().status).toBe("Call ended.");
      expect(getState().captureIssue).toBeNull();
    } finally {
      await stop();
    }
  });
});
