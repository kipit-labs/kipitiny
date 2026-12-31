import { describe, expect, it } from "vitest";
import type { ServerTopology, TopoNode, TopoService } from "@/api";
import { dependents, serviceIssue, serviceState } from "./topology";

const running = { id: "c", state: "running", endpoints: [] } as unknown as TopoNode;
const svc = (id: string, more: Partial<TopoService> = {}): TopoService => ({ id, name: id, kind: "app", image: "nginx", replicas: 1, uses: [], links: [], networks: [], containers: [running], ...more });
const servers = (...services: TopoService[]) => [{ projects: [{ id: "p", name: "shop", network: "n", services }] }] as unknown as ServerTopology[];
const names = (l: { svc: TopoService }[]) => l.map((d) => d.svc.name);

describe("dependents", () => {
  const link = (to: string) => ({ links: [{ to, keys: ["URL"] }] });
  it("lists the running services that use one of them", () => {
    const all = servers(svc("db"), svc("api", link("db")), svc("web", link("api")), svc("off", { ...link("db"), containers: [] }));
    expect(names(dependents(all, ["db"]).using)).toEqual(["api"]);
    // What stops with it isn't left without it.
    expect(names(dependents(all, ["db", "api"]).using)).toEqual(["web"]);
    expect(dependents(all, ["web"])).toEqual({ using: [], signingIn: [] });
  });
  it("lists the apps people sign in to with it", () => {
    const chat = svc("chat", { signIn: { id: "id", name: "id", projectName: "shop" } });
    expect(names(dependents(servers(svc("id", { provider: true }), chat), ["id"]).signingIn)).toEqual(["chat"]);
  });
});

describe("a deploy on the map", () => {
  const deploy = (status: "running" | "failed") => ({ deploy: { status, startedAt: "2026-01-01T00:00:00Z" } });
  it("shows while it runs", () => {
    expect(serviceState(svc("a", deploy("running")))).toBe("deploying");
    expect(serviceIssue(svc("a", deploy("running")))).toBeNull();
  });
  it("is an issue once failed, unless the service is stopped", () => {
    expect(serviceState(svc("a", deploy("failed")))).toBe("running");
    expect(serviceIssue(svc("a", deploy("failed")))).toMatchObject({ tone: "error", short: "Last deploy failed" });
    expect(serviceIssue(svc("a", { ...deploy("failed"), stopped: true }))).toBeNull();
  });
});
