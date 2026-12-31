import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Construction, Cpu, EthernetPort, Fingerprint, GitFork, GitPullRequest, Globe, HardDrive, MemoryStick, Network, Plus, Server, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CloudflareIcon } from "@/components/brand-icons";
import { stateColors } from "@/components/common";
import { LogoMark } from "@/features/layout/logo";
import { portLabel, publicPorts, ReachIcon, reachOf } from "@/features/services/reach";
import { ServiceIconTile } from "@/components/service-icon";
import { useUsage } from "@/features/services/usage";
import { formatBytes, formatCpu } from "@/lib/format";
import { issueRing, issueText, projectProblems, serviceIssue, serviceState } from "@/features/map/topology";
import { Button } from "@kipit-labs/kipitidy/button";
import { CardFooter } from "@kipit-labs/kipitidy/card";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { NewServiceDialog } from "@/features/projects/new-service-dialog";
import { serviceLabel } from "@/features/sign-in/link";
import { databasePorts, isDatabase } from "@/api";
import { isDirect, plugText } from "./build";
import type { InfraData, MapNode, NetworkData, ProjectData, ServerData, ServiceData } from "./build";

type Props<T> = NodeProps<MapNode> & { data: T };

/** Handles are invisible until hovered: the canvas reads as a diagram, not a wiring tool. */
const handle = "!size-2 !border-0 !bg-muted-foreground/40 opacity-0 transition-opacity group-hover:opacity-100";

/** Where a line only the map draws attaches. */
const hidden = "!size-0 !min-h-0 !min-w-0 !border-0 opacity-0";

/** The plug's middle, where its line lands. */
const plugAt = { left: "75%" };

/** On the card's top edge, where the line from the Internet plugs in: the ports the app opens on the server. */
function PortPlug({ svc }: { svc: ServiceData["svc"] }) {
  const ports = publicPorts(svc);
  return (
    <span
      title={svc.hostNetwork ? "Listens on the server's ports directly" : `Open on the server: ${ports.map(portLabel).join(", ")}`}
      style={plugAt}
      className="absolute -top-2.5 flex h-5 -translate-x-1/2 whitespace-nowrap items-center gap-1 rounded-full border border-amber-500/60 bg-card px-1.5 font-mono text-[11px] text-amber-700 dark:text-amber-400"
    >
      <EthernetPort className="size-3 shrink-0" />
      {plugText(svc)}
    </span>
  );
}

