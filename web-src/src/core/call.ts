import { ApiError, request } from "./api";

type Peer = { sessionId: string; name: string };
type Call = { id: string; initiator: boolean; accepted: boolean; peerName: string; version: number; generation?: number };
type Signal = RTCIceCandidateInit & { sequence: number; kind: "ice" | "offer" | "answer" | "restart"; sdp?: string; generation?: number };
type CallPoll = { call: Call | null; peers: Peer[]; signals: Signal[] };
export type CallRoute = "auto" | "direct" | "relay-udp" | "relay-tls";
type MediaKind = "audio" | "video";
export type CaptureScope = "media" | MediaKind;
export type CaptureIssue = "permission-denied" | "failed";
export type CallDeviceSelection = { audio?: string; video?: string };
export type CallClientOptions = {
  requireRelay?: boolean;
  recoveryGraceMs?: number;
  iceDisconnectGraceMs?: number;
  pollRetryBaseMs?: number;
  pollStallTimeoutMs?: number;
  turnRenewFraction?: number;
  turnRenewFallbackMs?: number;
  now?: () => number;
};
export type CallState = {
  call: Call | null;
  peers: Peer[];
  status: string;
  busy: boolean;
  captureIssue: CaptureIssue | null;
  local: MediaStream | null;
  remote: MediaStream | null;
  remoteCameraOn: boolean | null;
};

const path = "/JellyChat/Calls";
const cameraChannelLabel = "jellychat-camera";
const maxIceRestarts = 4;
const defaultRecoveryGraceMs = 30_000;
const defaultIceDisconnectGraceMs = 2_500;
const defaultPollRetryBaseMs = 500;
const defaultPollStallTimeoutMs = 15_000;
const defaultTurnRenewFraction = 0.6;
const defaultTurnRenewFallbackMs = 5 * 60 * 1000;
export const fallbackCallActionStatus = "Unable to complete the call action.";
const permissionDeniedStatusByScope: Record<CaptureScope, string> = {
  media: "Camera and microphone access is blocked. Allow camera and microphone permissions for this site in your browser settings, then try again.",
  audio: "Microphone access is blocked. Allow microphone permission for this site in your browser settings, then try again.",
  video: "Camera access is blocked. Allow camera permission for this site in your browser settings, then try again."
};
export const initialCallState: CallState = { call: null, peers: [], status: "", busy: false, captureIssue: null, local: null, remote: null, remoteCameraOn: null };

export function isCapturePermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name ?? "") : "";
  return name === "NotAllowedError" || name === "PermissionDeniedError";
}

class CaptureError extends Error {
  readonly issue: CaptureIssue;

  constructor(issue: CaptureIssue, message: string) {
    super(message);
    this.name = "CaptureError";
    this.issue = issue;
  }
}

export function classifyCaptureError(error: unknown, scope: CaptureScope = "media"): { issue: CaptureIssue; status: string } {
  if (isCapturePermissionDeniedError(error)) {
    return { issue: "permission-denied", status: permissionDeniedStatusByScope[scope] };
  }
  return { issue: "failed", status: fallbackCallActionStatus };
}

export function iceConfiguration(route: CallRoute, servers: RTCIceServer[], requireRelay = false): RTCConfiguration {
  if (requireRelay && route === "direct") {
    throw new Error("Direct ICE is disabled when TURN relay-only is required.");
  }
  if (route === "direct") return { iceServers: [] };
  if (route === "auto" && !requireRelay) return { iceServers: servers };
  const urls = (value: string | string[]) => (Array.isArray(value) ? value : [value]).filter(url => {
    if (route === "relay-tls") return url.startsWith("turns:");
    if (route === "relay-udp") return url.startsWith("turn:") && url.endsWith("transport=udp");
    return url.startsWith("turn:") || url.startsWith("turns:");
  });
  const matching = servers.map(server => ({ ...server, urls: urls(server.urls) })).filter(server => server.urls.length > 0);
  if (matching.length === 0) throw new Error("The requested TURN transport is unavailable.");
  return { iceServers: matching, iceTransportPolicy: "relay" };
}

export function parseIceResponse(raw: unknown, requireRelay = false): { servers: RTCIceServer[]; relayOnly: boolean } {
  if (Array.isArray(raw)) {
    if (requireRelay) {
      throw new Error("Server did not confirm relay-only ICE policy.");
    }
    return { servers: raw as RTCIceServer[], relayOnly: false };
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid ICE server configuration.");
  }
  const source = raw as { iceServers?: unknown; iceTransportPolicy?: unknown };
  if (!Array.isArray(source.iceServers)) {
    throw new Error("Invalid ICE server configuration.");
  }
  const policy = source.iceTransportPolicy;
  if (policy !== undefined && policy !== "all" && policy !== "relay") {
    throw new Error("Invalid ICE transport policy.");
  }
  if (requireRelay && policy !== "relay") {
    throw new Error("Server did not confirm relay-only ICE policy.");
  }
  return {
    servers: source.iceServers as RTCIceServer[],
    relayOnly: requireRelay || policy === "relay"
  };
}

