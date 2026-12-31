import { useQuery } from "@tanstack/react-query";
import { PowerOff, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api, type TopoService } from "@/api";
import { ServiceIconTile } from "@/components/service-icon";
import { dependents } from "@/features/map/topology";
import { serviceLabel } from "@/features/sign-in/link";
import { cn } from "@/lib/utils";

type Stopped = Pick<TopoService, "id" | "name" | "kind" | "image" | "icon">;

/** In a dialog that stops services: which ones, and those left running that need them. */
export function StopImpact({ services }: { services: Stopped[] }) {
  const topology = useQuery({ queryKey: ["topology"], queryFn: () => api.topology() });
  const all = topology.data?.servers ?? [];
  const ids = services.map((s) => s.id);
  const it = ids.length === 1 ? "it" : "them";
  const { using, signingIn } = dependents(all, ids);
  // One may do both.
  const hit = [...new Set([...using, ...signingIn])];
  const projects = new Map(all.flatMap((sv) => sv.projects).flatMap((p) => p.services.map((svc) => [svc.id, p.name])));
  const label = (s: Stopped) => serviceLabel({ name: s.name, projectName: projects.get(s.id) ?? "" });
  return (
    <div className="space-y-3 text-sm">
      <Block tone="border-destructive/40" head="bg-destructive/10 text-destructive" icon={PowerOff} title="Goes offline">
        {services.map((s) => (
          <Row key={s.id} service={s} name={label(s)} detail={s.image} />
        ))}
      </Block>
      {topology.isPending && <p className="text-muted-foreground">Checking what uses {it}…</p>}
      {hit.length > 0 && (
        <Block
          role="alert"
          tone="border-amber-500/40"
          head="bg-amber-500/10 text-amber-700 dark:text-amber-400"
          icon={TriangleAlert}
          title={`${hit.length === 1 ? "1 running service needs" : `${hit.length} running services need`} ${it}`}
        >
          {hit.map((d) => {
            const keys = d.svc.links.filter((l) => ids.includes(l.to)).flatMap((l) => l.keys);
            return (
              <Row
                key={d.svc.id}
                service={d.svc}
                name={label(d.svc)}
                detail={
                  <>
                    {keys.length > 0 && <span className="font-mono">{keys.join(", ")}</span>}
                    {signingIn.includes(d) && <span className="block">People sign in with {it}</span>}
                  </>
                }
              />
            );
          })}
        </Block>
      )}
    </div>
  );
}

function Block({ role, tone, head, icon: Icon, title, children }: { role?: string; tone: string; head: string; icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section role={role} className={cn("overflow-hidden rounded-xl border", tone)}>
      <h3 className={cn("flex items-center gap-2 px-3 py-2 font-medium", head)}>
        <Icon className="size-4 shrink-0" />
        {title}
      </h3>
      <ul className="max-h-48 divide-y overflow-y-auto">{children}</ul>
    </section>
  );
}

function Row({ service, name, detail }: { service: Stopped; name: string; detail: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <ServiceIconTile service={service} className="size-9" />
      <div className="min-w-0">
        <p className="truncate font-medium">{name}</p>
        <div className="text-xs break-words text-muted-foreground">{detail}</div>
      </div>
    </li>
  );
}
