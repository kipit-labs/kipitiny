import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, CalendarClock, Hammer, HardDrive, History, Layers, Network as NetworkIcon, Play, Server, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { ErrorText } from "@/components/common";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { Section } from "@kipit-labs/kipitidy/section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import { Sentence, SentenceInput } from "@kipit-labs/kipitidy/sentence";
import { StatCard } from "@kipit-labs/kipitidy/stat-card";
import { ChoiceTiles, SettingRow, SettingRows, SwitchRow, SwitchTitle } from "@/components/card-parts";
import { cleanupPresets, useSentenceCron } from "@/components/cron-field";
import { useLastStep } from "@/components/op-steps";
import { Button } from "@kipit-labs/kipitidy/button";
import { Stepper, type Step } from "@kipit-labs/kipitidy/stepper";
import { formatBytes, formatDateTime, timeAgo } from "@/lib/format";
import { api, type Cleanup as CleanupState, type CleanupResult, type CleanupSettings } from "@/api";
import { SettingsPage } from "./page";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";

const imageModes = [
  { value: "off", label: "Keep all" },
  { value: "dangling", label: "Untagged only" },
  { value: "unused", label: "All unused" },
];

export function Cleanup() {
  const qc = useQueryClient();
  const cleanup = useQuery({
    queryKey: ["cleanup"],
    queryFn: api.cleanup,
    refetchInterval: (q) => (q.state.data?.running ? 1000 : false),
  });
  const servers = useQuery({ queryKey: ["servers"], queryFn: api.servers });
  const [confirming, setConfirming] = useState(false);
  const [form, setForm] = useState<CleanupSettings | null>(null);
  useEffect(() => {
    if (cleanup.data && !form) setForm(cleanup.data.settings);
  }, [cleanup.data, form]);

  const onSaved = (v: CleanupState) => {
    qc.setQueryData(["cleanup"], v);
    setForm(v.settings);
  };
  const save = useMutation({ meta: { error: "Couldn't save the cleanup settings" }, mutationFn: (s: CleanupSettings) => api.setCleanup(s), onSuccess: onSaved });
  // The switch on the stats saves at once; other unsaved edits stay in the form.
  const toggle = useMutation({
    meta: { error: "Couldn't change the cleanup schedule" },
    mutationFn: (enabled: boolean) => api.setCleanup({ ...cleanup.data!.settings, enabled }),
    onSuccess: (v) => {
      qc.setQueryData(["cleanup"], v);
      setForm((f) => f && { ...f, enabled: v.settings.enabled });
    },
  });
  const run = useMutation({ meta: { error: "Couldn't run the cleanup" }, mutationFn: api.runCleanup, onSuccess: (v) => qc.setQueryData(["cleanup"], v) });

  const cron = useSentenceCron(form?.cron ?? "", (v) => setForm((f) => f && { ...f, cron: v }), cleanupPresets);
  const formId = useId();
  const dirty = !!form && JSON.stringify(form) !== JSON.stringify(cleanup.data?.settings);
  const running = cleanup.data?.running || run.isPending;
  const named = cleanup.data?.settings.volumes === "unused";
  const actions = (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={running}
        disabled={!form || dirty}
        title={dirty ? "Save first" : undefined}
        onClick={() => (named ? setConfirming(true) : run.mutate())}
      >
        <Play data-icon="inline-start" />
        {cleanup.data?.running ? "Cleaning" : "Run now"}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete unused named volumes?"
        description={`Their data can't be recovered. Servers: ${servers.data?.map((s) => s.name).join(", ") || "all"}.`}
        confirmLabel="Run now"
        onConfirm={() => run.mutate()}
      />
    </>
  );
  if (!form)
    return (
      <SettingsPage actions={actions}>
        {cleanup.error ? <ErrorText error={cleanup.error} /> : <Loading />}
      </SettingsPage>
    );

  const set = <K extends keyof CleanupSettings>(k: K, v: CleanupSettings[K]) => setForm({ ...form, [k]: v });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(form);
  };
  const last = cleanup.data?.lastRun;

  return (
    <SettingsPage actions={actions}>
      <CleanupStats state={cleanup.data!} />
      <CleanupProgress state={cleanup.data!} />
      <form id={formId} onSubmit={onSubmit} className="space-y-6">
        <Section
          title={
            <SwitchTitle label="Run on a schedule" checked={form.enabled} disabled={toggle.isPending} onCheckedChange={(on) => toggle.mutate(on)}>
              Schedule
            </SwitchTitle>
          }
          description={form.enabled ? undefined : "Off: runs only on demand."}
        >
          {form.enabled && (
            <>
              <Sentence>Clean up every server {cron.select}.</Sentence>
              {cron.input}
            </>
          )}
        </Section>
        <Section title="What to remove" description="What your services use is always kept, databases included.">
          <Sentence>
            Remove what is older than{" "}
            <SentenceInput
              type="number"
              aria-label="Only older than (hours)"
              suffix="hours"
              required
              min={1}
              value={form.minAgeHours || ""}
              onChange={(e) => set("minAgeHours", Number(e.target.value) || 0)}
            />
            , and keep the last{" "}
            <SentenceInput
              type="number"
              aria-label="Deployments kept per service"
              suffix="deployments"
              min={10}
              placeholder="all"
              value={form.keepDeployments || ""}
              error={form.keepDeployments > 0 && form.keepDeployments < 10 && "10 at least, or empty to keep all."}
              onChange={(e) => set("keepDeployments", Number(e.target.value) || 0)}
            />{" "}
            of each service.
          </Sentence>
          <SettingRows label="What to remove">
            <SettingRow icon={<Layers />} title="Images" description="Pulled again if needed">
              <Select value={form.images} onValueChange={(v) => set("images", v as CleanupSettings["images"])}>
                <SelectTrigger aria-label="Images" className="w-36 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {imageModes.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
            <SwitchRow icon={<Hammer />} title="Build cache" description="From Git builds" checked={form.buildCache} onCheckedChange={(v) => set("buildCache", v)} />
            <SwitchRow icon={<Box />} title="Stopped containers" description="Not made by kipitiny" checked={form.containers} onCheckedChange={(v) => set("containers", v)} />
            <SwitchRow icon={<NetworkIcon />} title="Unused networks" description="Not made by kipitiny" checked={form.networks} onCheckedChange={(v) => set("networks", v)} />
          </SettingRows>
          <div className="space-y-2">
            <p className="text-sm font-medium">Unused volumes</p>
            <ChoiceTiles
              label="Unused volumes"
              value={form.volumes}
              onValueChange={(v) => set("volumes", v)}
              options={[
                { value: "off", title: "Keep all" },
                { value: "anonymous", title: "Remove unnamed", description: "Leftovers of containers" },
                { value: "unused", title: "Remove named too", description: <span className="text-destructive">Deletes data of stopped stacks</span> },
              ]}
            />
          </div>
        </Section>
      </form>
      <SaveBar form={formId} dirty={dirty} saving={save.isPending} onReset={() => setForm(cleanup.data!.settings)} />
      {last && <LastRun run={last} />}
    </SettingsPage>
  );
}

