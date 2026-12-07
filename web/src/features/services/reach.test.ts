import { describe, expect, it } from "vitest";
import { publicPorts } from "./reach";

const on = (hostIp?: string) => publicPorts({ publishedPorts: [{ hostIp, hostPort: 1883, containerPort: 1883, protocol: "tcp" }] }).length === 1;

describe("publicPorts", () => {
  it("keeps the ports on every address or on a public one", () => {
    for (const ip of [undefined, "", "0.0.0.0", "::", "203.0.113.7", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "2001:db8::1"]) expect(on(ip), ip).toBe(true);
  });

  it("leaves out loopback, private, VPN and link-local addresses", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.2", "172.16.0.1", "172.31.255.1", "100.64.0.1", "100.127.1.1", "169.254.1.1", "::1", "fd00::1", "FE80::1"]) expect(on(ip), ip).toBe(false);
  });

  it("is empty for a service that publishes none", () => {
    expect(publicPorts({})).toEqual([]);
  });
});
