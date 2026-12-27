// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { CallClient, initialCallState, parseTurnExpiryMs, type CallState } from "../core/call";

class FakeTrack {
  readonly id: string;
  readonly kind: "audio" | "video";
  readyState: "live" | "ended" = "live";
  private readonly deviceId: string;

  constructor(kind: "audio" | "video", deviceId = "default") {
    this.kind = kind;
    this.deviceId = deviceId;
    this.id = `${kind}-${deviceId}-${Math.random().toString(16).slice(2, 8)}`;
  }

  stop(): void {
    this.readyState = "ended";
  }

  getSettings(): MediaTrackSettings {
    return { deviceId: this.deviceId };
  }
}

class FakeMediaStream {
  private tracks: FakeTrack[];

  constructor(tracks: FakeTrack[] = []) {
    this.tracks = [...tracks];
  }

  getTracks(): FakeTrack[] {
    return [...this.tracks];
  }

  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter(t => t.kind === "audio");
  }

  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter(t => t.kind === "video");
  }

  addTrack(track: FakeTrack): void {
    this.tracks.push(track);
  }

  removeTrack(track: FakeTrack): void {
    this.tracks = this.tracks.filter(t => t !== track);
  }
}

class FakeSender {
  track: FakeTrack | null;
  readonly replaceTrack = vi.fn(async (next: FakeTrack | null) => {
    this.track = next;
  });

