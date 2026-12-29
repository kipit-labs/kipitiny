import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Code, ExternalLink, Type } from "lucide-react";
import { lazy, Suspense, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ChoiceTiles, SettingRow, SettingRows, StatusLine, SwitchTitle } from "@/components/card-parts";
import { Section } from "@kipit-labs/kipitidy/section";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { FloatingTextarea } from "@kipit-labs/kipitidy/floating-textarea";
import { Applies } from "@/features/services/settings/parts";
import { ServiceIcon } from "@/components/service-icon";
import { api, httpRouted, inMaintenance, type Maintenance, type MaintenanceMode, type Project, type Service } from "../../api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";

// CodeMirror and its HTML, CSS and JS modes load only for custom pages.
const HtmlEditor = lazy(() => import("@kipit-labs/kipitidy/html-editor").then((m) => ({ default: m.HtmlEditor })));

type Form = { enabled: boolean; apps: Record<string, MaintenanceMode>; allow: string; custom: boolean; title: string; message: string; html: string };

/** The default page's text, as the manager renders it (internal/core/maintenance.go). */
const defaults = (name: string) => ({
  title: "We'll be back soon",
  on: `${name} is down for maintenance. Please check back in a few minutes.`,
  off: `${name} is unavailable right now. Please try again in a few minutes.`,
});
type Defaults = ReturnType<typeof defaults>;

// The fields show the default text; left as is, it is saved empty so the
// message keeps following maintenance mode.
const toForm = (m: Maintenance | undefined, d: Defaults, apps: Service[]): Form => ({
  enabled: !!m?.enabled,
  apps: Object.fromEntries(apps.map((s) => [s.id, s.maintenanceMode])),
  allow: (m?.allowIps ?? []).join("\n"),
  custom: !!m?.html,
  title: m?.title || d.title,
  message: m?.message || (m?.enabled ? d.on : d.off),
  html: m?.html ?? "",
});

const toInput = (f: Form, d: Defaults): Required<Maintenance> => ({
  enabled: f.enabled,
  allowIps: f.allow
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean),
  title: f.title.trim() === d.title ? "" : f.title,
  message: [d.on, d.off].includes(f.message.trim()) ? "" : f.message,
  // The default page is the one without HTML.
  html: f.custom ? f.html : "",
  starting: {},
});

/** The maintenance settings as saved, to change one part of them. */
export const saved = (m: Maintenance | undefined): Required<Maintenance> => ({
  enabled: !!m?.enabled,
  allowIps: m?.allowIps ?? [],
  title: m?.title ?? "",
  message: m?.message ?? "",
  html: m?.html ?? "",
  starting: m?.starting ?? {},
});

const htmlStarter = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Back soon</title>
</head>
<body>
  <h1>We'll be back soon</h1>
