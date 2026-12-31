import { describe, expect, it } from "vitest";
import type { ServerTopology, TopoNetwork, TopoService } from "@/api";
import { buildGraph } from "./build";
import { portrait } from "./portrait";

const svc = (id: string, more: Partial<TopoService> = {}): TopoService => ({ id, name: id, kind: "app", image: "nginx", replicas: 1, uses: [], links: [], networks: [], containers: [], ...more });
const db = (id: string) => svc(id, { kind: "postgres" });
const using = (...ids: string[]) => ({ uses: ids, links: ids.map((to) => ({ to, keys: ["DATABASE_URL"] })) });
const web = { domain: "a.example", port: 80 };
const server = (id: string, projects: Record<string, TopoService[]>, more: Partial<ServerTopology> = {}): ServerTopology => ({
  id,
  name: id,
  kind: "local",
  traefik: true,
  tunnel: false,
  entrypoints: [],
  networks: [],
  manager: { domain: "kt.example" },
  projects: Object.entries(projects).map(([p, services]) => ({ id: p, name: p, network: p, services })),
  ...more,
} as ServerTopology);

const phone = (...servers: ServerTopology[]) => {
  const g = buildGraph(servers, { "svc:web": { x: 900, y: 700 } }, new Map());
  const p = portrait(g.nodes, g.edges);
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const box = (id: string): { x: number; y: number; r: number; b: number } => {
    const n = byId.get(id)!;
    const o = n.parentId ? box(n.parentId) : { x: 0, y: 0 };
    return { x: o.x + n.position.x, y: o.y + n.position.y, r: o.x + n.position.x + n.width!, b: o.y + n.position.y + n.height! };
  };
  return { ...p, box, lines: p.edges.map((e) => e.id) };
};

const net = { id: "n1", name: "n1", customId: "n1", custom: "shared" } as unknown as TopoNetwork;
const full = {
  shop: [svc("web", { ...web, ...using("pg", "kv") }), svc("api", web), svc("lone"), db("pg"), db("kv")],
  empty: [],
  blog: [svc("site", { ...web, networks: ["n1"] }), svc("sso", { ...web, provider: "oidc" } as unknown as Partial<TopoService>)],
};

describe("portrait", () => {
  it.each([
    ["one server", [server("s1", full, { networks: [net] })]],
    ["several servers", [server("s1", full, { networks: [net] }), server("s2", {}), server("s3", { other: [svc("x"), svc("y"), svc("z")] })]],
  ])("keeps every node inside the map and its frame, none on another: %s", (_, servers) => {
    const p = phone(...servers);
    for (const a of p.nodes) {
      const A = p.box(a.id);
      expect(A.x, a.id).toBeGreaterThanOrEqual(0);
      expect(A.r, a.id).toBeLessThanOrEqual(p.width);
      expect(A.b, a.id).toBeLessThanOrEqual(p.height);
      if (a.parentId) {
        const F = p.box(a.parentId);
        expect(A.x >= F.x && A.r <= F.r && A.y >= F.y && A.b <= F.b, `${a.id} leaves ${a.parentId}`).toBe(true);
      }
      for (const b of p.nodes) {
        if (a.id >= b.id || a.parentId !== b.parentId) continue;
        const B = p.box(b.id);
        expect(A.x < B.r && B.x < A.r && A.y < B.b && B.y < A.b, `${a.id} is on ${b.id}`).toBe(false);
      }
    }
  });

  it("puts what is tied to nothing under the databases, whose lines stay clear", () => {
    const p = phone(server("s1", full));
    expect(p.box("svc:web").b).toBeLessThan(p.box("svc:pg").y);
    expect(p.box("svc:pg").b).toBeLessThan(p.box("svc:lone").y);
  });

  it("drops the traffic's lines that would run behind other services, never a database's", () => {
    const { lines } = phone(server("s1", full, { networks: [net] }));
    expect(lines).toContain("web:internet:s1:traefik:s1");
    expect(lines).toContain("web:traefik:s1:svc:web");
    expect(lines).toContain("db:svc:web:svc:pg");
    expect(lines).not.toContain("web:traefik:s1:svc:site");
    expect(lines).not.toContain("web:traefik:s1:manager:s1");
  });
});
