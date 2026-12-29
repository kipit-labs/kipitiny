import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CalendarClock, HardDrive, Pause, Pencil, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Empty } from "@/components/common";
import { SettingRows, SwitchRow } from "@/components/card-parts";
import { Meta, MetaItem } from "@kipit-labs/kipitidy/meta";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { backupPresets, useSentenceCron } from "@/components/cron-field";
import { describeCron } from "@kipit-labs/kipitidy/cron-field";
import { Button } from "@kipit-labs/kipitidy/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@kipit-labs/kipitidy/dialog";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { Sentence, SentenceSelect } from "@kipit-labs/kipitidy/sentence";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { defaultSchedule, defaultTarget } from "@/features/backups/schedule";
import { storageIcon } from "@/features/backups/storage";
import { api, type BackupTarget, type PgDatabase, type Schedule, type ScheduleInput } from "../../api";

function describeRetention(s: ScheduleInput): string {
  const parts = [
    s.keepLast && `last ${s.keepLast}`,
    s.keepDaily && `${s.keepDaily} daily`,
    s.keepWeekly && `${s.keepWeekly} weekly`,
    s.keepMonthly && `${s.keepMonthly} monthly`,
  ].filter(Boolean);
  return parts.length ? `keep ${parts.join(", ")}` : "keep everything";
}

