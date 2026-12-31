import { describe, expect, it } from "vitest";
import type { CanvasPoint, ServerTopology, TopoProject, TopoService } from "@/api";
import { SVC_H, SVC_W, buildGraph, focusOn, layoutKey, nodeKey, plugText, shownEdges, untangle, type MapNode } from "./build";

const svc = (id: string, more: Partial<TopoService> = {}): TopoService => ({
  id,
  name: id,
  kind: "app",
  image: "nginx",
  replicas: 1,
  ...using(),
  links: [],
  networks: [],
  containers: [],
  ...more,
});
/** An app's databases, as the manager tells them. */
const using = (...ids: string[]) => ({ uses: ids, links: ids.map((to) => ({ to, keys: ["DATABASE_URL"] })) });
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

describe("focusOn", () => {
  const g = build([server("local", [project("p1", [svc("web", using("pg")), svc("other"), svc("pg", { kind: "postgres" })])])]);

  it("fades what isn't tied to the node, and names the variables on its lines", () => {
    const f = focusOn(g.nodes, g.edges, "svc:pg");
    expect(f.nodes.filter((n) => n.className === "map-dim").map((n) => n.id)).toEqual(["svc:other"]);
    expect(f.edges[0]).toMatchObject({ label: "DATABASE_URL", className: "map-edge-db map-focus" });
  });

  it("changes nothing without a node, or for one without lines", () => {
    expect(focusOn(g.nodes, g.edges, null)).toEqual(g);
    expect(focusOn(g.nodes, g.edges, "svc:other")).toEqual(g);
  });
});

