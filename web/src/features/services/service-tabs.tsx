import { ChevronDown } from "lucide-react";
import { Button } from "@kipit-labs/kipitidy/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@kipit-labs/kipitidy/dropdown-menu";
import { TabsList, TabsTrigger } from "@kipit-labs/kipitidy/tabs";
import { cn } from "@/lib/utils";

/** The tabs of a service's page. With main, only those and the open one show; the rest are in a menu. */
export function ServiceTabs<T extends string>({ tabs, main, tab, onTab }: { tabs: (readonly [T, string, ...unknown[]])[]; main?: string[]; tab: T; onTab: (tab: T) => void }) {
  const more = main ? tabs.filter(([value]) => value !== tab && !main.includes(value)) : [];
  return (
    <div className="flex items-center gap-1">
      <TabsList variant="line" className={cn("max-w-full min-w-0 justify-start overflow-x-auto overflow-y-hidden pb-1.5 [scrollbar-width:none]", main && "gap-0 *:px-2")}>
        {tabs
          .filter((t) => !more.includes(t))
          .map(([value, label]) => (
            <TabsTrigger key={value} value={value}>
              {label}
            </TabsTrigger>
          ))}
      </TabsList>
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground">
              More
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {more.map(([value, label]) => (
              <DropdownMenuItem key={value} onSelect={() => onTab(value)}>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
