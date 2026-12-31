import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Clock, GitCommitHorizontal, Package, Rocket, Search, Timer, UserRound } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { EmptyState } from "@kipit-labs/kipitidy/empty-state";
import { Input } from "@kipit-labs/kipitidy/input";
import { Meta, MetaItem } from "@kipit-labs/kipitidy/meta";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import { ErrorText, StateBadge, triggeredBy } from "@/components/common";
import { ServiceIconTile } from "@/components/service-icon";
import { PageBody, PageHeader } from "@/features/layout/page-header";
import { shortImage } from "@/features/services/deployments";
import { byDay, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { api, type RecentDeployment } from "@/api";

/** The newest deployments of every project; each opens in its service. */
export function DeploymentsPage() {
  const deployments = useQuery({
    queryKey: ["deployments", "recent"],
    queryFn: api.recentDeployments,
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === "running") ? 1_000 : 10_000),
  });
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | RecentDeployment["status"]>("all");
  const [project, setProject] = useState("all");
  const all = deployments.data ?? [];
  const projects = [...new Map(all.map((d) => [d.projectId, d.projectName]))].sort((a, b) => a[1].localeCompare(b[1]));
  const needle = q.trim().toLowerCase();
  const rows = all.filter(
    (d) =>
      (status === "all" || d.status === status) &&
      (project === "all" || d.projectId === project) &&
      (!needle || `${d.projectName} / ${d.serviceName} ${d.image} ${d.gitCommit ?? ""} ${triggeredBy(d.triggeredBy)}`.toLowerCase().includes(needle)),
  );

  return (
    <>
      <PageHeader crumbs={[{ label: "Deployments" }]} />
      <PageBody>
        <ErrorText error={deployments.error} />
        {all.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search services, images, people" aria-label="Search" className="pl-9" />
            </div>
            <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <SelectTrigger aria-label="Status" className="min-w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any status</SelectItem>
                <SelectItem value="succeeded">Succeeded</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
                <SelectItem value="running">Running</SelectItem>
                <SelectItem value="skipped">Skipped</SelectItem>
              </SelectContent>
            </Select>
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger aria-label="Project" className="min-w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {projects.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {deployments.isSuccess && all.length === 0 && <EmptyState icon={Rocket} title="No deployments yet" description="Deploy a service to follow it here, with those of your other projects." />}
        {all.length > 0 && rows.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">No deployment matches these filters.</p>}
        {byDay(rows).map(([day, rows]) => (
          <section key={day} aria-label={day} className="space-y-2">
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{day}</h2>
            <ul className="divide-y overflow-hidden rounded-xl border">
              {rows.map((d) => (
                <Row key={d.id} deployment={d} />
              ))}
            </ul>
          </section>
        ))}
      </PageBody>
    </>
  );
}

function Row({ deployment: d }: { deployment: RecentDeployment }) {
  const end = d.finishedAt ? new Date(d.finishedAt).getTime() : Date.now();
  const took = formatDuration(Math.max(0, end - new Date(d.createdAt).getTime()));
  return (
    <li>
      <Link
        to={`/services/${d.serviceId}?tab=deployments&deployment=${d.id}`}
        className="group flex items-center gap-3 px-4 py-3 transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
      >
        <ServiceIconTile service={{ icon: d.serviceIcon, kind: d.serviceKind, image: d.image }} className="size-9" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            <span className="text-muted-foreground">{d.projectName} / </span>
            {d.serviceName}
          </p>
          <Meta className="mt-0.5">
            <MetaItem icon={Clock}>{new Date(d.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</MetaItem>
            <MetaItem icon={Timer}>{took}</MetaItem>
            {d.gitCommit ? <MetaItem icon={GitCommitHorizontal}>{d.gitCommit.slice(0, 7)}</MetaItem> : <MetaItem icon={Package}>{shortImage(d.image)}</MetaItem>}
            {d.triggeredBy && <MetaItem icon={UserRound}>{triggeredBy(d.triggeredBy)}</MetaItem>}
          </Meta>
          {d.error && <p className={cn("mt-0.5 truncate text-xs", d.status === "skipped" ? "text-pink-600 dark:text-pink-400" : "text-destructive")}>{d.error}</p>}
        </div>
        {d.status !== "succeeded" && <StateBadge state={d.status === "running" ? "deploying" : d.status} />}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </li>
  );
}