describe("buildGraph", () => {
  it("is empty without servers", () => {
    expect(build([])).toEqual({ nodes: [], edges: [] });
  });

  it("frames a project's services, apps over the databases they use", () => {
    const g = build([server("local", [project("p1", [svc("pg", { kind: "postgres" }), svc("web", { ...using("pg") })])])]);
    expect(ids(g.nodes)).toEqual(["project:p1", "svc:web", "svc:pg"]);
    expect(node(g.nodes, "svc:web")).toMatchObject({ parentId: "project:p1", position: { x: PAD, y: HEAD }, width: SVC_W, height: SVC_H });
    expect(node(g.nodes, "svc:pg").position).toEqual({ x: PAD, y: DB_ROW });
    expect(g.edges).toEqual([expect.objectContaining({ id: "db:svc:web:svc:pg", source: "svc:web", target: "svc:pg", selectable: true, deletable: true })]);
  });

  it("draws the apps an app calls, under the cards", () => {
    const g = build([server("local", [project("p1", [svc("web", { links: [{ to: "api", keys: ["API_URL"] }] }), svc("api")])])]);
    expect(g.edges).toEqual([expect.objectContaining({ id: "app:svc:web:svc:api", sourceHandle: "app", targetHandle: "app", deletable: false, data: { kind: "app", keys: ["API_URL"] } })]);
  });

  it("marks a line to a stopped service as broken, unless the app is stopped too", () => {
    const line = (stopped: boolean) => build([server("local", [project("p1", [svc("web", { ...using("pg"), stopped }), svc("pg", { kind: "postgres", stopped: true })])])]).edges[0].className;
    expect(line(false)).toContain("map-edge-broken");
    expect(line(true)).not.toContain("map-edge-broken");
  });

  it("puts public apps first and a database between the apps that use it", () => {
    const g = build([
      server("local", [project("p1", [svc("worker", { ...using("pg") }), svc("web", { domain: "a.example", port: 80, ...using("pg") }), svc("pg", { kind: "postgres" })])]),
    ]);
    expect(node(g.nodes, "svc:web").position.x).toBe(PAD);
    expect(node(g.nodes, "svc:worker").position.x).toBe(PAD + COL);
    expect(node(g.nodes, "svc:pg").position.x).toBe(PAD + Math.round(COL / 2));
  });

  it("spreads databases wanted at the same place and puts unused ones after", () => {
    const g = build([
      server("local", [
        project("p1", [svc("web", { ...using("a", "b") }), svc("a", { kind: "postgres" }), svc("b", { kind: "redis" }), svc("c", { kind: "redis" })]),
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
    expect(g.edges).toEqual([expect.objectContaining({ id: "net:svc:web:net:n1", deletable: true })]);
    expect(node(g.nodes, "project:p1").data).toMatchObject({ net: { name: "kt-p1" } });
    expect(ids(build([s], {}, new Map(), "p1").nodes)).not.toContain("net:n2");
  });

  describe("ports published on the server", () => {
    const tcp = (hostPort: number, hostIp?: string) => ({ hostIp, hostPort, containerPort: hostPort, protocol: "tcp" as const });
    const mc = svc("mc", { publishedPorts: [tcp(25565)] });

    it("are reached straight from the Internet, around Traefik and the tunnel", () => {
      for (const tunnel of [false, true]) {
        const g = build([server("local", [project("games", [mc])], { traefik: true, tunnel })]);
        expect(g.edges).toContainEqual(expect.objectContaining({ id: "port:internet:local:svc:mc", sourceHandle: "direct", targetHandle: "port", deletable: false }));
        expect(node(g.nodes, "internet:local").data).toMatchObject({ routed: true });
      }
    });

    it("come besides the HTTP route of an app that has both", () => {
      const g = build([server("local", [project("vpn", [svc("nb", { domain: "vpn.example", port: 80, publishedPorts: [tcp(3478)] })])], { traefik: true })]);
      expect(edgeIds(g)).toEqual(expect.arrayContaining(["web:traefik:local:svc:nb", "port:internet:local:svc:nb"]));
    });

    it("bring the Internet to a map without Traefik or a public app", () => {
      const s = server("local", [project("games", [mc])], { traefik: true });
      const own = build([s], {}, new Map(), "games");
      expect(ids(own.nodes)).toEqual(["internet:local", "project:games", "svc:mc"]);
      expect(node(own.nodes, "internet:local").data).toMatchObject({ routed: false });
      // Nothing stands under it: the line leaves by the bottom.
      expect(own.edges.map((e) => [e.id, e.sourceHandle])).toEqual([["port:internet:local:svc:mc", undefined]]);
      expect(edgeIds(build([{ ...s, traefik: false }]))).toEqual(["port:internet:local:svc:mc"]);
    });

    it("aren't drawn when bound to a private address", () => {
      const g = build([server("local", [project("ops", [svc("adminer", { publishedPorts: [tcp(8081, "127.0.0.1")] })])])]);
      expect(ids(g.nodes)).toEqual(["project:ops", "svc:adminer"]);
      expect(g.edges).toEqual([]);
    });

    it("are unknown in the host network: a dotted line", () => {
      const g = build([server("local", [project("ops", [svc("agent", { hostNetwork: true })])])]);
      expect(g.edges).toEqual([expect.objectContaining({ id: "port:internet:local:svc:agent", className: "map-edge-port map-edge-host" })]);
    });

    it("are named on the app in a few characters", () => {
      expect(plugText(mc)).toBe("25565/tcp");
      expect(plugText(svc("a", { publishedPorts: [tcp(1, "127.0.0.1"), { ...tcp(2), protocol: "udp" }, tcp(3), tcp(4)] }))).toBe("2/udp +2");
      expect(plugText(svc("a", { hostNetwork: true }))).toBe("host network");
    });
  });

  it("hides the kinds of line turned off in the legend, selected or not", () => {
    const s = server("local", [project("p1", [svc("web", { domain: "a.example", port: 80, ...using("pg"), signIn: { id: "pg", name: "pg", projectName: "p1" } }), svc("pg", { kind: "postgres" })])], { traefik: true });
    const { edges } = build([s]);
    const kinds = (...args: [string | null, Parameters<typeof shownEdges>[2]?]) => [...new Set(shownEdges(edges, ...args).map((e) => e.data?.kind))];
    expect(kinds(null)).toEqual(["web", "db"]);
    expect(kinds(null, ["web"])).toEqual(["db"]);
    expect(kinds("svc:web", ["web", "db"])).toEqual(["signin"]);
    expect(kinds("svc:web", ["signin"])).toEqual(["web", "db"]);
  });

  describe("a sign-in provider", () => {
    const signIn = { id: "id", name: "app", projectName: "kipitid" };
    const chat = project("chat", [svc("chat", { signIn })]);
    const id = svc("id", { name: "app", provider: true, domain: "id.example", port: 80 });
    const kipitid = project("kipitid", [id]);
    const line = expect.objectContaining({ id: "signin:svc:chat:svc:id", source: "svc:chat", target: "svc:id", sourceHandle: "signin", targetHandle: "signin", deletable: true });

    it("stands beside Traefik, outside its project, which keeps its other services", () => {
      const g = build([server("local", [chat, kipitid], { traefik: true })]);
      const [traefik, provider] = [node(g.nodes, "traefik:local"), node(g.nodes, "svc:id")];
      expect(provider.parentId).toBeUndefined();
      expect(provider.position.y).toBe(traefik.position.y);
      expect(provider.position.x).toBe(traefik.position.x - provider.width! - 32);
      // Traefik stays under the Internet.
      expect(traefik.position.x).toBe(node(g.nodes, "internet:local").position.x);
      expect(provider.data).toMatchObject({ kind: "service", shared: true, apps: 1 });
      expect(ids(g.nodes)).not.toContain("project:kipitid");
      expect(g.edges).toContainEqual(expect.objectContaining({ id: "web:traefik:local:svc:id", sourceHandle: "side", targetHandle: "side" }));
      const world = project("kipitid", [id, svc("docs")]);
      expect(node(build([server("local", [world])]).nodes, "svc:docs").parentId).toBe("project:kipitid");
    });

    it("stays in its frame on its own project's map", () => {
      const g = build([server("local", [kipitid], { traefik: true })], {}, new Map(), "kipitid");
      expect(node(g.nodes, "svc:id")).toMatchObject({ parentId: "project:kipitid" });
      expect(g.edges).toContainEqual(expect.not.objectContaining({ sourceHandle: "side" }));
    });

    it("keeps its place there apart from its place in the frame", () => {
      const saved = { "svc:id": { x: 1, y: 2 }, "provider:id": { x: 500, y: 600 } };
      const shared = node(build([server("local", [kipitid])], saved).nodes, "svc:id");
      const framed = node(build([server("local", [kipitid])], saved, new Map(), "kipitid").nodes, "svc:id");
      expect([shared.position, framed.position]).toEqual([{ x: 500, y: 600 }, { x: 1, y: 2 }]);
      expect([nodeKey(shared), nodeKey(framed, "kipitid")]).toEqual(["provider:id", "svc:id"]);
    });

    it("is linked to its apps across projects and servers, when it is on the map", () => {
      expect(build([server("a", [chat, kipitid])]).edges).toEqual([line]);
      expect(build([server("a", [chat]), server("b", [kipitid])]).edges).toEqual([line]);
      expect(build([server("a", [chat])], {}, new Map(), "chat").edges).toEqual([]);
    });

    it("shows those lines only for what is selected", () => {
      const { edges } = build([server("a", [project("chat", [svc("chat", { signIn, ...using("pg") }), svc("pg", { kind: "postgres" })]), kipitid])]);
      const shown = (selected: string | null, es = edges) => shownEdges(es, selected).map((e) => e.id);
      expect(shown(null)).toEqual(["db:svc:chat:svc:pg"]);
      expect(shown("svc:pg")).toEqual(["db:svc:chat:svc:pg"]);
      for (const end of ["svc:chat", "svc:id"]) expect(shown(end)).toContain("signin:svc:chat:svc:id");
      expect(shown(null, edges.map((e) => ({ ...e, selected: true })))).toHaveLength(2);
    });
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
    const g = build([server("a", [project("p1", [svc("web", { ...using("pg") }), svc("pg", { kind: "postgres" })]), project("p2", [svc("x")])]), server("b", [])]);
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
