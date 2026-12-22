import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, HardDrive, History, Pencil, Power, TriangleAlert, Upload } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Empty } from "@/components/common";
import { storageIcon } from "@/features/backups/storage";
import { formatBytes, formatDateTime, timeAgo } from "@/lib/format";
import type { BackupTarget, PgDatabase } from "@/api";
import { Button } from "@kipit-labs/kipitidy/button";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { DateField } from "@kipit-labs/kipitidy/date-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@kipit-labs/kipitidy/dialog";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { Meta, MetaItem } from "@kipit-labs/kipitidy/meta";
import { BackupProgress } from "./backup-now-dialog";
import { momentOf, recoveryApi, type Recovery } from "./recovery";

const days = (n: number) => (n === 1 ? "day" : `${n} days`);

/** A PostgreSQL service's point-in-time recovery: turn it on, see how far back it goes, recover to a moment. */
export function RecoveryCard({
  serviceId,
  name,
  targets,
  databases = [],
  canEdit,
}: {
  serviceId: string;
  name: string;
  targets: BackupTarget[];
  databases?: PgDatabase[];
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const key = ["recovery", serviceId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => recoveryApi.get(serviceId),
    // Quicker while something is about to change: turning off, or the first base backup.
    refetchInterval: (q) => (q.state.data?.turningOff || (q.state.data?.enabled && !q.state.data.ranges.length) ? 2_000 : 15_000),
  });
  const off = useMutation({
    meta: { error: "Couldn't turn point-in-time recovery off" },
    mutationFn: () => recoveryApi.set(serviceId, { enabled: false, targetId: "", days: 0 }),
    onSuccess: (r) => qc.setQueryData(key, r),
  });
  const r = q.data;
  if (!r) return null;
  const target = targets.find((t) => t.id === r.targetId);
  const last = r.ranges.at(-1);

  return (
    <section aria-label="Point-in-time recovery" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Point-in-time recovery</h3>
        {canEdit && r.enabled && r.ranges.length > 0 && <RecoverDialog serviceId={serviceId} name={name} recovery={r} databases={databases} />}
        {canEdit && !r.enabled && !r.turningOff && r.supported && (
          <SettingsDialog serviceId={serviceId} targets={targets}>
            <Button variant="outline" size="xs">
              <History data-icon="inline-start" />
              Turn on
            </Button>
          </SettingsDialog>
        )}
      </div>
      {!r.enabled ? (
        <Empty>
          {r.turningOff
            ? "Turning off: deleting what it stored. This waits for the database to run."
            : r.supported
              ? "Off. It stores every change as it happens, to go back to any second rather than to the last backup."
              : "It needs PostgreSQL 15 or later."}
        </Empty>
      ) : (
        <div className="space-y-2 rounded-lg border px-3 py-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted [&>svg]:size-4">
                {target ? storageIcon(target) : <HardDrive />}
              </span>
              <div className="min-w-0">
                <span className="font-medium">Any moment of the last {days(r.days)}</span>
                <span className="text-muted-foreground"> → {target?.name ?? r.targetId}</span>
                <Meta className="mt-0.5">
                  {last ? (
                    <MetaItem icon={CalendarClock}>stored up to {timeAgo(last.until)}</MetaItem>
                  ) : (
                    <MetaItem icon={CalendarClock}>{r.baseRunning ? "making the first full copy" : "waiting for the first full copy"}</MetaItem>
                  )}
                  <MetaItem icon={HardDrive}>{formatBytes(r.sizeBytes)} stored</MetaItem>
                  {r.pendingBytes > 0 && <MetaItem icon={Upload}>{formatBytes(r.pendingBytes)} waiting</MetaItem>}
                </Meta>
              </div>
            </div>
            {canEdit && (
              <div className="flex gap-0.5">
                <SettingsDialog serviceId={serviceId} targets={targets} recovery={r}>
                  <Button variant="ghost" size="icon-xs" title="Edit" aria-label="Edit point-in-time recovery">
                    <Pencil />
                  </Button>
                </SettingsDialog>
                <ConfirmDialog
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="Turn off"
                      aria-label="Turn off point-in-time recovery"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Power />
                    </Button>
                  }
                  title="Turn off point-in-time recovery?"
                  description="What it stored is deleted: you can't go back to those moments anymore. The backups in the history are kept."
                  confirmLabel="Turn off"
                  onConfirm={() => off.mutate()}
                />
              </div>
            )}
          </div>
          {r.error && (
            <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                Failing{r.failingSince && ` since ${formatDateTime(r.failingSince)}`}: {r.error}. Changes wait on the server's disk; past{" "}
                {formatBytes(r.limitBytes)}, PostgreSQL drops the oldest and there is a gap.
              </span>
            </p>
          )}
          {r.ranges.length > 1 && (
            <div className="text-xs text-muted-foreground">
              There are gaps. It can go back to:
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {r.ranges.map((x) => (
                  <li key={x.from}>
                    {formatDateTime(x.from)} – {formatDateTime(x.until)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Turns it on, or changes `recovery` when given. */
function SettingsDialog({ serviceId, targets, recovery, children }: { serviceId: string; targets: BackupTarget[]; recovery?: Recovery; children: ReactNode }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [keep, setKeep] = useState("7");
  const save = useMutation({
    meta: { error: "Couldn't save point-in-time recovery" },
    mutationFn: () => recoveryApi.set(serviceId, { enabled: true, targetId, days: Number(keep) }),
    onSuccess: (r) => {
      qc.setQueryData(["recovery", serviceId], r);
      setOpen(false);
    },
  });
  const onOpenChange = (next: boolean) => {
    if (next) {
      // Off the server when possible: a copy beside the database is lost with it.
      setTargetId(recovery?.targetId ?? (targets.find((t) => t.kind !== "local") ?? targets[0])?.id ?? "");
      setKeep(String(recovery?.days ?? 7));
    }
    setOpen(next);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{recovery ? "Edit point-in-time recovery" : "Turn on point-in-time recovery"}</DialogTitle>
            <DialogDescription>
              A full copy of the database goes to the storage every day, and its changes every 5 minutes. PostgreSQL isn't restarted. Expect up to{" "}
              {days(Number(keep) + 1 || 8)} of full copies there.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FloatingSelect
              label="Storage"
              value={targetId}
              onValueChange={setTargetId}
              options={targets.map((t) => ({
                value: t.id,
                label: (
                  <span className="flex items-center gap-2 [&>svg]:size-4">
                    {storageIcon(t)}
                    {t.name}
                  </span>
                ),
              }))}
            />
            <FloatingInput label="Days to go back" type="number" min={1} max={30} required value={keep} onChange={(e) => setKeep(e.target.value)} />
          </div>
          {targets.find((t) => t.id === targetId)?.kind === "local" && (
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
              Local disk: this fills the manager's own disk, and is lost with it.
            </p>
          )}
          <DialogFooter>
            <Button type="submit" loading={save.isPending} disabled={!targetId}>
              {recovery ? "Save" : "Turn on"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Picks a past moment and makes a backup of the database as it was then. */
function RecoverDialog({ serviceId, name, recovery, databases }: { serviceId: string; name: string; recovery: Recovery; databases: PgDatabase[] }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [database, setDatabase] = useState("");
  const [started, setStarted] = useState<string | null>(null);
  const moment = momentOf(day, time, recovery.ranges);
  const recover = useMutation({
    meta: { error: "Couldn't start the recovery" },
    mutationFn: (at: Date) => recoveryApi.recover(serviceId, at, database.trim()),
    onSuccess: (b) => setStarted(b.id),
  });
  const onOpenChange = (next: boolean) => {
    if (next) {
      const at = new Date();
      setDay(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`);
      setTime(`${pad(at.getHours())}:${pad(at.getMinutes())}:00`);
      setDatabase(databases.find((d) => d.main)?.name ?? "");
      setStarted(null);
    } else qc.invalidateQueries({ queryKey: ["backups"] });
    setOpen(next);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <History data-icon="inline-start" />
          Go back to…
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        {started ? (
          <BackupProgress id={started} what={name} onClose={() => onOpenChange(false)} />
        ) : (
          <form
            className="contents"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (moment instanceof Date) recover.mutate(moment);
            }}
          >
            <DialogHeader>
              <DialogTitle>Go back to a moment</DialogTitle>
              <DialogDescription>
                This makes a backup of {name} as it was then. The live database doesn't change: check the backup, then restore it like any other.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <DateField label="Day" value={day} onChange={setDay} />
              <FloatingInput
                label="Time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                description={`Your time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
                error={typeof moment === "string" ? moment : undefined}
              />
              <FloatingInput
                label="Database"
                className="sm:col-span-2"
                inputClassName="font-mono"
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
                description="It may be one that was dropped since."
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Kept since {formatDateTime(recovery.ranges[0].from)}. The server needs free disk for a second copy of its databases while this runs.
            </p>
            <DialogFooter>
              <Button type="submit" loading={recover.isPending} disabled={!(moment instanceof Date)}>
                Make the backup
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