</body>
</html>`;

/** The manager's page with your words, or a document of your own. */
function PageTiles({ custom, onPick }: { custom: boolean; onPick: (custom: boolean) => void }) {
  return (
    <ChoiceTiles
      label="Page"
      value={custom ? "html" : "default"}
      onValueChange={(v) => onPick(v === "html")}
      options={[
        { value: "default", icon: Type, title: "Default page", description: "Your title and message" },
        { value: "html", icon: Code, title: "Custom HTML", description: "Your own page" },
      ]}
    />
  );
}

/** Shows the page visitors get while an app of the project can't answer, and turns maintenance mode on. */
export function MaintenanceCard({ project, services }: { project: Project; services: Service[] }) {
  const qc = useQueryClient();
  const d = defaults(project.name);
  const apps = services.filter(httpRouted);
  const [form, setForm] = useState(() => toForm(project.maintenance, d, apps));
  // An app added since the form was filled is as saved.
  const modeOf = (s: Service) => form.apps[s.id] ?? s.maintenanceMode;
  const changed = apps.filter((s) => modeOf(s) !== s.maintenanceMode);
  const closed = apps.filter((s) => inMaintenance(s, project));
  const dirty = changed.length > 0 || JSON.stringify(toInput(form, d)) !== JSON.stringify(toInput(toForm(project.maintenance, d, apps), d));
  const formId = useId();
  const save = useMutation({
    meta: { error: "Couldn't save the maintenance page" },
    // The starting page is saved by its own card.
    mutationFn: async () => {
      for (const s of changed) await api.setServiceMaintenance(s.id, modeOf(s));
      return api.setMaintenance(project.id, { ...toInput(form, d), starting: project.maintenance?.starting ?? {} });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["services", project.id] }),
    onSuccess: (updated) => {
      qc.setQueryData(["project", project.id], updated);
      setForm({ ...toForm(updated.maintenance, d, []), apps: form.apps });
      const was = !!project.maintenance?.enabled;
      toast.success(updated.maintenance.enabled === was ? "Maintenance saved" : updated.maintenance.enabled ? "Maintenance mode on" : "Maintenance mode off", {
        description: "Traefik applies it within seconds; nothing restarted.",
      });
    },
  });
  // Custom HTML starts from the page visitors get now, the saved default one.
  const pick = (custom: boolean) => {
    setForm((f) => ({ ...f, custom }));
    if (!custom || form.html) return;
    fetch(`/api/pages/${project.id}`)
      .then((r) => (r.headers.get("Content-Type")?.startsWith("text/html") ? r.text() : htmlStarter))
      .catch(() => htmlStarter)
      .then((html) => setForm((f) => (f.custom && !f.html ? { ...f, html } : f)));
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Section
      id="maintenance"
      title={
        <SwitchTitle
          label="Maintenance mode"
          checked={form.enabled}
          // The default message follows the mode; a custom one stays.
          onCheckedChange={(enabled) =>
            setForm({ ...form, enabled, message: form.message === (enabled ? d.off : d.on) ? (enabled ? d.on : d.off) : form.message })
          }
        >
          <Applies title="Maintenance" when="now" />
        </SwitchTitle>
      }
      description={
        <StatusLine color={closed.length > 0 ? "bg-amber-500" : "bg-emerald-500"}>
          {closed.length === 0 ? "Open to visitors" : closed.length === apps.length ? "Closed to visitors" : `Closed to visitors: ${closed.map((s) => s.name).join(", ")}`}
        </StatusLine>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-6">
        <div className="space-y-3">
          {(apps.length > 1 || apps.some((s) => modeOf(s) !== "inherit")) && (
            <SettingRows label="Maintenance of each app">
              {apps.map((s) => (
                <SettingRow key={s.id} icon={<ServiceIcon service={s} className="text-muted-foreground" />} title={s.name} description={<span className="block truncate font-mono">{s.domain}</span>}>
                  <Select value={modeOf(s)} onValueChange={(m) => setForm({ ...form, apps: { ...form.apps, [s.id]: m as MaintenanceMode } })}>
                    <SelectTrigger aria-label={`Maintenance of ${s.name}`} className="w-36 shrink-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="inherit">Like the project</SelectItem>
                      <SelectItem value="on">On</SelectItem>
                      <SelectItem value="off">Off</SelectItem>
                    </SelectContent>
                  </Select>
                </SettingRow>
              ))}
            </SettingRows>
          )}
          {(form.enabled || apps.some((s) => modeOf(s) === "on")) && (
            <FloatingTextarea
              label="Who still gets in"
              value={form.allow}
              onChange={(e) => setForm({ ...form, allow: e.target.value })}
              placeholder={"203.0.113.7\n10.0.0.0/8"}
              className="[&_textarea]:font-mono"
              description="One IP or CIDR range per line, e.g. your own."
            />
          )}
        </div>

        <div className="space-y-3">
          <p className="text-sm font-medium">Page shown when an app can't answer</p>
          <PageTiles custom={form.custom} onPick={pick} />
          {form.custom ? (
            <div className="space-y-1.5">
              <Suspense fallback={<div className="h-64 rounded-md border" />}>
                <HtmlEditor label="Maintenance page HTML" value={form.html} onChange={(html) => setForm((f) => ({ ...f, html }))} />
              </Suspense>
              <p className="text-xs text-muted-foreground">
                A whole document, up to 64 KiB. Files of the app itself won't load: it's down.
              </p>
            </div>
          ) : (
            <>
              <FloatingInput
                label="Title"
                value={form.title}
                maxLength={200}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
              <FloatingTextarea
                label="Message"
                value={form.message}
                maxLength={2000}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
              />
            </>
          )}
          <a
            href={`/api/pages/${project.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Open the saved page
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      </form>
      <SaveBar form={formId} dirty={dirty} saving={save.isPending} onReset={() => setForm(toForm(project.maintenance, d, apps))} label="Save maintenance" />
    </Section>
  );
}

