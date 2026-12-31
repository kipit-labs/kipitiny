import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FolderKanban, Globe, PanelRight, Play, Rocket, RotateCcw, Settings, Square, Variable } from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@kipit-labs/kipitidy/context-menu";
import { api, type TopoProject, type TopoService } from "@/api";
import { ServiceIcon } from "@/components/service-icon";
import { StateDot } from "@/features/search/preview";
import { shortcuts } from "@/features/search/shortcuts";
import { StopImpact } from "@/features/services/stop-impact";
import { serviceState } from "@/features/map/topology";
import { useAccess } from "@/lib/access";
import type { MapNode } from "./build";

/** Right-click (a long press on a phone) on a service or a project of the map. Elsewhere the browser's own menu opens. */
export function MapMenu({ nodes, onOpen, children }: { nodes: MapNode[]; onOpen: (service: string, tab?: string) => void; children: ReactNode }) {
  const [id, setId] = useState<string>();
  const [open, setOpen] = useState(false);
  // Kept once answered: the question still names it while it fades out.
  const [stopping, setStopping] = useState<TopoService>();
  const [asking, setAsking] = useState(false);
  const qc = useQueryClient();
  const refresh = (svc: TopoService) => {
    for (const queryKey of [["service", svc.id], ["deployments", svc.id], ["topology"]]) qc.invalidateQueries({ queryKey });
  };
  const deploy = useMutation({
    meta: { error: "Couldn't start the deployment" },
    mutationFn: (svc: TopoService) => api.deploy(svc.id),
    onSuccess: (_, svc) => refresh(svc),
  });
  const action = useMutation({
    meta: { error: "Couldn't change the service state" },
    mutationFn: ({ svc, to }: { svc: TopoService; to: "start" | "stop" | "restart" }) => api.serviceAction(svc.id, to),
    onSuccess: (_, { svc, to }) => {
      refresh(svc);
      toast.success(`${svc.name} ${{ start: "started", stop: "stopped", restart: "restarted" }[to]}`);
    },
  });
  // Before the menu's own handlers, which only see what this lets through.
  const pick = (e: SyntheticEvent) => {
    const at = (e.target as Element).closest<HTMLElement>(".react-flow__node")?.dataset.id;
    const kind = nodes.find((n) => n.id === at)?.data.kind;
    if (kind === "service" || kind === "project") setId(at);
    else e.stopPropagation();
  };
  const data = nodes.find((n) => n.id === id)?.data;
  return (
    <ContextMenu onOpenChange={setOpen}>
      <ContextMenuTrigger asChild>
        <div className="size-full">
          {/* Lifting the finger after a long press clicks the card: the menu is what was asked for. */}
          <div className="size-full" onContextMenu={pick} onPointerDown={pick} onClickCapture={(e) => open && e.stopPropagation()}>
            {children}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {data?.kind === "service" && (
          <ServiceItems
            svc={data.svc}
            project={data.project}
            onOpen={onOpen}
            onDeploy={() => deploy.mutate(data.svc)}
            onAction={(to) => {
              if (to !== "stop") return action.mutate({ svc: data.svc, to });
              setStopping(data.svc);
              setAsking(true);
            }}
          />
        )}
        {data?.kind === "project" && <ProjectItems project={data.project} />}
      </ContextMenuContent>
      {stopping && (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={`Stop ${stopping.name}?`}
          description="It stays offline until it's started again."
          confirmLabel="Stop"
          onConfirm={() => action.mutate({ svc: stopping, to: "stop" })}
        >
          <StopImpact services={[stopping]} />
        </ConfirmDialog>
      )}
    </ContextMenu>
  );
}

function ServiceItems({
  svc,
  project,
  onOpen,
  onDeploy,
  onAction,
}: {
  svc: TopoService;
  project: TopoProject;
  onOpen: (service: string, tab?: string) => void;
  onDeploy: () => void;
  onAction: (to: "start" | "stop" | "restart") => void;
}) {
  const { can } = useAccess();
  const state = serviceState(svc);
  const deploying = state === "deploying";
  const live = svc.containers.filter((c) => !c.retired);
  const allStopped = live.length > 0 && live.every((c) => c.state !== "running");
  return (
    <>
      <ContextMenuLabel className="flex items-center gap-2 text-sm font-medium text-foreground">
        <ServiceIcon service={svc} className="size-4 shrink-0" />
        <span className="flex-1 truncate">{svc.name}</span>
        <StateDot svc={svc} />
      </ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => onOpen(svc.id)}>
        <PanelRight />
        Open
      </ContextMenuItem>
      {svc.domain && (
        <ContextMenuItem asChild>
          <a href={`https://${svc.domain}`} target="_blank" rel="noreferrer">
            <Globe />
            <span className="truncate">{svc.domain}</span>
            <ExternalLink className="ml-auto size-3.5! text-muted-foreground" />
          </a>
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      {shortcuts(svc, (p) => can(project.id, p)).map(({ tab, label, icon: Icon }) => (
        <ContextMenuItem key={tab} onSelect={() => onOpen(svc.id, tab)}>
          <Icon />
          {label}
        </ContextMenuItem>
      ))}
      {svc.preview !== "only" && can(project.id, "deploy") && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={deploying} onSelect={onDeploy}>
            <Rocket />
            {deploying ? "Deploying" : "Deploy"}
          </ContextMenuItem>
          {state === "asleep" && (
            <ContextMenuItem onSelect={() => onAction("start")}>
              <Play />
              Wake
            </ContextMenuItem>
          )}
          {state !== "asleep" && svc.containers.length > 0 && (
            <>
              <ContextMenuItem disabled={deploying} onSelect={() => onAction("restart")}>
                <RotateCcw />
                Restart
              </ContextMenuItem>
              {allStopped ? (
                <ContextMenuItem disabled={deploying} onSelect={() => onAction("start")}>
                  <Play />
                  Start
                </ContextMenuItem>
              ) : (
                <ContextMenuItem variant="destructive" disabled={deploying} onSelect={() => onAction("stop")}>
                  <Square />
                  Stop
                </ContextMenuItem>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function ProjectItems({ project }: { project: TopoProject }) {
  const { can } = useAccess();
  const to = (tab?: string) => `/projects/${project.id}${tab ? `?tab=${tab}` : ""}`;
  return (
    <>
      <ContextMenuLabel className="truncate text-sm font-medium text-foreground">{project.name}</ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem asChild>
        <Link to={to()}>
          <FolderKanban />
          Open project
        </Link>
      </ContextMenuItem>
      <ContextMenuItem asChild>
        <Link to={to("environment")}>
          <Variable />
          Environment
        </Link>
      </ContextMenuItem>
      {can(project.id, "settings") && (
        <ContextMenuItem asChild>
          <Link to={to("settings")}>
            <Settings />
            Settings
          </Link>
        </ContextMenuItem>
      )}
    </>
  );
}
