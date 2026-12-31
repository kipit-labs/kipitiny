import { useQuery } from "@tanstack/react-query";
import { ExternalLink, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { stateColors } from "@/components/common";
import { projectProblems, Replicas } from "@/features/map/topology";
import { Button } from "@kipit-labs/kipitidy/button";
import { cn } from "@/lib/utils";
import { api, type ServerTopology, type TopoProject } from "@/api";
import { portLabel, publicPorts } from "@/features/services/reach";
import { isDirect, type MapNode } from "./build";
import { Mono } from "@kipit-labs/kipitidy/mono";

/** Details of the selected node, over the canvas's right edge; a service has its sheet instead. */
export function NodePanel({ node, servers, onClose }: { node: MapNode; servers: ServerTopology[]; onClose: () => void }) {
  const d = node.data;
  if (d.kind === "service") return null;
  const server = servers.find((s) => s.id === ("serverId" in d ? d.serverId : d.server.id));
  const networks = server?.networks ?? [];
  let title: ReactNode = null;
  let body: ReactNode = null;

  switch (d.kind) {
    case "project":
      title = d.project.name;
      body = (
        <>
          <Field label="Network">
            <Mono>{d.net?.name ?? "—"}</Mono> {d.net?.subnet && <span className="text-muted-foreground">{d.net.subnet}</span>}
          </Field>
          <Field label="Services">{d.project.services.length}</Field>
          {d.previews.length > 0 && (
            <Field label={`Previews (${d.previews.length})`}>
              <PreviewRows projectId={d.project.id} previews={d.previews} />
            </Field>
          )}
          <Button asChild size="sm" variant="outline" className="w-full">
            <Link to={`/projects/${d.project.id}`}>
              Open project
              <ExternalLink data-icon="inline-end" />
            </Link>
          </Button>
        </>
      );
      break;
    case "network": {
      const members = server?.projects.flatMap((p) => p.services.filter((s) => s.networks.includes(d.net.customId!)).map((s) => `${p.name}-${s.name}`)) ?? [];
      title = d.net.custom;
      body = (
        <>
          <Field label="Docker network">
            <Mono>{d.net.name}</Mono> {d.net.subnet && <span className="text-muted-foreground">{d.net.subnet}</span>}
          </Field>
          <Field label="Services">{members.length ? members.map((m) => <Mono key={m}>{m} </Mono>) : "None yet"}</Field>
        </>
      );
      break;
    }
    case "server":
      title = d.server.name;
      body = (
        <>
          {d.server.error && <p className="text-sm text-destructive">{d.server.error}</p>}
          <Field label="Projects">{d.server.projects.length}</Field>
        </>
      );
      break;
    default: {
      const s = d.server;
      const container = d.kind === "traefik" ? s.proxy : d.kind === "tunnel" ? s.cloudflared : d.kind === "manager" ? s.manager?.container : undefined;
      title = { internet: "Internet", tunnel: "Cloudflare tunnel", traefik: "Traefik", manager: "kipitiny" }[d.kind];
      body = (
        <>
          {d.kind === "traefik" && (
            <Field label="Entrypoints">
              {s.entrypoints.map((ep) => (
                <span key={ep.name} className="block font-mono text-xs">
                  {ep.name} :{ep.port} {ep.hostPort ? `← host :${ep.hostPort}` : "(not published)"}
                  {ep.redirectTo && ` → ${ep.redirectTo}`}
                </span>
              ))}
            </Field>
          )}
          {d.kind === "internet" && (
            <>
              <p className="text-muted-foreground">What is open on the server. A firewall may still block it.</p>
              {d.routed && <Field label="Traefik">{s.tunnel ? "Nothing: domains come through the Cloudflare tunnel" : <Mono>{s.entrypoints.map((ep) => `${ep.hostPort}/tcp`).join(", ")}</Mono>}</Field>}
              {s.projects.flatMap((p) =>
                p.services.filter(isDirect).map((svc) => (
                  <Field key={svc.id} label={`${p.name}/${svc.name}`}>
                    {svc.hostNetwork ? "Host network: any port it listens on" : <Mono>{publicPorts(svc).map(portLabel).join(", ")}</Mono>}
                  </Field>
                )),
              )}
            </>
          )}
          {d.kind === "manager" && (
            <Field label="Upstream">
              <Mono>{s.manager?.upstream}</Mono>
            </Field>
          )}
          {container && (
            <Field label="Container">
              <Replicas nodes={[container]} networks={networks} />
            </Field>
          )}
        </>
      );
    }
  }

  return (
    <aside aria-label="Details" className="absolute top-3 right-3 bottom-3 z-10 flex w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border bg-card shadow-lg">
      <header className="flex items-center gap-2 border-b px-4 py-3 text-sm font-medium">
        <div className="min-w-0 flex-1 truncate">{title}</div>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">{body}</div>
    </aside>
  );
}

/** A project's previews, with their state and branch; each opens its map. */
function PreviewRows({ projectId, previews }: { projectId: string; previews: TopoProject[] }) {
  // Same query as the Previews tab: the branch isn't in the topology.
  const views = useQuery({ queryKey: ["previews", projectId], queryFn: () => api.previews(projectId) });
  const branch = new Map(views.data?.map((v) => [v.id, v.preview?.branch]));
  return (
    <ul className="-mx-2 space-y-0.5 break-normal">
      {previews.map((pv) => {
        const live = pv.services.some((svc) => svc.containers.some((c) => !c.retired));
        const state = projectProblems(pv) > 0 ? "failed" : live ? "running" : "";
        return (
          <li key={pv.id}>
            <Link to={`/projects/${pv.id}?tab=map`} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted">
              <span title={state || "not deployed"} className={cn("size-2 shrink-0 rounded-full", stateColors[state] ?? "bg-muted-foreground/50")} />
              <span className="min-w-0 flex-1 truncate">{pv.name}</span>
              {branch.get(pv.id) && <span className="max-w-28 shrink-0 truncate font-mono text-[11px] text-muted-foreground">{branch.get(pv.id)}</span>}
              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="break-all">{children}</div>
    </div>
  );
}
