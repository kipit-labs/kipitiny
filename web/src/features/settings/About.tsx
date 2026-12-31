import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpCircle, Container, Database, ExternalLink, Package, RefreshCw } from "lucide-react";
import { Button } from "@kipit-labs/kipitidy/button";
import { ErrorText } from "@/components/common";
import { IconTile } from "@kipit-labs/kipitidy/icon-tile";
import { Loading } from "@kipit-labs/kipitidy/loading";
import { StatCard } from "@kipit-labs/kipitidy/stat-card";
import { Card } from "@kipit-labs/kipitidy/card";
import { Help } from "@/components/help";
import { UpdateButton, UpdateProgress } from "@/features/layout/update";
import { useAccess } from "@/lib/access";
import { formatBytes, timeAgo } from "@/lib/format";
import { api, type Status } from "@/api";
import { SettingsPage } from "./page";

/** The running version, Docker engine and database size, with an on-demand check for a newer release. */
export function Version() {
  const qc = useQueryClient();
  const { admin } = useAccess();
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 15_000 });
  const check = useMutation({
    meta: { error: "Couldn't check for updates" },
    mutationFn: api.checkUpdate,
    onSuccess: (update) => qc.setQueryData<Status>(["status"], (s) => s && { ...s, update }),
  });
  const s = status.data;
  const update = s?.update;

  return (
    <SettingsPage
      actions={
        admin && (
          <Button variant="outline" size="sm" loading={check.isPending} onClick={() => check.mutate()}>
            <RefreshCw data-icon="inline-start" />
            Check for updates
          </Button>
        )
      }
    >
      <ErrorText error={status.error} />
      {!s || !update ? (
        !status.error && <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard
              icon={Package}
              label="kipitiny"
              value={<span className="font-mono">{update.current}</span>}
              hint={update.available ? `${update.latest} available` : update.latest ? "Up to date" : "Not checked yet"}
              tone={update.available ? "warn" : update.latest ? "good" : undefined}
            />
            <StatCard
              icon={Container}
              label="Docker"
              value={s.docker ? <span className="font-mono">{s.docker.version}</span> : "Unreachable"}
              hint={s.docker ? `API ${s.docker.apiVersion}\u2003${s.docker.os}/${s.docker.arch}` : s.dockerError}
              tone={s.docker ? undefined : "bad"}
            />
            <StatCard
              icon={Database}
              label={
                <>
                  Database
                  <Help label="Why the size changes">
                    It includes the write-ahead log (up to about 4 MB), emptied when the manager restarts: no data is lost.
                  </Help>
                </>
              }
              value={s.database ? formatBytes(s.database.sizeBytes + s.database.walBytes) : "—"}
              hint={s.database && `SQLite, ${formatBytes(s.database.walBytes)} in the write-ahead log`}
            />
            <StatCard
              icon={RefreshCw}
              label="Last check"
              value={update.checkedAt ? timeAgo(update.checkedAt) : "never"}
              hint={update.latest && `Latest release ${update.latest}`}
            />
          </div>
          {update.available && (
            <Card className="gap-3 px-4">
              <div className="flex flex-wrap items-start gap-3">
                <IconTile icon={ArrowUpCircle} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-medium">
                    <span className="font-mono">{update.latest}</span> is available
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {update.canApply ? "Apps and databases keep running." : update.reason}
                  </p>
                </div>
                <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1">
                  <Button variant="outline" size="sm" asChild>
                    <a href={`https://github.com/kipit-labs/kipitiny/releases/tag/${update.latest}`} target="_blank" rel="noreferrer">
                      Release notes
                      <ExternalLink data-icon="inline-end" />
                    </a>
                  </Button>
                  <UpdateButton />
                </div>
              </div>
              <UpdateProgress />
            </Card>
          )}
          {update.error && <p className="text-sm text-destructive">{update.error}</p>}
        </>
      )}
    </SettingsPage>
  );
}