function Card({ selected, className, children }: { selected?: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "group size-full overflow-hidden rounded-xl bg-card p-3 text-card-foreground shadow-xs ring-1 ring-foreground/10 transition-shadow",
        selected && "ring-2 ring-primary",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Edges of cards stacked behind a node, down and right (two at most): a
 * service's replicas, a project's previews. Only those two sides draw: nothing
 * shows through a see-through frame, and they lie outside the node's card.
 * They take clicks (clipped to the edges, so the node keeps its own): a click
 * selects the node, whose panel lists what is stacked.
 */
function Stack({ depth, className, title, children }: { depth: number; className: string; title?: string; children: ReactNode }) {
  const off = Math.min(depth - 1, 2) * 5;
  return (
    <div className="relative size-full">
      {[2, 1]
        .filter((k) => k < depth)
        .map((k) => (
          <div key={k} aria-hidden className={cn("pointer-events-none absolute inset-0 border-r-2 border-b-2", className)} style={{ transform: `translate(${k * 5}px, ${k * 5}px)` }} />
        ))}
      {off > 0 && (
        <div
          title={title}
          className={cn("pointer-events-auto absolute inset-0 cursor-pointer hover:bg-primary/15", className)}
          style={{
            transform: `translate(${off}px, ${off}px)`,
            clipPath: `polygon(calc(100% - ${off}px) 0, 100% 0, 100% 100%, 0 100%, 0 calc(100% - ${off}px), calc(100% - ${off}px) calc(100% - ${off}px))`,
          }}
        />
      )}
      {children}
    </div>
  );
}

const dotColor = (state: string) => stateColors[state] ?? "bg-muted-foreground/50";

/** How long a deploy has been running. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // Never below 0: the server's clock may be ahead.
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>;
}

/** Without decimals up to a gigabyte, where they start to matter. */
function roundMemory(bytes: number) {
  const mb = Math.round(bytes / 2 ** 20);
  return mb < 1024 ? `${Math.max(mb, 1)} MB` : formatBytes(bytes);
}

function ServiceNode({ data: { svc, project, shared, apps }, selected }: Props<ServiceData>) {
  const isDb = isDatabase(svc.kind);
  const problem = serviceIssue(svc);
  const state = serviceState(svc);
  const live = svc.containers.filter((c) => !c.retired);
  const running = live.filter((c) => c.state === "running").length;
  const used = useUsage().data?.[svc.id];
  return (
    <Stack depth={svc.replicas} className="rounded-xl border-foreground/15" title={`${svc.replicas} replicas: click for the list`}>
      <Card selected={selected} className={cn("@container flex flex-col gap-2", problem && issueRing[problem.tone])}>
        <Handle type="target" position={Position.Top} className={handle} />
        <div className="flex items-center gap-2.5">
          <ServiceIconTile service={svc} className="size-9" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{shared ? serviceLabel({ name: svc.name, projectName: project.name }) : svc.name}</p>
            <p title={svc.image} className="truncate text-xs text-muted-foreground">
              {svc.image}
            </p>
          </div>
          {svc.replicas > 1 && <span title={`${svc.replicas} replicas`} className="shrink-0 self-start text-xs text-muted-foreground">×{svc.replicas}</span>}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className={cn("size-1.5 shrink-0 rounded-full", dotColor(state))} />
          <span className="truncate first-letter:uppercase">
            {state}
            {running > 0 && running < live.length && ` (${running}/${live.length})`}
          </span>
          {svc.maintenance && (
            <span title="Maintenance mode: visitors get the maintenance page" className="flex shrink-0 items-center gap-1 text-amber-600 dark:text-amber-400">
              <Construction className="size-3" />
              Maintenance
            </span>
          )}
          {state === "deploying" && <Elapsed since={svc.deploy!.startedAt} />}
          {used && state !== "deploying" && !svc.stopped && !svc.sleeping && !svc.maintenance && (
            <span
              title={`CPU ${formatCpu(used.cpu)} of one core, memory ${formatBytes(used.memoryBytes)}`}
              className="ml-auto flex shrink-0 items-center gap-2.5 text-muted-foreground tabular-nums *:flex *:items-center *:gap-1 [&_svg]:size-3"
            >
              {/* An idle app's fractions say nothing at a glance. */}
              {used.cpu >= 1 && (
                // No room for it on a phone's narrow card.
                <span className="@max-[12rem]:hidden!">
                  <Cpu />
                  {Math.round(used.cpu)}%
                </span>
              )}
              <span>
                <MemoryStick />
                {roundMemory(used.memoryBytes)}
              </span>
            </span>
          )}
        </div>
        <CardFooter className="-mx-3 mt-auto -mb-3 h-8 shrink-0 gap-1.5 p-3 py-0 text-xs text-muted-foreground">
          {problem ? (
            <span title={problem.text} className={cn("flex min-w-0 items-center gap-1.5", issueText[problem.tone])}>
              <TriangleAlert className="size-3 shrink-0" />
              <span className="truncate">{problem.short}</span>
            </span>
          ) : (
            <>
              {isDb ? <HardDrive className="size-3 shrink-0" /> : <ReachIcon service={svc} className="size-3 shrink-0" />}
              <span title={!isDb && svc.port ? `Listens on port ${svc.port}` : undefined} className="truncate">{isDb ? `Port ${databasePorts[svc.kind as keyof typeof databasePorts]}` : reachOf(svc).label}</span>
            </>
          )}
          {svc.signIn && <SignInTag title={`Signs in with ${serviceLabel(svc.signIn)}`}>{serviceLabel(svc.signIn)}</SignInTag>}
          {shared && <SignInTag title="Sign-in provider, for every project">{apps === 1 ? "1 app" : `${apps} apps`}</SignInTag>}
        </CardFooter>
        <Handle type="source" position={Position.Bottom} className={handle} />
        <Handle id="app" type="source" position={Position.Bottom} isConnectable={false} className={hidden} />
        <Handle id="app" type="target" position={Position.Bottom} isConnectable={false} className={hidden} />
        {!isDb && <Handle id="port" type="target" position={Position.Top} style={plugAt} isConnectable={false} className={hidden} />}
        {/* Sign-in lines leave by the top, away from the databases' below. */}
        {!isDb && !svc.provider && <Handle id="signin" type="source" position={Position.Top} style={{ left: "15%" }} className={cn(handle, "!bg-pink-500")} />}
        {svc.provider && (
          <>
            <Handle id="signin" type="target" position={Position.Bottom} className={cn(handle, "!bg-pink-500")} />
            <Handle id="side" type="target" position={Position.Right} style={sideHandle} className={handle} />
          </>
        )}
      </Card>
      {isDirect(svc) && <PortPlug svc={svc} />}
    </Stack>
  );
}

/** Same height on Traefik and on a provider beside it: a straight line. */
const sideHandle = { top: 30 };

function SignInTag({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span title={title} className="ml-auto flex max-w-28 shrink-0 items-center gap-1 rounded-full bg-pink-500/10 px-1.5 py-0.5 font-sans text-pink-600 dark:text-pink-400">
      <Fingerprint className="size-3 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

function ProjectFrame({ data: { project, net, previews }, selected }: Props<ProjectData>) {
  const problems = projectProblems(project);
  const { can } = useAccess();
  return (
    <Stack depth={previews.length && previews.length + 1} className="rounded-2xl border-foreground/20" title={`${previews.length} previews: click for the list`}>
      <div className={cn("size-full rounded-2xl border bg-muted/20", selected && "border-primary/60", problems > 0 && "border-destructive/40")}>
        <header className="frame-handle flex cursor-grab items-center gap-2 px-4 pt-3">
          {project.parentId && <GitPullRequest aria-label="Preview" className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="shrink-0 text-sm font-medium">{project.name}</span>
          {net?.subnet && <span className="truncate font-mono text-[11px] text-muted-foreground">{net.subnet}</span>}
          {net?.missing && <span className="text-[11px] text-destructive">network missing</span>}
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {previews.length > 0 && (
              // No handler: the click reaches the frame, whose panel lists them.
              <Button variant="ghost" size="sm" title="List the previews" className="nodrag h-6 px-1.5 text-[11px] text-muted-foreground">
                <GitPullRequest data-icon="inline-start" />
                {previews.length} preview{previews.length === 1 ? "" : "s"}
              </Button>
            )}
            {problems > 0 && (
              <span className="flex items-center gap-1 text-xs text-destructive">
                <TriangleAlert className="size-3" />
                {problems}
              </span>
            )}
            {project.gitPath ? (
              // Its services come from the compose file: none to add here.
              <span title={`Follows ${project.gitPath} in git: add and change services in that file.`} className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <GitFork className="size-3" />
                {project.gitPath}
              </span>
            ) : (
              can(project.id, "settings") && (
                <NewServiceDialog
                  projectId={project.id}
                  stay
                  trigger={
                    <Button variant="ghost" size="icon-sm" title="Add a service" aria-label={`Add a service to ${project.name}`} className="nodrag size-6">
                      <Plus />
                    </Button>
                  }
                />
              )
            )}
          </span>
        </header>
        {project.services.length === 0 && <p className="px-4 pt-2 text-xs text-muted-foreground">No services.</p>}
      </div>
    </Stack>
  );
}

function ServerFrame({ data: { server }, selected }: Props<ServerData>) {
  return (
    <div className={cn("size-full rounded-3xl border bg-muted/10", selected && "border-primary/60")}>
      <header className="frame-handle flex cursor-grab items-center gap-2 px-6 pt-4 text-sm font-medium">
        <Server className="size-4 text-muted-foreground" />
        {server.name}
        {server.error && <span className="truncate text-xs font-normal text-destructive">{server.error}</span>}
      </header>
    </div>
  );
}

const infraLabels: Record<InfraData["kind"], { icon: ReactNode; title: string }> = {
  internet: { icon: <Globe className="size-4 text-sky-500" />, title: "Internet" },
  tunnel: { icon: <CloudflareIcon className="size-4 text-orange-500" />, title: "Cloudflare tunnel" },
  traefik: { icon: <ShieldCheck className="size-4 text-sky-500" />, title: "Traefik" },
  manager: { icon: <LogoMark className="size-4" />, title: "kipitiny" },
};

function InfraNode({ data: { kind, server: s, routed }, selected }: Props<InfraData>) {
  const { icon, title } = infraLabels[kind];
  const container = kind === "traefik" ? s.proxy : kind === "tunnel" ? s.cloudflared : kind === "manager" ? s.manager?.container : undefined;
  const direct = s.projects.some((p) => p.services.some(isDirect));
  const missing = (kind === "traefik" && !s.proxy) || (kind === "tunnel" && !s.cloudflared);
  return (
    <Card selected={selected} className="flex items-center gap-2.5">
      {kind !== "internet" && <Handle type="target" position={Position.Top} className={handle} />}
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className={cn("truncate text-xs text-muted-foreground", missing && "text-destructive")}>
          {missing
            ? "Container not found"
            : kind === "traefik"
              ? `Ports ${s.entrypoints.map((ep) => ep.hostPort ?? ep.port).join(", ")}`
              : kind === "manager"
                ? s.manager?.domain || "No domain routed"
                : kind === "tunnel"
                  ? direct ? "Domains only" : "No public ports"
                  : [routed && (s.tunnel ? "Through Cloudflare" : "Ports 80 and 443"), direct && "direct ports"].filter(Boolean).join(" + ")}
        </p>
      </div>
      {container && <span className={cn("size-1.5 shrink-0 rounded-full", dotColor(container.health || container.state))} />}
      <Handle type="source" position={Position.Bottom} className={handle} />
      {kind === "traefik" && <Handle id="side" type="source" position={Position.Left} style={sideHandle} isConnectable={false} className={hidden} />}
      {kind === "internet" && <Handle id="direct" type="source" position={Position.Right} isConnectable={false} className={hidden} />}
    </Card>
  );
}

function NetworkNode({ data: { net, members }, selected }: Props<NetworkData>) {
  return (
    <Card selected={selected} className={cn("flex items-center gap-2 rounded-full px-4 py-2 ring-2 ring-violet-500/40", selected && "ring-violet-500")}>
      <Handle type="target" position={Position.Top} className={handle} />
      <Network className="size-4 shrink-0 text-violet-500" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{net.custom}</p>
        <p className="truncate font-mono text-[11px] text-muted-foreground">
          {net.missing ? <span className="text-destructive">missing&emsp;</span> : net.subnet && `${net.subnet}\u2003`}
          {members} service{members === 1 ? "" : "s"}
        </p>
      </div>
    </Card>
  );
}

export const nodeTypes = { service: ServiceNode, project: ProjectFrame, server: ServerFrame, infra: InfraNode, network: NetworkNode };
