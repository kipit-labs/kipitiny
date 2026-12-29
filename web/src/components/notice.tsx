import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const tones = {
  info: "ring-blue-500/30 bg-blue-500/10 [&>svg]:text-blue-600 dark:[&>svg]:text-blue-400",
  warn: "ring-amber-500/30 bg-amber-500/10 [&>svg]:text-amber-600 dark:[&>svg]:text-amber-400",
};

/** A slim banner at the top of a page: what its subject waits for, and the buttons that act on it. */
export function Notice({ icon: Icon, tone, text, children }: { icon: LucideIcon; tone: keyof typeof tones; text: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className={cn("flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm ring-1", tones[tone])}>
      <Icon className="size-4 shrink-0" />
      <p className="min-w-0 flex-[1_1_12rem] wrap-break-word">{text}</p>
      {children && <div className="ml-auto flex items-center gap-3">{children}</div>}
    </div>
  );
}
