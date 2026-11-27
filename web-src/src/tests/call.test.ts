import { describe, expect, it } from "vitest";
import { iceConfiguration } from "../core/call";
import { normalizeServerConfig } from "../core/normalize";

const servers = [{ urls: ["turn:lab:3478?transport=udp", "turns:lab:5349?transport=tcp"], username: "sample", credential: "sample" }];

describe("call transport configuration", () => {
  it("keeps calling disabled by default", () => {
    expect(normalizeServerConfig({}).callsEnabled).toBe(false);
    expect(normalizeServerConfig({ CallsEnabled: true }).callsEnabled).toBe(true);
  });

  it("supports direct ICE and automatic fallback", () => {
    expect(iceConfiguration("direct", servers)).toEqual({ iceServers: [] });
    expect(iceConfiguration("auto", servers)).toEqual({ iceServers: servers });
  });

  it("forces the selected relay mode without allowing direct candidates", () => {
    expect(iceConfiguration("relay-udp", servers)).toEqual({ iceServers: [{ ...servers[0], urls: [servers[0].urls[0]] }], iceTransportPolicy: "relay" });
    expect(iceConfiguration("relay-tls", servers)).toEqual({ iceServers: [{ ...servers[0], urls: [servers[0].urls[1]] }], iceTransportPolicy: "relay" });
    expect(() => iceConfiguration("relay-tls", [])).toThrow("requested TURN transport is unavailable");
  });
});
