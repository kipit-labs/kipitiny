import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, ExternalLink, Fingerprint, KeyRound, Link2, Unlink } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { api, isDatabase, type Service, type SignInAccess, type SignInApp, type SignInView } from "@/api";
import { ErrorText } from "@/components/common";
import { timeAgo } from "@/lib/format";
import { Button } from "@kipit-labs/kipitidy/button";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Meta, MetaItem } from "@kipit-labs/kipitidy/meta";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { Section } from "@kipit-labs/kipitidy/section";
import { Switch } from "@kipit-labs/kipitidy/switch";
import { AccessField } from "./access-field";
import { adminsNote, isOnly, linkNotRunning, oidcOf, providerPath, sameAccess, serviceLabel, withOnly } from "./link";
import { LinkForm, useSignInOptions, useSignInRefresh } from "./link-form";

/** What unlinking does to an app, said before it happens. */
export const unlinkWarning = (app: string, provider: string) =>
  `${app}'s client at ${provider} and its settings are deleted, and people can't sign in with ${provider} any more.`;

const byHandWarning = (app: string, provider: string, client: string) =>
  `${app}'s settings are deleted, and people can't sign in with ${provider} any more. Then delete the client ${client} at ${provider} yourself.`;

type Props = { svc: Service; projectName: string; gitManaged: boolean; canDeploy: boolean; busy: boolean };

/**
 * A service's side of sign-in links, for whoever may read its environment: the provider an app signs in with, or the
 * apps signing in with a provider. Nothing for a service that can do neither. busy: a deploy holds the service.
 */
export function SignInSection({ svc, projectName, gitManaged, canDeploy, busy }: Props) {
  const { providers, templates } = useSignInOptions();
  const link = useQuery({ queryKey: ["sign-in", svc.id], queryFn: () => api.signIn(svc.id) });
  // Most apps have no use for the form when no template says they sign in with a provider: it opens on demand.
  const [opened, setOpened] = useState(false);
  const provider = providers.find((p) => p.id === svc.id);
  if (provider)
    return (
      <Section
        title="Apps signing in here"
        description={
          <>
            Link apps of any project in{" "}
            <Link to="/sign-in-providers" className="font-medium text-foreground underline underline-offset-2">
              Sign-in providers
            </Link>
            .
          </>
        }
      >
        <SignInApps apps={provider.apps} />
      </Section>
    );
  if (link.data) return <Linked canRestrict={providers.some((p) => p.id === link.data!.providerId)} svc={svc} projectName={projectName} link={link.data} gitManaged={gitManaged} canDeploy={canDeploy} busy={busy} />;
  const oidc = oidcOf(svc, templates);
  // A git project's environment is its compose file's: there is nothing to link here.
  if (link.data === undefined || !providers.length || gitManaged || isDatabase(svc.kind)) return null;
  const app = { id: svc.id, name: serviceLabel({ name: svc.name, projectName }), domain: svc.domain, env: svc.env };
  return (
    <Section title="Sign-in" description="Let people sign in with an account they have at a sign-in provider. The app's settings are filled for you.">
      {!svc.domain ? (
        <p className="text-sm text-muted-foreground">Give the app a domain first: the provider sends people back to it.</p>
      ) : oidc || opened ? (
        <LinkForm disabled={busy} app={app} known={oidc} providers={providers} />
      ) : (
        <Button variant="outline" size="sm" onClick={() => setOpened(true)}>
          <Link2 data-icon="inline-start" />
          Link to a provider
        </Button>
      )}
    </Section>
  );
}

