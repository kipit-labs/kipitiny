import type { Edge } from "@xyflow/react";
import { isDatabase } from "@/api";
import type { MapNode } from "./build";

/*
 * The same map on a phone: two columns of narrow cards, read at full size by
 * moving up and down. Its places are its own: the saved ones, made for a wide
 * screen, stay as they are.
 */

const COL = 164;
const GAP = 14;
const PAD = 12;
const HEAD = 44;
const CARD_H = 116;
const INFRA_H = 60;
/** Between two rows of cards, where their lines turn. */
const ROW_GAP = 48;
const FRAME_GAP = 28;
const WIDE = COL * 2 + GAP;
const FRAME = WIDE + PAD * 2;

type Box = { x: number; y: number; width: number; height: number };

export function portrait(nodes: MapNode[], edges: Edge[]): { nodes: MapNode[]; edges: Edge[]; width: number; height: number } {
  const boxes = new Map<string, Box>();
  /** Two by two from the left, `top` being the first row's; returns where the last one ends. */
  const pairs = (row: MapNode[], top: number, height: number) => {
    row.forEach((n, i) => boxes.set(n.id, { x: PAD + (i % 2) * (COL + GAP), y: top + Math.floor(i / 2) * (height + ROW_GAP), width: COL, height }));
    return top + Math.ceil(row.length / 2) * (height + ROW_GAP) - ROW_GAP;
  };

  /** What stands in a server's frame, or on the map itself. */
  const column = (inside: MapNode[], top: number) => {
    let y = top;
    const manager = inside.find((n) => n.data.kind === "manager");
    const ingress = inside.filter((n) => n.type === "infra" && n !== manager);
    for (const n of ingress) {
      const beside = manager && n.data.kind === "traefik";
      if (beside) pairs([n, manager], y, INFRA_H);
      // Wide enough for the direct ports' line, LANE off its side, to pass by the card under it.
      else boxes.set(n.id, { x: PAD + 60, y, width: WIDE - 120, height: INFRA_H });
      y += INFRA_H + FRAME_GAP;
    }
    if (manager && !boxes.has(manager.id)) y = pairs([manager], y, INFRA_H) + FRAME_GAP;
    if (ingress.length) y += FRAME_GAP / 2;

    for (const frame of inside.filter((n) => n.type === "project")) {
      const cards = nodes.filter((n) => n.parentId === frame.id);
      let end = HEAD;
      for (const row of rows(cards)) end = pairs(row, end, CARD_H) + ROW_GAP;
      const height = cards.length ? end - ROW_GAP + PAD : 80;
      boxes.set(frame.id, { x: 0, y, width: FRAME, height });
      y += height + FRAME_GAP;
    }
    // Sign-in providers, outside their project; then the networks made by hand.
    const shared = inside.filter((n) => n.type === "service");
    if (shared.length) y = pairs(shared, y, CARD_H) + FRAME_GAP;
    for (const n of inside.filter((n) => n.type === "network")) {
      boxes.set(n.id, { x: PAD, y, width: WIDE, height: INFRA_H });
      y += INFRA_H + FRAME_GAP;
    }
    return y;
  };

  const servers = nodes.filter((n) => n.type === "server");
  let height = column(nodes.filter((n) => !n.parentId && n.type !== "server"), 0);
  for (const s of servers) {
    const inside = nodes.filter((n) => n.parentId === s.id);
    const end = Math.max(column(inside, HEAD), HEAD + INFRA_H);
    for (const n of inside) boxes.get(n.id)!.x += PAD;
    boxes.set(s.id, { x: 0, y: height, width: FRAME + PAD * 2, height: end });
    height += end + FRAME_GAP;
  }

  const placed = nodes.map((n) => {
    const { x, y, ...size } = boxes.get(n.id)!;
    return { ...n, ...size, position: { x, y }, extent: undefined, expandParent: false };
  });
  return { nodes: placed, edges: clear(placed, edges), width: servers.length ? FRAME + PAD * 2 : FRAME, height: Math.max(0, height - FRAME_GAP) };
}

/** Apps over the databases they use; what is tied to nothing goes last, out of the way of their lines. */
function rows(cards: MapNode[]): MapNode[][] {
  const services = cards.flatMap((n) => (n.data.kind === "service" ? [{ n, svc: n.data.svc }] : []));
  const tied = new Set(services.flatMap(({ svc }) => svc.links.flatMap((l) => [svc.id, l.to])));
  const rank = ({ svc }: (typeof services)[number]) => (isDatabase(svc.kind) ? 1 : tied.has(svc.id) || svc.domain ? 0 : 2);
  return [0, 1, 2].map((r) => services.filter((s) => rank(s) === r).map((s) => s.n)).filter((row) => row.length > 0);
}

/** Without the lines of the traffic and the networks that would run behind other services: the card says its domain and ports itself. */
function clear(nodes: MapNode[], edges: Edge[]): Edge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const top = (n: MapNode): number => n.position.y + (n.parentId ? top(byId.get(n.parentId)!) : 0);
  const spans = new Map(nodes.map((n) => [n.id, { from: top(n), to: top(n) + n.height! }]));
  const services = nodes.filter((n) => n.type === "service").map((n) => spans.get(n.id)!);
  return edges.filter((e) => {
    if (!["web", "port", "net"].includes(e.data?.kind as string)) return true;
    const [from, to] = [spans.get(e.source)!.to, spans.get(e.target)!.from];
    return from < to && !services.some((s) => s.from >= from && s.to <= to);
  });
}
