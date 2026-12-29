import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AppWindow, FolderKanban, Moon, Play, type LucideIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ChoiceTiles, SettingRow, SettingRows, StatusLine, SwitchTitle } from "@/components/card-parts";
import { stateColors } from "@/components/common";
import { Help } from "@/components/help";
import { Notice } from "@/components/notice";
import { ServiceIcon } from "@/components/service-icon";
import { Button } from "@kipit-labs/kipitidy/button";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";
import { Section } from "@kipit-labs/kipitidy/section";
import { Sentence, SentenceInput } from "@kipit-labs/kipitidy/sentence";
import { cn } from "@/lib/utils";
import { api, httpRouted, inMaintenance, isDatabase, type Project, type Service, type SleepScope } from "../../api";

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

/** The services to start, in turn, to wake a project: a whole one wakes with any of its services, apps asleep alone each on their own. */
export function toWake(project: Pick<Project, "sleepScope">, services: Service[]): Service[] {
  const asleep = services.filter((s) => s.sleeping);
  // Not a job, which starting again would run again.
  return project.sleepScope === "apps" ? asleep : [asleep.find(httpRouted) ?? asleep.find((s) => !s.runtime.restart)].filter((s) => !!s);
}

/** Says that services are asleep, on their project's page or on one's own, and wakes them. */
export function AsleepNotice({
  project,
  services,
  named = false,
  canSet,
  onWake,
  waking,
}: {
  project: Project;
  services: Service[];
  /** Some of the project's apps, called by their names. */
  named?: boolean;
  /** Links to the sleep settings. */
  canSet: boolean;
  /** Missing for someone who can't start services. */
  onWake?: () => void;
  waking: boolean;
}) {
  const apps = services.filter(httpRouted);
  // Maintenance answers visitors itself: nothing wakes.
  const closed = apps.length > 0 && apps.every((s) => inMaintenance(s, project));
  const what = named ? `${names(services)} asleep` : "Asleep";
  const wakes = named && services.length > 1 ? "a visit starts each" : "the next visit starts it";
  return (
    <Notice icon={Moon} tone="info" text={closed ? `${what}.` : `${what}: ${wakes}.`}>
      {canSet && (
        <Link to={`/projects/${project.id}?tab=settings#sleep`} className="underline underline-offset-4">
          Sleep settings
        </Link>
      )}
      {onWake && (
        <Button size="xs" variant="outline" loading={waking} onClick={onWake}>
          <Play data-icon="inline-start" />
          Wake now
        </Button>
      )}
    </Notice>
  );
}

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
  const choice = (value: SleepScope, icon: LucideIcon, title: string, description: string) => {
    const blocked = !!blockers[value] && scope !== value;
    return { value, icon, title, description: blocked ? `Can't sleep: ${blockers[value]}` : description, disabled: blocked };
  };
  return (
    <Section
      id="sleep"
      className={cn(!on && "*:data-[slot=card-content]:hidden")}
      title={
        // What is on can always be turned off.
        <SwitchTitle label="Sleep mode" checked={on} disabled={!on && !wasOn && !!blocker} onCheckedChange={(on) => setDraft({ ...draft, on })}>
          Sleep mode
          <Help label="More on sleep mode">
            Stops when unused, starts on the next visit, deploy or scheduled job. Background jobs don't run in what sleeps.
          </Help>
        </SwitchTitle>
      }
      description={status && <StatusLine color={status.color}>{status.text}</StatusLine>}
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" hidden={!on}>
        {on && (
          <>
            <ChoiceTiles
              label="What sleeps"
              value={scope}
              onValueChange={(scope) => setDraft({ ...draft, scope })}
              options={[
                choice("all", FolderKanban, "Whole project", "Everything stops, databases too"),
                choice("apps", AppWindow, "Each app alone", "Databases and workers stay on"),
              ]}
            />
            {scope === "apps" && alone.length > 0 && (
              <SettingRows label="What each service does">
                {[...alone, ...services.filter((s) => !alone.includes(s))].map((s) => (
                  <SettingRow key={s.id} icon={<ServiceIcon service={s} className="text-muted-foreground" />} title={s.name}>
                    {alone.includes(s) ? (
                      <span className="flex items-center gap-1.5">
                        <Moon className="size-3.5 text-blue-500" />
                        Sleeps
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Stays on</span>
                    )}
                  </SettingRow>
                ))}
              </SettingRows>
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
