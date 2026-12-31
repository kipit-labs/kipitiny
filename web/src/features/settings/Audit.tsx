import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorText } from "@/components/common";
import { SearchBox } from "@/components/search-box";
import { Button } from "@kipit-labs/kipitidy/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import { formatDateTime, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { api, type AuditEntry, type AuditFilter } from "@/api";
import { SettingsPage } from "./page";

const PAGE = 100;

// One grid for the header row and the entries: on phones, who and when fold under the action.
const cols = "grid grid-cols-[1fr_auto] items-baseline gap-x-4 sm:grid-cols-[6rem_10rem_1fr_4.5rem]";

export function Audit() {
  const [q, setQ] = useState("");
  const [actor, setActor] = useState("all");
  const [result, setResult] = useState("all");
  const filter: AuditFilter = { q: q.trim(), actor: actor === "all" ? "" : actor, result: result === "all" ? "" : (result as "ok" | "failed") };
  const actors = useQuery({ queryKey: ["audit-actors"], queryFn: api.auditActors });
  const audit = useInfiniteQuery({
    queryKey: ["audit", filter],
    queryFn: ({ pageParam }) => api.audit({ ...filter, before: pageParam, limit: String(PAGE) }),
    initialPageParam: "",
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1].id : undefined),
    placeholderData: keepPreviousData,
    // Someone reading older pages doesn't need them fetched again and again.
    refetchInterval: (query) => ((query.state.data?.pages.length ?? 0) > 1 ? false : 15_000),
  });
  const rows = audit.data?.pages.flat();

  return (
    <SettingsPage>
      {/* Sticks under the page header; bleeds to the page edges. */}
      <div className="sticky top-14 z-10 -mx-4 -mt-6 border-b bg-background/95 px-4 pt-4 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Search actions, targets and errors" className="w-full sm:w-auto sm:flex-1" />
          <Select value={actor} onValueChange={setActor}>
            <SelectTrigger size="sm" aria-label="Who" className="min-w-36 max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {actors.data?.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={result} onValueChange={setResult}>
            <SelectTrigger size="sm" aria-label="Result" className="min-w-32 max-sm:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any result</SelectItem>
              <SelectItem value="ok">Succeeded</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className={cn(cols, "mt-3 py-2 text-xs font-medium text-muted-foreground")}>
          <span className="max-sm:hidden">When</span>
          <span className="max-sm:hidden">Who</span>
          <span>
            Action
            {rows && (
              <span className="ml-2 font-normal">
                {rows.length}
                {audit.hasNextPage && "+"} {rows.length === 1 ? "entry" : "entries"}
              </span>
            )}
          </span>
          <span className="text-right">Result</span>
        </div>
      </div>

      <ErrorText error={audit.error} />
      {rows?.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {filter.q || filter.actor || filter.result ? "Nothing matches these filters." : "Nothing yet."}
        </p>
      ) : (
        <ul className="-mt-6 divide-y text-sm">
          {rows?.map((e) => (
            <AuditRow key={e.id} entry={e} />
          ))}
        </ul>
      )}
      {audit.hasNextPage ? (
        <Button variant="outline" size="sm" loading={audit.isFetchingNextPage} onClick={() => audit.fetchNextPage()}>
          Load more
        </Button>
      ) : (
        !!rows?.length && <p className="text-center text-xs text-muted-foreground">Kept for 90 days.</p>
      )}
    </SettingsPage>
  );
}

function AuditRow({ entry: e }: { entry: AuditEntry }) {
  const when = (
    <span title={formatDateTime(e.createdAt)} className="whitespace-nowrap">
      {timeAgo(e.createdAt)}
    </span>
  );
  return (
    <li className={cn(cols, "py-3")}>
      <span className="text-muted-foreground max-sm:hidden">{when}</span>
      <span className="truncate max-sm:hidden">{e.actor}</span>
      <div className="min-w-0">
        <p className="font-mono text-xs break-all">
          {e.action}
          {e.target && <span className="text-muted-foreground"> {e.target}</span>}
        </p>
        {e.error && <p className="mt-1 text-xs text-destructive">{e.error}</p>}
        <p className="mt-0.5 text-xs text-muted-foreground sm:hidden">
          {e.actor}&emsp;{when}
        </p>
      </div>
      <span className="text-right">
        <span
          className={cn(
            "rounded-full px-2 py-0.5 font-mono text-xs",
            e.status >= 400
              ? "bg-destructive/10 text-destructive"
              : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
          )}
        >
          {e.status}
        </span>
      </span>
    </li>
  );
}
