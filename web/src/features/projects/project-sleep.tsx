import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AppWindow, FolderKanban, Moon, type LucideIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { stateColors } from "@/components/common";
import { Help } from "@/components/help";
import { ServiceIcon } from "@/components/service-icon";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";
import { Section } from "@kipit-labs/kipitidy/section";
import { Sentence, SentenceInput } from "@kipit-labs/kipitidy/sentence";
import { Switch } from "@kipit-labs/kipitidy/switch";
import { cn } from "@/lib/utils";
import { api, httpRouted, isDatabase, type Project, type Service, type SleepScope } from "../../api";

/** Whether app can sleep alone: a request wakes it, and nothing that keeps running depends on it. */
export function sleepsAlone(app: Service, services: Service[], seen: string[] = []): boolean {
  if (isDatabase(app.kind) || !httpRouted(app) || app.publishedPorts.length > 0 || app.hostNetwork || app.runtime.restart) return false;
  if (seen.includes(app.id)) return false; // a cycle keeps itself awake
  return services
    .filter((s) => s.dependsOn.some((d) => d.service === app.name) && !s.runtime.restart && !s.stopped)
    .every((s) => sleepsAlone(s, services, [...seen, app.id]));
}

/** Why the project, or none of its apps alone, can't sleep: only a request through Traefik wakes them. */
export function sleepBlocker(services: Service[], scope: SleepScope) {
  if (scope === "apps" && services.some((s) => sleepsAlone(s, services))) return;
  const routed = services.filter(httpRouted);
  const around = (scope === "apps" ? routed : services).find((s) => s.publishedPorts.length > 0 || s.hostNetwork);
  if (around) return `${around.name} ${around.hostNetwork ? "uses the host network" : "has published ports"}`;
  if (routed.length === 0) return `no app has a domain${services.some((s) => s.domain) ? " and a port" : ""}`;
  if (scope === "apps") return routed.every((s) => s.runtime.restart) ? "its apps run once" : "running services need its apps";
}

const names = (services: Service[]) => services.map((s) => s.name).join(", ");

/** The project's sleep mode: every service, or each app alone, stops when it gets no request. */
export function SleepCard({ project, services }: { project: Project; services: Service[] }) {
  const qc = useQueryClient();
  const formId = useId();
  // Only what was changed: the rest follows the project.
  const [draft, setDraft] = useState<{ on?: boolean; scope?: SleepScope; minutes?: string }>({});
  const blockers = { all: sleepBlocker(services, "all"), apps: sleepBlocker(services, "apps") };
  const wasOn = project.sleepAfterSeconds > 0;
  const on = draft.on ?? wasOn;
  const other = project.sleepScope === "all" ? "apps" : "all";
  // Turned on, it starts with what can sleep.
  const scope = draft.scope ?? (!wasOn && blockers[project.sleepScope] && !blockers[other] ? other : project.sleepScope);
  const minutes = draft.minutes ?? (wasOn ? String(project.sleepAfterSeconds / 60) : "30");
  const next = on ? { secs: Math.round(Number(minutes) * 60), scope } : { secs: 0, scope: project.sleepScope };
  const dirty = on !== wasOn || next.secs !== project.sleepAfterSeconds || next.scope !== project.sleepScope;
  const blocker = on ? blockers[scope] : blockers.all && blockers.apps && blockers.all;
  const alone = services.filter((s) => sleepsAlone(s, services));
  const asleep = services.filter((s) => s.sleeping);
  const awake = services.some((s) => s.currentDeploymentId && !s.stopped);
  const status = blocker
    ? { color: "bg-amber-500", text: `Can't sleep: ${blocker}` }
    : asleep.length > 0
      ? { color: stateColors.asleep, text: project.sleepScope === "all" ? "Asleep" : `Asleep: ${names(asleep)}` }
      : wasOn && awake && { color: stateColors.running, text: "Awake" };
  const save = useMutation({
    meta: { error: "Couldn't save sleep mode" },
    mutationFn: () => api.setProjectSleep(project.id, next.secs, next.scope),
    onSuccess: (p) => {
      qc.setQueryData(["project", project.id], p);
      qc.invalidateQueries({ queryKey: ["services", project.id] });
      setDraft({});
      toast.success(p.sleepAfterSeconds ? "Sleep mode on" : "Sleep mode off");
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const tile = (value: SleepScope, icon: LucideIcon, title: string, description: string) => (
    <ScopeTile
      name={`${formId}-scope`}
      icon={icon}
      title={title}
      description={blockers[value] && scope !== value ? `Can't sleep: ${blockers[value]}` : description}
      checked={scope === value}
      disabled={!!blockers[value] && scope !== value}
      onSelect={() => setDraft({ ...draft, scope: value })}
    />
  );
  return (
    <Section
      id="sleep"
      className={cn(!on && "*:data-[slot=card-content]:hidden")}
      title={
        <span className="flex items-center gap-1.5">
          Sleep mode
          <Help label="More on sleep mode">
            Stops when unused, starts on the next visit, deploy or scheduled job. Background jobs don't run in what sleeps.
          </Help>
          {/* What is on can always be turned off. */}
          <Switch
            className="ml-auto"
            aria-label="Sleep mode"
            checked={on}
            disabled={!on && !wasOn && !!blocker}
            onCheckedChange={(on) => setDraft({ ...draft, on })}
          />
        </span>
      }
      description={
        status && (
          <span className="flex items-center gap-2">
            <span className={cn("size-2 shrink-0 rounded-full", status.color)} />
            {status.text}
          </span>
        )
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" hidden={!on}>
        {on && (
          <>
            <div role="radiogroup" aria-label="What sleeps" className="grid gap-3 sm:grid-cols-2">
              {tile("all", FolderKanban, "Whole project", "Everything stops, databases too")}
              {tile("apps", AppWindow, "Each app alone", "Databases and workers stay on")}
            </div>
            {scope === "apps" && alone.length > 0 && (
              <ul aria-label="What each service does" className="divide-y rounded-lg border">
                {[...alone, ...services.filter((s) => !alone.includes(s))].map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <ServiceIcon service={s} className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                    {alone.includes(s) ? (
                      <span className="flex items-center gap-1.5">
                        <Moon className="size-3.5 text-blue-500" />
                        Sleeps
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Stays on</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Sentence>
              Sleep after{" "}
              <SentenceInput
                type="number"
                aria-label="Minutes without visits"
                suffix="minutes"
                required
                min={5}
                max={43200}
                step="any"
                disabled={!!blocker}
                value={minutes}
                error={minutes && (Number(minutes) < 5 ? "5 minutes at least." : Number(minutes) > 43200 && "43200 minutes (30 days) at most.")}
                onChange={(e) => setDraft({ ...draft, minutes: e.target.value })}
              />{" "}
              without visits.
            </Sentence>
          </>
        )}
      </form>
      <SaveBar form={formId} dirty={dirty} saving={save.isPending} onReset={() => setDraft({})} label="Save sleep mode" />
    </Section>
  );
}

/** One of the big choices: a native radio over the whole tile, so the arrow keys work. */
function ScopeTile({
  name,
  icon: Icon,
  title,
  description,
  checked,
  disabled,
  onSelect,
}: {
  name: string;
  icon: LucideIcon;
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn(
        "relative flex items-center gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        checked ? "border-primary ring-1 ring-primary" : disabled ? "text-muted-foreground" : "hover:bg-muted/50",
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="absolute inset-0 cursor-pointer appearance-none rounded-lg outline-none disabled:cursor-not-allowed"
      />
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          checked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}
