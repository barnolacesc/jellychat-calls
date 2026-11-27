import { ApiError, request } from "./api";

type Peer = { sessionId: string; name: string };
type Call = { id: string; initiator: boolean; accepted: boolean; peerName: string; version: number };
type Signal = RTCIceCandidateInit & { sequence: number; kind: "ice" | "offer" | "answer"; sdp?: string };
type CallPoll = { call: Call | null; peers: Peer[]; signals: Signal[] };
export type CallRoute = "auto" | "direct" | "relay-udp" | "relay-tls";
type MediaKind = "audio" | "video";
export type CallState = {
  call: Call | null;
  peers: Peer[];
  status: string;
  busy: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
};

const path = "/JellyChat/Calls";
export const initialCallState: CallState = { call: null, peers: [], status: "", busy: false, local: null, remote: null };

export function iceConfiguration(route: CallRoute, servers: RTCIceServer[]): RTCConfiguration {
  if (route === "direct") return { iceServers: [] };
  if (route === "auto") return { iceServers: servers };
  const urls = (value: string | string[]) => (Array.isArray(value) ? value : [value]).filter(url =>
    route === "relay-tls" ? url.startsWith("turns:") : url.startsWith("turn:") && url.endsWith("transport=udp"));
  const matching = servers.map(server => ({ ...server, urls: urls(server.urls) })).filter(server => server.urls.length > 0);
  if (matching.length === 0) throw new Error("The requested TURN transport is unavailable.");
  return { iceServers: matching, iceTransportPolicy: "relay" };
}

export class CallClient {
  private state = initialCallState;
  private readonly stop = new AbortController();
  private pc: RTCPeerConnection | null = null;
  private senders: Partial<Record<MediaKind, RTCRtpSender>> = {};
  private pending: Signal[] = [];
  private remoteIce: RTCIceCandidateInit[] = [];
  private sequence = 0;
  private generation = 0;
  private outgoing = Promise.resolve();
  private readonly tracks = new Set<MediaStreamTrack>();
  private activeOperation = false;

  constructor(private readonly onChange: (state: CallState) => void) {}

  async run(): Promise<void> {
    while (!this.stop.signal.aborted) {
      try {
        const current = this.state.call;
        const data = await request(path, {
          query: { callId: current?.id, version: current?.version, after: this.sequence },
          signal: this.stop.signal
        }) as CallPoll;
        if (this.stop.signal.aborted) return;
        if (data.call?.id !== this.state.call?.id) {
          const ended = !!this.state.call;
          this.release();
          this.update({ call: data.call, status: ended && !data.call ? "Call ended." : "" });
        }
        this.update({ call: data.call, peers: data.peers });
        if (data.call?.accepted) {
          const fresh = data.signals.filter(signal => signal.sequence > this.sequence);
          this.pending.push(...fresh);
          if (fresh.length > 0) this.sequence = fresh[fresh.length - 1].sequence;
          await this.drainIncoming();
        }
        if (!data.call) await this.pause();
      } catch (error) {
        if (this.stop.signal.aborted) return;
        const current = this.state.call;
        if (current && !(error instanceof ApiError && (error.status === 401 || error.status === 403))) {
          void this.command("end", current.id).catch(() => undefined);
        }
        this.release();
        this.update({ call: null, peers: [], status: current ? "Call connection closed." : "" });
        await this.pause();
      }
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
    this.update({ call: null, status: "Call ended." });
    if (id) await this.command(reject ? "reject" : "end", id, {}, keepalive).catch(() => undefined);
  }

  async startMedia(route: CallRoute): Promise<void> {
    const call = this.state.call;
    if (!call?.accepted || this.pc || this.activeOperation) return;
    await this.action(async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera and microphone require a secure origin.");
      const generation = this.generation;
      // This method runs only after the participant presses the capture button.
      const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: { width: 640, height: 360 } });
      if (generation !== this.generation) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      media.getTracks().forEach(track => this.tracks.add(track));
      try {
        const servers = route === "direct" ? [] : await request(`${path}/${call.id}/Ice`) as RTCIceServer[];
        if (generation !== this.generation) return;
        const pc = this.createPeer(call, iceConfiguration(route, servers), media);
        if (call.initiator) {
          await pc.setLocalDescription(await pc.createOffer());
          if (generation !== this.generation) return;
          this.sendDescription(call.id, pc);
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

  async toggle(kind: MediaKind): Promise<void> {
    const pc = this.pc;
    const sender = this.senders[kind];
    const existing = sender?.track;
    const local = this.state.local;
    if (!pc || !sender || !local) return;
    await this.action(async () => {
      if (existing) {
        existing.stop();
        this.tracks.delete(existing);
        local.removeTrack(existing);
        await sender.replaceTrack(null);
      } else {
        // Re-enabling a device is a separate user action.
        const media = await navigator.mediaDevices.getUserMedia({ audio: kind === "audio", video: kind === "video" });
        if (this.pc !== pc) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        const track = media.getTracks()[0];
        if (!track) return;
        this.tracks.add(track);
        try {
          await sender.replaceTrack(track);
        } catch (error) {
          track.stop();
          this.tracks.delete(track);
          throw error;
        }
        if (this.pc === pc) local.addTrack(track);
      }
      if (this.pc === pc) this.update({ local });
    });
  }

  dispose(): void {
    const id = this.state.call?.id;
    this.stop.abort();
    this.release();
    if (id) void this.command("end", id, {}, true).catch(() => undefined);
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
    pc.ontrack = ({ track }) => { if (this.pc === pc) remote.addTrack(track); };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      this.update({ status: pc.connectionState === "connected" ? "Connected" : pc.connectionState });
      if (pc.connectionState === "failed") {
        void this.end().then(() => this.update({ status: "Media connection failed." }));
      }
    };
    this.localDescriptionQueued = false;
    this.localIce = [];
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || this.pc !== pc) return;
      if (!this.localDescriptionQueued) this.localIce.push(candidate.toJSON());
      else this.sendSignal(call.id, "ice", candidate.toJSON(), pc);
    };
    this.update({ local, remote, status: "Connecting…" });
    return pc;
  }

