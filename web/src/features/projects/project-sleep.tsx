import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AppWindow, FolderKanban, Moon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Tag } from "@/components/common";
import { Help } from "@/components/help";
import { Section } from "@kipit-labs/kipitidy/section";
import { Button } from "@kipit-labs/kipitidy/button";
import { Segmented, SegmentedItem } from "@kipit-labs/kipitidy/segmented";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { api, httpRouted, isDatabase, type Project, type Service, type SleepScope } from "../../api";

/** Why the project can't sleep: only a request through Traefik wakes it. */
export function sleepBlocker(services: Service[]) {
  const around = services.find((s) => s.publishedPorts.length > 0 || s.hostNetwork);
  if (around)
    return `${around.name} ${around.hostNetwork ? "uses the host network" : "has published ports"}: its traffic can't wake the project.`;
  if (!services.some((s) => s.domain && s.port)) return "Only a project with an app on a domain can sleep: a request to it wakes the project.";
}

/** Whether app can sleep alone: a request wakes it, and nothing that keeps running depends on it. */
export function sleepsAlone(app: Service, services: Service[], seen: string[] = []): boolean {
  if (isDatabase(app.kind) || !httpRouted(app) || app.publishedPorts.length > 0 || app.hostNetwork || app.runtime.restart) return false;
  if (seen.includes(app.id)) return false; // a cycle keeps itself awake
  return services
    .filter((s) => s.dependsOn.some((d) => d.service === app.name) && !s.runtime.restart && !s.stopped)
    .every((s) => sleepsAlone(s, services, [...seen, app.id]));
}

const names = (services: Service[]) => services.map((s) => s.name).join(", ");

const minutes = (p: Project) => (p.sleepAfterSeconds ? String(p.sleepAfterSeconds / 60) : "");

/** The project's sleep mode: every service, or each app alone, stops when it gets no request. */
export function SleepCard({ project, services, disabled }: { project: Project; services: Service[]; disabled?: boolean }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(() => minutes(project));
  const [scope, setScope] = useState<SleepScope>(project.sleepScope);
  const alone = services.filter((s) => sleepsAlone(s, services));
  const others = services.filter((s) => !alone.includes(s));
  const blocker =
    scope === "apps"
      ? alone.length === 0
        ? "No app of the project can sleep: it needs a domain, and no published port nor running service that depends on it."
        : undefined
      : sleepBlocker(services);
  // What already sleeps can always be changed or turned off.
  const locked = !!blocker && !(project.sleepAfterSeconds && scope === project.sleepScope);
  const asleep = services.filter((s) => s.sleeping);
  const save = useMutation({
    meta: { error: "Couldn't save sleep mode" },
    mutationFn: (secs: number) => api.setProjectSleep(project.id, secs, scope),
    onSuccess: (p) => {
      qc.setQueryData(["project", project.id], p);
      qc.invalidateQueries({ queryKey: ["services", project.id] });
      setValue(minutes(p));
      toast.success(p.sleepAfterSeconds ? "Sleep mode on" : "Sleep mode off");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(Math.round((Number(value) || 0) * 60));
  };
  return (
    <Section
      id="sleep"
      title={
        <span className="flex items-center gap-2">
          Sleep mode
          {asleep.length > 0 && (
            <Tag className="flex items-center gap-1">
              <Moon className="size-3 text-blue-500" />
              {project.sleepScope === "all" ? "Asleep" : `${asleep.map((s) => s.name).join(", ")} asleep`}
            </Tag>
          )}
        </span>
      }
      description={
        scope === "apps" ? (
          <>
            Stops each app when it's unused; its next request starts it.{" "}
            <Help label="More on sleep mode">
              Databases, workers and the other services keep running. A deploy, a start or a scheduled job wakes the app too.
            </Help>
          </>
        ) : (
          <>
            Stops every service when the apps are unused; the next request starts them.{" "}
            <Help label="More on sleep mode">
              Background jobs don't run while it sleeps. A deploy, a start, a backup or a data query wakes it too.
            </Help>
          </>
        )
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <Segmented size="sm" value={scope} onValueChange={(v) => setScope(v as SleepScope)} aria-label="What sleeps">
          <SegmentedItem value="all" disabled={disabled}>
            <FolderKanban />
            Whole project
          </SegmentedItem>
          <SegmentedItem value="apps" disabled={disabled}>
            <AppWindow />
            Each app alone
          </SegmentedItem>
        </Segmented>
        {scope === "apps" && alone.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Sleep</dt>
            <dd>{names(alone)}</dd>
            {others.length > 0 && (
              <>
                <dt className="text-muted-foreground">Keep running</dt>
                <dd>{names(others)}</dd>
              </>
            )}
          </dl>
        )}
        <div className="flex items-start gap-2">
          <FloatingInput
            label="Sleep after idle (min)"
            type="number"
            min={5}
            max={43200}
            className="w-full max-w-sm"
            placeholder="Never"
            disabled={disabled || locked}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            description={locked ? blocker : "Empty: never."}
          />
          <Button type="submit" variant="outline" disabled={disabled || locked || (value === minutes(project) && (scope === project.sleepScope || !value))} loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Section>
  );
}