function CleanupStats({ state }: { state: CleanupState }) {
  const run = state.lastRun;
  const freed = run?.servers.reduce((n, s) => n + s.reclaimed, 0) ?? 0;
  const removed = run?.servers.reduce((n, s) => n + s.images + s.volumes + s.containers + s.networks + s.buildCache, 0) ?? 0;
  const failed = !!run?.error || !!run?.servers.some((s) => s.errors?.length);
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      <StatCard
        icon={CalendarClock}
        label="Schedule"
        value={state.settings.enabled ? "On" : "Off"}
        hint={state.settings.enabled && state.nextRun ? `Next ${formatDateTime(state.nextRun)}` : "Runs only on demand"}
      />
      <StatCard
        icon={History}
        label="Last run"
        value={run ? timeAgo(run.startedAt) : "never"}
        hint={run && (run.finishedAt ? run.trigger : "running")}
        tone={failed ? "bad" : undefined}
      />
      <StatCard icon={HardDrive} label="Freed" value={run?.finishedAt ? `≈ ${formatBytes(freed)}` : "—"} hint="Last run" />
      <StatCard
        icon={Trash2}
        label="Removed"
        value={run?.finishedAt ? removed : "—"}
        hint={run && run.deployments > 0 ? `and ${run.deployments} old deployments` : "Docker objects"}
      />
    </div>
  );
}

