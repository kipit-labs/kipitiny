import { Download, Eraser, Pause, Play, Search, WrapText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@kipit-labs/kipitidy/button";
import { Input } from "@kipit-labs/kipitidy/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kipit-labs/kipitidy/select";
import type { LevelFilter } from "@/lib/logs";
import { cn } from "@/lib/utils";

const WRAP = "kipitiny.logs.wrap";

/** Whether long lines wrap, kept in this browser. */
export function useWrap() {
  const [wrap, set] = useState(() => {
    try {
      return localStorage.getItem(WRAP) !== "0";
    } catch {
      return true;
    }
  });
  const setWrap = (v: boolean) => {
    try {
      localStorage.setItem(WRAP, v ? "1" : "0");
    } catch {
      // Private mode: the setting lasts for the page.
    }
    set(v);
  };
  return [wrap, setWrap] as const;
}

/** Saves lines as a file named after what logged them. */
export function download(name: string, lines: string[]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/plain" }));
  a.download = `${name}-${new Date().toISOString().slice(0, 19).replaceAll(":", "")}.log`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** The filters and actions over live logs. children: more filters; actions: more buttons. */
export function LogToolbar(props: {
  query: string;
  onQuery: (q: string) => void;
  level: LevelFilter;
  onLevel: (l: LevelFilter) => void;
  paused: boolean;
  onPause: () => void;
  wrap: boolean;
  onWrap: (wrap: boolean) => void;
  /** false: nothing to download, or to clear. */
  onDownload: false | (() => void);
  onClear: false | (() => void);
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={props.query}
          onChange={(e) => props.onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !props.query) return;
            e.preventDefault();
            props.onQuery("");
          }}
          placeholder="Filter lines"
          aria-label="Filter lines"
          className="h-8 pl-9"
        />
      </div>
      <Select value={props.level} onValueChange={(v) => props.onLevel(v as LevelFilter)}>
        <SelectTrigger size="sm" aria-label="Level" className="min-w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All lines</SelectItem>
          <SelectItem value="info">Info and above</SelectItem>
          <SelectItem value="warn">Warnings and errors</SelectItem>
          <SelectItem value="error">Errors only</SelectItem>
        </SelectContent>
      </Select>
      {props.children}
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" title={props.paused ? "Resume" : "Pause"} onClick={props.onPause}>
          {props.paused ? <Play /> : <Pause />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title={props.wrap ? "Don't wrap lines" : "Wrap lines"}
          aria-pressed={props.wrap}
          className={cn(props.wrap && "bg-muted")}
          onClick={() => props.onWrap(!props.wrap)}
        >
          <WrapText />
        </Button>
        <Button variant="ghost" size="icon-sm" title="Download shown lines" disabled={!props.onDownload} onClick={props.onDownload || undefined}>
          <Download />
        </Button>
        <Button variant="ghost" size="icon-sm" title="Clear" disabled={!props.onClear} onClick={props.onClear || undefined}>
          <Eraser />
        </Button>
        {props.actions}
      </div>
    </div>
  );
}
