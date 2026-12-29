import { useState, type FormEvent } from "react";
import { Button } from "@kipit-labs/kipitidy/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@kipit-labs/kipitidy/dialog";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { envKeyRe } from "@/features/services/env-lines";
import { ManagerSourceFields, useManagerSource } from "@/features/services/password-manager-source";
import { managerRef, type EnvRow } from "@/lib/format";

/** An env name for a password manager field: API Keys + token → API_KEYS_TOKEN. */
const fieldEntryName = (item: string, field: string) =>
  `${item}_${field.split(".").pop()}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "_$1");

/** Picks the password manager field an entry comes from. */
export function ManagerForm({
  entry,
  taken,
  onCancel,
  onDone,
}: {
  /** The entry to change; null adds one. */
  entry: EnvRow | null;
  /** Names already used by the other entries. */
  taken: string[];
  onCancel: () => void;
  onDone: (row: EnvRow) => void;
}) {
  const ref = entry && managerRef(entry.value);
  const ms = useManagerSource(ref?.scheme ?? "", true);
  const [name, setName] = useState(entry?.key ?? "");
  const [path, setPath] = useState(ref?.path.join("/") ?? "");
  const key = name.trim();
  const where = path.trim().replace(/^\/+/, "");
  const error = !key ? "" : taken.includes(key) ? "Another entry has this name." : envKeyRe.test(key) ? "" : "Letters, digits and _; not starting with a digit.";
  const valid = !!key && !error && !!ms.source && !!where;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // Rendered in a portal, but React still bubbles the submit to the surrounding form.
    e.stopPropagation();
    if (valid) onDone({ key, secret: false, value: `{{ ${ms.source}://${where} }}` });
  };
  return (
    <form onSubmit={onSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>From password manager</DialogTitle>
        <DialogDescription>Fetched at each deploy, never stored.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <FloatingInput
          label="Name"
          autoFocus={!entry}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="API_URL"
          autoComplete="off"
          spellCheck={false}
          inputClassName="font-mono"
          error={error || undefined}
        />
        <ManagerSourceFields ms={ms} path={path} onPathChange={setPath} onPickField={(item, field) => !name && setName(fieldEntryName(item, field))} />
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!valid}>
          {entry ? "Done" : "Add"}
        </Button>
      </DialogFooter>
    </form>
  );
}
