import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { StatusLine, SwitchTitle } from "@/components/card-parts";
import { Help } from "@/components/help";
import { Empty, ErrorText } from "@/components/common";
import { Button } from "@kipit-labs/kipitidy/button";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { FloatingTextarea } from "@kipit-labs/kipitidy/floating-textarea";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";
import { Section } from "@kipit-labs/kipitidy/section";
import { DomainField } from "@/features/services/domain-field";
import { formatDateTime } from "@/lib/format";
import { SettingsPage } from "./page";
import { statusPageApi, type StatusIncident, type StatusPageSettings, type StatusPageView } from "./status-page";

const settingsOf = ({ enabled, domain, title, items }: StatusPageView): StatusPageSettings => ({ enabled, domain, title, items });

export function StatusPage() {
  const qc = useQueryClient();
  const page = useQuery({ queryKey: ["status-page"], queryFn: statusPageApi.get });
  const [edited, setEdited] = useState<StatusPageSettings | null>(null);
  const formId = useId();
  const save = useMutation({
    meta: { error: "Couldn't save the status page" },
    mutationFn: statusPageApi.save,
    onSuccess: (v) => {
      qc.setQueryData(["status-page"], v);
      setEdited(null);
      toast.success("Status page saved");
    },
  });
  if (!page.data) return <SettingsPage>{page.error ? <ErrorText error={page.error} /> : <Loading />}</SettingsPage>;

  const { checks, incidents } = page.data;
  const saved = settingsOf(page.data);
  const form = edited ?? saved;
  const set = (patch: Partial<StatusPageSettings>) => setEdited({ ...form, ...patch });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(form);
  };
  return (
    <SettingsPage
      actions={
        saved.enabled && (
          <Button variant="outline" size="sm" asChild>
            <a href={`https://${saved.domain}`} target="_blank" rel="noreferrer">
              <ExternalLink data-icon="inline-start" />
              Open the page
            </a>
          </Button>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-6">
        <Section
          title={
            <SwitchTitle label="Publish the page" checked={form.enabled} onCheckedChange={(enabled) => set({ enabled })}>
              Public page
              <Help label="More on the public page">Shows whether the apps you pick are up. Visitors see only the names and messages you write.</Help>
            </SwitchTitle>
          }
          description={saved.enabled && <StatusLine color="bg-emerald-500">Online at {saved.domain}</StatusLine>}
        >
          {form.enabled && (
            <>
              <DomainField
                value={form.domain}
                onChange={(domain) => set({ domain })}
                emptyLabel="Pick a domain"
                emptyText="Serves the status page, and nothing else."
                note="Point its DNS at this server, unless Cloudflare is connected."
              />
              <FloatingInput label="Title" maxLength={60} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="Status" />
            </>
          )}
        </Section>
        <Section title="Apps" description="Any app with an uptime check, set on its Overview.">
          {checks.length === 0 ? (
            <Empty>No app has an uptime check yet.</Empty>
          ) : (
            <ul className="divide-y">
              {checks.map((c) => {
                const item = form.items.find((i) => i.serviceId === c.serviceId);
                const label = `${c.project}/${c.service}`;
                return (
                  <li key={c.serviceId} className="grid items-center gap-3 py-3 first:pt-0 last:pb-0 sm:min-h-20 sm:grid-cols-2">
                    <CheckboxField
                      label={label}
                      description={c.domain}
                      checked={!!item}
                      onCheckedChange={(on) => set({ items: on ? [...form.items, { serviceId: c.serviceId, name: "" }] : form.items.filter((i) => i !== item) })}
                    />
                    {item && (
                      <FloatingInput
                        label={`Public name of ${label}`}
                        required
                        maxLength={60}
                        value={item.name}
                        onChange={(e) => set({ items: form.items.map((i) => (i === item ? { ...i, name: e.target.value } : i)) })}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </form>
      <Section title="Incidents" description="Each time a published app was down.">
        {incidents.length === 0 ? (
          <Empty>No incident in the last 90 days.</Empty>
        ) : (
          <ul className="divide-y">
            {incidents.map((i) => (
              <Incident key={i.id} incident={i} name={saved.items.find((it) => it.serviceId === i.serviceId)?.name ?? ""} />
            ))}
          </ul>
        )}
      </Section>
      <SaveBar form={formId} dirty={JSON.stringify(form) !== JSON.stringify(saved)} saving={save.isPending} onReset={() => setEdited(null)} />
    </SettingsPage>
  );
}

function Incident({ incident: i, name }: { incident: StatusIncident; name: string }) {
  const qc = useQueryClient();
  const [message, setMessage] = useState(i.message);
  const save = useMutation({
    meta: { error: "Couldn't save the message" },
    mutationFn: () => statusPageApi.setMessage(i.id, message),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["status-page"] });
      toast.success("Message saved");
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <form onSubmit={onSubmit} className="space-y-3">
        <p className="text-sm">
          <span className="font-medium">{name}</span>{" "}
          <span className="text-muted-foreground">
            {formatDateTime(i.startedAt)} – {i.endedAt ? formatDateTime(i.endedAt) : "ongoing"}
          </span>
        </p>
        <FloatingTextarea label={`Message about ${name}`} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
        {message !== i.message && (
          <Button type="submit" size="sm" loading={save.isPending}>
            Save message
          </Button>
        )}
      </form>
    </li>
  );
}
