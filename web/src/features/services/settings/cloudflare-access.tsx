import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { FloatingTextarea } from "@kipit-labs/kipitidy/floating-textarea";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";
import { Section } from "@kipit-labs/kipitidy/section";
import { api, type CloudflareAccess, type DNSStatus, type Service as ServiceT } from "@/api";
import { ErrorText } from "@/components/common";
import { request } from "@/lib/api";
import { Applies } from "./parts";

type AccessView = {
  cloudflare: CloudflareAccess | null;
  /** Why it can't be turned on. */
  unavailable?: string;
  groups: { id: string; name: string }[];
  groupsError?: string;
  status?: DNSStatus;
};

type Form = { on: boolean; emails: string; emailDomains: string; groups: string[] };

const formOf = (a?: CloudflareAccess | null): Form => ({
  on: !!a,
  emails: (a?.emails ?? []).join("\n"),
  emailDomains: (a?.emailDomains ?? []).join("\n"),
  groups: a?.groups ?? [],
});

const lines = (s: string) => s.split(/[\s,]+/).filter(Boolean);

/** Who Cloudflare lets reach the app's domain, asked to sign in there first. */
export function CloudflareAccessCard({ svc }: { svc: ServiceT }) {
  const qc = useQueryClient();
  const saved = formOf(svc.access.cloudflare);
  const [form, setForm] = useState(saved);
  const formId = useId();
  const key = ["service-access", svc.id, svc.domain];
  const view = useQuery({ queryKey: key, queryFn: () => request<AccessView>(`/services/${svc.id}/access`) });
  const save = useMutation({
    meta: { error: "Couldn't save Cloudflare Access" },
    mutationFn: () =>
      api.updateService(svc.id, {
        access: { cloudflare: form.on ? { emails: lines(form.emails), emailDomains: lines(form.emailDomains), groups: form.groups } : null },
      }),
    onSuccess: (updated) => {
      qc.setQueryData(["service", svc.id], updated);
      setForm(formOf(updated.access.cloudflare));
      qc.invalidateQueries({ queryKey: key });
      toast.success(updated.access.cloudflare ? "Cloudflare Access is on" : "Cloudflare Access is off");
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const v = view.data;
  // A group deleted in Cloudflare, or groups the token can't list, still show: they can be unticked.
  const groups = v ? [...v.groups, ...form.groups.filter((id) => !v.groups.some((g) => g.id === id)).map((id) => ({ id, name: id }))] : [];
  return (
    <Section
      title={<Applies title="Cloudflare Access" when="now" />}
      description={
        <>
          Visitors of <Mono>{svc.domain}</Mono> sign in at Cloudflare first, with an email code or your account's identity providers. Others never reach the server.
        </>
      }
    >
      {!v ? (
        view.error ? (
          <ErrorText error={view.error} />
        ) : (
          <Loading />
        )
      ) : (
        <form id={formId} onSubmit={onSubmit} className="space-y-4">
          {v.unavailable && <p className="text-sm text-muted-foreground">Not available here: {v.unavailable}.</p>}
          {v.status?.state === "error" && (
            <p role="alert" className="text-sm text-destructive">
              Not in place: {v.status.message}
            </p>
          )}
          {(!v.unavailable || saved.on) && <CheckboxField label="Ask visitors to sign in" checked={form.on} onCheckedChange={(on) => setForm({ ...form, on })} />}
          {form.on && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <FloatingTextarea
                  label="Emails"
                  value={form.emails}
                  onChange={(e) => setForm({ ...form, emails: e.target.value })}
                  placeholder="ada@example.com"
                  className="[&_textarea]:font-mono"
                  description="One per line."
                />
                <FloatingTextarea
                  label="Email domains"
                  value={form.emailDomains}
                  onChange={(e) => setForm({ ...form, emailDomains: e.target.value })}
                  placeholder="example.com"
                  className="[&_textarea]:font-mono"
                  description="Every address of these domains."
                />
              </div>
              {(groups.length > 0 || v.groupsError) && (
                <fieldset className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">Access groups</legend>
                  {groups.map((g) => (
                    <CheckboxField
                      key={g.id}
                      label={g.name}
                      checked={form.groups.includes(g.id)}
                      onCheckedChange={(on) => setForm({ ...form, groups: on ? [...form.groups, g.id] : form.groups.filter((id) => id !== g.id) })}
                    />
                  ))}
                  {v.groupsError && <p className="text-sm text-muted-foreground">Groups can't be listed: {v.groupsError}.</p>}
                </fieldset>
              )}
              <p className="text-sm text-muted-foreground">Anyone matching one of these gets in. Webhooks and API clients can't sign in, so they are stopped too.</p>
            </>
          )}
        </form>
      )}
      <SaveBar form={formId} dirty={JSON.stringify(form) !== JSON.stringify(saved)} saving={save.isPending} onReset={() => setForm(saved)} />
    </Section>
  );
}
