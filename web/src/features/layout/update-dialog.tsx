import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, CircleCheck, CircleX, ExternalLink, Info, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@kipit-labs/kipitidy/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@kipit-labs/kipitidy/collapsible";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@kipit-labs/kipitidy/dialog";
import { Spinner } from "@kipit-labs/kipitidy/spinner";
import { cn } from "@/lib/utils";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { LogoMark } from "@/features/layout/logo";
import { api, type UpdatePreflight, type UpgradeNotice } from "@/api";

type Check = UpdatePreflight["checks"][number];

const titles: Record<Check["id"], string> = {
  version: "New version",
  tasks: "Nothing in progress",
  docker: "Docker",
  backup: "A recent manager backup",
};

/** The same checks when they don't pass. */
const problems: Record<Check["id"], string> = {
  version: "No new version",
  tasks: "Something is in progress",
  docker: "Docker doesn't answer",
  backup: "No recent manager backup",
};

const marks = {
  ok: <CircleCheck className="size-4 text-emerald-600" />,
  warn: <TriangleAlert className="size-4 text-amber-500" />,
  block: <CircleX className="size-4 text-destructive" />,
};

/**
 * Updating the manager, after checking now is a good time: nothing in progress that its restart would cut short,
 * Docker answering, and a recent backup of it. The checks refresh while it's open, so a deploy finishing unblocks it.
 */
export function UpdateDialog({
  trigger,
  current,
  latest,
  notices = [],
  onUpdate,
}: {
  trigger: ReactNode;
  current: string;
  latest: string;
  /** What the new versions do to running servers; a warning must be acknowledged. */
  notices?: UpgradeNotice[];
  onUpdate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const warned = notices.some((n) => n.level === "warning");
  const [ack, setAck] = useState(false);
  const preflight = useQuery({ queryKey: ["update-preflight"], queryFn: api.updatePreflight, enabled: open, refetchInterval: 2_000 });
  const p = preflight.data;
  const failing = p?.checks.filter((c) => c.state !== "ok") ?? [];
  const passed = p?.checks.filter((c) => c.state === "ok") ?? [];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted">
              <LogoMark className="size-6" />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle>Update to {latest}</DialogTitle>
              <p className="flex flex-wrap items-center gap-x-1.5 font-mono text-xs text-muted-foreground">
                {current}
                <ArrowRight aria-label="to" className="size-3" />
                <span className="text-foreground">{latest}</span>
                <a
                  className="ml-2 inline-flex items-center gap-1 font-sans underline-offset-2 hover:underline"
                  href={`https://github.com/kipit-labs/kipitiny/releases/tag/${latest}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  What's new
                  <ExternalLink className="size-3" />
                </a>
              </p>
            </div>
          </div>
          <DialogDescription className="pt-2">
            {notices.length > 0 ? "Apart from what's below, your" : "Your"} apps and databases keep running. If the new version doesn't start, the current one comes back.
          </DialogDescription>
        </DialogHeader>

        {notices.length > 0 && (
          <section className={cn("overflow-hidden rounded-xl border", warned && "border-amber-500/40")}>
            <h3 className={cn("flex items-center gap-2 px-3 py-2 text-sm font-medium", warned ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-muted/50")}>
              {warned ? <TriangleAlert className="size-4 shrink-0" /> : <Info className="size-4 shrink-0" />}
              What this update does
            </h3>
            <ul className="divide-y">
              {notices.map((n, i) => (
                <li key={i} className="px-3 py-2.5 text-sm">
                  {n.text}
                </li>
              ))}
            </ul>
            {warned && (
              <div className="border-t px-3 py-2.5">
                <CheckboxField label="Now is a good time for this" checked={ack} onCheckedChange={setAck} />
              </div>
            )}
          </section>
        )}

        <div className="overflow-hidden rounded-xl border text-sm">
          {!p ? (
            <p className="flex items-center gap-2.5 px-3 py-2.5 text-muted-foreground">
              <Spinner />
              Checking that now is a good time…
            </p>
          ) : (
            <>
              {failing.map((c) => (
                <div key={c.id} className="flex items-start gap-2.5 border-b px-3 py-2.5 last:border-b-0">
                  <span className="mt-0.5 shrink-0">{marks[c.state]}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{problems[c.id]}</p>
                    <p className={cn("text-xs first-letter:uppercase", c.state === "block" ? "text-destructive" : "text-muted-foreground")}>{c.detail}</p>
                    {c.state === "block" && <p className="text-xs text-muted-foreground">Checked again every few seconds.</p>}
                    {c.id === "backup" && (
                      <Link to="/backups?tab=manager" onClick={() => setOpen(false)} className="mt-1.5 inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                        Back up first
                        <ArrowRight className="size-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
              {passed.length > 0 && (
                <Collapsible className="group/passed">
                  <CollapsibleTrigger className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:bg-muted/50">
                    {marks.ok}
                    {failing.length ? `${passed.length} other ${passed.length === 1 ? "check" : "checks"} passed` : "Ready to update"}
                    <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-data-[state=open]/passed:rotate-180" />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <ul className="space-y-1.5 px-3 pb-3 pl-9.5 text-xs">
                      {passed.map((c) => (
                        <li key={c.id}>
                          {titles[c.id]} <span className="text-muted-foreground">({c.detail})</span>
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Later</Button>
          </DialogClose>
          <Button
            disabled={!p?.ready || (warned && !ack)}
            onClick={() => {
              setOpen(false);
              onUpdate();
            }}
          >
            Update now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