export function parseTurnExpiryMs(servers: RTCIceServer[]): number | null {
  let earliest: number | null = null;
  for (const server of servers) {
    const username = server.username;
    if (!username) continue;
    const colon = username.indexOf(":");
    const prefix = colon > 0 ? username.slice(0, colon) : username;
    if (!/^\d+$/.test(prefix)) continue;
    const ms = Number(prefix) * 1000;
    if (!Number.isFinite(ms) || ms <= 0) continue;
    earliest = earliest === null ? ms : Math.min(earliest, ms);
  }
  return earliest;
}

export class CallClient {
  private state = initialCallState;
  private readonly stop = new AbortController();
  private readonly recoveryGraceMs: number;
  private readonly iceDisconnectGraceMs: number;
  private readonly pollRetryBaseMs: number;
  private readonly pollStallTimeoutMs: number;
  private readonly turnRenewFraction: number;
  private readonly turnRenewFallbackMs: number;
  private readonly requireRelay: boolean;
  private readonly now: () => number;
  private pc: RTCPeerConnection | null = null;
  private cameraChannel: RTCDataChannel | null = null;
  private senders: Partial<Record<MediaKind, RTCRtpSender>> = {};
  private pending: Signal[] = [];
  private remoteIce: Array<{ generation: number; candidate: RTCIceCandidateInit }> = [];
  private sequence = 0;
  private generation = 0;
  private localGeneration = 1;
  private serverGeneration = 1;
  private offerSentGeneration = 0;
  private outgoing = Promise.resolve();
  private readonly tracks = new Set<MediaStreamTrack>();
  private activeOperation = false;
  private activeRoute: CallRoute = "auto";
  private relayEnforced = false;
  private selectedDevices: CallDeviceSelection = {};
  private latestServers: RTCIceServer[] = [];
  private nextTurnRenewAt = 0;
  private turnRenewTimer: ReturnType<typeof setTimeout> | null = null;
  private signalingFailureSince: number | null = null;
  private signalingFailures = 0;
  private mediaRecoverySince: number | null = null;
  private iceDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private mediaRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartAttempts = 0;
  private restartingIce = false;
  private renewingTurn = false;
  private pollAbort: AbortController | null = null;
  private sleepAbort: AbortController | null = null;
  private envCleanup: Array<() => void> = [];
  private localDescriptionQueued = false;
  private localIce: RTCIceCandidateInit[] = [];
  private draining = false;

  constructor(private readonly onChange: (state: CallState) => void, options: CallClientOptions = {}) {
    this.requireRelay = options.requireRelay ?? false;
    this.relayEnforced = this.requireRelay;
    this.recoveryGraceMs = options.recoveryGraceMs ?? defaultRecoveryGraceMs;
    this.iceDisconnectGraceMs = options.iceDisconnectGraceMs ?? defaultIceDisconnectGraceMs;
    this.pollRetryBaseMs = options.pollRetryBaseMs ?? defaultPollRetryBaseMs;
    this.pollStallTimeoutMs = options.pollStallTimeoutMs ?? defaultPollStallTimeoutMs;
    this.turnRenewFraction = options.turnRenewFraction ?? defaultTurnRenewFraction;
    this.turnRenewFallbackMs = options.turnRenewFallbackMs ?? defaultTurnRenewFallbackMs;
    this.now = options.now ?? Date.now;
  }

