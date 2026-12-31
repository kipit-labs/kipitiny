import type { Edge, Node } from "@xyflow/react";
import { isDatabase, type CanvasPoint, type ServerTopology, type TopoNetwork, type TopoProject, type TopoService } from "@/api";
import { publicPorts } from "@/features/services/reach";
import { separate } from "./separate.ts";

/*
 * Turns the topology into React Flow nodes and edges. Node IDs are the keys
 * the manager stores positions under ("svc:<id>", "project:<id>"…); a
 * position is relative to the node's parent frame. Nodes nobody moved get a
 * simple layout, centred: the ingress stacked on top (the sign-in providers
 * beside Traefik, outside their projects as every project uses them; lines to ports
 * published on the server go around it), then the manager and
 * the projects in a grid (apps over the databases they use), networks
 * created by hand below. A project's previews aren't drawn: they stack
 * behind its frame, listed in its panel.
 */

export const SVC_W = 240;
export const SVC_H = 116;
const INFRA_W = 240;
const INFRA_H = 60;
const NET_W = 240;
const NET_H = 64;
const GAP = 32;
const PAD = 24;
/** Room for a frame's title. */
const HEAD = 48;
/** How far above a service, in the gap over its frame, and beside Traefik a direct port's line runs. */
export const LANE = HEAD + GAP / 2;
const ROW_W = 1800;
const EMPTY_W = 280;
const EMPTY_H = 120;

/** shared: a sign-in provider outside its project's frame; apps: how many sign in with it. */
export type ServiceData = { kind: "service"; svc: TopoService; project: TopoProject; serverId: string; shared?: boolean; apps?: number };
export type ProjectData = { kind: "project"; project: TopoProject; net?: TopoNetwork; serverId: string; previews: TopoProject[] };
export type ServerData = { kind: "server"; server: ServerTopology };
/** routed: the Internet also reaches Traefik on this map. */
export type InfraData = { kind: "internet" | "tunnel" | "traefik" | "manager"; server: ServerTopology; routed?: boolean };
export type NetworkData = { kind: "network"; net: TopoNetwork; serverId: string; members: number };
export type MapNodeData = ServiceData | ProjectData | ServerData | InfraData | NetworkData;
export type MapNode = Node<MapNodeData>;

export type EdgeKind = "web" | "tunnel" | "port" | "db" | "net" | "signin" | "app";

/** Reached on the server's own ports, around Traefik. */
export const isDirect = (svc: TopoService) => !!svc.hostNetwork || publicPorts(svc).length > 0;

/** The ports an app opens on the server, in a few characters. */
export function plugText(svc: TopoService): string {
  if (svc.hostNetwork) return "host network";
  const [first, ...more] = publicPorts(svc);
  return `${first.hostPort}/${first.protocol}${more.length ? ` +${more.length}` : ""}`;
}

type Size = { w: number; h: number };

/** Where a node goes: where it is now, else where it was saved, else auto. */
type Placer = (id: string, auto: CanvasPoint) => CanvasPoint;

/**
 * The key a node's position is saved under. A project's map places its frame,
 * the ingress and the networks apart from the global map ("in:<project>/…"),
 * as they sit elsewhere there; its services keep one place in their frame.
 */
export function layoutKey(id: string, projectId?: string): string {
  return projectId && !id.startsWith("svc:") ? `in:${projectId}/${id}` : id;
}

/** The key a node's position is saved under: a shared provider's place isn't the one in its frame. */
export const nodeKey = (n: MapNode, projectId?: string) => (n.data.kind === "service" && n.data.shared ? `provider:${n.data.svc.id}` : layoutKey(n.id, projectId));

/** The lines to draw: none of a kind hidden from the legend, and an app's to its sign-in provider only while one of them is selected, as every app may have one. */
export const shownEdges = (edges: Edge[], selected: string | null, hidden: EdgeKind[] = []) =>
  edges.filter((e) => !hidden.includes(e.data?.kind as EdgeKind) && (e.data?.kind !== "signin" || e.selected || e.source === selected || e.target === selected));

