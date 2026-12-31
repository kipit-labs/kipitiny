import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, DatabaseBackup, FolderKanban, Rocket, Search as SearchIcon, SlidersHorizontal, UserRound, Waypoints, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@kipit-labs/kipitidy/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@kipit-labs/kipitidy/dialog";
import { SidebarMenuButton, useSidebar } from "@kipit-labs/kipitidy/sidebar";
import { Spinner } from "@kipit-labs/kipitidy/spinner";
import { api, type TopoProject, type TopoService } from "@/api";
import { ErrorText } from "@/components/common";
import { ServiceIcon } from "@/components/service-icon";
import { settingsPages, useSettingsAccess } from "@/features/settings";
import { useAccess } from "@/lib/access";
import { PagePreview, ProjectPreview, ServicePreview, StateDot } from "./preview";
import { rank } from "./rank";
import { shortcuts } from "./shortcuts";

const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);

const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-flex h-4.5 items-center rounded border bg-background px-1.5 font-sans text-[10px] leading-none text-muted-foreground">{children}</kbd>
);

/** Opens the search from the sidebar, the only way in on a phone. */
export function SearchButton({ onOpen }: { onOpen: () => void }) {
  return (
    <SidebarMenuButton
      variant="outline"
      aria-label="Search"
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      className="text-muted-foreground"
      onClick={onOpen}
    >
      <SearchIcon />
      <span className="flex-1">Search</span>
      <span className="max-md:hidden">
        <Kbd>{mac ? "⌘ K" : "Ctrl K"}</Kbd>
      </span>
    </SidebarMenuButton>
  );
}

/** Finds services, projects and pages from anywhere, with Ctrl K or ⌘ K. */
export function Search({ open, onOpenChange: setOpen }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { setOpenMobile } = useSidebar();
  // A new dialog each time: opened again while it fades out, the old one wouldn't take the focus.
  const [opening, setOpening] = useState(0);
  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (next) setOpening((n) => n + 1);
      // A phone's sidebar stays under the search until then: closing takes the focus, and what is being typed.
      if (!next) setOpenMobile(false);
    },
    [setOpen, setOpenMobile],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || e.shiftKey || e.altKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      // A shell has its own Ctrl K, and a dialog's form would be left behind.
      if (!open && ((e.target as Element).closest?.(".xterm") || document.querySelector("[data-slot=dialog-content][data-state=open], [data-slot=alert-dialog-content][data-state=open]"))) return;
      e.preventDefault();
      onOpenChange(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);
  return (
    <Dialog key={opening} open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="overflow-hidden rounded-xl! p-0 max-md:top-4 sm:max-w-xl md:top-[16%] md:max-w-3xl 2xl:max-w-5xl translate-y-0">
        <DialogHeader className="sr-only">
          <DialogTitle>Search</DialogTitle>
          <DialogDescription>Services, projects and pages</DialogDescription>
        </DialogHeader>
        <Results onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Result = {
  id: string;
  name: string;
  /** What else finds it. */
  rest?: string[];
  to: string;
  row: ReactNode;
  preview: ReactNode;
};

const everyday: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/map", label: "Map", icon: Waypoints },
  { to: "/deployments", label: "Deployments", icon: Rocket },
  { to: "/backups", label: "Backups", icon: DatabaseBackup },
  { to: "/account", label: "Account", icon: UserRound },
  { to: "/preferences", label: "Preferences", icon: SlidersHorizontal },
];