/** A service's backup schedules, or the manager's own without serviceId. */
export function Schedules({ serviceId, targets, databases = [] }: { serviceId?: string; targets: BackupTarget[]; databases?: PgDatabase[] }) {
  const qc = useQueryClient();
  const key = ["schedules", serviceId ?? "manager"];
  const schedules = useQuery({ queryKey: key, queryFn: () => (serviceId ? api.schedules(serviceId) : api.managerSchedules()) });
  const invalidate = () => qc.invalidateQueries({ queryKey: key });
  const toggle = useMutation({
    meta: { error: "Couldn't update the schedule" },
    mutationFn: ({ id, targetId, database, cron, keepLast, keepDaily, keepWeekly, keepMonthly, enabled, verify }: Schedule) =>
      api.updateSchedule(id, { targetId, database, cron, keepLast, keepDaily, keepWeekly, keepMonthly, verify, enabled: !enabled }),
    onSuccess: invalidate,
  });
  const remove = useMutation({ meta: { error: "Couldn't delete the schedule" }, mutationFn: api.deleteSchedule, onSuccess: invalidate });
  const targetOf = (id: string) => targets.find((t) => t.id === id);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Schedules</h3>
        <ScheduleDialog serviceId={serviceId} targets={targets} databases={databases} />
      </div>
      {schedules.data?.length === 0 && (
        <Empty>No schedule: {serviceId ? "this service" : "the manager"} is only backed up manually.</Empty>
      )}
      <ul className="space-y-2">
        {schedules.data?.map((s) => {
          const target = targetOf(s.targetId);
          return (
            <li key={s.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
              <div className={cn("flex min-w-0 items-center gap-3", !s.enabled && "opacity-50")}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted [&>svg]:size-4">
                  {target ? storageIcon(target) : <HardDrive />}
                </span>
                <div className="min-w-0">
                  <span className="font-medium">{describeCron(s.cron, backupPresets)}</span>
                  <span className="text-muted-foreground"> → {target?.name ?? s.targetId}</span>
                  {s.database && <span className="ml-2 font-mono text-xs text-muted-foreground">{s.database}</span>}
                  <Meta className="mt-0.5">
                    <MetaItem icon={Archive}>{describeRetention(s)}</MetaItem>
                    {s.verify && <MetaItem icon={ShieldCheck}>restore-tested</MetaItem>}
                    {s.enabled && s.nextRun && <MetaItem icon={CalendarClock}>next {formatDateTime(s.nextRun)}</MetaItem>}
                  </Meta>
                </div>
              </div>
              <div className="flex gap-0.5">
                <ScheduleDialog serviceId={serviceId} targets={targets} databases={databases} schedule={s} />
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={s.enabled ? "Pause" : "Resume"}
                  aria-label={s.enabled ? "Pause" : "Resume"}
                  onClick={() => toggle.mutate(s)}
                >
                  {s.enabled ? <Pause /> : <Play />}
                </Button>
                <ConfirmDialog
                  trigger={
                    <Button variant="ghost" size="icon-xs" title="Delete" aria-label="Delete" className="text-muted-foreground hover:text-destructive">
                      <Trash2 />
                    </Button>
                  }
                  title="Delete this schedule?"
                  description="Its backups are kept."
                  onConfirm={() => remove.mutate(s.id)}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const formOf = (s?: Schedule) => {
  const { keepLast, keepDaily, keepWeekly, keepMonthly } = s ?? defaultSchedule;
  return {
    // Empty until picked: the default one.
    targetId: s?.targetId ?? "",
    keepLast: String(keepLast),
    keepDaily: String(keepDaily),
    keepWeekly: String(keepWeekly),
    keepMonthly: String(keepMonthly),
  };
};

/** Creates a schedule, or edits `schedule` when given. */
function ScheduleDialog({
  serviceId,
  targets,
  databases,
  schedule,
}: {
  serviceId?: string;
  targets: BackupTarget[];
  databases: PgDatabase[];
  schedule?: Schedule;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cron, setCron] = useState((schedule ?? defaultSchedule).cron);
  const [form, setForm] = useState(() => formOf(schedule));
  const [verify, setVerify] = useState((schedule ?? defaultSchedule).verify);
  // Empty follows the service's own database.
  const [database, setDatabase] = useState(schedule?.database ?? "");
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  // The manager's own backups hold every credential: only an encrypted storage takes them off the server.
  const targetId = form.targetId || (defaultTarget(serviceId ? targets : targets.filter((t) => t.kind === "local" || t.ageRecipient))?.id ?? "local");
  const when = useSentenceCron(cron, setCron, backupPresets);

  const save = useMutation({
    meta: { error: schedule ? "Couldn't update the schedule" : "Couldn't create the schedule" },
    mutationFn: () => {
      const input = {
        targetId,
        database,
        cron,
        keepLast: Number(form.keepLast) || 0,
        keepDaily: Number(form.keepDaily) || 0,
        keepWeekly: Number(form.keepWeekly) || 0,
        keepMonthly: Number(form.keepMonthly) || 0,
        enabled: schedule?.enabled ?? true,
        verify: !!serviceId && verify,
      };
      if (schedule) return api.updateSchedule(schedule.id, input);
      return serviceId ? api.createSchedule(serviceId, input) : api.createManagerSchedule(input);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["schedules", serviceId ?? "manager"] });
      onOpenChange(false);
    },
  });
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    // Opening an edit starts from the schedule as it is now; closing a new one clears it.
    if (next ? schedule : !schedule) {
      setCron((schedule ?? defaultSchedule).cron);
      setForm(formOf(schedule));
      setVerify((schedule ?? defaultSchedule).verify);
      setDatabase(schedule?.database ?? "");
      save.reset();
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {schedule ? (
          <Button variant="ghost" size="icon-xs" title="Edit" aria-label="Edit">
            <Pencil />
          </Button>
        ) : (
          <Button variant="outline" size="xs">
            <Plus data-icon="inline-start" />
            Add schedule
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>{schedule ? "Edit backup schedule" : "New backup schedule"}</DialogTitle>
          </DialogHeader>
          <Sentence>
            Back up {when.select} to{" "}
            <SentenceSelect
              aria-label="Storage"
              value={targetId}
              onValueChange={(targetId) => setForm({ ...form, targetId })}
              options={targets.map((t) => ({
                value: t.id,
                label: (
                  <span className="flex items-center gap-1.5 [&>svg]:size-4 [&>svg]:shrink-0">
                    {storageIcon(t)}
                    {t.name}
                  </span>
                ),
              }))}
            />
            .
          </Sentence>
          {when.input}
          {databases.length > 1 && (
            <FloatingSelect
              label="Database"
              value={database || "-"}
              onValueChange={(v) => setDatabase(v === "-" ? "" : v)}
              options={[
                { value: "-", label: `The service's own (${databases.find((d) => d.main)?.name ?? "main"})` },
                ...databases.filter((d) => !d.main).map((d) => ({ value: d.name, label: <span className="font-mono">{d.name}</span> })),
              ]}
            />
          )}
          <div className="space-y-2">
            <div>
              <p className="text-sm font-medium">Backups to keep</p>
              <p className="text-xs text-muted-foreground">Older ones are deleted. All zeros keeps everything.</p>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <FloatingInput label="Keep last" type="number" min={0} value={form.keepLast} onChange={set("keepLast")} />
              <FloatingInput label="Daily" type="number" min={0} value={form.keepDaily} onChange={set("keepDaily")} />
              <FloatingInput label="Weekly" type="number" min={0} value={form.keepWeekly} onChange={set("keepWeekly")} />
              <FloatingInput label="Monthly" type="number" min={0} value={form.keepMonthly} onChange={set("keepMonthly")} />
            </div>
          </div>
          {serviceId && (
            <SettingRows label="Options">
              <SwitchRow title="Test every backup" description="Restores it into a throwaway container" checked={verify} onCheckedChange={setVerify} />
            </SettingRows>
          )}
          <DialogFooter>
            <Button type="submit" disabled={save.isPending}>
              {schedule ? "Save" : "Add schedule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