function Linked({ svc, projectName, link, gitManaged, canDeploy, busy, canRestrict }: Props & { link: SignInView; canRestrict: boolean }) {
  const refresh = useSignInRefresh(svc.id);
  const provider = serviceLabel(link.provider);
  const name = serviceLabel({ name: svc.name, projectName });
  const onlyId = useId();
  // The page polls it.
  const deployments = useQuery({ queryKey: ["deployments", svc.id], queryFn: () => api.deployments(svc.id) });
  // Refused by the server unless forced: typing the app's name is what forces it.
  const kipit = link.profile === "kipit";
  const byHand = link.provider.kind === "oidc";
  const unlink = useMutation({
    mutationFn: (force: boolean) => api.unlinkSignIn(svc.id, force),
    onSuccess: () => toast.success(`${name} no longer signs in with ${provider}`),
    onSettled: refresh,
  });
  const setOnly = useMutation({
    meta: { error: "Couldn't change how people sign in" },
    mutationFn: async (on: boolean) => {
      // Read again: the page's copy may be older than the last save.
      const { env, secrets } = await api.service(svc.id);
      await api.updateService(svc.id, { env: withOnly(env, link.onlyEnv!, on), secrets });
      const running = !!svc.currentDeploymentId && !svc.stopped;
      if (running && canDeploy) await api.deploy(svc.id);
      return running && !canDeploy;
    },
    onSuccess: (pending, on) =>
      toast.success(on ? `${provider} is the only way in` : `${name}'s own sign-in is back on`, pending ? { description: "Deploy to apply." } : undefined),
    onSettled: refresh,
  });
  return (
    <Section
      title="Sign-in"
      description={
        <>
          People sign in with{" "}
          <Link to={providerPath(link.provider)} className="font-medium text-foreground underline underline-offset-2">
            {provider}
          </Link>
          .{kipit && ` ${adminsNote(provider)}`}
        </>
      }
      actions={
        <>
          <Button variant="outline" size="sm" asChild>
            <a href={link.provider.issuer} target="_blank" rel="noreferrer">
              <ExternalLink data-icon="inline-start" />
              Open {provider}
            </a>
          </Button>
          {!gitManaged && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" loading={unlink.isPending} disabled={busy}>
                  <Unlink data-icon="inline-start" />
                  Unlink
                </Button>
              }
              title={`Unlink ${name} from ${provider}?`}
              description={kipit ? `${name} holds ${provider}'s people and won't start without it: it will be down until you link it again. ${unlinkWarning(name, provider)}` : byHand ? byHandWarning(name, provider, link.clientId) : unlinkWarning(name, provider)}
              confirmLabel={kipit ? "Unlink anyway" : "Unlink"}
              typeToConfirm={kipit ? name : undefined}
              onConfirm={() => unlink.mutate(kipit)}
            />
          )}
        </>
      }
    >
      <div className="space-y-4">
        {linkNotRunning(link, deployments.data ?? []) && (
          <p role="alert" className="text-sm text-amber-600 dark:text-amber-400">
            The deploy after linking failed: no one can sign in with {provider} until one succeeds.{" "}
            <Link to="?tab=deployments" className="underline underline-offset-2">
              See the deployment
            </Link>
          </p>
        )}
        <Meta>
          <MetaItem icon={KeyRound}>
            Client <Mono>{link.clientId}</Mono>
          </MetaItem>
          <MetaItem icon={Clock}>
            linked {timeAgo(link.createdAt)}
            {link.createdBy && ` by ${link.createdBy}`}
          </MetaItem>
        </Meta>
        {!byHand && <Access serviceId={svc.id} name={name} link={link} canChange={canRestrict} ownAccounts={!link.onlyEnv || !isOnly(svc.env, link.onlyEnv)} />}
        {link.onlyEnv && !gitManaged && (
          <div className="flex items-start justify-between gap-4">
            <div>
              <p id={onlyId} className="text-sm font-medium">
                Only sign in with {provider}
              </p>
              <p className="text-sm text-muted-foreground">
                Turns the app&apos;s own passwords and sign-up off. Accounts that exist only in the app are locked out. Changing it redeploys the app.
              </p>
            </div>
            <Switch
              aria-labelledby={onlyId}
              checked={setOnly.isPending ? setOnly.variables : isOnly(svc.env, link.onlyEnv)}
              disabled={busy || setOnly.isPending}
              onCheckedChange={(on) => setOnly.mutate(on)}
            />
          </div>
        )}
        {unlink.error && (
          <div className="space-y-2">
            <ErrorText error={unlink.error} />
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={busy || unlink.isPending}>
                  Unlink anyway
                </Button>
              }
              title={`Unlink ${name} without ${provider}?`}
              description={`For a provider that is gone or no longer answers. If it comes back, delete the client ${link.clientId} there yourself.`}
              confirmLabel="Unlink anyway"
              onConfirm={() => unlink.mutate(true)}
            />
          </div>
        )}
      </div>
    </Section>
  );
}

/** Who may sign in to a linked app, as its provider says: its admins may have changed it there. */
function Access({ serviceId, name, link, canChange, ownAccounts }: { serviceId: string; name: string; link: SignInView; canChange: boolean; ownAccounts: boolean }) {
  const qc = useQueryClient();
  const provider = serviceLabel(link.provider);
  const queryKey = ["sign-in-access", serviceId, link.clientId];
  const saved = useQuery({ queryKey, queryFn: () => api.signInAccess(serviceId) });
  const [draft, setDraft] = useState<SignInAccess | null>(null);
  const save = useMutation({
    meta: { error: "Couldn't change who can sign in" },
    mutationFn: (access: SignInAccess) => api.setSignInAccess(serviceId, access),
    onSuccess: (_, access) => {
      qc.setQueryData(queryKey, access);
      setDraft(null);
      const who = !access.restricted ? `Everyone in ${provider}` : access.allowedGroups.length ? "Only the groups you picked" : `Only ${provider}'s admins`;
      toast.success(`${who} can sign in to ${name}`);
    },
  });
  if (!saved.data) return <ErrorText error={saved.error} />;
  if (!canChange)
    return (
      <p className="text-sm text-muted-foreground">
        {saved.data.restricted ? `Only some groups can sign in: ${saved.data.allowedGroups.join(", ") || "admins"}.` : `Everyone in ${provider} can sign in.`}
      </p>
    );
  return (
    <div className="space-y-3">
      <AccessField provider={link.provider} value={draft ?? saved.data} onValueChange={setDraft} ownAccounts={ownAccounts} disabled={save.isPending} />
      {draft && !sameAccess(draft, saved.data) && (
        <div className="flex gap-2">
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate(draft)}>
            Save who can sign in
          </Button>
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

/** The apps signing in with a provider. */
export function SignInApps({ apps = [] }: { apps?: SignInApp[] }) {
  if (!apps.length) return <p className="text-sm text-muted-foreground">No app signs in with it yet.</p>;
  return (
    <ul className="-my-2 divide-y">
      {apps.map((a) => (
        <li key={a.serviceId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
          <Link to={`/services/${a.serviceId}`} className="flex items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">
            <Fingerprint className="size-4 text-muted-foreground" />
            {serviceLabel(a)}
          </Link>
          <Meta>
            <MetaItem icon={KeyRound}>
              <Mono>{a.clientId}</Mono>
            </MetaItem>
            <MetaItem icon={Clock}>{timeAgo(a.createdAt)}</MetaItem>
          </Meta>
        </li>
      ))}
    </ul>
  );
}
