import { useMutation, useQuery } from "@tanstack/react-query";
import { Database, Eye, EyeOff, KeyRound, Plus, Variable, Vault } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { SearchBox } from "@/components/search-box";
import { DatabaseForm } from "@/features/services/database-env-form";
import { EnvLineRow } from "@/features/services/env-line";
import { adopt, editRow, fromText, newLine, needsValue, rowErrors, rowMatches, showText, withValues, type EnvContext, type EnvDraft, type EnvLine } from "@/features/services/env-lines";
import { ManagerForm } from "@/features/services/manager-env-form";
import { Button } from "@kipit-labs/kipitidy/button";
import { Dialog, DialogContent } from "@kipit-labs/kipitidy/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@kipit-labs/kipitidy/dropdown-menu";
import { Segmented, SegmentedItem } from "@kipit-labs/kipitidy/segmented";
import { Textarea } from "@kipit-labs/kipitidy/textarea";
import { envRef, managerRef, type EnvRow } from "@/lib/format";
import { cn } from "@/lib/utils";
import { api, SECRET_MASK, type DatabaseRef } from "../../api";

/**
 * Edits environment variables and secrets as a list, each typed in its line,
 * or as KEY=value text. Secrets read back masked; reveal fetches the value of
 * one, for the eye of its line and the one of the text, which shows them all. An entry that is exactly one password manager
 * reference ({{ pass://Vault/Item/field }}) holds no secret: it shows where it
 * points. With vars (the project's shared entries) and databases (its
 * database services), values can reference them as {{ project.NAME }} and
 * {{ db.SERVICE.FIELD }}, alone or within text. A line that is refused stops
 * the surrounding form's submit. readOnly shows the entries without any way to
 * change them.
 */
