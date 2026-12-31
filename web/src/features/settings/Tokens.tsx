import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, KeySquare, Pencil, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Trash2, TriangleAlert } from "lucide-react";
import { useState, type FormEvent } from "react";
import { AccessEditor } from "@/features/settings/access-editor";
import { ErrorText, Tag } from "@/components/common";
import { ChoiceTile } from "@kipit-labs/kipitidy/choice-tile";
import { CopyField } from "@kipit-labs/kipitidy/copy-button";
import { EmptyState } from "@kipit-labs/kipitidy/empty-state";
import { Section } from "@kipit-labs/kipitidy/section";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Button } from "@kipit-labs/kipitidy/button";
import { Card } from "@kipit-labs/kipitidy/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@kipit-labs/kipitidy/dialog";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { Stepper } from "@kipit-labs/kipitidy/stepper";
import { useAccess } from "@/lib/access";
import { timeAgo } from "@/lib/format";
import { api, type ApiToken, type UserAccess } from "@/api";
import { AgentSteps, agentOf, agents, type Agent } from "./agents";
import { SettingsPage } from "./page";

/** A token's access in the editor's terms: "admin" is everything its owner may do, "member" restricted. */
const tokenRoles = {
  admin: { title: "Same as you", description: "Everything you may do, following your access as it changes." },
  member: { title: "Restricted", description: "Only the projects and permissions picked below, never more than yours." },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const connectSteps = [{ title: "Access" }, { title: "Connect" }];

type Editing = { step: "pick" } | { step: "new"; agent?: Agent } | { step: "edit"; token: ApiToken };

export function TokensPage() {
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const { admin } = useAccess();
  // Admins see every user's tokens: name their owner.
  const users = useQuery({ queryKey: ["users"], queryFn: api.users, enabled: admin });
  const owner = (userId?: string) => users.data?.find((u) => u.id === userId)?.username;
  // The dialog lives here, not in the empty state: creating the first token
  // replaces the empty state, and the new token must stay on screen.
  const [editing, setEditing] = useState<Editing | null>(null);
  const remove = useMutation({
    meta: { error: "Couldn't revoke the token" },
    mutationFn: api.deleteToken,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tokens"] }),
  });
  const roll = useMutation({ meta: { error: "Couldn't roll the token" }, mutationFn: api.rollToken });
  const add = (
    <Button size="sm" variant="outline" onClick={() => setEditing({ step: "new" })}>
      <Plus data-icon="inline-start" />
      Create token
    </Button>
  );

  return (
    <SettingsPage>
      <ErrorText error={tokens.error} />
      <Section
        title="AI agents"
        description="Let an agent deploy, read logs or query data here over MCP, with only the access you give it."
        actions={
          <Button size="sm" onClick={() => setEditing({ step: "pick" })}>
            Connect an agent
          </Button>
        }
      >
        <div aria-hidden className="flex flex-wrap gap-2">
          {agents.map(
            (a) =>
              a.id !== "other" && (
                <span key={a.id} className="flex size-10 items-center justify-center rounded-lg bg-muted [&>svg]:size-5">
                  {a.icon}
                </span>
              ),
          )}
        </div>
      </Section>
      {tokens.data?.length === 0 ? (
        <EmptyState
          icon={KeySquare}
          title="No API tokens yet"
          description="Lets CI or a script use the API. Connecting an agent makes one for it."
          action={add}
        />
      ) : (
        <Section plain title="API tokens" description="For CI, scripts and connected agents." actions={!!tokens.data?.length && add}>
          <div role="list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tokens.data?.map((t) => {
              const Icon = t.restricted ? SlidersHorizontal : ShieldCheck;
              const agent = agentOf(t.agent);
              return (
                <Card key={t.id} role="listitem" className="gap-3 px-4">
                  <div className="flex items-start gap-3">
                    <span
                      role={agent && "img"}
                      aria-label={agent?.label}
                      title={agent?.label}
                      className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted [&>svg]:size-5"
                    >
                      {agent?.icon ?? <Icon />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {t.name}
                        {admin && owner(t.userId) && <span className="font-normal text-muted-foreground">&emsp;{owner(t.userId)}</span>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {t.restricted
                          ? `${plural(Object.keys(t.grants ?? {}).length, "project")}, ${plural(t.features?.length ?? 0, "server feature")}`
                          : tokenRoles.admin.description}
                      </p>
                    </div>
                    <Tag>{t.restricted ? tokenRoles.member.title : tokenRoles.admin.title}</Tag>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Created {timeAgo(t.createdAt)}&emsp;{t.lastUsedAt ? `Last used ${timeAgo(t.lastUsedAt)}` : "Never used"}
                  </p>
                  <div className="mt-auto flex justify-end">
                    <Button variant="ghost" size="icon-sm" title="Edit" aria-label="Edit" className="text-muted-foreground" onClick={() => setEditing({ step: "edit", token: t })}>
                      <Pencil />
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button variant="ghost" size="icon-sm" title="Roll" aria-label="Roll" className="text-muted-foreground">
                          <RefreshCw />
                        </Button>
                      }
                      title={`Roll token ${t.name}?`}
                      description="It gets a new secret with the same access. Anything using the old one stops working immediately."
                      confirmLabel="Roll"
                      onConfirm={() => roll.mutate(t.id)}
                    />
                    <ConfirmDialog
                      trigger={
                        <Button variant="ghost" size="icon-sm" title="Revoke" aria-label="Revoke" className="text-muted-foreground hover:text-destructive">
                          <Trash2 />
                        </Button>
                      }
                      title={`Revoke token ${t.name}?`}
                      description="Anything using it stops working immediately."
                      confirmLabel="Revoke"
                      onConfirm={() => remove.mutate(t.id)}
                    />
                  </div>
                </Card>
              );
            })}
          </div>
        </Section>
      )}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          {editing?.step === "pick" && (
            <>
              <DialogHeader>
                <DialogTitle>Connect an agent</DialogTitle>
                <DialogDescription>Which one do you use?</DialogDescription>
              </DialogHeader>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {agents.map((a) => (
                  <ChoiceTile key={a.id} icon={a.icon} title={a.label} description={a.description} onClick={() => setEditing({ step: "new", agent: a })} />
                ))}
              </div>
            </>
          )}
          {/* Remounted on every open, so a previous token never shows again. */}
          {editing?.step === "new" && (
            <TokenForm agent={editing.agent} onBack={editing.agent && (() => setEditing({ step: "pick" }))} onDone={() => setEditing(null)} />
          )}
          {editing?.step === "edit" && <TokenForm token={editing.token} agent={agentOf(editing.token.agent)} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={!!roll.data} onOpenChange={(open) => !open && roll.reset()}>
        <DialogContent className="sm:max-w-2xl">
          {roll.data && <TokenSecret title={`Token ${roll.data.name} rolled`} token={roll.data.token} onDone={roll.reset} />}
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}

/** Creates a token, for agent if any, or edits token's name and access (its secret stays the same). */
function TokenForm({ token, agent, onBack, onDone }: { token?: ApiToken; agent?: Agent; onBack?: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(token?.name ?? (agent && agent.id !== "other" ? agent.id : ""));
  const [access, setAccess] = useState<UserAccess>({
    role: !token || token.restricted ? "member" : "admin",
    features: token?.features ?? [],
    grants: token?.grants ?? {},
  });
  const limit = useAccess();
  // A new token that may reach nothing is useless.
  const empty = !token && access.role === "member" && !access.features.length && !Object.keys(access.grants).length;
  const save = useMutation({
    meta: { error: token ? "Couldn't save the token" : "Couldn't create the token" },
    mutationFn: async () => {
      const input = { name: name.trim(), agent: agent?.id, restricted: access.role === "member", features: access.features, grants: access.grants };
      if (!token) return api.createToken(input);
      await api.updateToken(token.id, input);
      onDone();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tokens"] }),
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  if (save.data) return <TokenSecret title={`Token ${save.data.name} created`} token={save.data.token} agent={agent} onDone={onDone} />;
  return (
    <form onSubmit={onSubmit} className="contents">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 [&>svg]:size-5">
          {agent?.icon}
          {token ? `Edit token ${token.name}` : agent ? connectTitle(agent) : "New API token"}
        </DialogTitle>
        <DialogDescription>
          {token ? "Anything using it keeps the same token." : agent ? "It gets a token of its own: choose what it may do." : "For CI or a script."}
        </DialogDescription>
      </DialogHeader>
      {!token && agent && <Stepper steps={connectSteps} current={0} busy={save.isPending} className="py-2" />}
      <div className="space-y-4">
        <FloatingInput label="Name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="github-ci" />
        <AccessEditor value={access} onChange={setAccess} roles={tokenRoles} limit={limit} />
      </div>
      <DialogFooter className="sm:items-center">
        {onBack && (
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={onBack}>
            <ChevronLeft data-icon="inline-start" />
            Back
          </Button>
        )}
        {empty && <p className="text-xs text-muted-foreground">Pick what it may access.</p>}
        <Button type="submit" loading={save.isPending} disabled={empty}>
          {token ? "Save" : "Create token"}
        </Button>
      </DialogFooter>
    </form>
  );
}

const connectTitle = (agent: Agent) => (agent.id === "other" ? "Connect another agent" : `Connect ${agent.label}`);

/** A new token's secret, shown once: on its own, or in the steps that connect agent. */
function TokenSecret({ title, token, agent, onDone }: { title: string; token: string; agent?: Agent; onDone: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 [&>svg]:size-5">
          {agent?.icon}
          {agent ? connectTitle(agent) : title}
        </DialogTitle>
        <DialogDescription className="flex items-center gap-1.5">
          <TriangleAlert className="size-4 shrink-0 text-amber-500" />
          {agent ? "Finish before closing: the token won't be shown again." : "Copy it now: it won't be shown again."}
        </DialogDescription>
      </DialogHeader>
      {agent ? (
        <>
          <Stepper steps={connectSteps} current={1} className="py-2" />
          <AgentSteps agent={agent} token={token} />
        </>
      ) : (
        <CopyField value={token} />
      )}
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
