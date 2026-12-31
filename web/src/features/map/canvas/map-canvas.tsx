import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Background, Controls, getNodesBounds, MiniMap, Panel, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useNodesInitialized, useReactFlow, useStore, useStoreApi, type Edge, type Node, type OnNodeDrag, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Box, FolderPlus, Network, Plus, RotateCcw, Spline } from "lucide-react";
import { useTheme } from "next-themes";
import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "react-router";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Button } from "@kipit-labs/kipitidy/button";
import { Popover, PopoverContent, PopoverTrigger } from "@kipit-labs/kipitidy/popover";
import { Spinner } from "@kipit-labs/kipitidy/spinner";
import { useIsMobile } from "@kipit-labs/kipitidy/use-mobile";
import { Dialog, DialogContent } from "@kipit-labs/kipitidy/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@kipit-labs/kipitidy/dropdown-menu";
import { NewProjectDialog } from "@/features/projects/Projects";
import { CreateNetworkForm } from "@/features/settings/Networks";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { api, type CanvasPoint, type ServerTopology } from "@/api";
import { buildGraph, focusOn, nodeKey, shownEdges, untangle, type EdgeKind, type MapNode } from "./build";
import { useCanvasEdits } from "./edit";
import "./canvas.css";
import { nodeTypes } from "./nodes";
import { MapMenu } from "./menu";
import { portrait } from "./portrait";
import { NodePanel } from "./panel";
import { ServiceSheet } from "./service-sheet";

/** Around the map on a phone. */
const EDGE = 8;

// Its own chunk: three.js is only downloaded by who opens the 3D view.
const Map3D = lazy(() => import("./map3d"));

/**
 * The map as a canvas: pan, zoom, drag nodes (positions are saved for every
 * user), click one for its details. With projectId, it keeps only what that
 * project's map needs (no manager; ingress only if something is public), its
 * frame, ingress and networks placed apart from the global map. A phone gets
 * its own two columns, where nothing is dragged.
 */
export default function MapCanvas(props: { servers: ServerTopology[]; projectId?: string; className?: string }) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

