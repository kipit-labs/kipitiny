import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Fingerprint, Link2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api, type AppTemplate, type SignInProvider } from "@/api";
import { ErrorText } from "@/components/common";
import { ServiceIconTile } from "@/components/service-icon";
import { TemplateDialog } from "@/features/projects/template-dialog";
import { SettingsPage } from "@/features/settings/page";
import { useAccess } from "@/lib/access";
import { Button } from "@kipit-labs/kipitidy/button";
import { Card } from "@kipit-labs/kipitidy/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@kipit-labs/kipitidy/dialog";
import { EmptyState } from "@kipit-labs/kipitidy/empty-state";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { linkRefusal, oidcOf, serviceLabel } from "./link";
import { LinkForm, useSignInOptions } from "./link-form";
import { SignInApps } from "./sign-in-card";

/** The providers apps of every project can sign in with, each with its apps. */
export function SignInProviders() {
  const { providers, templates, loading, error } = useSignInOptions();
  const { has } = useAccess();
  const kipitid = templates.find((t) => t.id === "kipitid");
  return (
    <SettingsPage>
      <ErrorText error={error} />
      {loading ? (
        <Loading />
      ) : !providers.length && !error ? (
        <EmptyState
          icon={Fingerprint}
          title="No sign-in provider"
          description="Install kipitid once, and the apps of every project can share its accounts: one account per person, managed in one place."
          action={kipitid && has("create-projects") && <TemplateDialog template={kipitid} />}
        />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {providers.map((p) => (
            <ProviderCard key={p.id} provider={p} templates={templates} />
          ))}
        </div>
      )}
    </SettingsPage>
  );
}

function ProviderCard({ provider: p, templates }: { provider: SignInProvider; templates: AppTemplate[] }) {
  const name = serviceLabel(p);
  const runsHere = useAccess().can(p.projectId, "view");
  return (
    <Card role="group" aria-label={name} className="gap-4 px-4">
      <div className="flex items-start gap-3">
        <ServiceIconTile service={{ icon: p.kind }} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{runsHere ? <Link to={`/services/${p.id}`} className="underline-offset-4 hover:underline">{name}</Link> : name}</p>
          <p className="truncate text-xs text-muted-foreground">{p.issuer.replace(/^https?:\/\//, "")}</p>
        </div>
      </div>
      <SignInApps apps={p.apps} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href={p.issuer} target="_blank" rel="noreferrer">
            <ExternalLink data-icon="inline-start" />
            Open
          </a>
        </Button>
        <LinkDialog provider={p} templates={templates} />
      </div>
    </Card>
  );
}

/** Links an app of any project to a provider. */
function LinkDialog({ provider, templates }: { provider: SignInProvider; templates: AppTemplate[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Link2 data-icon="inline-start" />
          Link an app
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link an app to {serviceLabel(provider)}</DialogTitle>
          <DialogDescription>Makes the app&apos;s client at the provider, fills its settings and redeploys it.</DialogDescription>
        </DialogHeader>
        {open && <PickApp provider={provider} templates={templates} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PickApp({ provider, templates, onDone }: { provider: SignInProvider; templates: AppTemplate[]; onDone: () => void }) {
  const { can } = useAccess();
  const topology = useQuery({ queryKey: ["topology"], queryFn: () => api.topology() });
  const [picked, setPicked] = useState("");
  if (topology.isPending) return <Loading />;
  if (topology.error) return <ErrorText error={topology.error} />;
  const apps = topology.data.servers.flatMap((s) =>
    s.projects
      .filter((p) => !p.parentId && can(p.id, "env"))
      .flatMap((p) => p.services.filter((svc) => !linkRefusal(svc, p)).map((svc) => ({ svc, known: oidcOf(svc, templates), name: serviceLabel({ name: svc.name, projectName: p.name }) }))),
  );
  apps.sort((a, b) => Number(!!b.known) - Number(!!a.known)); // the apps made to sign in with a provider first
  const app = apps.find((a) => a.svc.id === picked) ?? apps[0];
  if (!app)
    return (
      <p className="text-sm text-muted-foreground">
        No app to link: an app needs a domain, the provider sends people back to it.
      </p>
    );
  return (
    <div className="space-y-4">
      <FloatingSelect label="App" value={app.svc.id} onValueChange={setPicked} options={apps.map((a) => ({ value: a.svc.id, label: `${a.name} (${a.svc.domain})` }))} />
      <LinkForm key={app.svc.id} app={{ id: app.svc.id, name: app.name, domain: app.svc.domain }} known={app.known} providers={[provider]} onDone={onDone} />
    </div>
  );
}
