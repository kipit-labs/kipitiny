import { Download, Ellipsis, File, Folder, Info, Trash2 } from "lucide-react";
import { Button } from "@kipit-labs/kipitidy/button";
import { Checkbox } from "@kipit-labs/kipitidy/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@kipit-labs/kipitidy/dropdown-menu";
import { formatBytes, formatDateTime, timeAgo } from "@/lib/format";
import type { StoredObject } from "./objects";

export function PrefixRow({ name, writable, onOpen }: { name: string; writable: boolean; onOpen: () => void }) {
  return (
    <tr onClick={onOpen} className="cursor-pointer hover:bg-muted/60">
      {writable && <td className="border-b" />}
      <td colSpan={4} className="border-b px-3 py-3">
        <button type="button" className="flex max-w-full items-center gap-3 text-left">
          <Folder className="size-[18px] shrink-0 fill-current/15 text-sky-600 dark:text-sky-400" />
          <span className="font-mono text-[13px] break-all">{name}</span>
        </button>
      </td>
    </tr>
  );
}

export function ObjectRow({
  object: o,
  name,
  writable,
  selected,
  downloadUrl,
  onOpen,
  onToggle,
  onDelete,
}: {
  object: StoredObject;
  name: string;
  writable: boolean;
  selected: boolean;
  downloadUrl: string;
  onOpen: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <tr aria-selected={selected} onClick={onOpen} className="cursor-pointer hover:bg-muted/60 aria-selected:bg-muted">
      {writable && (
        <td className="border-b py-3 pl-4" onClick={(e) => e.stopPropagation()}>
          <Checkbox aria-label={`Select ${name}`} checked={selected} onCheckedChange={onToggle} />
        </td>
      )}
      <td className="max-w-0 border-b px-3 py-3">
        <button type="button" className="flex max-w-full items-center gap-3 text-left" title={o.key}>
          <File className="size-[18px] shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-[13px]">{name}</span>
        </button>
      </td>
      <td className="border-b px-3 py-3 text-right whitespace-nowrap text-muted-foreground tabular-nums">{formatBytes(o.size)}</td>
      <td className="hidden border-b px-3 py-3 whitespace-nowrap text-muted-foreground sm:table-cell" title={formatDateTime(o.modified)}>
        {timeAgo(o.modified)}
      </td>
      {/* Menu clicks (its items too: they're portaled, but React bubbles them here) don't open the row. */}
      <td className="border-b pr-3 text-right" onClick={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${name}`}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onOpen}>
              <Info /> Details
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={downloadUrl} download>
                <Download /> Download
              </a>
            </DropdownMenuItem>
            {writable && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  <Trash2 /> Delete…
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}
