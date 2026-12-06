import { describe, expect, it } from "vitest";
import type { CanvasPoint, ServerTopology, TopoProject, TopoService } from "@/api";
import { SVC_H, SVC_W, buildGraph, layoutKey, untangle, type MapNode } from "./build";

const svc = (id: string, more: Partial<TopoService> = {}): TopoService => ({
  id,
  name: id,
  kind: "app",
  image: "nginx",
  replicas: 1,
  uses: [],
  networks: [],
  containers: [],
  ...more,
});
const project = (id: string, services: TopoService[], more: Partial<TopoProject> = {}): TopoProject => ({ id, name: id, network: `kt-${id}`, services, ...more });
const server = (id: string, projects: TopoProject[], more: Partial<ServerTopology> = {}): ServerTopology => ({
  id,
  name: id,
  kind: "local",
  traefik: false,
  tunnel: false,
  entrypoints: [],
  networks: [],
  projects,
  ...more,
});

const build = (servers: ServerTopology[], saved: Record<string, CanvasPoint> = {}, current = new Map<string, CanvasPoint>(), projectId?: string) =>
  buildGraph(servers, saved, current, { projectId });
const node = (nodes: MapNode[], id: string) => nodes.find((n) => n.id === id)!;
const ids = (nodes: MapNode[]) => nodes.map((n) => n.id);
const edgeIds = (g: ReturnType<typeof build>) => g.edges.map((e) => e.id);

// Layout constants of build.ts: padding, title height, gap, and a service's column width.
const PAD = 24;
const HEAD = 48;
const COL = SVC_W + 32;
const DB_ROW = HEAD + SVC_H + 32 * 3;

describe("layoutKey", () => {
  it("keeps the global map's keys, and a service's one place in its frame", () => {
    expect(layoutKey("project:p1")).toBe("project:p1");
    expect(layoutKey("svc:s1", "p1")).toBe("svc:s1");
  });

  it("keeps a project map's frame, ingress and networks apart", () => {
    expect(layoutKey("project:p1", "p1")).toBe("in:p1/project:p1");
    expect(layoutKey("traefik:local", "p1")).toBe("in:p1/traefik:local");
  });
});

