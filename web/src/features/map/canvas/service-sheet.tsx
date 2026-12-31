import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { SaveBarHost } from "@kipit-labs/kipitidy/save-bar";
import { Section } from "@kipit-labs/kipitidy/section";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { UnsavedGuard } from "@/features/layout/unsaved-guard";
import { Replicas } from "@/features/map/topology";
import { Service } from "@/features/services/Service";
import { portLabel, publicPorts } from "@/features/services/reach";
import { providerPath, serviceLabel } from "@/features/sign-in/link";
import type { ServerTopology, TopoService } from "@/api";
import type { ServiceData } from "./build";

/** A service's page beside the map (over the whole screen on a phone), with what only the map knows of it. onClose's argument is the navigation's state. */
export function ServiceSheet({ data, servers, onClose }: { data: ServiceData; servers: ServerTopology[]; onClose: (state?: unknown) => void }) {
  const aside = useRef<HTMLElement>(null);
  useEffect(() => aside.current?.focus({ preventScroll: true }), []);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const at = e.target as HTMLElement;
    // Its dialogs and menus, fields, editors and terminals have their own use of Escape.
    if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(at) || at.closest("input, textarea, [contenteditable=true], .xterm")) return;
    onClose();
  };
  return (
    <aside
      ref={aside}
      tabIndex={-1}
      aria-label={serviceLabel({ name: data.svc.name, projectName: data.project.name })}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 right-0 z-10 flex w-[62%] max-w-4xl flex-col overflow-y-auto border-l bg-background shadow-2xl outline-none duration-200 animate-in fade-in slide-in-from-right-8 max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full max-md:max-w-none max-md:border-0"
    >
      {/* Its own save bar, over the sheet and not the page. */}
      <SaveBarHost>
        <Service sheet={{ id: data.svc.id, onClose, connections: <Connections data={data} servers={servers} /> }} />
        <UnsavedGuard />
      </SaveBarHost>
    </aside>
  );
}

/** What the service is tied to, and its containers' addresses. */
function Connections({ data: { svc, project, serverId }, servers }: { data: ServiceData; servers: ServerTopology[] }) {
  const networks = servers.find((s) => s.id === serverId)?.networks ?? [];
  const joined = networks.filter((n) => n.customId && svc.networks.includes(n.customId));
  const signingIn = servers.flatMap((s) => s.projects).flatMap((p) => p.services.filter((a) => a.signIn?.id === svc.id).map((a) => ({ id: a.id, name: a.name, projectName: p.name })));
  const byId = new Map(project.services.map((s) => [s.id, s]));
  const uses = svc.links.flatMap((l) => (byId.has(l.to) ? [{ svc: byId.get(l.to)!, keys: l.keys }] : []));
  const usedBy = project.services.flatMap((s) => s.links.filter((l) => l.to === svc.id).map((l) => ({ svc: s, keys: l.keys })));
  const ports = svc.publishedPorts ?? [];
  if (![uses, usedBy, joined, signingIn, ports, svc.containers].some((l) => l.length) && !svc.signIn && !svc.hostNetwork) return null;
  return (
    <Section title="Connections">
      <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        {uses.length > 0 && <Fact label="Uses">{uses.map(tied)}</Fact>}
        {usedBy.length > 0 && <Fact label="Used by">{usedBy.map(tied)}</Fact>}
        {svc.signIn && (
          <Fact label="Signs in with">
            <Link to={providerPath(svc.signIn)} className="underline underline-offset-2">
              {serviceLabel(svc.signIn)}
            </Link>
          </Fact>
        )}
        {signingIn.length > 0 && (
          <Fact label="Apps signing in here">
            {signingIn.map((a) => (
              <Link key={a.id} to={`/services/${a.id}`} className="block py-0.5 underline underline-offset-2">
                {serviceLabel(a)}
              </Link>
            ))}
          </Fact>
        )}
        {joined.length > 0 && (
          <Fact label="Networks">
            <p>{joined.map((n) => n.custom).join(", ")}</p>
            <p className="text-xs text-muted-foreground">
              Reached there as <Mono>{`${project.name}-${svc.name}`}</Mono>
            </p>
          </Fact>
        )}
        {ports.length > 0 && (
          <Fact label="Published ports">
            {ports.map((p) => (
              <p key={portLabel(p)} className="flex items-center gap-2">
                <Mono>{portLabel(p)}</Mono>
                {!publicPorts(svc).includes(p) && <span className="text-xs text-muted-foreground">private address</span>}
              </p>
            ))}
          </Fact>
        )}
        {svc.hostNetwork && <Fact label="Host network">Listens on the server's ports directly.</Fact>}
        {svc.containers.length > 0 && (
          <Fact label="Container addresses">
            <Replicas nodes={svc.containers} networks={networks} />
          </Fact>
        )}
      </dl>
    </Section>
  );
}

const tied = ({ svc, keys }: { svc: TopoService; keys: string[] }) => (
  <p key={svc.id}>
    {svc.name} <span className="font-mono text-xs text-muted-foreground">{keys.join(", ")}</span>
  </p>
);

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