/** Marks what is tied to a node, naming the variables on its lines, and fades the rest; unchanged without a node or a line to it. */
export function focusOn(nodes: MapNode[], edges: Edge[], id: string | null): { nodes: MapNode[]; edges: Edge[] } {
  const on = (e: Edge) => e.source === id || e.target === id;
  const near = new Set(edges.filter(on).flatMap((e) => [e.source, e.target]));
  if (!near.size) return { nodes, edges };
  return {
    // Frames hold cards of both sorts.
    nodes: nodes.map((n) => (near.has(n.id) || n.type === "project" || n.type === "server" ? n : { ...n, className: "map-dim" })),
    edges: edges.map((e) => {
      if (!on(e)) return { ...e, className: `${e.className} map-dim` };
      const keys = e.data?.keys as string[] | undefined;
      return { ...e, className: `${e.className} map-focus`, ...(keys && { label: keys.length > 2 ? `${keys[0]} +${keys.length - 1}` : keys.join(", "), labelBgPadding: [6, 4], labelBgBorderRadius: 6, zIndex: 1000 }) };
    }),
  };
}

export function buildGraph(
  servers: ServerTopology[],
  saved: Record<string, CanvasPoint>,
  current: Map<string, CanvasPoint>,
  opts: { projectId?: string } = {},
): { nodes: MapNode[]; edges: Edge[] } {
  const place: Placer = (id, auto) => current.get(id) ?? saved[layoutKey(id, opts.projectId)] ?? auto;
  const projectView = !!opts.projectId;
  const nodes: MapNode[] = [];
  const edges: Edge[] = [];
  const framed = servers.length > 1;
  let serverY = 0;
  const signedIn = new Map<string, number>();
  for (const svc of servers.flatMap((s) => s.projects.flatMap((p) => p.services))) if (svc.signIn) signedIn.set(svc.signIn.id, (signedIn.get(svc.signIn.id) ?? 0) + 1);

  for (const s of servers) {
    const frameId = `server:${s.id}`;
    const parent = framed ? frameId : undefined;
    const inner: MapNode[] = [];
    let y = framed ? HEAD : 0;
    const x0 = framed ? PAD : 0;
    const add = (n: MapNode, size: Size) => {
      inner.push({ ...n, parentId: parent, extent: parent ? "parent" : undefined, expandParent: !!parent, width: size.w, height: size.h });
    };

    // Rows, each centred on the widest: Internet, the tunnel and Traefik
    // stacked, then the manager and the projects (wrapping), then the networks
    // created by hand. Each item is placed once the row widths are known.
    type Item = { size: Size; dy?: number; put: (auto: CanvasPoint) => void };
    const rows: { items: Item[]; gap: number }[] = [];
    const single = (n: MapNode, size: Size, gap = GAP) => rows.push({ items: [{ size, put: (auto) => add({ ...n, position: place(n.id, auto) }, size) }], gap });

    // Ingress: Internet → (tunnel →) Traefik, and the manager's own domain.
    const projectsPublic = s.projects.some((p) => p.services.some((svc) => svc.domain && svc.port));
    const ingress = !!s.traefik && (!projectView || projectsPublic);
    const top: Item[] = [];
    const isShared = (svc: TopoService) => !!svc.provider && !projectView;
    const providers = s.projects.flatMap((p) =>
      p.services.filter(isShared).map((svc): Item => {
        const size = { w: SVC_W, h: SVC_H };
        const data: ServiceData = { kind: "service", svc, project: p, serverId: s.id, shared: true, apps: signedIn.get(svc.id) ?? 0 };
        const id = `svc:${svc.id}`;
        return { size, put: (auto) => add({ id, type: "service", data, position: current.get(id) ?? saved[`provider:${svc.id}`] ?? auto }, size) };
      }),
    );
    const direct = s.projects.some((p) => p.services.some(isDirect));
    if (ingress || direct) single({ ...infra("internet", s), data: { kind: "internet", server: s, routed: ingress } }, { w: INFRA_W, h: INFRA_H }, ingress ? GAP : GAP * 2);
    if (ingress) {
      if (s.tunnel) {
        single(infra("tunnel", s), { w: INFRA_W, h: INFRA_H });
        edges.push(edge(`internet:${s.id}`, `tunnel:${s.id}`, "tunnel"), edge(`tunnel:${s.id}`, `traefik:${s.id}`, "tunnel"));
      } else {
        edges.push(edge(`internet:${s.id}`, `traefik:${s.id}`, "web"));
      }
      single(infra("traefik", s), { w: INFRA_W, h: INFRA_H }, GAP * 2);
      // On its left, as the details panel opens on the right; as much room there keeps Traefik under the Internet.
      rows.at(-1)!.items.unshift(...providers);
      rows.at(-1)!.items.push(...providers.map(({ size }) => ({ size: { w: size.w, h: 0 }, put: () => {} })));
      if (s.manager && !projectView) {
        // Level with the services, under Traefik that routes to it.
        const n = infra("manager", s);
        const size = { w: INFRA_W, h: INFRA_H };
        top.push({ size: { w: size.w, h: size.h + HEAD }, dy: HEAD, put: (auto) => add({ ...n, position: place(n.id, auto) }, size) });
        if (s.manager.domain) edges.push(edge(`traefik:${s.id}`, `manager:${s.id}`, "web"));
      }
    }

    if (!ingress && providers.length) rows.push({ items: providers, gap: GAP * 2 });

    // Projects, wrapping into rows; previews with their project.
    const projectNets = new Map(s.networks.filter((n) => n.projectId).map((n) => [n.projectId!, n]));
    const here = new Set(s.projects.map((p) => p.id));
    const projects = s.projects.filter((p) => !p.parentId || !here.has(p.parentId));
    let row: Item[] = top;
    let rowW = top.length ? INFRA_W : 0;
    for (const p of projects) {
      const previews = s.projects.filter((pv) => pv.parentId === p.id);
      for (const svc of p.services) {
        if (svc.domain && svc.port && s.traefik) edges.push(edge(`traefik:${s.id}`, `svc:${svc.id}`, "web", isShared(svc) ? "side" : undefined));
        if (isDirect(svc)) edges.push(portEdge(s.id, svc, ingress));
        for (const l of svc.links) {
          const db = svc.uses.includes(l.to);
          const e = edge(`svc:${svc.id}`, `svc:${l.to}`, db ? "db" : "app", db ? undefined : "app");
          const broken = !svc.stopped && p.services.some((o) => o.id === l.to && o.stopped);
          edges.push({ ...e, data: { ...e.data, keys: l.keys }, ...(broken && { className: `${e.className} map-edge-broken` }) });
        }
      }
      const inside = p.services.filter((svc) => !isShared(svc));
      if (p.services.length > 0 && inside.length === 0 && previews.length === 0) continue; // only a provider, drawn apart
      const { frame, children, size } = projectFrame({ ...p, services: inside }, projectNets.get(p.id), s.id, place, previews);
      frame.data = { ...(frame.data as ProjectData), project: p };
      if (row.length > 0 && rowW + GAP + size.w > ROW_W) {
        rows.push({ items: row, gap: GAP });
        row = [];
        rowW = 0;
      }
      row.push({
        size,
        put: (auto) => {
          add({ ...frame, position: place(frame.id, auto) }, size);
          inner.push(...children);
        },
      });
      rowW += (rowW ? GAP : 0) + size.w;
    }
    if (row.length > 0) rows.push({ items: row, gap: GAP * 2 });

    // Networks created by hand, with an edge from each member shown here.
    const shown = new Set(projects.flatMap((p) => p.services.map((svc) => svc.id)));
    const nets: Item[] = [];
    for (const n of s.networks.filter((n) => n.customId)) {
      const members = s.projects.flatMap((p) => p.services).filter((svc) => svc.networks.includes(n.customId!));
      if (projectView && members.length === 0) continue;
      const id = `net:${n.customId}`;
      const node: MapNode = { id, type: "network", position: { x: 0, y: 0 }, data: { kind: "network", net: n, serverId: s.id, members: members.length } };
      const size = { w: NET_W, h: NET_H };
      nets.push({ size, put: (auto) => add({ ...node, position: place(id, auto) }, size) });
      for (const svc of members) if (shown.has(svc.id)) edges.push(edge(`svc:${svc.id}`, id, "net"));
    }
    if (nets.length > 0) rows.push({ items: nets, gap: GAP });

    const widthOf = (items: Item[]) => items.reduce((w, it) => w + it.size.w, 0) + GAP * (items.length - 1);
    const width = Math.max(0, ...rows.map((r) => widthOf(r.items)));
    for (const r of rows) {
      let x = x0 + Math.round((width - widthOf(r.items)) / 2);
      for (const it of r.items) {
        it.put({ x, y: y + (it.dy ?? 0) });
        x += it.size.w + GAP;
      }
      y += Math.max(...r.items.map((it) => it.size.h)) + r.gap;
    }

    if (framed) {
      const size = frameSize(inner.filter((n) => n.parentId === frameId), { w: 600, h: 200 });
      nodes.push({
        id: frameId,
        type: "server",
        position: place(frameId, { x: 0, y: serverY }),
        data: { kind: "server", server: s },
        width: size.w,
        height: size.h,
        selectable: true,
      });
      serverY += size.h + GAP * 3;
    }
    nodes.push(...inner);
  }
  // What apps sign in with, often another project's: drawn once every node is known.
  const drawn = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (n.data.kind !== "service" || !n.data.svc.signIn) continue;
    const provider = `svc:${n.data.svc.signIn.id}`;
    if (drawn.has(provider)) edges.push(edge(n.id, provider, "signin", "signin"));
  }
  for (const n of nodes) {
    n.deletable = false;
    // Frames move by their title; the rest lets clicks through to the lines.
    if (n.type === "project" || n.type === "server") n.dragHandle = ".frame-handle";
  }
  // React Flow wants parents before their children.
  return { nodes: [...nodes.filter((n) => !n.parentId || n.type === "project"), ...nodes.filter((n) => n.parentId && n.type !== "project")], edges };
}

