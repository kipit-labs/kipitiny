import { dbRefValid, envRef, formatEnvRows, managerRef, parseEnvRows, refName, refsIn, type EnvReference, type EnvRow } from "@/lib/format";
import { SECRET_MASK, type DatabaseRef } from "../../api";

export const envKeyRe = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What the env editor offers references to. */
export type EnvContext = {
  /** The project's shared entries, name to value; undefined when references aren't checked. */
  vars?: Record<string, string>;
  /** The vars that are secrets. */
  secretVars: string[];
  /** The project's databases. */
  databases?: DatabaseRef[];
};

/** What the list keeps of each row while it is edited. */
export type EnvLine = {
  id: number;
  /** The stored secret the row was made from; its value, once fetched. */
  saved?: { name: string; value?: string };
  shown?: boolean;
};

/**
 * The rows being edited, their lines, and both as text, which holds the
 * fetched secrets when shown. stored has the value of each stored secret, once
 * fetched. lot counts the rows set from outside.
 */
export type EnvDraft = { rows: EnvRow[]; lines: EnvLine[]; text: string; shown: boolean; stored: Map<string, string | undefined>; lot: number };

let ids = 0;
export const newLine = (): EnvLine => ({ id: ++ids });

const linesOf = (rows: EnvRow[], stored: EnvDraft["stored"]): EnvLine[] =>
  rows.map((r) => ({ ...newLine(), saved: r.value === SECRET_MASK && stored.has(r.key) ? { name: r.key, value: stored.get(r.key) } : undefined }));

/** Starts over from rows set from outside: loaded, saved or reset. */
export function adopt(rows: EnvRow[], lot = 0): EnvDraft {
  const stored = new Map(rows.filter((r) => r.secret && r.value === SECRET_MASK).map((r) => [r.key, undefined]));
  return { rows, lines: linesOf(rows, stored), text: formatEnvRows(rows), shown: false, stored, lot: lot + 1 };
}

/** What is left of a value read from a text box: its line ends change, and the end of a line is trimmed. */
const asTyped = (value: string) => value.replace(/\r\n?/g, "\n").trimEnd();

/** The draft with rows read from text. A stored secret left as shown goes back to the mask, which keeps its value. */
export function fromText(d: EnvDraft, text: string): EnvDraft {
  const rows = parseEnvRows(text).map((r) => {
    const value = r.secret ? d.stored.get(r.key) : undefined;
    return value !== undefined && asTyped(value) === asTyped(r.value) ? { ...r, value: SECRET_MASK } : r;
  });
  return { ...d, rows, lines: linesOf(rows, d.stored), text };
}

/** The draft knowing the values fetched for stored secrets, by name. */
export const withValues = (d: EnvDraft, values: Record<string, string>): EnvDraft => ({
  ...d,
  stored: new Map([...d.stored, ...Object.entries(values)]),
  lines: d.lines.map((l) => (l.saved && l.saved.name in values ? { ...l, saved: { ...l.saved, value: values[l.saved.name] } } : l)),
});

/** The draft with its text written again from the rows, the fetched secrets in it or masked. */
export const showText = (d: EnvDraft, shown: boolean): EnvDraft => ({
  ...d,
  shown,
  text: formatEnvRows(shown ? d.rows.map((r, i) => (needsValue(r, d.lines[i]) ? r : { ...r, value: lineText(r, d.lines[i]) || r.value })) : d.rows),
});

/** What a line's field holds: nothing for a stored secret not fetched. */
export const lineText = (row: EnvRow, line: EnvLine) => (row.value === SECRET_MASK ? (line.saved?.value ?? "") : row.value);

/**
 * A row after an edit. A stored secret left as it is, or emptied, goes back
 * to the mask, which keeps its value.
 */
export function editRow(row: EnvRow, line: EnvLine, patch: { key?: string; text?: string; secret?: boolean }): EnvRow {
  const { key = row.key, text = lineText(row, line), secret = row.secret } = patch;
  const { saved } = line;
  const kept = !!saved && (!text || (secret && key === saved.name && text === saved.value));
  return { key, secret, value: kept ? SECRET_MASK : text };
}

/** Whether the mask stands for no stored value: the secret was renamed or made readable, which takes its value. */
export const needsValue = (row: EnvRow, line: EnvLine) => row.value === SECRET_MASK && !(line.saved && row.secret && row.key === line.saved.name);

/** Whether a reference points at something; password managers and apps are checked by the manager, on save and deploy. */
export const refKnown = (ctx: EnvContext, r: EnvReference) =>
  r.kind === "secret" || r.kind === "app" || (r.kind === "project" ? !!ctx.vars && Object.hasOwn(ctx.vars, r.name) : dbRefValid(ctx.databases, r.db, r.field));

/** Why a row is refused, by field, short enough to fit in it; a row with nothing in it is fine, and dropped. */
export function rowErrors(row: EnvRow, line: EnvLine, duplicate: boolean, ctx: EnvContext): { name?: string; value?: string } {
  if (!row.key) return row.value ? { name: "Missing name" } : {};
  const unknown = ctx.vars || ctx.databases ? refsIn(row.value).filter((r) => !refKnown(ctx, r)) : [];
  return {
    name: duplicate ? "Duplicate name" : envKeyRe.test(row.key) ? undefined : "Invalid name",
    value: needsValue(row, line) ? "Type it again" : unknown.length > 0 ? `Unknown ${unknown.map(refName).join(", ")}` : undefined,
  };
}

/** The references a value can hold: a variable uses the project's variables; a secret also its secrets and the databases' credentials. */
export function refChoices({ vars = {}, secretVars, databases = [] }: EnvContext, secret: boolean) {
  const all = Object.entries(vars).map(([name, value]) => ({ name, value, ref: envRef(name), secret: secretVars.includes(name) }));
  return {
    vars: all.filter((v) => secret || !v.secret).sort((a, b) => a.name.localeCompare(b.name)),
    databases: secret ? databases : [],
  };
}
export type RefChoices = ReturnType<typeof refChoices>;

/** Whether a row answers a search; a secret's value doesn't. */
export function rowMatches(row: EnvRow, search: string) {
  const q = search.trim().toLowerCase();
  return !q || row.key.toLowerCase().includes(q) || ((!row.secret || !!managerRef(row.value)) && row.value.toLowerCase().includes(q));
}