export function EnvEditor({
  label = "Environment",
  showLabel = true,
  description,
  rows,
  onChange,
  vars,
  secretVars = [],
  databases,
  passwordManagers = false,
  locked = [],
  readOnly = false,
  reveal,
  className,
}: {
  label?: string;
  /** False when the surrounding card already names it. */
  showLabel?: boolean;
  description?: ReactNode;
  rows: EnvRow[];
  onChange: (rows: EnvRow[]) => void;
  vars?: Record<string, string>;
  /** The vars that are secrets: offered to secrets, the others to variables. */
  secretVars?: string[];
  databases?: DatabaseRef[];
  /** Offers secrets from connected password managers. */
  passwordManagers?: boolean;
  /** Entries the app's sign-in link set: only unlinking changes them. */
  locked?: string[];
  readOnly?: boolean;
  /** Fetches a saved secret's value; unset for who may not see it. */
  reveal?: (key: string) => Promise<string>;
  className?: string;
}) {
  const [draft, setDraft] = useState(() => adopt(rows));
  // Rows set from outside (a load, a reset, a save) start over; the ones typed here come back as they are.
  if (rows !== draft.rows) setDraft(adopt(rows, draft.lot));
  // What a value fetched meanwhile applies to.
  const latest = useRef(draft);
  latest.current = draft;
  const update = (next: EnvDraft) => {
    const changed = next.rows !== latest.current.rows;
    latest.current = next;
    setDraft(next);
    if (changed) onChange(next.rows);
  };

  const list = useRef<HTMLUListElement>(null);
  // The list's height when leaving it for text: the frame stays as tall.
  const [asText, setAsText] = useState<{ height: number } | null>(null);
  const [search, setSearch] = useState("");
  const [added, setAdded] = useState<number | null>(null);
  // Kept while the dialog closes; id is the line whose password manager field changes, null to add one.
  const [dialog, setDialog] = useState<{ open: boolean; kind?: "database" | "manager"; id: number | null }>({ open: false, id: null });
  const close = () => setDialog((d) => ({ ...d, open: false }));
  const fetchSecrets = useMutation({
    meta: { error: "Couldn't show the secret" },
    mutationFn: async (keys: string[]) => Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await reveal!(key)] as const))),
  });
  const fetching = (name?: string) => fetchSecrets.isPending && !!name && fetchSecrets.variables.includes(name);

  const providers = useQuery({ queryKey: ["secret-providers"], queryFn: api.secretProviders, enabled: passwordManagers });
  const connections = useQuery({ queryKey: ["secret-connections"], queryFn: api.secretConnections, enabled: rows.some((r) => managerRef(r.value)) });
  // Unknown until the connections load; then a scheme no connection resolves.
  const offline = (r: EnvRow) => {
    const ref = managerRef(r.value);
    return !!ref && !!connections.data && !connections.data.some((c) => c.scheme === ref.scheme);
  };
  const ctx: EnvContext = { vars, secretVars, databases };

  const setLine = (id: number, change: (row: EnvRow, line: EnvLine) => [EnvRow, EnvLine]) => {
    const d = latest.current;
    const i = d.lines.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [row, line] = change(d.rows[i], d.lines[i]);
    const set = <T,>(all: T[], v: T) => (all[i] === v ? all : all.map((x, j) => (j === i ? v : x)));
    update({ ...d, rows: set(d.rows, row), lines: set(d.lines, line) });
  };
  /** Gets a stored secret's value into its line. */
  const fetchValue = async (id: number, name: string) => {
    const { lot } = latest.current;
    const values = await fetchSecrets.mutateAsync([name]);
    if (latest.current.lot !== lot) return; // saved or reset meanwhile
    update(withValues(latest.current, values));
    setLine(id, (row, line) => [needsValue(row, line) ? editRow(row, line, { text: values[name] }) : row, line]);
  };
  const edit = (id: number, patch: Parameters<typeof editRow>[2]) => {
    setLine(id, (row, line) => [editRow(row, line, patch), line]);
    const d = latest.current;
    const i = d.lines.findIndex((l) => l.id === id);
    const { saved } = d.lines[i];
    // Renamed or made readable, a stored secret takes its value along.
    if (reveal && saved && saved.value === undefined && needsValue(d.rows[i], d.lines[i]) && !fetching(saved.name)) void fetchValue(id, saved.name).catch(() => {});
  };
  const show = async (id: number, shown: boolean) => {
    const i = draft.lines.findIndex((l) => l.id === id);
    const { saved } = draft.lines[i];
    if (shown && saved && saved.value === undefined && draft.rows[i].value === SECRET_MASK) await fetchValue(id, saved.name);
    setLine(id, (r, line) => [r, { ...line, shown }]);
  };
  const hasStored = draft.rows.some((r, i) => r.value === SECRET_MASK && draft.lines[i].saved);
  const showAll = async (shown: boolean) => {
    const { lot, rows, lines } = latest.current;
    const missing = lines.flatMap(({ saved }, i) => (saved && saved.value === undefined && rows[i].value === SECRET_MASK ? [saved.name] : []));
    const values = shown && missing.length > 0 ? await fetchSecrets.mutateAsync(missing) : {};
    if (latest.current.lot === lot) update(showText(withValues(latest.current, values), shown));
  };
  const add = (entries: EnvRow[]) => {
    const d = latest.current;
    const lines = entries.map(newLine);
    setSearch("");
    setAsText(null);
    setAdded(lines[0].id);
    update({ ...d, rows: [...entries, ...d.rows], lines: [...lines, ...d.lines] });
  };
  const remove = (id: number) => {
    const d = latest.current;
    const i = d.lines.findIndex((l) => l.id === id);
    update({ ...d, rows: d.rows.filter((_, j) => j !== i), lines: d.lines.filter((_, j) => j !== i) });
  };
  const switchTo = (view: string) => {
    if (!view || (view === "text") === !!asText) return;
    if (view === "text") update(showText(latest.current, false));
    setAsText(view === "text" ? { height: list.current?.offsetHeight ?? 0 } : null);
  };

  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.key, (counts.get(r.key) ?? 0) + 1);
  const items = draft.rows.map((row, i) => ({ row, line: draft.lines[i], errors: rowErrors(row, draft.lines[i], counts.get(row.key)! > 1, ctx) }));
  // Matched when the search changes: a line doesn't leave while it is typed in.
  const matches = useMemo(() => new Set(items.filter(({ row }) => rowMatches(row, search)).map(({ line }) => line.id)), [search, draft.lot, asText]);
  const visible = search ? items.filter(({ line, errors }) => matches.has(line.id) || errors.name || errors.value) : items;
  const picked = dialog.kind === "manager" ? items.find(({ line }) => line.id === dialog.id)?.row : undefined;

  return (
    <div className={cn("space-y-2", className)}>
      {showLabel && <span className="block text-sm font-medium">{label}</span>}
      <div className="flex items-center gap-2">
        {/* Enter would submit the surrounding form. */}
        <div className="min-w-0 flex-1" onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}>
          <SearchBox
            key={`${draft.lot}-${added}`}
            value={search}
            onChange={(s) => {
              setSearch(s);
              if (s) switchTo("list");
            }}
            placeholder="Search"
          />
        </div>
        <Segmented size="sm" value={asText ? "text" : "list"} onValueChange={switchTo} aria-label="View">
          <SegmentedItem value="list">List</SegmentedItem>
          <SegmentedItem value="text">Text</SegmentedItem>
        </Segmented>
        {!readOnly && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm">
                <Plus data-icon="inline-start" />
                Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(e) => {
                // The new line's name takes the focus, not the button.
                const name = list.current?.querySelector("input");
                if (!name || name.value) return;
                e.preventDefault();
                name.focus();
              }}
            >
              <DropdownMenuItem onSelect={() => add([{ key: "", value: "", secret: false }])}>
                <Variable />
                Variable
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => add([{ key: "", value: "", secret: true }])}>
                <KeyRound />
                Secret
              </DropdownMenuItem>
              {/* Offered only once this build has a password manager to connect. */}
              {passwordManagers && !!providers.data?.length && (
                <DropdownMenuItem onSelect={() => setDialog({ open: true, kind: "manager", id: null })}>
                  <Vault />
                  From password manager
                </DropdownMenuItem>
              )}
              {!!databases?.length && (
                <DropdownMenuItem onSelect={() => setDialog({ open: true, kind: "database", id: null })}>
                  <Database />
                  Database credentials
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {asText ? (
        <div className="relative">
          <Textarea
            aria-label={label}
            rows={4}
            style={{ minHeight: asText.height }}
            value={draft.text}
            onChange={(e) => update(fromText(latest.current, e.target.value))}
            placeholder={`NODE_ENV=production${vars ? `\nAPI_URL=${envRef("API_URL")}` : ""}\n# secrets\nAPI_TOKEN=…`}
            disabled={readOnly}
            spellCheck={false}
            className="block rounded-xl bg-background dark:bg-background py-3 pr-12 pl-4 font-mono text-sm"
          />
          {reveal && hasStored && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title={draft.shown ? "Hide secrets" : "Show secrets"}
              aria-label={draft.shown ? "Hide secrets" : "Show secrets"}
              disabled={fetchSecrets.isPending}
              className="absolute top-2 right-2 bg-background"
              onClick={() => void showAll(!draft.shown).catch(() => {})}
            >
              {draft.shown ? <EyeOff /> : <Eye />}
            </Button>
          )}
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
          {rows.length > 0 ? "Nothing matches." : readOnly ? "No variables or secrets." : "No variables or secrets yet."}
        </p>
      ) : (
        <ul ref={list} className="divide-y rounded-xl border bg-background">
          {visible.map(({ row, line, errors }) => (
            <EnvLineRow
              key={line.id}
              row={row}
              line={line}
              errors={errors}
              ctx={ctx}
              offline={offline(row)}
              readOnly={readOnly}
              signIn={locked.includes(row.key)}
              autoFocus={line.id === added && !row.key}
              canShow={!!reveal}
              waiting={fetching(line.saved?.name)}
              onEdit={(patch) => edit(line.id, patch)}
              onShow={(shown) => void show(line.id, shown).catch(() => {})}
              onPick={() => setDialog({ open: true, kind: "manager", id: line.id })}
              onRemove={() => remove(line.id)}
            />
          ))}
        </ul>
      )}
      {description && <p className="px-1 text-xs text-muted-foreground">{description}</p>}
      <Dialog open={dialog.open} onOpenChange={close}>
        <DialogContent className="sm:max-w-lg">
          {dialog.kind === "database" && databases && (
            <DatabaseForm
              databases={databases}
              taken={rows.map((r) => r.key)}
              onCancel={close}
              onDone={(entries) => {
                add(entries);
                close();
              }}
            />
          )}
          {dialog.kind === "manager" && (
            <ManagerForm
              entry={picked ?? null}
              taken={rows.filter((r) => r !== picked).map((r) => r.key)}
              onCancel={close}
              onDone={(row) => {
                if (dialog.id === null) add([row]);
                else setLine(dialog.id, (_, line) => [row, { id: line.id }]);
                close();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