function infra(kind: InfraData["kind"], s: ServerTopology): MapNode {
  return { id: `${kind}:${s.id}`, type: "infra", position: { x: 0, y: 0 }, data: { kind, server: s } };
}

/** A project's frame and its services: public apps, then the other apps, then databases. */
function projectFrame(p: TopoProject, net: TopoNetwork | undefined, serverId: string, place: Placer, previews: TopoProject[]) {
  const id = `project:${p.id}`;
  const apps = p.services.filter((s) => !isDatabase(s.kind)).sort((a, b) => Number(!!b.domain) - Number(!!a.domain));
  const dbs = p.services.filter((s) => isDatabase(s.kind));
  // Columns: apps side by side, each database centred under the apps that
  // use it (a group of databases spread evenly around that point), the
  // unused ones after. Half columns are fine.
  const cols = new Map<string, number>(apps.map((a, i) => [a.id, i]));
  const wants = dbs.flatMap((db) => {
    const at = apps.flatMap((a, i) => (a.uses.includes(db.id) ? [i] : []));
    return at.length ? [{ id: db.id, at: at.reduce((x, y) => x + y, 0) / at.length }] : [];
  });
  wants.sort((x, y) => x.at - y.at);
  // Pack them without overlap: neighbours that collide merge into one block,
  // placed where its members' wishes average out.
  const blocks: { ids: string[]; sum: number; start: number }[] = [];
  for (const w of wants) {
    blocks.push({ ids: [w.id], sum: w.at, start: w.at });
    for (let last = blocks.at(-1)!, prev = blocks.at(-2); prev && prev.start + prev.ids.length > last.start; last = prev, prev = blocks.at(-2)) {
      blocks.pop();
      // sum holds Σ(wish − index in block); last's indexes move up by prev's length.
      prev.sum += last.sum - prev.ids.length * last.ids.length;
      prev.ids.push(...last.ids);
      prev.start = prev.sum / prev.ids.length;
    }
  }
  for (const bl of blocks) bl.ids.forEach((dbId, k) => cols.set(dbId, bl.start + k));
  let next = Math.max(apps.length, ...[...cols.values()].map((c) => Math.ceil(c + 1)));
  for (const db of dbs) if (!cols.has(db.id)) cols.set(db.id, next++);
  const shift = Math.min(0, ...cols.values());

  const children: MapNode[] = [];
  [apps, dbs]
    .filter((row) => row.length > 0)
    .forEach((row, r) =>
      row.forEach((svc) => {
        const nid = `svc:${svc.id}`;
        const x = PAD + Math.round((cols.get(svc.id)! - shift) * (SVC_W + GAP));
        children.push({
          id: nid,
          type: "service",
          parentId: id,
          extent: "parent",
          expandParent: true,
          position: place(nid, { x, y: HEAD + r * (SVC_H + GAP * 3) }),
          data: { kind: "service", svc, project: p, serverId },
          width: SVC_W,
          height: SVC_H,
        });
      }),
    );
  const frame: MapNode = { id, type: "project", position: { x: 0, y: 0 }, data: { kind: "project", project: p, net, serverId, previews } };
  return { frame, children, size: frameSize(children, { w: EMPTY_W, h: EMPTY_H }) };
}

