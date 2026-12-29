import { Braces, KeyRound, Variable } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { databaseLabels } from "@/components/brand-icons";
import { ServiceIcon } from "@/components/service-icon";
import type { RefChoices } from "@/features/services/env-lines";
import { TemplateValue } from "@/features/projects/template-value";
import { Button } from "@kipit-labs/kipitidy/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@kipit-labs/kipitidy/command";
import { Popover, PopoverContent, PopoverTrigger } from "@kipit-labs/kipitidy/popover";
import { dbFields, dbRef } from "@/lib/format";

// The kit's items keep room for a check mark at their end; nothing is checked here.
const item = "cursor-pointer font-mono text-xs [&>svg:last-child]:hidden";

/** Inserts a reference where the cursor was. Out of the way until the line is pointed at or typed in. */
export function InsertReference({
  choices,
  name,
  onInsert,
  input,
}: {
  choices: RefChoices;
  name: string;
  onInsert: (ref: string) => void;
  input: RefObject<HTMLElement | null>;
}) {
  const [open, setOpen] = useState(false);
  // Closed by a pick or Escape, the value takes the focus; by a click elsewhere, nothing does.
  const back = useRef(false);
  const pick = (ref: string) => {
    back.current = true;
    onInsert(ref);
    setOpen(false);
  };
  return (
    // Modal: it scrolls inside a dialog too.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="Insert a reference"
          aria-label={`Insert a reference in ${name}`}
          className="absolute inset-y-0 right-1 my-auto bg-background opacity-0 group-focus-within/value:opacity-100 group-hover/line:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <Braces />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Insert a reference"
        className="w-80 p-0"
        // Enter picks: the line would take it as leaving its field.
        onKeyDown={(e) => e.stopPropagation()}
        // On a phone, the keyboard would cover the list.
        onOpenAutoFocus={(e) => matchMedia("(pointer: coarse)").matches && e.preventDefault()}
        onEscapeKeyDown={() => (back.current = true)}
        onCloseAutoFocus={(e) => {
          e.preventDefault(); // the button would stay visible, with its tooltip
          if (back.current) input.current?.focus();
          back.current = false;
        }}
      >
        <Command>
          <CommandInput placeholder="Search" aria-label="Search references" />
          <CommandList className="max-h-[min(24rem,calc(var(--radix-popover-content-available-height)-3.5rem))]">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            {choices.vars.length > 0 && (
              <CommandGroup heading="Project">
                {choices.vars.map((v) => (
                  <CommandItem key={v.name} value={v.ref} onSelect={() => pick(v.ref)} className={item}>
                    {v.secret ? <KeyRound className="text-muted-foreground" /> : <Variable className="text-muted-foreground" />}
                    <span className="max-w-3/5 shrink-0 truncate">{v.name}</span>
                    <TemplateValue value={v.secret ? "••••••••" : v.value} className="ml-auto text-muted-foreground" />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {choices.databases.map((db) => (
              <CommandGroup
                key={db.name}
                heading={
                  <span className="flex items-center gap-2 [&>img]:size-4 [&>svg]:size-4">
                    <ServiceIcon service={db} />
                    <span className="text-foreground">{db.name}</span>
                    <span className="ml-auto font-normal">{databaseLabels[db.kind]}</span>
                  </span>
                }
                className="**:[[cmdk-group-items]]:grid **:[[cmdk-group-items]]:grid-cols-3 **:[[cmdk-group-items]]:gap-1"
              >
                {dbFields[db.kind].map((f) => (
                  <CommandItem
                    key={f}
                    value={dbRef(db.name, f)}
                    keywords={[databaseLabels[db.kind]]}
                    onSelect={() => pick(dbRef(db.name, f))}
                    className={`${item} justify-center border`}
                  >
                    {f}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