  constructor(track: FakeTrack | null) {
    this.track = track;
  }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  ontrack: ((event: { track: FakeTrack }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onicecandidate: ((event: { candidate: RTCIceCandidate | null }) => void) | null = null;
  readonly senders: FakeSender[] = [];
  readonly setConfiguration = vi.fn();
  readonly restartIce = vi.fn();
  readonly addIceCandidate = vi.fn(async () => undefined);
  readonly createOffer = vi.fn(async (opts?: RTCOfferOptions) => ({
    type: "offer" as const,
    sdp: opts?.iceRestart ? "v=0\r\nrestart" : "v=0\r\ninitial"
  }));
  readonly createAnswer = vi.fn(async () => ({ type: "answer" as const, sdp: "v=0\r\nanswer" }));
  readonly setLocalDescription = vi.fn(async (desc: RTCSessionDescriptionInit) => {
    this.localDescription = desc;
  });
  readonly setRemoteDescription = vi.fn(async (desc: RTCSessionDescriptionInit) => {
    this.remoteDescription = desc;
  });
  readonly getStats = vi.fn(async () => new Map());
  readonly close = vi.fn(() => {
    this.connectionState = "closed";
  });

  constructor(public readonly config: RTCConfiguration) {
    FakePeerConnection.instances.push(this);
  }

  addTrack(track: FakeTrack): FakeSender {
    const sender = new FakeSender(track);
    this.senders.push(sender);
    return sender;
  }

  emitConnectionState(state: RTCPeerConnectionState, ice?: RTCIceConnectionState): void {
    this.connectionState = state;
    if (ice) this.iceConnectionState = ice;
    this.onconnectionstatechange?.();
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
}

describe("CallClient Phase 3 reliability and device contract", () => {
  let getUserMedia: Mock<(constraints: MediaStreamConstraints) => Promise<FakeMediaStream>>;
  let fetchMock: Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;

  beforeEach(() => {
    FakePeerConnection.instances = [];
    vi.stubGlobal("MediaStream", FakeMediaStream);
    vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
    vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000001" });
    (window as unknown as { ApiClient: unknown }).ApiClient = {
      serverAddress: () => "https://lab.local",
      accessToken: () => "tok",
      deviceId: () => "dev-1"
    };

    getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
      const tracks: FakeTrack[] = [];
      if (constraints.audio) {
        const id = typeof constraints.audio === "object" && constraints.audio.deviceId && typeof constraints.audio.deviceId === "object" && "exact" in constraints.audio.deviceId
          ? String(constraints.audio.deviceId.exact)
          : "default-mic";
        tracks.push(new FakeTrack("audio", id));
      }
      if (constraints.video) {
        const id = typeof constraints.video === "object" && constraints.video.deviceId && typeof constraints.video.deviceId === "object" && "exact" in constraints.video.deviceId
          ? String(constraints.video.deviceId.exact)
          : "default-cam";
        tracks.push(new FakeTrack("video", id));
      }
      return new FakeMediaStream(tracks);
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia }
    });

    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const parsedUrl = new URL(String(input));
      if (parsedUrl.pathname.endsWith("/Ice") && parsedUrl.searchParams.get("includePolicy") === "true") {
        return new Response(JSON.stringify({
          iceServers: [{
            urls: ["turn:lab:3478?transport=udp"],
            username: `${Math.floor(Date.now() / 1000) + 600}:call:a`,
            credential: "cred"
          }],
          iceTransportPolicy: "all"
        }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as unknown as { ApiClient?: unknown }).ApiClient;
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  it("preserves initialCallState fields and parses TURN lease timestamps", () => {
    expect(initialCallState).toEqual({
      call: null,
      peers: [],
      status: "",
      busy: false,
      captureIssue: null,
      local: null,
      remote: null,
      remoteCameraOn: null
    });
    expect(parseTurnExpiryMs([{ urls: "turn:x", username: "1700000600:abc:a", credential: "c" }])).toBe(1700000600_000);
    expect(parseTurnExpiryMs([{ urls: "turn:x", username: "sample", credential: "c" }])).toBeNull();
  });

  it("supports startMedia(route, devices), toggle(kind, deviceId), and selectDevice without activating stopped tracks", async () => {
    let latest: CallState = initialCallState;
    const client = new CallClient(state => { latest = state; });
    (client as unknown as { state: CallState }).state = {
      ...initialCallState,
      call: { id: "call-1", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 }
    };

    await client.startMedia("auto", { audio: "mic-1", video: "cam-1" });
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { deviceId: { exact: "mic-1" } },
      video: { deviceId: { exact: "cam-1" }, width: 640, height: 360 }
    });
    const initialAudio = latest.local!.getAudioTracks()[0] as unknown as FakeTrack;
    expect(initialAudio.getSettings().deviceId).toBe("mic-1");

    // Switching an active audio device stops the old track and replaces it on the sender.
    await client.selectDevice("audio", "mic-2");
    expect(initialAudio.readyState).toBe("ended");
    const switchedAudio = latest.local!.getAudioTracks()[0] as unknown as FakeTrack;
    expect(switchedAudio.getSettings().deviceId).toBe("mic-2");

    // Turning audio off stops it; selectDevice on a stopped track must NOT re-enable capture.
    await client.toggle("audio");
    expect(latest.local!.getAudioTracks()).toHaveLength(0);
    const callsBeforeSelect = getUserMedia.mock.calls.length;
    await client.selectDevice("audio", "mic-3");
    expect(getUserMedia.mock.calls.length).toBe(callsBeforeSelect);
    expect(latest.local!.getAudioTracks()).toHaveLength(0);

    // Re-enabling via toggle("audio") picks up the selected device "mic-3".
    await client.toggle("audio");
    expect((latest.local!.getAudioTracks()[0] as unknown as FakeTrack).getSettings().deviceId).toBe("mic-3");

    client.dispose();
  });

  it("notifies the call panel about late remote audio without waiting for another connection or poll event", async () => {
    const snapshots: string[][] = [];
    const client = new CallClient(state => {
      snapshots.push(state.remote?.getTracks().map(track => track.kind) ?? []);
    });
    (client as unknown as { state: CallState }).state = {
      ...initialCallState,
      call: { id: "late-audio", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 }
    };

    try {
      await client.startMedia("auto");
      const pc = FakePeerConnection.instances[0];
      const receive = pc.ontrack!;
      receive({ track: new FakeTrack("video") });
      pc.emitConnectionState("connected", "connected");
      expect(snapshots[snapshots.length - 1]).toEqual(["video"]);

      receive({ track: new FakeTrack("audio") });
      expect(snapshots[snapshots.length - 1]).toEqual(["video", "audio"]);

      await client.end();
      const count = snapshots.length;
      receive({ track: new FakeTrack("audio") });
      expect(snapshots).toHaveLength(count);
    } finally {
      client.dispose();
    }
  });

  it("attempts bounded ICE restart with new generation and human-readable Reconnecting status", async () => {
    vi.useFakeTimers();
    let latest: CallState = initialCallState;
    const client = new CallClient(state => { latest = state; }, { recoveryGraceMs: 10_000, iceDisconnectGraceMs: 1_000 });
    (client as unknown as { state: CallState }).state = {
      ...initialCallState,
      call: { id: "call-2", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 }
    };

    await client.startMedia("auto");
    const pc = FakePeerConnection.instances[0];
    pc.emitConnectionState("connected", "connected");
    expect(latest.status).toBe("Connected");

    pc.emitConnectionState("disconnected", "disconnected");
    expect(latest.status).toBe("Reconnecting…");

    await vi.advanceTimersByTimeAsync(1_100);
    await flushMicrotasks();
    expect(pc.restartIce).toHaveBeenCalledTimes(1);
    const offerPosts = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith("/JellyChat/Calls") && init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(offerPosts.some(body => body.kind === "offer" && body.generation === 2)).toBe(true);

    // Recovers back to Connected when ICE succeeds.
    pc.emitConnectionState("connected", "connected");
    expect(latest.status).toBe("Connected");

    // Exhausts bounded recovery when permanently failed.
    pc.emitConnectionState("failed", "failed");
    expect(latest.status).toBe("Reconnecting…");
    await vi.advanceTimersByTimeAsync(10_500);
    await flushMicrotasks();
    expect(latest.call).toBeNull();
    expect(latest.status).toBe("Media connection failed.");
    client.dispose();
  });

  it("survives transient signaling disconnect within recovery window and closes after expiry", async () => {
    vi.useFakeTimers();
    let pollAttempt = 0;
    let clock = 1000;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/JellyChat/Calls?")) {
        pollAttempt += 1;
        if (pollAttempt === 1) {
          return new Response(JSON.stringify({
            call: { id: "call-3", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 },
            peers: [],
            signals: []
          }), { status: 200 });
        }
        if (pollAttempt <= 3) {
          throw new TypeError("network down");
        }
        if (pollAttempt === 4) {
          return new Response(JSON.stringify({
            call: { id: "call-3", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 },
            peers: [],
            signals: []
          }), { status: 200 });
        }
        throw new TypeError("still down");
      }
      return new Response(null, { status: 204 });
    });

    let latest: CallState = initialCallState;
    const statuses: string[] = [];
    const client = new CallClient(state => {
      latest = state;
      statuses.push(state.status);
    }, {
      recoveryGraceMs: 5_000,
      pollRetryBaseMs: 200,
      now: () => clock
    });

    const running = client.run();
    await flushMicrotasks();
    expect(latest.call?.id).toBe("call-3");

    // Transient poll failures show Reconnecting… without dropping the call.
    clock += 500;
    await vi.advanceTimersByTimeAsync(1_000);
    await flushMicrotasks();
    expect(pollAttempt).toBeGreaterThanOrEqual(4);
    expect(statuses).toContain("Reconnecting…");
    expect(latest.call?.id).toBe("call-3");

    // Exceeding recoveryGraceMs terminates cleanly.
    clock += 6_000;
    await vi.advanceTimersByTimeAsync(1_000);
    await flushMicrotasks();
    expect(latest.call).toBeNull();
    expect(latest.status).toBe("Call connection closed.");
    client.dispose();
    await running;
  });