/** Big enough for its children, with padding. */
function frameSize(children: MapNode[], min: Size): Size {
  let w = min.w;
  let h = min.h;
  for (const c of children) {
    w = Math.max(w, c.position.x + (c.width ?? SVC_W) + PAD);
    h = Math.max(h, c.position.y + (c.height ?? SVC_H) + PAD);
  }
  return { w, h };
}

/** Lines of a network, a database reference or a sign-in link can be selected and deleted; the others are read-only. handle: where it attaches at both ends, unless bottom to top. */
function edge(source: string, target: string, kind: EdgeKind, handle?: "side" | "signin" | "app"): Edge {
  const editable = kind === "db" || kind === "net" || kind === "signin";
  return {
    id: `${kind}:${source}:${target}`, source, target, sourceHandle: handle, targetHandle: handle, type: kind === "port" || kind === "signin" || kind === "app" ? "smoothstep" : "default", data: { kind },
    selectable: editable, deletable: editable, focusable: editable, className: `map-edge-${kind}`,
    // Off the middle, where the routing lines turn.
    ...(kind === "signin" && { pathOptions: { stepPosition: 0.3 } }),
    // Under the cards, whatever stands between the two.
    ...(kind === "app" && { pathOptions: { offset: GAP, borderRadius: 16 } }),
  };
}