function Flow({ servers, projectId, className }: { servers: ServerTopology[]; projectId?: string; className?: string }) {
  const qc = useQueryClient();
  const mobile = useIsMobile();
  const { resolvedTheme } = useTheme();
  const layout = useQuery({ queryKey: ["canvas"], queryFn: api.canvasLayout });
  const [nodes, setNodes, onNodesChange] = useNodesState<MapNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<string | null>(null);
  // Closing the panel keeps the selection: its sign-in lines may run under the panel.
  const [panel, setPanel] = useState(false);
  // The service whose sheet is open is in the URL: Back closes it, a reload keeps it.
  const [params, setParams] = useSearchParams();
  const openId = params.get("service");
  const openService = (id: string | null, state?: unknown, tab?: string) =>
    setParams(
      // The page's own tab stays; the sheet's tab, section, folder… go with it.
      (p) => {
        for (const k of [...p.keys()]) if (k !== "tab") p.delete(k);
        if (id) p.set("service", id);
        if (tab) p.set("service-tab", tab);
        return p;
      },
      { state, replace: !id },
    );
  const select = (id: string | null) => {
    setSelected(id);
    if (id?.startsWith("svc:")) {
      if (id.slice(4) !== openId) openService(id.slice(4));
      return;
    }
    setPanel(true);
    if (openId) openService(null);
  };
  // The kinds of line turned off in the legend, for this visit.
  const [hidden, setHidden] = useState<EdgeKind[]>([]);
  /** The card under the pointer. */
  const [hovered, setHovered] = useState<string | null>(null);
  const moved = useRef(false);
  const [adding, setAdding] = useState<"project" | "network" | null>(null);
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.authState, staleTime: Infinity });
  // The user's preferred view opens; the 3D button only switches this visit.
  const [view3d, setView3d] = useState(auth.data?.user?.preferences?.mapView === "3d");
  const saved = layout.data?.positions;
  const edits = useCanvasEdits(servers);
  const { admin, has, canAnywhere } = useAccess();
  const canDraw = canAnywhere("settings") || canAnywhere("env");
  const canAddProject = !projectId && has("create-projects");

  const save = useMutation({
    meta: { error: "Couldn't save the layout" },
    mutationFn: api.saveCanvasLayout,
    onSuccess: (_, positions) => qc.setQueryData(["canvas"], { positions: { ...saved, ...positions } }),
  });
  const reset = useMutation({
    meta: { error: "Couldn't reset the layout" },
    mutationFn: api.resetCanvasLayout,
    onSuccess: () => {
      qc.setQueryData(["canvas"], { positions: {} });
      setNodes([]);
    },
  });

  // Rebuild on every refresh, keeping nodes where they are on screen and
  // what is selected.
  useEffect(() => {
    if (!saved) return;
    setNodes((prev) => {
      const current = new Map(prev.map((n) => [n.id, n.position]));
      const picked = new Set(prev.filter((n) => n.selected).map((n) => n.id));
      const built = buildGraph(servers, saved, current, { projectId }).nodes.map((n) => ({ ...n, selected: picked.has(n.id) }));
      // Nodes on screen keep their place, then the saved ones; new ones go around them.
      return untangle(built, (n) => (current.has(n.id) ? 0 : saved[nodeKey(n, projectId)] ? 1 : 2)).nodes;
    });
    setEdges((prev) => {
      const picked = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return buildGraph(servers, saved, new Map(), { projectId }).edges.map((e) => ({ ...e, selected: picked.has(e.id) }));
    });
  }, [servers, saved, projectId, setNodes, setEdges]);

  // Save what was dragged, and what it pushed away or refitting its frames moved.
  const onDragStop: OnNodeDrag<MapNode> = (_, __, dragged) => {
    const latest = new Map(dragged.map((n) => [n.id, n]));
    const { nodes: fitted, moved } = untangle(
      nodes.map((n) => ({ ...n, position: latest.get(n.id)?.position ?? n.position })),
      (n) => (latest.has(n.id) ? 0 : 1),
    );
    setNodes(fitted);
    if (!admin) return; // the layout is everyone's: a member's moves last until they leave
    const byId = new Map(fitted.map((n) => [n.id, n]));
    const positions: Record<string, CanvasPoint> = {};
    for (const id of [...dragged.map((n) => n.id), ...moved]) {
      const n = byId.get(id)!;
      positions[nodeKey(n, projectId)] = n.position;
    }
    save.mutate(positions);
  };

  const lines = shownEdges(edges, selected, hidden).map(edits.withAccess);
  // What the pointed (or opened) card is tied to stands out, the rest fades.
  const focused = focusOn(nodes, lines, hovered ?? (openId ? `svc:${openId}` : panel ? selected : null));
  const column = mobile ? portrait(focused.nodes, focused.edges) : null;
  const shown = column ?? focused;
  const sheet = nodes.find((n) => n.id === `svc:${openId}`)?.data;
  const opened = !openId && panel && !selected?.startsWith("svc:") && nodes.find((n) => n.id === selected);
  const dark = resolvedTheme === "dark";

  if (!saved) return <div className={cn("rounded-xl border bg-muted/20", className)} />;
  return (
    <div className={cn("relative flex flex-col overflow-hidden rounded-xl border", className)}>
      {/* Above the canvas, not over it: whatever its width, it covers no node and no other button. */}
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">
        <Legend
          hidden={hidden}
          hint={canDraw ? "Drag a card's bottom dot onto a database or network, its pink dot onto a sign-in provider. Delete removes the selected line." : undefined}
          onToggle={(kind) => setHidden(hidden.includes(kind) ? hidden.filter((k) => k !== kind) : [...hidden, kind])}
        />
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant={view3d ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={view3d}
            title={view3d ? "Back to the flat map" : "3D view (downloads its renderer the first time)"}
            onClick={() => setView3d(!view3d)}
            className="text-muted-foreground"
          >
            <Box data-icon="inline-start" />
            3D
          </Button>
          {admin && !mobile && Object.keys(saved).length > 0 && (
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="icon-sm" title="Reset layout" aria-label="Reset layout" className="text-muted-foreground">
                  <RotateCcw />
                </Button>
              }
              title="Reset the layout?"
              description="Every node goes back to its automatic place, for everyone."
              confirmLabel="Reset"
              onConfirm={() => reset.mutate()}
            />
          )}
          {(admin || canAddProject) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" className="ml-1">
                  <Plus data-icon="inline-start" />
                  Add
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canAddProject && (
                  <DropdownMenuItem onSelect={() => setAdding("project")}>
                    <FolderPlus />
                    Project
                  </DropdownMenuItem>
                )}
                {admin && (
                  <DropdownMenuItem onSelect={() => setAdding("network")}>
                    <Network />
                    Network
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <NewProjectDialog stay open={adding === "project"} onOpenChange={(o) => !o && setAdding(null)} />
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <MapMenu
          nodes={nodes}
          onOpen={(id, tab) => {
            setSelected(`svc:${id}`);
            openService(id, undefined, tab);
          }}
        >
          <ReactFlow
            nodes={shown.nodes}
            edges={shown.edges}
            nodesDraggable={!mobile}
            onNodeMouseEnter={(_, n) => setHovered(n.id)}
            onNodeMouseLeave={() => setHovered(null)}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={onDragStop}
            onNodeClick={(_, n) => select(n.id)}
            onPaneClick={() => setSelected(null)}
            onMoveStart={(e) => {
              if (e) moved.current = true; // by hand: without an event, it is the code
            }}
            isValidConnection={edits.isValidConnection}
            onConnect={edits.onConnect}
            onConnectEnd={edits.onConnectEnd}
            onBeforeDelete={edits.onBeforeDelete}
            deleteKeyCode={["Backspace", "Delete"]}
            // The dots lines are drawn from.
            className={cn(!canDraw && "[&_.react-flow__handle]:pointer-events-none! [&_.react-flow__handle]:opacity-0!")}
            connectionLineStyle={{ strokeWidth: 2, strokeDasharray: "4 4" }}
            colorMode={dark ? "dark" : "light"}
            fitView={!mobile}
            fitViewOptions={{ padding: { top: "32px", right: "32px", bottom: "56px", left: "32px" }, maxZoom: 1 }}
            minZoom={0.1}
            proOptions={{ hideAttribution: true }}
          >
            {column && nodes.length > 0 && <FitWidth width={column.width} height={column.height} />}
            {/* On a phone the sheet covers the whole map. */}
            <KeepInSight id={sheet && !mobile ? `svc:${openId}` : null} moved={moved} />
            {view3d && (
              // Over the flat map, under its panels.
              <div className="absolute inset-0 z-[5] bg-background">
                <Suspense fallback={<Spinner className="absolute top-1/2 left-1/2" />}>
                  <Map3D nodes={nodes} edges={lines} dark={dark} selected={selected} onSelect={select} />
                </Suspense>
              </div>
            )}
            <Background gap={24} size={1} />
            {!view3d && !mobile && <Controls showInteractive={false} orientation="horizontal" />}
            {!view3d && !mobile && <Overview />}
            {view3d && (
              <Panel position="bottom-center" className="w-max max-w-[calc(100%-8rem)] rounded-md px-2 py-1 text-center text-[11px] text-muted-foreground backdrop-blur max-sm:hidden">
                Drag to pan, right-drag to turn, scroll to zoom. Click an object for its details. 3D again to edit.
              </Panel>
            )}
          </ReactFlow>
        </MapMenu>
        {opened && <NodePanel node={opened} servers={servers} onClose={() => setPanel(false)} />}
      </div>
      {sheet?.kind === "service" && <ServiceSheet key={sheet.svc.id} data={sheet} servers={servers} onClose={(state) => openService(null, state)} />}
      <Dialog open={adding === "network"} onOpenChange={(o) => !o && setAdding(null)}>
        <DialogContent>{adding === "network" && <CreateNetworkForm onDone={() => setAdding(null)} />}</DialogContent>
      </Dialog>
      {edits.dialogs}
    </div>
  );
}

/** Brings the service just opened into the part of the map its sheet leaves free, and the map back once closed, unless moved by hand meanwhile. */
function KeepInSight({ id, moved }: { id: string | null; moved: RefObject<boolean> }) {
  const before = useRef<Viewport | null>(null);
  const flow = useReactFlow();
  const store = useStoreApi();
  // Before that, the map's first fit would undo the move.
  const ready = useNodesInitialized();
  useEffect(() => {
    if (!id) {
      if (before.current && !moved.current) void flow.setViewport(before.current, { duration: 300 });
      before.current = null;
      return;
    }
    const n = ready && flow.getInternalNode(id);
    if (!n) return;
    if (!before.current || moved.current) before.current = flow.getViewport();
    moved.current = false;
    const { width, height } = store.getState();
    const { x, y } = n.internals.positionAbsolute;
    const zoom = Math.min(Math.max(flow.getZoom(), 0.7), 1);
    // As wide as the sheet's classes make it.
    const free = width - Math.min(width * 0.62, 896);
    void flow.setViewport({ x: free / 2 - (x + (n.width ?? 0) / 2) * zoom, y: height / 2 - (y + (n.height ?? 0) / 2) * zoom, zoom }, { duration: 300 });
    // Once per service: after that the map is the user's to move.
  }, [id, ready, flow, store, moved]);
  return null;
}

/** Fills the screen's width from the top of the map, and keeps the map from being pushed out of sight. */
function FitWidth({ width, height }: { width: number; height: number }) {
  const flow = useReactFlow();
  const store = useStoreApi();
  const w = useStore((s) => s.width);
  const h = useStore((s) => s.height);
  const zoom = Math.min(1, w / (width + EDGE * 2));
  useEffect(() => {
    if (w) void flow.setViewport({ x: (w - width * zoom) / 2, y: EDGE * zoom, zoom });
  }, [w, width, zoom, flow]);
  useEffect(() => {
    if (!w) return;
    // At least as tall as the screen: a shorter map would be centred.
    store.getState().setTranslateExtent([[-EDGE, -EDGE], [width + EDGE, Math.max(height + EDGE, h / zoom - EDGE)]]);
    return () => store.getState().setTranslateExtent([[-Infinity, -Infinity], [Infinity, Infinity]]);
  }, [w, h, width, height, zoom, store]);
  return null;
}

/** The whole map in small, once some of it is out of sight: until then it would only cover nodes. */
function Overview() {
  const hidden = useStore((s) => {
    const [x, y, zoom] = s.transform;
    const b = getNodesBounds(s.nodes, { nodeLookup: s.nodeLookup });
    return b.x * zoom + x < 0 || b.y * zoom + y < 0 || (b.x + b.width) * zoom + x > s.width || (b.y + b.height) * zoom + y > s.height;
  });
  if (!hidden) return null;
  return (
    <MiniMap
      className="max-sm:hidden"
      pannable
      zoomable
      nodeStrokeWidth={2}
      nodeColor={(n: Node) => (n.type === "project" || n.type === "server" ? "transparent" : "var(--muted-foreground)")}
    />
  );
}

const legend: [EdgeKind, string][] = [
  ["web", "HTTP routing"],
  ["tunnel", "Cloudflare tunnel"],
  ["port", "Direct port"],
  ["db", "Uses database"],
  ["app", "Calls another app"],
  ["net", "On a network"],
  ["signin", "Signs in with (select one)"],
];

/** What each line is; a click hides or shows its kind. */
function Legend({ hidden, hint, onToggle }: { hidden: EdgeKind[]; hint?: string; onToggle: (kind: EdgeKind) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          <Spline data-icon="inline-start" />
          Lines{hidden.length > 0 && ` (${legend.length - hidden.length}/${legend.length})`}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 space-y-2 p-2">
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {legend.map(([kind, label]) => (
            <li key={kind}>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={!hidden.includes(kind)}
                title={hidden.includes(kind) ? "Show these lines" : "Hide these lines"}
                onClick={() => onToggle(kind)}
                className={cn("h-7 w-full justify-start gap-2.5 px-2 text-xs font-normal", hidden.includes(kind) && "line-through opacity-50")}
              >
                <svg aria-hidden width="20" height="6" className={`h-1.5! w-5! map-legend-${kind}`}>
                  <path d="M0,3 H20" strokeWidth={2} />
                </svg>
                {label}
              </Button>
            </li>
          ))}
        </ul>
        {hint && <p className="border-t px-2 pt-2 text-xs text-muted-foreground">{hint}</p>}
      </PopoverContent>
    </Popover>
  );
}