describe("buildGraph", () => {
  it("is empty without servers", () => {
    expect(build([])).toEqual({ nodes: [], edges: [] });
  });

  it("frames a project's services, apps over the databases they use", () => {
    const g = build([server("local", [project("p1", [svc("pg", { kind: "postgres" }), svc("web", { uses: ["pg"] })])])]);
    expect(ids(g.nodes)).toEqual(["project:p1", "svc:web", "svc:pg"]);
    expect(node(g.nodes, "svc:web")).toMatchObject({ parentId: "project:p1", position: { x: PAD, y: HEAD }, width: SVC_W, height: SVC_H });
    expect(node(g.nodes, "svc:pg").position).toEqual({ x: PAD, y: DB_ROW });
    expect(g.edges).toEqual([expect.objectContaining({ id: "db:svc:web:svc:pg", source: "svc:web", target: "svc:pg", selectable: true, deletable: true, animated: true })]);
  });

  it("puts public apps first and a database between the apps that use it", () => {
    const g = build([
      server("local", [project("p1", [svc("worker", { uses: ["pg"] }), svc("web", { domain: "a.example", port: 80, uses: ["pg"] }), svc("pg", { kind: "postgres" })])]),
    ]);
    expect(node(g.nodes, "svc:web").position.x).toBe(PAD);
    expect(node(g.nodes, "svc:worker").position.x).toBe(PAD + COL);
    expect(node(g.nodes, "svc:pg").position.x).toBe(PAD + Math.round(COL / 2));
  });

  it("spreads databases wanted at the same place and puts unused ones after", () => {
    const g = build([
      server("local", [
        project("p1", [svc("web", { uses: ["a", "b"] }), svc("a", { kind: "postgres" }), svc("b", { kind: "redis" }), svc("c", { kind: "redis" })]),
      ]),
    ]);
    const x = (id: string) => node(g.nodes, `svc:${id}`).position.x;
    expect([x("a"), x("web"), x("b")]).toEqual([PAD, PAD + Math.round(COL / 2), PAD + COL]);
    expect(x("c")).toBeGreaterThanOrEqual(x("b") + COL);
  });

  it("draws the ingress: Internet to Traefik to public apps and the manager", () => {
    const s = server("local", [project("p1", [svc("web", { domain: "a.example", port: 80 }), svc("api", { domain: "b.example" })])], {
      traefik: true,
      manager: { domain: "kipitiny.example", upstream: "kipitiny:8080" },
    });
    const g = build([s]);
    expect(ids(g.nodes)).toEqual(expect.arrayContaining(["internet:local", "traefik:local", "manager:local"]));
    // The api has a domain but no port: Traefik doesn't route it.
    expect(edgeIds(g)).toEqual(["web:internet:local:traefik:local", "web:traefik:local:manager:local", "web:traefik:local:svc:web"]);
    expect(g.edges.find((e) => e.id.startsWith("web:"))).toMatchObject({ selectable: false, deletable: false });
  });

  it("goes through the tunnel when there is one", () => {
    const g = build([server("local", [], { traefik: true, tunnel: true })]);
    expect(edgeIds(g)).toEqual(["tunnel:internet:local:tunnel:local", "tunnel:tunnel:local:traefik:local"]);
    expect(ids(g.nodes)).toEqual(["internet:local", "tunnel:local", "traefik:local"]);
  });

  it("leaves the ingress and the manager out of a project map without public apps", () => {
    const s = server("local", [project("p1", [svc("worker")])], { traefik: true, manager: { upstream: "kipitiny:8080" } });
    expect(ids(build([s], {}, new Map(), "p1").nodes)).toEqual(["project:p1", "svc:worker"]);
    expect(ids(build([s]).nodes)).toContain("manager:local");
  });

  it("places nodes where they are, else where they were saved", () => {
    const s = server("local", [project("p1", [svc("web"), svc("api")])]);
    const g = build([s], { "svc:web": { x: 500, y: 600 }, "svc:api": { x: 1, y: 2 } }, new Map([["svc:api", { x: 7, y: 8 }]]));
    expect(node(g.nodes, "svc:web").position).toEqual({ x: 500, y: 600 });
    expect(node(g.nodes, "svc:api").position).toEqual({ x: 7, y: 8 });
  });

  it("reads a project map's frame position under its own key", () => {
    const s = server("local", [project("p1", [svc("web")])]);
    const saved = { "project:p1": { x: 1, y: 1 }, "in:p1/project:p1": { x: 300, y: 400 } };
    expect(node(build([s], saved, new Map(), "p1").nodes, "project:p1").position).toEqual({ x: 300, y: 400 });
    expect(node(build([s], saved).nodes, "project:p1").position).toEqual({ x: 1, y: 1 });
  });

  it("frames each server when there are several, parents first", () => {
    const g = build([server("a", [project("p1", [svc("web")])]), server("b", [])]);
    expect(ids(g.nodes)).toEqual(["server:a", "project:p1", "server:b", "svc:web"]);
    expect(node(g.nodes, "project:p1")).toMatchObject({ parentId: "server:a", extent: "parent", position: { x: PAD, y: HEAD } });
    expect(node(g.nodes, "server:b").position.y).toBeGreaterThan(node(g.nodes, "server:a").position.y + node(g.nodes, "server:a").height!);
  });

  it("stacks previews behind their project, listed in its data", () => {
    const g = build([server("local", [project("p1", [svc("web")]), project("p1-pr-3", [svc("web-pr")], { parentId: "p1" })])]);
    expect(ids(g.nodes)).toEqual(["project:p1", "svc:web"]);
    expect(node(g.nodes, "project:p1").data).toMatchObject({ kind: "project", previews: [expect.objectContaining({ id: "p1-pr-3" })] });
  });

  it("draws a preview whose project is on another server", () => {
    expect(ids(build([server("local", [project("pv", [], { parentId: "elsewhere" })])]).nodes)).toEqual(["project:pv"]);
  });

  it("draws networks created by hand with a line from each member", () => {
    const s = server("local", [project("p1", [svc("web", { networks: ["n1"] }), svc("api")])], {
      networks: [{ name: "kt-p1", projectId: "p1" }, { name: "shared", custom: "shared", customId: "n1" }, { name: "empty", custom: "empty", customId: "n2" }],
    });
    const g = build([s]);
    expect(node(g.nodes, "net:n1").data).toMatchObject({ kind: "network", members: 1 });
    expect(node(g.nodes, "net:n2").data).toMatchObject({ members: 0 });
    expect(g.edges).toEqual([expect.objectContaining({ id: "net:svc:web:net:n1", animated: false, deletable: true })]);
    expect(node(g.nodes, "project:p1").data).toMatchObject({ net: { name: "kt-p1" } });
    expect(ids(build([s], {}, new Map(), "p1").nodes)).not.toContain("net:n2");
  });

  it("draws what an app signs in with, across projects and servers, when the provider is on the map", () => {
    const signIn = { id: "id", name: "app", projectName: "kipitid" };
    const chat = project("chat", [svc("chat", { signIn })]);
    const kipitid = project("kipitid", [svc("id")]);
    const line = expect.objectContaining({ id: "signin:svc:chat:svc:id", source: "svc:chat", target: "svc:id", animated: false, deletable: true });
    expect(build([server("a", [chat, kipitid])]).edges).toEqual([line]);
    expect(build([server("a", [chat]), server("b", [kipitid])]).edges).toEqual([line]);
    expect(build([server("a", [chat])], {}, new Map(), "chat").edges).toEqual([]);
  });

  it("makes nothing deletable and moves frames by their title", () => {
    const g = build([server("a", [project("p1", [svc("web")])]), server("b", [])]);
    expect(g.nodes.every((n) => n.deletable === false)).toBe(true);
    expect(g.nodes.filter((n) => n.dragHandle).map((n) => n.id)).toEqual(["server:a", "project:p1", "server:b"]);
  });
});