function LastRun({ run }: { run: NonNullable<CleanupState["lastRun"]> }) {
  return (
    <Section
      title="Last run"
      description={`${run.trigger === "manual" ? "Run by hand" : "Scheduled"}, ${timeAgo(run.startedAt)}${run.finishedAt ? "" : ", still running"}.`}
    >
      {run.error && <p className="text-sm text-destructive">{run.error}</p>}
      <ul className="divide-y">
        {run.servers.map((s) => (
          <li key={s.server} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
            <Server className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{s.server}</p>
              <p className="text-xs text-muted-foreground">{describe(s)}</p>
              {s.errors?.map((e) => (
                <p key={e} className="text-xs text-destructive">
                  {e}
                </p>
              ))}
            </div>
            {s.reclaimed > 0 && <span className="text-xs text-muted-foreground tabular-nums">≈ {formatBytes(s.reclaimed)}</span>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function describe(s: CleanupResult): string {
  const counts: [number, string, string][] = [
    [s.images, "image", "images"],
    [s.volumes, "volume", "volumes"],
    [s.containers, "container", "containers"],
    [s.networks, "network", "networks"],
    [s.buildCache, "cache entry", "cache entries"],
  ];
  const parts = counts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return parts.length ? parts.join(", ") : "nothing to remove";
}

/** A running cleanup step by step, kept checked off once it ends here (its results are under it). */
function CleanupProgress({ state }: { state: CleanupState }) {
  const seen = useLastStep(state.running, state.step);
  const server = useLastStep(state.running, state.stepServer);
  if (!state.running && !seen) return null;
  const s = state.settings;
  const on = server?.step ? ` on ${server.step}` : "";
  const plan: (Step & { id: NonNullable<CleanupState["step"]>; when: boolean })[] = [
    { id: "connect", title: "Reach Docker", hint: "Through SSH for remote servers", when: true },
    { id: "containers", title: "Remove stopped containers", hint: "Only ones kipitiny didn't create", when: s.containers },
    { id: "images", title: s.images === "unused" ? "Remove unused images" : "Remove dangling images", hint: "Your services' and their rollback images stay", when: s.images !== "off" },
    { id: "buildcache", title: "Prune the build cache", hint: "Layers cached by Git builds", when: s.buildCache },
    { id: "volumes", title: "Remove unmounted volumes", hint: "Database volumes always stay", when: true },
    { id: "networks", title: "Remove unused networks", hint: "Only ones kipitiny didn't create", when: s.networks },
    { id: "deployments", title: "Trim old deployments", hint: `Keeping the last ${s.keepDeployments} of each service`, when: s.keepDeployments > 0 },
  ];
  const steps = plan.filter((p) => p.when);
  const step = state.step ?? seen?.step;
  const failed = !state.running && !!state.lastRun?.error;
  const current = state.running || failed ? Math.max(steps.findIndex((p) => p.id === step), 0) : steps.length;
  return (
    <Section title={state.running ? "Cleaning" : failed ? "Failed" : "Done"} description={state.running ? `On each server in turn${on ? `: now${on}` : ""}.` : "Its results are under Last run."}>
      <Stepper
        orientation="vertical"
        steps={steps}
        current={current}
        busy={state.running}
        failed={failed}
      />
    </Section>
  );
}
