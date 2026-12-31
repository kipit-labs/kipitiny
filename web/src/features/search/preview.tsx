import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FolderKanban, Rocket, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@kipit-labs/kipitidy/button";
import { useUnsaved } from "@kipit-labs/kipitidy/save-bar";
import { api, type TopoProject, type TopoService } from "@/api";
import { stateColors } from "@/components/common";
import { ServiceIcon, ServiceIconTile } from "@/components/service-icon";
import { issueText, serviceIssue, serviceState } from "@/features/map/topology";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { shortcuts } from "./shortcuts";

export function StateDot({ svc }: { svc: TopoService }) {
  const state = serviceState(svc);
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      {state}
      <span className={cn("size-1.5 rounded-full", stateColors[state] ?? "bg-muted-foreground/50")} />
    </span>
  );
}

function Title({ icon, name, detail }: { icon: ReactNode; name: string; detail?: string }) {
  return (
    <div className="flex items-center gap-3">
      {icon}
      <div className="min-w-0">
        <p className="truncate font-medium">{name}</p>
        {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
      </div>
    </div>
  );
}

const Tile = ({ icon: Icon }: { icon: LucideIcon }) => (
  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
    <Icon className="size-4" />
  </span>
);

export function ServicePreview({ svc, project, onClose }: { svc: TopoService; project: TopoProject; onClose: () => void }) {
  const { can } = useAccess();
  const unsaved = useUnsaved();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const deploy = useMutation({
    meta: { error: "Couldn't start the deployment" },
    mutationFn: () => api.deploy(svc.id),
    onSuccess: () => {
      for (const queryKey of [["service", svc.id], ["deployments", svc.id], ["topology"]]) qc.invalidateQueries({ queryKey });
      onClose();
      navigate(`/services/${svc.id}?tab=deployments`);
    },
  });
  const live = svc.containers.filter((c) => !c.retired);
  const deploying = serviceState(svc) === "deploying";
  const issue = serviceIssue(svc);
  return (
    <div className="flex min-h-full flex-col gap-3 text-sm">
      <Title icon={<ServiceIconTile service={svc} />} name={svc.name} detail={project.name} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs *:[dd]:truncate *:[dd]:text-right *:[dt]:text-muted-foreground">
        <dt>State</dt>
        <dd className="flex justify-end"><StateDot svc={svc} /></dd>
        <dt>Replicas</dt>
        <dd>{`${live.filter((c) => c.state === "running").length}/${svc.replicas}`}</dd>
        <dt>Domain</dt>
        <dd>
          {svc.domain ? (
            <a href={`https://${svc.domain}`} target="_blank" rel="noreferrer" className="flex items-center justify-end gap-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              <span className="truncate">{svc.domain}</span>
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
            </a>
          ) : (
            "private"
          )}
        </dd>
        <dt>Image</dt>
        <dd className="font-mono" title={svc.image}>{svc.image}</dd>
      </dl>
      {issue && <p className={cn("line-clamp-2 text-xs", issueText[issue.tone])}>{issue.text}</p>}
      <div className="-mx-2 mt-auto grid gap-1">
        {shortcuts(svc, (p) => can(project.id, p)).map(({ tab, label, icon: Icon }) => (
          <Button key={tab} asChild variant="ghost" size="sm" className="justify-start">
            <Link to={`/services/${svc.id}?tab=${tab}`} onClick={onClose}>
              <Icon className="text-muted-foreground" />
              {label}
            </Link>
          </Button>
        ))}
      </div>
      {/* With unsaved changes on the page behind, its own button asks first. */}
      {svc.preview !== "only" && !unsaved && can(project.id, "deploy") && (
        <Button size="sm" className="w-full" loading={deploy.isPending || deploying} onClick={() => deploy.mutate()}>
          <Rocket data-icon="inline-start" />
          {deploying ? "Deploying" : "Deploy"}
        </Button>
      )}
    </div>
  );
}

export function ProjectPreview({ project, onClose }: { project: TopoProject; onClose: () => void }) {
  return (
    <div className="space-y-3 text-sm">
      <Title icon={<Tile icon={FolderKanban} />} name={project.name} detail="Project" />
      {project.services.length === 0 && <p className="text-xs text-muted-foreground">No services yet.</p>}
      <div className="-mx-2 grid gap-1">
        {project.services.map((svc) => (
          <Button key={svc.id} asChild variant="ghost" size="sm" className="justify-start">
            <Link to={`/services/${svc.id}`} onClick={onClose}>
              <ServiceIcon service={svc} />
              <span className="flex-1 truncate">{svc.name}</span>
              <StateDot svc={svc} />
            </Link>
          </Button>
        ))}
      </div>
    </div>
  );
}

export const PagePreview = ({ label, icon, group }: { label: string; icon: LucideIcon; group?: string }) => (
  <Title icon={<Tile icon={icon} />} name={label} detail={group ?? "Page"} />
);