describe("untangle", () => {
  const boxes = (nodes: MapNode[]) => nodes.map((n) => ({ id: n.id, parent: n.parentId, x: n.position.x, y: n.position.y, w: n.width!, h: n.height! }));
  const overlapping = (nodes: MapNode[]) =>
    boxes(nodes).flatMap((a, i) =>
      boxes(nodes)
        .slice(i + 1)
        .filter((b) => a.parent === b.parent && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
        .map((b) => `${a.id}/${b.id}`),
    );

  it("moves nothing in the automatic layout", () => {
    const g = build([server("a", [project("p1", [svc("web", { uses: ["pg"] }), svc("pg", { kind: "postgres" })]), project("p2", [svc("x")])]), server("b", [])]);
    expect(untangle(g.nodes, () => 0).moved).toEqual([]);
  });

  it("pushes a dropped service off another, the higher rank moving", () => {
    const g = build([server("local", [project("p1", [svc("web"), svc("api")])])], {}, new Map([["svc:api", { x: PAD + 20, y: HEAD + 10 }]]));
    const { nodes, moved } = untangle(g.nodes, (n) => (n.id === "svc:api" ? 0 : 1));
    expect(overlapping(nodes)).toEqual([]);
    expect(moved).toContain("svc:web");
    // The frame may move to fit, its children shifting back: on screen, the dropped one stays.
    const frame = node(nodes, "project:p1").position;
    const api = node(nodes, "svc:api").position;
    expect({ x: frame.x + api.x, y: frame.y + api.y }).toEqual({ x: PAD + 20, y: HEAD + 10 });
  });

  it("fits a frame to its children and moves it with them, so nothing moves on screen", () => {
    const g = build([server("local", [project("p1", [svc("web")])])], {}, new Map([["svc:web", { x: PAD + 100, y: HEAD + 50 }]]));
    const { nodes, moved } = untangle(g.nodes, () => 0);
    const frame = node(nodes, "project:p1");
    const web = node(nodes, "svc:web");
    expect(frame.position).toEqual({ x: 100, y: 50 });
    expect(web.position).toEqual({ x: PAD, y: HEAD });
    expect(frame.width).toBe(SVC_W + 2 * PAD);
    expect(frame.height).toBe(SVC_H + HEAD + PAD);
    expect(moved.sort()).toEqual(["project:p1", "svc:web"]);
  });

  it("doesn't change the nodes it is given", () => {
    const g = build([server("local", [project("p1", [svc("web"), svc("api")])])], {}, new Map([["svc:api", { x: PAD, y: HEAD }]]));
    const before = structuredClone(g.nodes);
    untangle(g.nodes, () => 0);
    expect(g.nodes).toEqual(before);
  });
});
