import { ChevronDown, Layers, Maximize2, Minimize2 } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import { Button } from "@kipit-labs/kipitidy/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@kipit-labs/kipitidy/dropdown-menu";
import { EmptyState } from "@kipit-labs/kipitidy/empty-state";
import { paneColumns, paneList, usePaneLayout } from "@kipit-labs/kipitidy/pane-layout";
import { Panes, type Pane } from "@kipit-labs/kipitidy/panes";
import { ServiceIcon } from "@/components/service-icon";
import { download, LogToolbar, useWrap } from "@/features/services/log-toolbar";
import { JumpToLatest, lineTone, logBox, logColors, LogText, useStickToBottom } from "@/features/services/logs";
import { logReader, logTime, matches, type LevelFilter, type LogEntry } from "@/lib/logs";
import { cn } from "@/lib/utils";
import { api, type LogLine, type Service } from "@/api";

/** Kept for each service: a talkative one doesn't push out the others' lines. */
const MAX_LINES = 1000;

/** By service ID, in the order they came. */
type Lines = Record<string, LogEntry[]>;
/** What a pane shows: some services by ID, or every one, those added later included. */
type Shown = "all" | string[];

function useProjectLogs(projectId: string) {
  const [lines, setLines] = useState<Lines>({});
  const [closed, setClosed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setClosed(false);
    let read = logReader();
    let buffer: LogEntry[] = [];
    let fresh = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const [batch, restart] = [buffer, fresh];
      buffer = [];
      fresh = false;
      setLines((old) => {
        const all = restart ? {} : { ...old };
        for (const id of new Set(batch.map((l) => l.service!))) {
          all[id] = [...(all[id] ?? []), ...batch.filter((l) => l.service === id)].slice(-MAX_LINES);
        }
        return all;
      });
    };
    const es = new EventSource(api.projectLogsUrl(projectId));
    es.onopen = () => {
      // The browser connects again by itself, and gets the last lines again.
      read = logReader();
      buffer = [];
      fresh = true;
    };
    es.onmessage = (e) => {
      buffer.push(read(JSON.parse(e.data) as LogLine));
      timer ??= setTimeout(flush, 100);
    };
    es.onerror = () => es.readyState === EventSource.CLOSED && setClosed(true);
    return () => {
      es.close();
      clearTimeout(timer);
    };
  }, [projectId, attempt]);
  return { lines, clear: () => setLines({}), closed, reconnect: () => setAttempt((n) => n + 1) };
}

/** Several services' lines as one list, in the order they came. */
function merge(lines: Lines, ids: string[]): LogEntry[] {
  const lists = ids.flatMap((id) => (lines[id] ? [lines[id]] : []));
  return lists.length === 1 ? lists[0] : lists.flat().sort((a, b) => a.id - b.id);
}

