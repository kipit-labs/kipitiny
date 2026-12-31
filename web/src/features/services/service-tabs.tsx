import { useState } from "react";
import { Button } from "@kipit-labs/kipitidy/button";
import { Tip } from "@kipit-labs/kipitidy/tooltip";
import { Archive, Boxes, Bug, ChartNoAxesColumn, ChevronsLeft, ChevronsRight, Clock, Database, FolderOpen, LayoutDashboard, Rocket, ScrollText, Settings, SquareTerminal, Variable, type LucideIcon } from "lucide-react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import { TabsList, TabsTrigger } from "@kipit-labs/kipitidy/tabs";
import { cn } from "@/lib/utils";

export const serviceTabs = ["overview", "deployments", "logs", "terminal", "data", "files", "objects", "environment", "jobs", "backups", "analytics", "errors", "settings"] as const;
type ServiceTab = (typeof serviceTabs)[number];

const icons: Record<ServiceTab, LucideIcon> = {
  overview: LayoutDashboard,
  deployments: Rocket,
  logs: ScrollText,
  terminal: SquareTerminal,
  data: Database,
  files: FolderOpen,
  objects: Boxes,
  environment: Variable,
  jobs: Clock,
  backups: Archive,
  analytics: ChartNoAxesColumn,
  errors: Bug,
  settings: Settings,
};

const sections: [string, ServiceTab[]][] = [
  ["", ["overview", "deployments"]],
  ["Runtime", ["logs", "terminal", "jobs"]],
  ["Data", ["data", "files", "objects", "backups"]],
  ["Visitors", ["analytics", "errors"]],
  ["Configuration", ["environment", "settings"]],
];

/** A service's tabs in a menu at its side, that folds to icons; a phone has a picker above the content instead. */
export function ServiceTabs({ tabs, tight, tab, onTab }: { tabs: (readonly [ServiceTab, string, ...unknown[]])[]; tight: boolean; tab: ServiceTab; onTab: (tab: ServiceTab) => void }) {
  const key = tight ? "service-menu-sheet" : "service-menu";
  // Beside the map there is little room: icons unless asked otherwise.
  const [folded, setFolded] = useState(() => (localStorage.getItem(key) ?? (tight ? "icons" : "names")) === "icons");
  const fold = () => {
    localStorage.setItem(key, folded ? "names" : "icons");
    setFolded(!folded);
  };
  const shown = sections.map(([title, ids]) => ({ title, own: tabs.filter(([v]) => ids.includes(v)) })).filter((s) => s.own.length > 0);

  return (
    <>
      <Select value={tab} onValueChange={(v) => onTab(v as ServiceTab)}>
        <SelectTrigger aria-label="Section" className="w-full md:hidden">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {shown.map(({ title, own }) => (
            <SelectGroup key={title}>
              {title && <SelectLabel>{title}</SelectLabel>}
              {own.map(([v, label]) => {
                const Icon = icons[v];
                return (
                  <SelectItem key={v} value={v}>
                    <Icon />
                    {label}
                  </SelectItem>
                );
              })}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>

      <div className={cn("sticky top-4 shrink-0 self-start max-md:hidden", folded ? "w-9" : "w-36")}>
        <TabsList variant="line" className="w-full items-stretch p-0">
          {shown.map(({ title, own }, i) => (
            <div key={title} className={cn("flex flex-col", i > 0 && (folded ? "mt-1.5 border-t pt-1.5" : "mt-3"))}>
              {title && !folded && <p className="px-2.5 pb-1 text-xs text-muted-foreground">{title}</p>}
              {own.map(([v, label]) => {
                const Icon = icons[v];
                return (
                  <Tip key={v} content={folded ? label : undefined} side="right">
                    {/* The tooltip's data-state replaces the tab's, so the shown one is marked here. */}
                    <TabsTrigger
                      value={v}
                      aria-label={label}
                      className={cn("h-8 flex-none gap-2.5 px-2.5 after:hidden hover:bg-muted/60", folded && "justify-center! px-0", v === tab && "bg-muted! text-foreground!")}
                    >
                      <Icon />
                      {!folded && label}
                    </TabsTrigger>
                  </Tip>
                );
              })}
            </div>
          ))}
        </TabsList>
        <Tip content={folded ? "Unfold menu" : undefined} side="right">
          <Button variant="ghost" size="sm" onClick={fold} aria-label={folded ? "Unfold menu" : undefined} className={cn("mt-3 text-muted-foreground", folded ? "w-9 px-0" : "w-full justify-start px-2.5")}>
            {folded ? <ChevronsRight /> : <ChevronsLeft />}
            {!folded && "Fold menu"}
          </Button>
        </Tip>
      </div>
    </>
  );
}
