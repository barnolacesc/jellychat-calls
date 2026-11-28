import { describe, expect, it } from "vitest";
import { iceConfiguration, parseIceResponse } from "../core/call";
import { normalizeServerConfig } from "../core/normalize";

const servers = [{ urls: ["turn:lab:3478?transport=udp", "turns:lab:5349?transport=tcp"], username: "sample", credential: "sample" }];
const mixedServers: RTCIceServer[] = [
  { urls: ["stun:stun.example.net:3478"] },
  ...servers
];

describe("call transport configuration", () => {
  it("keeps calling and relay-only disabled by default", () => {
    expect(normalizeServerConfig({}).callsEnabled).toBe(false);
    expect(normalizeServerConfig({}).turnRelayOnly).toBe(false);
    expect(normalizeServerConfig({ CallsEnabled: true, TurnRelayOnly: true })).toMatchObject({
      callsEnabled: true,
      turnRelayOnly: true
    });
  });

  it("supports direct ICE, STUN+TURN automatic fallback, and multiple ICE servers", () => {
    expect(iceConfiguration("direct", servers)).toEqual({ iceServers: [] });
    expect(iceConfiguration("auto", mixedServers)).toEqual({ iceServers: mixedServers });
  });

  it("forces the selected relay mode without allowing direct candidates", () => {
    expect(iceConfiguration("relay-udp", servers)).toEqual({ iceServers: [{ ...servers[0], urls: [servers[0].urls[0]] }], iceTransportPolicy: "relay" });
    expect(iceConfiguration("relay-tls", servers)).toEqual({ iceServers: [{ ...servers[0], urls: [servers[0].urls[1]] }], iceTransportPolicy: "relay" });
    expect(() => iceConfiguration("relay-tls", [])).toThrow("requested TURN transport is unavailable");
  });

  it("enforces relay-only with no STUN or direct fallback when required by server policy", () => {
    expect(iceConfiguration("auto", mixedServers, true)).toEqual({
      iceServers: servers,
      iceTransportPolicy: "relay"
    });
    expect(() => iceConfiguration("direct", mixedServers, true)).toThrow("Direct ICE is disabled");
    expect(() => iceConfiguration("auto", [{ urls: ["stun:stun.example.net:3478"] }], true)).toThrow("requested TURN transport is unavailable");
    expect(() => iceConfiguration("auto", [], true)).toThrow("requested TURN transport is unavailable");
  });

  it("rejects legacy array or non-relay responses when relay-only is required", () => {
    expect(parseIceResponse(mixedServers, false)).toEqual({ servers: mixedServers, relayOnly: false });
    expect(() => parseIceResponse(mixedServers, true)).toThrow("did not confirm relay-only");
    expect(() => parseIceResponse({ iceServers: mixedServers, iceTransportPolicy: "all" }, true)).toThrow("did not confirm relay-only");
    expect(parseIceResponse({ iceServers: servers, iceTransportPolicy: "relay" }, false)).toEqual({
      servers,
      relayOnly: true
    });
  });
});