/** The live logs of a project's services, in panes the user arranges: the layout is kept in this browser. */
export function ProjectLogs({ projectId, name, services }: { projectId: string; name: string; services: Service[] }) {
  const { lines: live, clear, closed, reconnect } = useProjectLogs(projectId);
  const [paused, setPaused] = useState<Lines | null>(null);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [wrap, setWrap] = useWrap();
  const [full, setFull] = useState(false);
  const [layout, setLayout] = usePaneLayout<Shown>({
    storageKey: `kipitiny.logs.${projectId}`,
    initial: () => paneColumns<Shown>(services.length ? services.slice(0, 3).map((s) => [s.id]) : ["all"]),
    restore: (v) => {
      if (v === "all") return v;
      const kept = Array.isArray(v) ? v.filter((id) => services.some((s) => s.id === id)) : [];
      return kept.length ? kept : null;
    },
  });
  useEffect(() => {
    if (!full) return;
    // An open menu takes its own Escape.
    const leave = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setFull(false);
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [full]);

  const lines = paused ?? live;
  const q = query.trim().toLowerCase();
  const visible = useMemo(() => Object.fromEntries(Object.entries(lines).map(([id, ls]) => [id, ls.filter((l) => matches(l, level, q))])), [lines, level, q]);
  const of = (shown: Shown) => (shown === "all" ? services : services.filter((s) => shown.includes(s.id)));
  const label = (shown: Shown) => (shown === "all" ? "All services" : of(shown).map((s) => s.name).join(", ") || "No service");
  const shownIds = new Set(paneList(layout).flatMap((p) => of(p.value).map((s) => s.id)));
  const downloaded = merge(visible, [...shownIds]);

  if (services.length === 0) return <EmptyState icon={Layers} title="No services yet" description="Their logs show here together." />;
  return (
    <section aria-label="Logs" className={cn("flex flex-col gap-3", full && "fixed inset-0 z-40 bg-background p-3")}>
      <LogToolbar
        query={query}
        onQuery={setQuery}
        level={level}
        onLevel={setLevel}
        paused={!!paused}
        onPause={() => setPaused(paused ? null : live)}
        wrap={wrap}
        onWrap={setWrap}
        onDownload={downloaded.length > 0 && (() => download(name, downloaded.map((l) => `${l.time} ${l.container} ${l.plain}`)))}
        onClear={
          Object.keys(live).length > 0 &&
          (() => {
            clear();
            setPaused(null);
          })
        }
        actions={
          <Button variant="ghost" size="icon-sm" title={full ? "Leave full screen" : "Full screen"} onClick={() => setFull(!full)}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </Button>
        }
      />
      {closed && (
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          Stream closed
          <Button variant="link" size="xs" className="h-auto p-0" onClick={reconnect}>
            Reconnect
          </Button>
        </p>
      )}
      <div className={cn("min-h-0", full && "flex-1 max-md:overflow-y-auto")}>
        <Panes
          layout={layout}
          onLayoutChange={setLayout}
          paneLabel={label}
          newValue={() => {
            const next = services.find((s) => !shownIds.has(s.id));
            return next ? [next.id] : "all";
          }}
          title={(pane) => <PaneTitle pane={pane} services={services} label={label(pane.value)} lines={lines} />}
          className={full ? "md:h-full" : "md:h-[calc(100svh-22rem)] md:min-h-96"}
        >
          {({ value }) => <PaneLines lines={visible} services={of(value)} all={services} query={q} wrap={wrap} filtered={level !== "all" || !!q} />}
        </Panes>
      </div>
    </section>
  );
}

/** Which services a pane shows, and how many errors they logged. */
function PaneTitle({ pane, services, label, lines }: { pane: Pane<Shown>; services: Service[]; label: string; lines: Lines }) {
  const { value, setValue } = pane;
  const shown = services.filter((s) => value === "all" || value.includes(s.id));
  const errors = shown.reduce((n, s) => n + (lines[s.id]?.filter((l) => l.level === "error" && !l.continued).length ?? 0), 0);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" title="Choose the services" className="min-w-0 shrink justify-start px-1.5">
            {shown.length < 4 && shown.map((s) => <ServiceIcon key={s.id} service={s} className="size-4 shrink-0" />)}
            <span className="truncate">{label}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuCheckboxItem checked={value === "all"} onSelect={(e) => e.preventDefault()} onCheckedChange={() => setValue("all")}>
            All services
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          {services.map((s) => (
            <DropdownMenuCheckboxItem
              key={s.id}
              checked={value !== "all" && value.includes(s.id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => {
                const ids = value === "all" ? [] : value;
                const next = on ? [...ids, s.id] : ids.filter((id) => id !== s.id);
                // A pane always shows something.
                if (next.length) setValue(next);
              }}
            >
              <ServiceIcon service={s} className="size-4" />
              {s.name}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {errors > 0 && (
        <span title={errors === 1 ? "1 error" : `${errors} errors`} className="rounded-full bg-red-500/15 px-1.5 text-xs text-red-600 tabular-nums dark:text-red-400">
          {errors}
          <span className="sr-only">{errors === 1 ? " error" : " errors"}</span>
        </span>
      )}
    </>
  );
}

function PaneLines({ lines, services, all, query, wrap, filtered }: { lines: Lines; services: Service[]; all: Service[]; query: string; wrap: boolean; filtered: boolean }) {
  const ids = services.map((s) => s.id).join();
  const shown = useMemo(() => merge(lines, ids.split(",")), [lines, ids]);
  const names = useMemo(() => new Map(all.map((s, i) => [s.id, { name: s.name, color: logColors[i % logColors.length] }])), [all]);
  const scroll = useStickToBottom<HTMLDivElement>(shown);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroll.ref} onScroll={scroll.onScroll} className={cn(logBox, "min-h-0 flex-1 rounded-none dark:ring-0")}>
        {shown.length === 0 ? (
          <p className="px-3 text-neutral-500">{filtered ? "No line matches the filters." : "No logs yet."}</p>
        ) : (
          <div className={cn(!wrap && "w-max min-w-full")}>
            {shown.map((l) => {
              const from = services.length > 1 ? names.get(l.service!) : undefined;
              return <Line key={l.id} line={l} name={from?.name} color={from?.color} query={query} wrap={wrap} />;
            })}
          </div>
        )}
      </div>
      {!scroll.atBottom && <JumpToLatest onClick={scroll.toBottom} />}
    </div>
  );
}

// Up to thousands on screen, several times a second: only new ones are drawn.
const Line = memo(function Line({ line: l, name, color, query, wrap }: { line: LogEntry; name?: string; color?: string; query: string; wrap: boolean }) {
  return (
    <div className={cn("border-l-2 pr-3 pl-2.5", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre", lineTone[l.level ?? "none"])}>
      <span className="text-neutral-500 select-none" title={l.time}>
        {logTime(l.time)}{" "}
      </span>
      {name && (
        <span className="font-medium select-none" style={{ color }}>
          {name}{" "}
        </span>
      )}
      <LogText segments={l.segments} query={query} />
    </div>
  );
});