function Results({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const allowed = useSettingsAccess();
  const { can } = useAccess();
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState("");
  const topology = useQuery({ queryKey: ["topology"], queryFn: () => api.topology(), refetchInterval: 5_000 });
  const projects = topology.data?.servers.flatMap((s) => s.projects) ?? [];
  const all = projects.flatMap((project) => project.services.map((svc) => ({ svc, project })));

  const service = ({ svc, project }: { svc: TopoService; project: TopoProject }): Result => ({
    id: `service ${svc.id}`,
    name: svc.name,
    rest: [project.name, svc.domain ?? "", svc.image],
    to: `/services/${svc.id}`,
    row: (
      <>
        <ServiceIcon service={svc} />
        <span className="truncate">{svc.name}</span>
        <span className="truncate text-xs text-muted-foreground">{project.name}</span>
        <CommandShortcut className="tracking-normal">
          <StateDot svc={svc} />
        </CommandShortcut>
      </>
    ),
    preview: <ServicePreview svc={svc} project={project} onClose={onClose} />,
  });
  // "api lo": straight to a service's logs.
  const last = typed.trim().includes(" ") ? typed.trim().split(/\s+/).at(-1)!.toLowerCase() : "";
  const sections = last
    ? all.flatMap(({ svc, project }) =>
        shortcuts(svc, (p) => can(project.id, p))
          .filter(({ label }) => label.toLowerCase().startsWith(last))
          .map(({ tab, label, icon: Icon }): Result => ({
            id: `section ${svc.id} ${tab}`,
            name: `${svc.name} ${label}`,
            rest: [project.name],
            to: `/services/${svc.id}?tab=${tab}`,
            row: (
              <>
                <Icon className="text-muted-foreground" />
                <span className="truncate">{`${svc.name} › ${label}`}</span>
                <span className="truncate text-xs text-muted-foreground">{project.name}</span>
              </>
            ),
            preview: <ServicePreview svc={svc} project={project} onClose={onClose} />,
          })),
      )
    : [];
  const project = (p: TopoProject): Result => ({
    id: `project ${p.id}`,
    name: p.name,
    to: `/projects/${p.id}`,
    row: (
      <>
        <FolderKanban className="text-muted-foreground" />
        <span className="truncate">{p.name}</span>
        <CommandShortcut className="tracking-normal">{p.services.length === 1 ? "1 service" : `${p.services.length} services`}</CommandShortcut>
      </>
    ),
    preview: <ProjectPreview project={p} onClose={onClose} />,
  });
  const page = ({ to, label, icon: Icon, group }: { to: string; label: string; icon: LucideIcon; group?: string }): Result => ({
    id: `page ${to}`,
    name: label,
    to,
    row: (
      <>
        <Icon className="text-muted-foreground" />
        {label}
      </>
    ),
    preview: <PagePreview label={label} icon={Icon} group={group} />,
  });

  const groups: [string, Result[]][] = [
    ["Services", [...sections, ...all.map(service)]],
    ["Projects", projects.map(project)],
    ["Pages", [...everyday, ...settingsPages.filter(allowed).map(({ slug, label, icon, group }) => ({ to: `/${slug}`, label, icon, group: group === "Main" ? undefined : group }))].map(page)],
  ];
  const results = groups.flatMap(([, rs]) => rs);
  const current = results.find((r) => r.id === at);

  // The services come after the pages: the best result then is selected again.
  const best = () => results.reduce<[number, string]>((b, r) => (rank(typed, r.name, r.rest) > b[0] ? [rank(typed, r.name, r.rest), r.id] : b), [0, ""])[1];
  const selectBest = useRef(() => {});
  useEffect(() => {
    selectBest.current = () => setAt(best());
  });
  useEffect(() => {
    if (topology.isSuccess) selectBest.current();
  }, [topology.isSuccess]);

  const input = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  // The domain's link leaves kipitiny: only Tab goes there.
  const actions = () => [...(preview.current?.querySelectorAll<HTMLElement>("a:not([target]), button:not(:disabled)") ?? [])];
  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const { selectionStart, value } = e.currentTarget;
    // Before the end of the text, the arrow moves in it.
    if (e.key !== "ArrowRight" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || selectionStart !== value.length) return;
    e.preventDefault();
    actions()[0]?.focus();
  };
  const onPreviewKey = (e: ReactKeyboardEvent) => {
    // The list's keys (Enter opens the selected row) stay out of the preview's buttons.
    if (["Enter", "Home", "End"].includes(e.key)) e.stopPropagation();
    if (!["ArrowUp", "ArrowDown", "ArrowLeft"].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key === "ArrowLeft") return input.current?.focus();
    const all = actions();
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1))]?.focus();
  };

  return (
    <Command value={at} onValueChange={setAt} filter={(_, search, [name = "", ...rest] = []) => rank(search, name, rest)}>
      <CommandInput ref={input} onKeyDown={onInputKey} aria-label="Search" value={typed} onValueChange={setTyped} placeholder="Search services, projects and pages" className="pointer-coarse:text-base" />
      <div className="grid md:h-[min(27rem,70svh)] md:grid-cols-[minmax(0,1fr)_17rem] 2xl:h-[min(40rem,65svh)] 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <CommandList className="max-h-[60svh] md:max-h-none">
          <CommandEmpty>{topology.isPending ? <Spinner className="mx-auto" /> : "Nothing matches."}</CommandEmpty>
          {topology.error && <div className="p-2"><ErrorText error={topology.error} /></div>}
          {groups.map(
            ([heading, results]) =>
              results.length > 0 && (
                <CommandGroup key={heading} heading={heading}>
                  {results.map((r) => (
                    <CommandItem
                      key={r.id}
                      value={r.id}
                      keywords={[r.name, ...(r.rest ?? [])]}
                      onSelect={() => {
                        onClose();
                        navigate(r.to);
                      }}
                    >
                      {r.row}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ),
          )}
        </CommandList>
        <div ref={preview} role="region" aria-label="Preview" className="overflow-y-auto border-l p-4 max-md:hidden" onKeyDown={onPreviewKey}>
          {current?.preview}
        </div>
      </div>
      <div className="flex items-center gap-4 border-t px-3 pt-2 pb-1 text-xs text-muted-foreground max-md:hidden">
        <span className="flex items-center gap-1.5"><Kbd>↑↓</Kbd> move</span>
        <span className="flex items-center gap-1.5"><Kbd><CornerDownLeft className="size-2.5" /></Kbd> open</span>
        <span className="flex items-center gap-1.5"><Kbd>←→</Kbd> to the preview and back</span>
        <span className="ml-auto flex items-center gap-1.5"><Kbd>Esc</Kbd> close</span>
      </div>
    </Command>
  );
}