  async run(): Promise<void> {
    this.attachEnvironmentListeners();
    try {
      while (!this.stop.signal.aborted) {
        if (!this.state.call && this.isDocumentHidden()) {
          await this.sleep(5000);
          continue;
        }

        const current = this.state.call;
        const pollController = new AbortController();
        this.pollAbort = pollController;
        const onStop = () => pollController.abort();
        this.stop.signal.addEventListener("abort", onStop, { once: true });
        let timedOut = false;
        const stallTimer = setTimeout(() => {
          timedOut = true;
          pollController.abort();
        }, this.pollStallTimeoutMs);

        try {
          const data = await request(path, {
            query: { callId: current?.id, version: current?.version, after: this.sequence },
            signal: pollController.signal
          }) as CallPoll;
          if (this.stop.signal.aborted) return;

          const hadSignalingOutage = this.signalingFailureSince !== null;
          this.signalingFailureSince = null;
          this.signalingFailures = 0;

          if (data.call?.id !== this.state.call?.id) {
            const ended = !!this.state.call;
            this.release();
            this.update({ call: data.call, status: ended && !data.call ? "Call ended." : "", captureIssue: null });
          }

          let nextStatus = this.state.status;
          if (hadSignalingOutage && data.call) {
            nextStatus = this.pc ? this.statusForPeer(this.pc) : "";
          }

          if (data.call) {
            const nextServerGen = Math.max(1, data.call.generation ?? 1);
            if (nextServerGen > this.serverGeneration) {
              this.serverGeneration = nextServerGen;
              this.pending = this.pending.filter(signal => (signal.generation ?? 1) >= nextServerGen);
            }
          }

          this.update({ call: data.call, peers: data.peers, status: nextStatus });

          if (data.call?.accepted) {
            const expectedGen = Math.max(1, data.call.generation ?? this.serverGeneration);
            const fresh = data.signals.filter(signal => signal.sequence > this.sequence);
            if (fresh.length > 0) this.sequence = fresh[fresh.length - 1].sequence;
            const currentGenSignals = fresh.filter(signal => (signal.generation ?? 1) >= expectedGen);
            this.pending.push(...currentGenSignals);
            await this.drainIncoming();
          }

          if (!data.call) await this.sleep(1200);
        } catch (error) {
          if (this.stop.signal.aborted) return;
          if (pollController.signal.aborted && !timedOut) {
            continue;
          }

          const activeCall = this.state.call;
          if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
            this.release();
            this.update({ call: null, peers: [], status: activeCall ? "Call connection closed." : "", captureIssue: null });
            await this.sleep(1200);
            continue;
          }

          if (!activeCall) {
            this.signalingFailures += 1;
            this.update({ peers: [] });
            const idleBackoff = Math.min(10_000, this.pollRetryBaseMs * 2 ** Math.max(0, this.signalingFailures - 1));
            await this.sleep(idleBackoff);
            continue;
          }

          const now = this.now();
          this.signalingFailureSince ??= now;
          this.signalingFailures += 1;
          const elapsed = now - this.signalingFailureSince;
          if (elapsed >= this.recoveryGraceMs) {
            void this.command("end", activeCall.id).catch(() => undefined);
            this.release();
            this.update({ call: null, peers: [], status: "Call connection closed.", captureIssue: null });
            await this.sleep(1200);
            continue;
          }

          this.update({ status: "Reconnecting…" });
          const remaining = Math.max(100, this.recoveryGraceMs - elapsed);
          const backoff = Math.min(4000, remaining, this.pollRetryBaseMs * 2 ** Math.max(0, this.signalingFailures - 1));
          await this.sleep(backoff);
        } finally {
          clearTimeout(stallTimer);
          this.stop.signal.removeEventListener("abort", onStop);
          if (this.pollAbort === pollController) this.pollAbort = null;
        }
      }
    } finally {
      this.detachEnvironmentListeners();
    }
  }

  async invite(sessionId: string): Promise<void> {
    await this.action(() => this.command("invite", undefined, { targetSessionId: sessionId }));
  }

  async accept(): Promise<void> {
    await this.action(() => this.command("accept", this.state.call?.id));
  }

  async end(reject = false, keepalive = false): Promise<void> {
    const id = this.state.call?.id;
    this.release();
    this.update({ call: null, status: "Call ended.", captureIssue: null });
    if (id) await this.command(reject ? "reject" : "end", id, {}, keepalive).catch(() => undefined);
  }

  async startMedia(route: CallRoute = "auto", devices?: CallDeviceSelection): Promise<void> {
    const call = this.state.call;
    if (!call?.accepted || this.pc || this.activeOperation) return;
    this.activeRoute = route;
    this.selectedDevices = { audio: devices?.audio, video: devices?.video };
    await this.action(async () => {
      const generation = this.generation;
      if (this.state.status || this.state.captureIssue) {
        this.update({ status: "", captureIssue: null });
      }
      let media: MediaStream;
      try {
        // This method runs only after the participant presses the capture button.
        media = await this.captureUserMedia({
          audio: this.audioConstraint(this.selectedDevices.audio),
          video: this.videoConstraint(this.selectedDevices.video)
        }, "media");
      } catch (error) {
        if (generation !== this.generation || this.stop.signal.aborted) return;
        throw error;
      }
      if (generation !== this.generation || this.stop.signal.aborted) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      media.getTracks().forEach(track => this.tracks.add(track));
      try {
        if (route === "direct" && this.relayEnforced) {
          throw new Error("Direct ICE is disabled when TURN relay-only is required.");
        }
        const servers = route === "direct" ? [] : await this.fetchIceConfiguration(call.id);
        if (generation !== this.generation || this.stop.signal.aborted) return;
        this.latestServers = servers;
        const pc = this.createPeer(call, iceConfiguration(route, servers, this.relayEnforced), media);
        const callGeneration = Math.max(1, call.generation ?? this.serverGeneration);
        this.localGeneration = callGeneration;
        this.serverGeneration = callGeneration;
        this.scheduleTurnRenewal(call, servers, pc);
        if (call.initiator) {
          this.offerSentGeneration = callGeneration;
          await pc.setLocalDescription(await pc.createOffer());
          if (generation !== this.generation || this.pc !== pc) return;
          this.sendDescription(call.id, pc, callGeneration);
        }
        await this.drainIncoming();
      } catch {
        if (generation !== this.generation) return;
        this.release();
        this.update({ call: null });
        void this.command("end", call.id).catch(() => undefined);
        throw new Error("Unable to start the call with this media or network setting.");
      }
    });
  }

  async toggle(kind: MediaKind, deviceId?: string): Promise<void> {
    if (deviceId !== undefined) {
      this.selectedDevices[kind] = deviceId || undefined;
    }
    const pc = this.pc;
    const sender = this.senders[kind];
    const local = this.state.local;
    if (!pc || !sender || !local) return;
    await this.action(async () => {
      const existing = sender.track;
      if (existing && existing.readyState !== "ended") {
        existing.stop();
        this.tracks.delete(existing);
        local.removeTrack(existing);
        if (kind === "video") this.sendCameraState();
        await sender.replaceTrack(null);
      } else {
        const hadCaptureIssue = this.state.captureIssue !== null;
        if (hadCaptureIssue) {
          this.update({ captureIssue: null });
        }
        if (existing) {
          this.tracks.delete(existing);
          local.removeTrack(existing);
        }
        // Re-enabling a device is a separate user action.
        const chosen = deviceId ?? this.selectedDevices[kind];
        let media: MediaStream;
        try {
          media = await this.captureUserMedia({
            audio: kind === "audio" ? this.audioConstraint(chosen) : false,
            video: kind === "video" ? this.videoConstraint(chosen) : false
          }, kind);
        } catch (error) {
          if (this.pc !== pc || this.stop.signal.aborted) return;
          throw error;
        }
        if (this.pc !== pc || this.stop.signal.aborted) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        const track = media.getTracks()[0];
        media.getTracks().slice(1).forEach(extra => extra.stop());
        if (!track) return;
        this.tracks.add(track);
        try {
          await sender.replaceTrack(track);
        } catch (error) {
          track.stop();
          this.tracks.delete(track);
          throw error;
        }
        if (this.pc !== pc) {
          track.stop();
          this.tracks.delete(track);
          return;
        }
        local.addTrack(track);
        if (kind === "video") this.sendCameraState();
        if (hadCaptureIssue) {
          this.update({ local, status: this.statusForPeer(pc), captureIssue: null });
          return;
        }
      }
      if (this.pc === pc) this.update({ local });
    });
  }

  async selectDevice(kind: MediaKind, deviceId: string): Promise<void> {
    this.selectedDevices[kind] = deviceId || undefined;
    const pc = this.pc;
    const sender = this.senders[kind];
    const existing = sender?.track;
    const local = this.state.local;
    // Never activate a stopped track when changing device selection.
    if (!pc || !sender || !local || !existing || existing.readyState === "ended") return;
    if (deviceId && existing.getSettings?.().deviceId === deviceId) return;

    await this.action(async () => {
      const activeTrack = sender.track;
      if (this.pc !== pc || !activeTrack || this.isTrackEnded(activeTrack)) return;
      const hadCaptureIssue = this.state.captureIssue !== null;
      if (hadCaptureIssue) {
        this.update({ captureIssue: null });
      }
      let media: MediaStream;
      try {
        media = await this.captureUserMedia({
          audio: kind === "audio" ? this.audioConstraint(deviceId) : false,
          video: kind === "video" ? this.videoConstraint(deviceId) : false
        }, kind);
      } catch (error) {
        if (this.pc !== pc || this.stop.signal.aborted) return;
        throw error;
      }
      if (this.pc !== pc || this.stop.signal.aborted || sender.track !== activeTrack || this.isTrackEnded(activeTrack)) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      const nextTrack = media.getTracks()[0];
      media.getTracks().slice(1).forEach(extra => extra.stop());
      if (!nextTrack) return;
      this.tracks.add(nextTrack);
      try {
        await sender.replaceTrack(nextTrack);
      } catch (error) {
        nextTrack.stop();
        this.tracks.delete(nextTrack);
        throw error;
      }
      if (this.pc !== pc) {
        nextTrack.stop();
        this.tracks.delete(nextTrack);
        return;
      }
      local.removeTrack(activeTrack);
      activeTrack.stop();
      this.tracks.delete(activeTrack);
      local.addTrack(nextTrack);
      this.update(hadCaptureIssue ? { local, status: this.statusForPeer(pc), captureIssue: null } : { local });
    });
  }

  dispose(): void {
    const id = this.state.call?.id;
    this.stop.abort();
    this.pollAbort?.abort();
    this.sleepAbort?.abort();
    this.detachEnvironmentListeners();
    this.release();
    if (id) void this.command("end", id, {}, true).catch(() => undefined);
  }

  private isTrackEnded(track: MediaStreamTrack | null | undefined): boolean {
    return !track || track.readyState === "ended";
  }

  private audioConstraint(deviceId?: string): MediaTrackConstraints | boolean {
    return deviceId ? { deviceId: { exact: deviceId } } : true;
  }

  private videoConstraint(deviceId?: string): MediaTrackConstraints {
    return deviceId ? { deviceId: { exact: deviceId }, width: 640, height: 360 } : { width: 640, height: 360 };
  }

  private createPeer(call: Call, config: RTCConfiguration, local: MediaStream): RTCPeerConnection {
    const pc = new RTCPeerConnection(config);
    this.pc = pc;
    // addTrack-created transceivers can be matched by an incoming offer.
    // Preallocating transceivers with addTransceiver on the answerer can instead
    // leave its senders unassociated and produce a receive-only answer.
    for (const track of local.getTracks()) {
      this.senders[track.kind as MediaKind] = pc.addTrack(track, local);
    }
    const remote = new MediaStream();
    pc.ontrack = ({ track }) => {
      if (this.pc !== pc) return;
      remote.addTrack(track);
      // Adding a track in script does not fire addtrack on the stream.
      // Wake the panel even if the connection is already established.
      this.update({ remote });
    };
    pc.onconnectionstatechange = () => this.handlePeerStateChange(call, pc);
    pc.oniceconnectionstatechange = () => this.handlePeerStateChange(call, pc);
    pc.ondatachannel = ({ channel }) => this.bindCameraChannel(pc, channel);
    if (call.initiator) {
      try {
        this.bindCameraChannel(pc, pc.createDataChannel(cameraChannelLabel));
      } catch {
        // Camera status is optional. The media connection can still proceed.
      }
    }
    this.localDescriptionQueued = false;
    this.localIce = [];
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || this.pc !== pc) return;
      if (!this.localDescriptionQueued) this.localIce.push(candidate.toJSON());
      else this.sendSignal(call.id, "ice", candidate.toJSON(), pc, this.localGeneration);
    };
    this.update({ local, remote, status: "Connecting…", captureIssue: null });
    return pc;
  }

  private bindCameraChannel(pc: RTCPeerConnection, channel: RTCDataChannel): void {
    if (this.pc !== pc || channel.label !== cameraChannelLabel || this.cameraChannel) {
      channel.close();
      return;
    }
    this.cameraChannel = channel;
    channel.onopen = () => {
      if (this.cameraChannel === channel) this.sendCameraState();
    };
    channel.onmessage = ({ data }) => {
      if (this.cameraChannel !== channel || (data !== "on" && data !== "off")) return;
      const remoteCameraOn = data === "on";
      if (this.state.remoteCameraOn !== remoteCameraOn) this.update({ remoteCameraOn });
    };
    channel.onclose = () => {
      if (this.cameraChannel !== channel) return;
      this.cameraChannel = null;
      this.update({ remoteCameraOn: null });
    };
    if (channel.readyState === "open") this.sendCameraState();
  }

  private sendCameraState(): void {
    const channel = this.cameraChannel;
    if (channel?.readyState !== "open") return;
    const track = this.senders.video?.track;
    try {
      channel.send(track?.readyState === "live" && track.enabled ? "on" : "off");
    } catch {
      // A channel that is closing must not interrupt capture or playback.
    }
  }

  private handlePeerStateChange(call: Call, pc: RTCPeerConnection): void {
    if (this.pc !== pc || this.stop.signal.aborted) return;
    const connState = pc.connectionState;
    const iceState = pc.iceConnectionState;

    if (connState === "connected" || (connState !== "disconnected" && connState !== "failed" && (iceState === "connected" || iceState === "completed"))) {
      this.clearMediaRecoveryTimers();
      this.mediaRecoverySince = null;
      this.iceRestartAttempts = 0;
      this.restartingIce = false;
      this.update({ status: this.signalingFailureSince !== null ? "Reconnecting…" : "Connected" });
      return;
    }

    if (connState === "failed" || iceState === "failed") {
      if (this.iceDisconnectTimer) {
        clearTimeout(this.iceDisconnectTimer);
        this.iceDisconnectTimer = null;
      }
      this.ensureMediaRecoveryDeadline(pc);
      this.update({ status: "Reconnecting…" });
      void this.requestIceRestart(call, pc, false);
      return;
    }

    if (connState === "disconnected" || iceState === "disconnected") {
      this.ensureMediaRecoveryDeadline(pc);
      this.update({ status: "Reconnecting…" });
      if (!this.iceDisconnectTimer && !this.restartingIce) {
        this.iceDisconnectTimer = setTimeout(() => {
          this.iceDisconnectTimer = null;
          if (this.pc !== pc || this.stop.signal.aborted) return;
          if (pc.connectionState === "disconnected" || pc.connectionState === "failed" || pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
            void this.requestIceRestart(call, pc, false);
          }
        }, this.iceDisconnectGraceMs);
      }
      return;
    }

    this.update({ status: this.statusForPeer(pc) });
  }

  private statusForPeer(pc: RTCPeerConnection): string {
    if (this.signalingFailureSince !== null || this.mediaRecoverySince !== null) return "Reconnecting…";
    if (pc.connectionState === "connected") return "Connected";
    if (pc.connectionState === "disconnected") return "Reconnecting…";
    if (pc.connectionState === "failed") return "Media connection failed.";
    if (pc.connectionState === "closed") return "Call ended.";
    return "Connecting…";
  }

  private ensureMediaRecoveryDeadline(pc: RTCPeerConnection): void {
    const now = this.now();
    this.mediaRecoverySince ??= now;
    if (this.mediaRecoveryTimer) return;
    const remaining = Math.max(50, this.recoveryGraceMs - (now - this.mediaRecoverySince));
    this.mediaRecoveryTimer = setTimeout(() => {
      this.mediaRecoveryTimer = null;
      if (this.pc !== pc || this.stop.signal.aborted) return;
      if (pc.connectionState !== "connected") {
        void this.end().then(() => this.update({ status: "Media connection failed." }));
      }
    }, remaining);
  }

  private async requestIceRestart(call: Call, pc: RTCPeerConnection, seamless: boolean): Promise<void> {
    if (this.pc !== pc || this.stop.signal.aborted || this.state.call?.id !== call.id || this.restartingIce) return;
    const now = this.now();
    if (!seamless) {
      this.ensureMediaRecoveryDeadline(pc);
      const elapsed = this.mediaRecoverySince !== null ? now - this.mediaRecoverySince : 0;
      if (elapsed >= this.recoveryGraceMs || this.iceRestartAttempts >= maxIceRestarts) {
        await this.end();
        this.update({ status: "Media connection failed." });
        return;
      }
      this.iceRestartAttempts += 1;
      this.update({ status: "Reconnecting…" });
    }

    this.restartingIce = true;
    try {
      // Seamless TURN renewal already fetched fresh ICE servers and configured the peer connection.
      if (!seamless && this.activeRoute !== "direct") {
        const ok = await this.refreshIceServers(call, pc);
        if (!ok || this.pc !== pc || this.stop.signal.aborted) return;
      }

      if (call.initiator) {
        const nextGen = Math.max(this.localGeneration, this.serverGeneration) + 1;
        await this.sendRestartOffer(call, pc, nextGen);
      } else {
        const currentGen = Math.max(this.localGeneration, this.serverGeneration);
        try {
          await this.command("restart", call.id, { generation: currentGen, messageId: crypto.randomUUID() });
        } catch (error) {
          if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
            this.release();
            this.update({ call: null, peers: [], status: "Call connection closed." });
          }
        }
      }
    } finally {
      this.restartingIce = false;
    }
  }

  private async sendRestartOffer(call: Call, pc: RTCPeerConnection, targetGeneration: number): Promise<void> {
    if (this.pc !== pc || this.stop.signal.aborted || targetGeneration <= this.offerSentGeneration) return;
    this.offerSentGeneration = targetGeneration;
    this.localGeneration = targetGeneration;
    this.serverGeneration = Math.max(this.serverGeneration, targetGeneration);
    this.remoteIce = this.remoteIce.filter(item => item.generation >= targetGeneration);
    this.localDescriptionQueued = false;
    this.localIce = [];
    pc.restartIce?.();
    const offer = await pc.createOffer({ iceRestart: true });
    if (this.pc !== pc || this.stop.signal.aborted || this.localGeneration !== targetGeneration) return;
    await pc.setLocalDescription(offer);
    if (this.pc !== pc || this.stop.signal.aborted || this.localGeneration !== targetGeneration) return;
    this.sendDescription(call.id, pc, targetGeneration);
  }

  private async fetchIceConfiguration(callId: string): Promise<RTCIceServer[]> {
    const raw = await request(`${path}/${callId}/Ice`, { query: { includePolicy: "true" } });
    const parsed = parseIceResponse(raw, this.relayEnforced);
    this.relayEnforced = this.relayEnforced || parsed.relayOnly;
    return parsed.servers;
  }

  private async refreshIceServers(call: Call, pc: RTCPeerConnection): Promise<boolean> {
    if (this.activeRoute === "direct" && !this.relayEnforced) return true;
    try {
      const servers = await this.fetchIceConfiguration(call.id);
      if (this.pc !== pc || this.stop.signal.aborted) return false;
      this.latestServers = servers;
      pc.setConfiguration?.(iceConfiguration(this.activeRoute, servers, this.relayEnforced));
      this.scheduleTurnRenewal(call, servers, pc);
      return true;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
        this.release();
        this.update({ call: null, peers: [], status: "Call connection closed." });
        return false;
      }
      if (this.relayEnforced) {
        try {
          iceConfiguration(this.activeRoute, this.latestServers, true);
          return true;
        } catch {
          return false;
        }
      }
      return this.latestServers.length > 0 || this.activeRoute === "auto";
    }
  }

  private scheduleTurnRenewal(call: Call, servers: RTCIceServer[], pc: RTCPeerConnection): void {
    this.clearTurnRenewalTimer();
    if ((this.activeRoute === "direct" && !this.relayEnforced) || servers.length === 0 || this.pc !== pc || this.stop.signal.aborted) return;
    const expiryMs = parseTurnExpiryMs(servers);
    const now = this.now();
    let delayMs: number;
    if (expiryMs !== null) {
      const remaining = Math.max(2000, expiryMs - now);
      delayMs = Math.max(1000, Math.min(remaining * this.turnRenewFraction, Math.max(1000, remaining - 30_000)));
    } else {
      delayMs = this.turnRenewFallbackMs;
    }
    this.nextTurnRenewAt = now + delayMs;
    this.turnRenewTimer = setTimeout(() => {
      this.turnRenewTimer = null;
      void this.renewTurnCredentials(call, pc);
    }, delayMs);
  }

  private async renewTurnCredentials(call: Call, pc: RTCPeerConnection): Promise<void> {
    if (this.pc !== pc || this.state.call?.id !== call.id || this.stop.signal.aborted || (this.activeRoute === "direct" && !this.relayEnforced) || this.renewingTurn) return;
    this.renewingTurn = true;
    try {
      const servers = await this.fetchIceConfiguration(call.id);
      if (this.pc !== pc || this.stop.signal.aborted) return;
      this.latestServers = servers;
      pc.setConfiguration?.(iceConfiguration(this.activeRoute, servers, this.relayEnforced));
      this.scheduleTurnRenewal(call, servers, pc);
      const needsRelayRollover = this.relayEnforced || this.activeRoute === "relay-udp" || this.activeRoute === "relay-tls" || await this.isUsingRelay(pc);
      if (needsRelayRollover && this.pc === pc && pc.connectionState === "connected" && !this.restartingIce) {
        await this.requestIceRestart(call, pc, true);
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
        this.release();
        this.update({ call: null, peers: [], status: "Call connection closed." });
        return;
      }
      if (this.pc === pc && !this.stop.signal.aborted) {
        this.nextTurnRenewAt = this.now() + 10_000;
        this.turnRenewTimer = setTimeout(() => {
          this.turnRenewTimer = null;
          void this.renewTurnCredentials(call, pc);
        }, 10_000);
      }
    } finally {
      this.renewingTurn = false;
    }
  }

  private async isUsingRelay(pc: RTCPeerConnection): Promise<boolean> {
    if (typeof pc.getStats !== "function") return false;
    try {
      const reports = await pc.getStats();
      let relay = false;
      reports.forEach((entry) => {
        if (relay) return;
        const stat = entry as unknown as Record<string, unknown>;
        if (stat.type === "transport" && typeof stat.selectedCandidatePairId === "string") {
          const pair = reports.get(stat.selectedCandidatePairId) as unknown as Record<string, unknown> | undefined;
          const local = pair && typeof pair.localCandidateId === "string"
            ? reports.get(pair.localCandidateId) as unknown as Record<string, unknown> | undefined
            : undefined;
          const remote = pair && typeof pair.remoteCandidateId === "string"
            ? reports.get(pair.remoteCandidateId) as unknown as Record<string, unknown> | undefined
            : undefined;
          if (local?.candidateType === "relay" || remote?.candidateType === "relay") {
            relay = true;
          }
        }
      });
      return relay;
    } catch {
      return false;
    }
  }

  private sendDescription(id: string, pc: RTCPeerConnection, generation: number): void {
    const description = pc.localDescription;
    if (!description) throw new Error("Missing local description.");
    this.sendSignal(id, description.type, { sdp: description.sdp }, pc, generation);
    this.localDescriptionQueued = true;
    this.localIce.forEach(candidate => this.sendSignal(id, "ice", candidate, pc, generation));
    this.localIce = [];
  }

  private sendSignal(id: string, kind: string, data: object, pc: RTCPeerConnection, generation: number): void {
    const messageId = crypto.randomUUID();
    this.outgoing = this.outgoing.then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (this.pc !== pc || generation < this.localGeneration || this.stop.signal.aborted) return;
        try {
          await this.command(kind, id, { ...data, generation, messageId });
          return;
        } catch (error) {
          if (this.pc !== pc || this.stop.signal.aborted) return;
          if (error instanceof ApiError) {
            if (error.status === 401 || error.status === 403 || error.status === 404) {
              this.release();
              this.update({ call: null, peers: [], status: "Call connection closed." });
              return;
            }
            if (error.status === 409 || error.status === 400) {
              return;
            }
          }
          if (attempt < 2) {
            await this.sleep(400 * (attempt + 1));
          }
        }
      }
    });
  }

  private async drainIncoming(): Promise<void> {
    const pc = this.pc;
    const call = this.state.call;
    if (!pc || !call || this.draining) return;
    this.draining = true;
    try {
      while (this.pc === pc && this.pending.length > 0) {
        const signal = this.pending.shift()!;
        const signalGen = Math.max(1, signal.generation ?? 1);
        const currentServerGen = Math.max(1, this.state.call?.generation ?? this.serverGeneration);
        if (signalGen < currentServerGen) {
          continue;
        }
        if (signal.kind === "restart") {
          if (call.initiator && signalGen > this.offerSentGeneration) {
            if (this.activeRoute !== "direct") {
              await this.refreshIceServers(call, pc);
              if (this.pc !== pc) return;
            }
            await this.sendRestartOffer(call, pc, signalGen);
          }
          continue;
        }
        if (signal.kind === "ice") {
          if (signalGen < this.localGeneration) {
            continue;
          }
          const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = signal;
          const ice = { candidate, sdpMid, sdpMLineIndex, usernameFragment };
          if (pc.remoteDescription && signalGen === this.localGeneration) {
            await pc.addIceCandidate(ice).catch(() => undefined);
          } else {
            this.remoteIce.push({ generation: signalGen, candidate: ice });
          }
          continue;
        }
        if (signal.kind === "offer") {
          if (signalGen < this.localGeneration) continue;
          this.localGeneration = signalGen;
          this.remoteIce = this.remoteIce.filter(item => item.generation === signalGen);
          if (this.activeRoute !== "direct" && signalGen > 1) {
            await this.refreshIceServers(call, pc);
            if (this.pc !== pc) return;
          }
          await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
          for (const item of this.remoteIce.splice(0)) {
            if (item.generation === signalGen) {
              await pc.addIceCandidate(item.candidate).catch(() => undefined);
            }
          }
          this.localDescriptionQueued = false;
          this.localIce = [];
          await pc.setLocalDescription(await pc.createAnswer());
          if (this.pc === pc) this.sendDescription(call.id, pc, signalGen);
        } else if (signal.kind === "answer") {
          if (signalGen !== this.localGeneration) {
            continue;
          }
          await pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
          for (const item of this.remoteIce.splice(0)) {
            if (item.generation === signalGen) {
              await pc.addIceCandidate(item.candidate).catch(() => undefined);
            }
          }
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private clearMediaRecoveryTimers(): void {
    if (this.iceDisconnectTimer) {
      clearTimeout(this.iceDisconnectTimer);
      this.iceDisconnectTimer = null;
    }
    if (this.mediaRecoveryTimer) {
      clearTimeout(this.mediaRecoveryTimer);
      this.mediaRecoveryTimer = null;
    }
  }

  private clearTurnRenewalTimer(): void {
    if (this.turnRenewTimer) {
      clearTimeout(this.turnRenewTimer);
      this.turnRenewTimer = null;
    }
  }

  private release(): void {
    this.generation++;
    this.clearMediaRecoveryTimers();
    this.clearTurnRenewalTimer();
    const pc = this.pc;
    this.pc = null;
    const channel = this.cameraChannel;
    this.cameraChannel = null;
    if (channel) {
      channel.onopen = null;
      channel.onmessage = null;
      channel.onclose = null;
      channel.close();
    }
    if (pc) {
      pc.ontrack = null;
      pc.ondatachannel = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.close();
    }
    this.tracks.forEach(track => track.stop());
    this.tracks.clear();
    this.senders = {};
    this.sequence = 0;
    this.localGeneration = 1;
    this.serverGeneration = 1;
    this.offerSentGeneration = 0;
    this.pending = [];
    this.remoteIce = [];
    this.localIce = [];
    this.activeRoute = "auto";
    this.relayEnforced = this.requireRelay;
    this.selectedDevices = {};
    this.latestServers = [];
    this.nextTurnRenewAt = 0;
    this.signalingFailureSince = null;
    this.signalingFailures = 0;
    this.mediaRecoverySince = null;
    this.iceRestartAttempts = 0;
    this.restartingIce = false;
    this.renewingTurn = false;
    this.update({ local: null, remote: null, remoteCameraOn: null, captureIssue: null });
  }

  private attachEnvironmentListeners(): void {
    this.detachEnvironmentListeners();
    if (typeof document !== "undefined") {
      const onVisibility = () => {
        if (this.stop.signal.aborted) return;
        if (!this.isDocumentHidden()) {
          this.handleWake(this.signalingFailureSince !== null);
        }
      };
      document.addEventListener("visibilitychange", onVisibility);
      this.envCleanup.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
    if (typeof window !== "undefined") {
      const onOnline = () => {
        if (!this.stop.signal.aborted) this.handleWake(true);
      };
      const onOffline = () => {
        if (this.stop.signal.aborted || !this.state.call) return;
        this.signalingFailureSince ??= this.now();
        this.update({ status: "Reconnecting…" });
      };
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      this.envCleanup.push(() => {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      });
    }
  }

  private detachEnvironmentListeners(): void {
    this.envCleanup.forEach(fn => fn());
    this.envCleanup = [];
  }

  private handleWake(abortPendingPoll: boolean): void {
    this.sleepAbort?.abort();
    if (abortPendingPoll) this.pollAbort?.abort();
    const pc = this.pc;
    const call = this.state.call;
    if (!pc || !call) return;
    if (this.activeRoute !== "direct" && this.nextTurnRenewAt > 0 && this.now() >= this.nextTurnRenewAt) {
      void this.renewTurnCredentials(call, pc);
    }
    if ((pc.connectionState === "disconnected" || pc.connectionState === "failed" || pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") && !this.restartingIce) {
      void this.requestIceRestart(call, pc, false);
    }
  }

  private isDocumentHidden(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private async captureUserMedia(constraints: MediaStreamConstraints, scope: CaptureScope): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new CaptureError("failed", fallbackCallActionStatus);
    }
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      const classified = classifyCaptureError(error, scope);
      throw new CaptureError(classified.issue, classified.status);
    }
  }

  private async action(work: () => Promise<unknown>): Promise<void> {
    if (this.activeOperation || this.stop.signal.aborted) return;
    this.activeOperation = true;
    this.update({ busy: true });
    try {
      await work();
    } catch (error) {
      if (error instanceof CaptureError) {
        this.update({ status: error.message, captureIssue: error.issue });
      } else {
        const status = error instanceof ApiError ? "Call action unavailable." : fallbackCallActionStatus;
        this.update({ status, captureIssue: null });
      }
    } finally {
      this.activeOperation = false;
      this.update({ busy: false });
    }
  }

  private command(kind: string, callId?: string, extra: object = {}, keepalive = false): Promise<unknown> {
    return request(path, { body: { kind, callId, ...extra }, keepalive });
  }

  private update(partial: Partial<CallState>): void {
    this.state = { ...this.state, ...partial };
    if (!this.stop.signal.aborted) this.onChange(this.state);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => {
      if (this.stop.signal.aborted) {
        resolve();
        return;
      }
      const sleepController = new AbortController();
      this.sleepAbort = sleepController;
      const done = () => {
        clearTimeout(timer);
        this.stop.signal.removeEventListener("abort", done);
        sleepController.signal.removeEventListener("abort", done);
        if (this.sleepAbort === sleepController) this.sleepAbort = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.stop.signal.addEventListener("abort", done, { once: true });
      sleepController.signal.addEventListener("abort", done, { once: true });
    });
  }
}
