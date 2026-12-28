import { CircleHelp } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kipit-labs/kipitidy/tooltip";

/** A question mark that shows what must be known but would crowd the page. */
export function Help({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      {/* Radix closes on press and ignores touch: a click or a tap opens it. */}
      <TooltipTrigger
        type="button"
        aria-label={label}
        className="inline-flex align-text-bottom"
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
      >
        <CircleHelp className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{children}</TooltipContent>
    </Tooltip>
  );
}