const startingStarter = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Starting…</title>
</head>
<body>
  <h1>Starting…</h1>
  <p>This page reloads by itself in a few seconds.</p>
</body>
</html>`;

type StartingForm = { custom: boolean; title: string; message: string; html: string };

/** The default starting page's text, as the manager renders it (renderStarting). */
const startingDefaults = (name: string) => ({
  title: "Starting…",
  message: `${name} is starting. This page reloads by itself in a few seconds.`,
});

// The fields show the default text; left as is, it is saved empty.
const toStartingForm = (m: Maintenance | undefined, d: ReturnType<typeof startingDefaults>): StartingForm => ({
  custom: !!m?.starting?.html,
  title: m?.starting?.title || d.title,
  message: m?.starting?.message || d.message,
  html: m?.starting?.html ?? "",
});

/** The page visitors get while a sleeping project starts again. */
export function StartingCard({ project }: { project: Project }) {
  const qc = useQueryClient();
  const d = startingDefaults(project.name);
  const [form, setForm] = useState(() => toStartingForm(project.maintenance, d));
  const input = (f: StartingForm) => {
    if (f.custom) return { html: f.html };
    const title = f.title.trim(), message = f.message.trim();
    return { title: title === d.title ? "" : title, message: message === d.message ? "" : message };
  };
  const dirty = JSON.stringify(input(form)) !== JSON.stringify(input(toStartingForm(project.maintenance, d)));
  const formId = useId();
  const save = useMutation({
    meta: { error: "Couldn't save the starting page" },
    mutationFn: () => api.setMaintenance(project.id, { ...saved(project.maintenance), starting: input(form) }),
    onSuccess: (updated) => {
      qc.setQueryData(["project", project.id], updated);
      setForm(toStartingForm(updated.maintenance, d));
      toast.success("Starting page saved");
    },
  });
  // Custom HTML starts from the page visitors get now.
  const pick = (custom: boolean) => {
    setForm((f) => ({ ...f, custom }));
    if (!custom || form.html) return;
    fetch(`/api/pages/${project.id}?page=starting`)
      .then((r) => (r.headers.get("Content-Type")?.startsWith("text/html") ? r.text() : startingStarter))
      .catch(() => startingStarter)
      .then((html) => setForm((f) => (f.custom && !f.html ? { ...f, html } : f)));
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Section
      id="starting"
      title={<Applies title="Starting page" when="now" />}
      description="Visitors see this page while the project wakes up."
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-3">
        <PageTiles custom={form.custom} onPick={pick} />
        {form.custom ? (
          <div className="space-y-1.5">
            <Suspense fallback={<div className="h-64 rounded-md border" />}>
              <HtmlEditor label="Starting page HTML" value={form.html} onChange={(html) => setForm((f) => ({ ...f, html }))} />
            </Suspense>
            <p className="text-xs text-muted-foreground">
              A whole document, up to 64 KiB. It reloads by itself.
            </p>
          </div>
        ) : (
          <>
            <FloatingInput
              label="Title"
              value={form.title}
              maxLength={200}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
            <FloatingTextarea
              label="Message"
              value={form.message}
              maxLength={2000}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
            />
          </>
        )}
        <a
          href={`/api/pages/${project.id}?page=starting`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Open the saved page
          <ExternalLink className="size-3.5" />
        </a>
      </form>
      <SaveBar
        form={formId}
        dirty={dirty}
        saving={save.isPending}
        onReset={() => setForm(toStartingForm(project.maintenance, d))}
        label="Save starting page"
      />
    </Section>
  );
}
