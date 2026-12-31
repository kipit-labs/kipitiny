import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleArrowUp, LoaderCircle } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "@kipit-labs/kipitidy/button";
import { UpdateDialog } from "@/features/layout/update-dialog";
import { useSidebar } from "@kipit-labs/kipitidy/sidebar";
import { cn } from "@/lib/utils";
import { api, type Status } from "@/api";

const UPDATE_GIVE_UP_MS = 10 * 60_000;

type ManagerUpdate = { info?: Status["update"]; updating: boolean; starting: boolean; start: () => void };

const UpdateContext = createContext<ManagerUpdate>({ updating: false, starting: false, start: () => {} });

/** Starts the manager's update and follows its restart, for every place that offers it: a phone's sidebar is unmounted once closed. */
export function UpdateProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 15_000 });
  const info = status.data?.update;
  const [waiting, setWaiting] = useState(false);
  const from = useRef("");
  const apply = useMutation({
    meta: { error: "Couldn't start the update" },
    mutationFn: api.applyUpdate,
    onSuccess: (u) => {
      from.current = u.current;
      setWaiting(true);
    },
  });
  const updating = waiting || !!info?.updating;

  // The manager goes away while it's replaced: reload once another version
  // answers. The same version answering after an outage means the new one
  // failed its health check and the previous one was restored.
  useEffect(() => {
    if (!updating) return;
    const start = Date.now();
    const version = from.current || info?.current;
    let wentDown = false;
    const stop = (message: string) => {
      setWaiting(false);
      toast.error(message, { description: "The manager's log has the details." });
    };
    const id = setInterval(async () => {
      try {
        const s = await api.status();
        if (s.version !== version) {
          clearInterval(id); // asked once when the page has unsaved changes
          return window.location.reload();
        }
        qc.setQueryData(["status"], s); // moves the download bar
        if (wentDown) stop("The update failed; the previous version was restored");
        else if (!s.update.updating && s.update.error) setWaiting(false);
      } catch {
        wentDown = true;
        // The restart can begin before a status without the download was read.
        qc.setQueryData<Status>(["status"], (s) => s && { ...s, update: { ...s.update, download: undefined } });
      }
      if (Date.now() - start > UPDATE_GIVE_UP_MS) stop("The update is taking too long");
    }, 1000);
    return () => clearInterval(id);
  }, [updating]); // runs per update attempt, not per status refresh

  return <UpdateContext.Provider value={{ info, updating, starting: apply.isPending, start: () => apply.mutate() }}>{children}</UpdateContext.Provider>;
}

/** How far the running update is; nothing without one. */
export function UpdateProgress() {
  const { info, updating } = useContext(UpdateContext);
  if (!info || (!updating && !info.download)) return null;
  if (info.download) return <DownloadBar version={info.latest} {...info.download} />;
  return (
    <div className="flex items-center gap-2">
      <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
      <span>Updating to {info.latest}. The page reloads when it's done.</span>
    </div>
  );
}

/** Opens the checks before the update; nothing while one runs, or when the manager can't update itself. */
export function UpdateButton({ className }: { className?: string }) {
  const { info, updating, starting, start } = useContext(UpdateContext);
  if (!info?.available || !info.canApply || updating) return null;
  return (
    <UpdateDialog
      trigger={
        <Button size="sm" className={className} disabled={starting}>
          Update now
        </Button>
      }
      current={info.current}
      latest={info.latest!}
      notices={info.notices}
      onUpdate={start}
    />
  );
}

/** The sidebar's offer of a newer version, one line: what it changes and its checks are in the dialog, or on About when it can't be applied from here. */
export function UpdateNotice() {
  const { info: update, updating, starting, start } = useContext(UpdateContext);
  const { setOpenMobile } = useSidebar();
  if (!update || (!update.available && !updating)) return null;
  if (update.download || updating)
    return (
      <div className="px-2 text-xs group-data-[collapsible=icon]:[&_span]:sr-only">
        <UpdateProgress />
      </div>
    );
  const row = "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0";
  const line = (
    <>
      <CircleArrowUp className={cn("-ml-0.5 size-3.5 shrink-0", update.error ? "text-destructive" : "text-sky-500")} />
      <span className="group-data-[collapsible=icon]:sr-only">{update.error ? "Update failed" : "Update available"}</span>
      <span className="ml-auto truncate font-mono text-[11px] font-normal text-muted-foreground group-data-[collapsible=icon]:hidden">{update.latest}</span>
    </>
  );
  if (!update.canApply || update.error)
    return (
      <Link to="/about" onClick={() => setOpenMobile(false)} className={row}>
        {line}
      </Link>
    );
  return (
    <UpdateDialog
      trigger={
        <button type="button" className={row} disabled={starting}>
          {line}
        </button>
      }
      current={update.current}
      latest={update.latest!}
      notices={update.notices}
      onUpdate={start}
    />
  );
}

function DownloadBar({ version, bytes, totalBytes }: { version?: string; bytes: number; totalBytes: number }) {
  const percent = Math.floor((100 * bytes) / totalBytes);
  return (
    <div>
      <div className="flex items-center gap-2">
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
        <span>Downloading {version}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Image download"
        aria-valuenow={percent}
        className="mt-2 h-1 overflow-hidden rounded-full bg-border"
      >
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