/** From the Internet straight to an app, by the side when Traefik is below; dotted in the host network, where its ports aren't known. */
function portEdge(serverId: string, svc: TopoService, aside: boolean): Edge {
  const e = edge(`internet:${serverId}`, `svc:${svc.id}`, "port");
  // Turns in the gap above the app's frame, clear of the frames' titles.
  const side = aside && { sourceHandle: "direct", pathOptions: { offset: LANE } };
  return { ...e, ...side, targetHandle: "port", ...(svc.hostNetwork && { className: "map-edge-port map-edge-host" }) };
}

/**
 * Fits every frame tightly around its children, on all four sides: React
 * Flow only ever grows a parent, so a frame stretched by a drag (up and left
 * included) would keep its size. A frame whose content moved right or down
 * moves with it, its children shifting back so nothing moves on screen.
 * Returns the nodes and the IDs whose position changed (to save).
 */
function fitFrames(nodes: MapNode[]): { nodes: MapNode[]; moved: string[] } {
  const out = nodes.map((n) => ({ ...n, position: { ...n.position } }));
  const moved = new Set<string>();
  // Project frames first: a server frame fits around their new size.
  const frames = out.filter((n) => n.type === "project" || n.type === "server").sort((a, b) => (a.type === "project" ? -1 : 1) - (b.type === "project" ? -1 : 1));
  for (const f of frames) {
    const children = out.filter((n) => n.parentId === f.id);
    const min = f.type === "server" ? { w: 600, h: 200 } : { w: EMPTY_W, h: EMPTY_H };
    if (children.length === 0) {
      f.width = min.w;
      f.height = min.h;
      continue;
    }
    const x1 = Math.min(...children.map((c) => c.position.x));
    const y1 = Math.min(...children.map((c) => c.position.y));
    const x2 = Math.max(...children.map((c) => c.position.x + (c.width ?? SVC_W)));
    const y2 = Math.max(...children.map((c) => c.position.y + (c.height ?? SVC_H)));
    const dx = Math.round(x1 - PAD);
    const dy = Math.round(y1 - HEAD);
    if (dx !== 0 || dy !== 0) {
      f.position = { x: f.position.x + dx, y: f.position.y + dy };
      moved.add(f.id);
      for (const c of children) {
        c.position = { x: c.position.x - dx, y: c.position.y - dy };
        moved.add(c.id);
      }
    }
    f.width = Math.max(min.w, Math.round(x2 - x1) + PAD * 2);
    f.height = Math.max(min.h, Math.round(y2 - y1) + HEAD + PAD);
  }
  return { nodes: out, moved: [...moved] };
}


/**
 * Pushes nodes apart so none sits on another: services in their frame, then
 * the frames they resized among their neighbours, then the server frames.
 * Lower ranks keep their place first (what was just dragged, then what has
 * one), each rank in reading order. Returns the nodes, fitted, and the IDs
 * whose position changed.
 */
export function untangle(nodes: MapNode[], rank: (n: MapNode) => number): { nodes: MapNode[]; moved: string[] } {
  let out = nodes.map((n) => ({ ...n, position: { ...n.position } }));
  const moved = new Set<string>();
  const level = (n: MapNode) => (!n.parentId ? 2 : n.parentId.startsWith("project:") ? 0 : 1);
  for (const l of [0, 1, 2]) {
    const groups = new Map<string, MapNode[]>();
    for (const n of out) if (level(n) === l) groups.set(n.parentId ?? "", [...(groups.get(n.parentId ?? "") ?? []), n]);
    for (const group of groups.values()) {
      group.sort((a, b) => rank(a) - rank(b) || a.position.y - b.position.y || a.position.x - b.position.x);
      const boxes = group.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.width ?? SVC_W, h: n.height ?? SVC_H }));
      for (const id of separate(boxes, GAP)) moved.add(id);
      boxes.forEach((b, i) => (group[i].position = { x: b.x, y: b.y }));
    }
    const fit = fitFrames(out);
    out = fit.nodes;
    for (const id of fit.moved) moved.add(id);
  }
  return { nodes: out, moved: [...moved] };
}