  private localDescriptionQueued = false;
  private localIce: RTCIceCandidateInit[] = [];

  private sendDescription(id: string, pc: RTCPeerConnection): void {
    const description = pc.localDescription;
    if (!description) throw new Error("Missing local description.");
    this.sendSignal(id, description.type, { sdp: description.sdp }, pc);
    this.localDescriptionQueued = true;
    this.localIce.forEach(candidate => this.sendSignal(id, "ice", candidate, pc));
    this.localIce = [];
  }

  private sendSignal(id: string, kind: string, data: object, pc: RTCPeerConnection): void {
    this.outgoing = this.outgoing.then(async () => {
      if (this.pc === pc) await this.command(kind, id, { ...data, messageId: crypto.randomUUID() });
    }).catch(() => {
      if (this.pc === pc) void this.end();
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
        if (signal.kind === "ice") {
          const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = signal;
          const ice = { candidate, sdpMid, sdpMLineIndex, usernameFragment };
          if (pc.remoteDescription) await pc.addIceCandidate(ice);
          else this.remoteIce.push(ice);
          continue;
        }
        await pc.setRemoteDescription({ type: signal.kind, sdp: signal.sdp });
        for (const ice of this.remoteIce.splice(0)) await pc.addIceCandidate(ice);
        if (signal.kind === "offer") {
          await pc.setLocalDescription(await pc.createAnswer());
          if (this.pc === pc) this.sendDescription(call.id, pc);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private draining = false;

  private release(): void {
    this.generation++;
    const pc = this.pc;
    this.pc = null;
    pc?.close();
    this.tracks.forEach(track => track.stop());
    this.tracks.clear();
    this.senders = {};
    this.sequence = 0;
    this.pending = [];
    this.remoteIce = [];
    this.localIce = [];
    this.update({ local: null, remote: null });
  }

  private async action(work: () => Promise<unknown>): Promise<void> {
    if (this.activeOperation || this.stop.signal.aborted) return;
    this.activeOperation = true;
    this.update({ busy: true });
    try {
      await work();
    } catch (error) {
      const status = error instanceof ApiError ? "Call action unavailable." : "Unable to complete the call action.";
      this.update({ status });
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

  private pause(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 1200));
  }
}
