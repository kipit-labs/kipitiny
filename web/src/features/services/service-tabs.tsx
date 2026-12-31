import { Archive, Boxes, Bug, ChartNoAxesColumn, Clock, Database, FolderOpen, LayoutDashboard, Rocket, ScrollText, Settings, SquareTerminal, Variable, type LucideIcon } from "lucide-react";
import type { SideTabsGroup } from "@kipit-labs/kipitidy/side-tabs";

export const serviceTabs = ["overview", "deployments", "logs", "terminal", "data", "files", "objects", "environment", "jobs", "backups", "analytics", "errors", "settings"] as const;
type ServiceTab = (typeof serviceTabs)[number];

export const serviceTabIcons: Record<ServiceTab, LucideIcon> = {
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

/** The tabs a service has, by theme, for its side menu. */
export function serviceSections(tabs: (readonly [ServiceTab, string, ...unknown[]])[]): SideTabsGroup[] {
  return sections
    .map(([title, ids]) => ({ title, tabs: tabs.filter(([v]) => ids.includes(v)).map(([value, label]) => ({ value, label, icon: serviceTabIcons[value] })) }))
    .filter((s) => s.tabs.length > 0);
}