  it("renews short-lived TURN credentials before expiry and restarts relay ICE", async () => {
    vi.useFakeTimers();
    let clock = 1_700_000_000_000;
    let iceFetches = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const parsedUrl = new URL(String(input));
      if (parsedUrl.pathname.endsWith("/Ice") && parsedUrl.searchParams.get("includePolicy") === "true") {
        iceFetches += 1;
        return new Response(JSON.stringify({
          iceServers: [{
            urls: ["turns:lab:5349?transport=tcp"],
            username: `${Math.floor(clock / 1000) + 60}:call-4:a`,
            credential: `cred-${iceFetches}`
          }],
          iceTransportPolicy: "relay"
        }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    const client = new CallClient(() => undefined, {
      turnRenewFraction: 0.5,
      now: () => clock
    });
    (client as unknown as { state: CallState }).state = {
      ...initialCallState,
      call: { id: "call-4", initiator: true, accepted: true, peerName: "bob", version: 1, generation: 1 }
    };

    await client.startMedia("relay-tls");
    const pc = FakePeerConnection.instances[0];
    pc.emitConnectionState("connected", "connected");
    expect(iceFetches).toBe(1);

    clock += 31_000;
    await vi.advanceTimersByTimeAsync(31_000);
    await flushMicrotasks();
    expect(iceFetches).toBe(2);
    expect(pc.setConfiguration).toHaveBeenLastCalledWith({
      iceServers: [expect.objectContaining({ urls: ["turns:lab:5349?transport=tcp"], credential: "cred-2" })],
      iceTransportPolicy: "relay"
    });
    expect(pc.restartIce).toHaveBeenCalledTimes(1);
    const offerPosts = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith("/JellyChat/Calls") && init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(offerPosts.some(body => body.kind === "offer" && body.generation === 2)).toBe(true);
    client.dispose();
  });

  it("handles callee restart requests, ignores stale generation signals, and closes immediately on 401", async () => {
    let pollStep = 0;
    let releasePoll2!: () => void;
    let releasePoll3!: () => void;
    const poll2Gate = new Promise<void>(resolve => { releasePoll2 = resolve; });
    const poll3Gate = new Promise<void>(resolve => { releasePoll3 = resolve; });

    const waitGate = (gate: Promise<void>, signal?: AbortSignal | null) => new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      signal?.addEventListener("abort", onAbort, { once: true });
      void gate.then(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      });
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedUrl = new URL(url);
      if (parsedUrl.pathname.endsWith("/Ice") && parsedUrl.searchParams.get("includePolicy") === "true") {
        return new Response(JSON.stringify({
          iceServers: [],
          iceTransportPolicy: "all"
        }), { status: 200 });
      }
      if (url.includes("/JellyChat/Calls?")) {
        pollStep += 1;
        if (pollStep === 1) {
          return new Response(JSON.stringify({
            call: { id: "call-5", initiator: false, accepted: true, peerName: "alice", version: 1, generation: 1 },
            peers: [],
            signals: [
              { sequence: 1, kind: "offer", sdp: "v=0\r\ngen1", generation: 1 }
            ]
          }), { status: 200 });
        }
        if (pollStep === 2) {
          await waitGate(poll2Gate, init?.signal);
          // Stale gen-1 ICE arriving after generation advanced to 2 must be ignored.
          return new Response(JSON.stringify({
            call: { id: "call-5", initiator: false, accepted: true, peerName: "alice", version: 2, generation: 2 },
            peers: [],
            signals: [
              { sequence: 2, kind: "ice", candidate: "candidate:1 1 udp 1 127.0.0.1 5000 typ host", sdpMid: "0", generation: 1 },
              { sequence: 3, kind: "offer", sdp: "v=0\r\ngen2", generation: 2 }
            ]
          }), { status: 200 });
        }
        await waitGate(poll3Gate, init?.signal);
        return new Response("Unauthorized", { status: 401 });
      }
      return new Response(null, { status: 204 });
    });

    let latest: CallState = initialCallState;
    const client = new CallClient(state => { latest = state; }, { pollRetryBaseMs: 50 });
    const running = client.run();
    await vi.waitFor(() => expect(latest.call?.id).toBe("call-5"));

    // First poll delivered gen-1 offer while pc is not started yet; startMedia drains it.
    await client.startMedia("auto");
    const pc = FakePeerConnection.instances[0];
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: "offer", sdp: "v=0\r\ngen1" });

    // Callee failure sends kind: "restart" with generation 1.
    pc.emitConnectionState("failed", "failed");
    await vi.waitFor(() => {
      const posts = fetchMock.mock.calls
        .filter(([url, init]) => String(url).endsWith("/JellyChat/Calls") && init?.method === "POST")
        .map(([, init]) => JSON.parse(String(init?.body)));
      expect(posts.some(body => body.kind === "restart" && body.generation === 1)).toBe(true);
    });

    // Release poll 2: gen-2 offer is applied, stale gen-1 ICE is ignored, and gen-2 answer is sent.
    releasePoll2();
    await vi.waitFor(() => expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: "offer", sdp: "v=0\r\ngen2" }));
    expect(pc.addIceCandidate).not.toHaveBeenCalled();

    // Release poll 3: 401 closes the call immediately.
    releasePoll3();
    await vi.waitFor(() => expect(latest.call).toBeNull());
    expect(latest.status).toBe("Call connection closed.");
    client.dispose();
    await running;
  });
});
