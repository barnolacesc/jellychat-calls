import { useEffect, useRef, useState } from "react";
import { CallClient, initialCallState, type CallRoute } from "../core/call";

export function CallPanel() {
  const [state, setState] = useState(initialCallState);
  const [route, setRoute] = useState<CallRoute>("auto");
  const client = useRef<CallClient | null>(null);
  const local = useRef<HTMLVideoElement>(null);
  const remote = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const instance = new CallClient(setState);
    client.current = instance;
    void instance.run();
    const close = () => { void instance.end(false, true); };
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      client.current = null;
      instance.dispose();
    };
  }, []);
  useEffect(() => {
    if (local.current) local.current.srcObject = state.local;
    if (remote.current) remote.current.srcObject = state.remote;
  }, [state.local, state.remote]);

  const call = state.call;
  return (
    <aside className="jc-call" aria-label="Video call">
      <strong>Video call · Lab</strong>
      {state.status && <output aria-live="polite">{state.status}</output>}
      {!call && state.peers.map(peer => (
        <button type="button" key={peer.sessionId} disabled={state.busy}
          onClick={() => void client.current?.invite(peer.sessionId)}>Invite {peer.name}</button>
      ))}
      {call && !call.accepted && (
        <>
          <span>{call.initiator ? `Invited ${call.peerName}` : `Invitation from ${call.peerName}`}</span>
          {!call.initiator && <button type="button" disabled={state.busy} onClick={() => void client.current?.accept()}>Accept</button>}
          <button type="button" onClick={() => void client.current?.end(!call.initiator)}>{call.initiator ? "Cancel invite" : "Decline"}</button>
        </>
      )}
      {call?.accepted && (
        <>
          {!state.local && (
            <>
              <label>Connection
                <select value={route} disabled={state.busy} onChange={event => setRoute(event.target.value as CallRoute)}>
                  <option value="auto">Automatic</option>
                  <option value="direct">Direct only</option>
                  <option value="relay-udp">Force TURN UDP</option>
                  <option value="relay-tls">Force TURN TLS</option>
                </select>
              </label>
              <button type="button" disabled={state.busy} onClick={() => void client.current?.startMedia(route)}>Start camera and microphone</button>
            </>
          )}
          {state.local && (
            <>
              <div className="jc-call-feeds">
                <video aria-label="Local video" ref={local} autoPlay muted playsInline />
                <video aria-label="Remote video" ref={remote} autoPlay playsInline controls />
              </div>
              <button type="button" disabled={state.busy} onClick={() => void client.current?.toggle("audio")}>
                {state.local.getAudioTracks().length ? "Turn microphone off" : "Turn microphone on"}
              </button>
              <button type="button" disabled={state.busy} onClick={() => void client.current?.toggle("video")}>
                {state.local.getVideoTracks().length ? "Turn camera off" : "Turn camera on"}
              </button>
            </>
          )}
          <button type="button" onClick={() => void client.current?.end()}>Hang up</button>
        </>
      )}
    </aside>
  );
}
