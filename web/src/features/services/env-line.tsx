import { Eye, EyeOff, KeyRound, Lock, Trash2, Variable, Vault } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { lineText, refKnown, refChoices, type EnvContext, type EnvLine } from "@/features/services/env-lines";
import { InsertReference } from "@/features/services/insert-reference";
import { ManagerRefValue, TemplateValue } from "@/features/projects/template-value";
import { Button } from "@kipit-labs/kipitidy/button";
import { CopyButton } from "@kipit-labs/kipitidy/copy-button";
import { managerRef, refsIn, splitRefs, type EnvRow } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SECRET_MASK } from "../../api";

const field =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 font-mono text-sm outline-none hover:border-input focus-visible:border-ring focus-visible:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive";

/** Enter goes to the next field of the line, then out: the surrounding form isn't submitted. */
const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
  if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  const fields = [...e.currentTarget.querySelectorAll<HTMLElement>("input, textarea")];
  const next = fields[fields.indexOf(e.target) + 1];
  if (next) next.focus();
  else e.target.blur();
};

/** One entry of the environment, its name and value typed in place. */
export function EnvLineRow({
  row,
  line,
  errors,
  ctx,
  offline,
  readOnly,
  signIn,
  autoFocus,
  canShow,
  waiting,
  onEdit,
  onShow,
  onPick,
  onRemove,
}: {
  row: EnvRow;
  line: EnvLine;
  errors: { name?: string; value?: string };
  ctx: EnvContext;
  /** No connected password manager resolves its reference. */
  offline: boolean;
  readOnly: boolean;
  /** Set by the app's sign-in link: only unlinking changes it. */
  signIn: boolean;
  autoFocus: boolean;
  /** Whether a stored secret's value can be fetched. */
  canShow: boolean;
  /** Its value is on its way: too early to ask for it. */
  waiting: boolean;
  onEdit: (patch: { key?: string; text?: string; secret?: boolean }) => void;
  onShow: (shown: boolean) => void;
  /** Picks another field of the password manager. */
  onPick: () => void;
  onRemove: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const valueInput = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    nameInput.current?.setCustomValidity(errors.name ?? "");
    valueInput.current?.setCustomValidity(errors.value ?? "");
  });

  const fixed = readOnly || signIn;
  const name = row.key || "entry";
  const mref = managerRef(row.value);
  const text = lineText(row, line);
  // References say where a value comes from, not what it is: nothing to hide.
  const masked = row.secret && !(text && splitRefs(text).every((p) => "ref" in p || !p.text.trim()));
  const hidden = masked && !line.shown;
  const lines = text.split("\n").length;
  // Dots stand for a value the field can't hold: not fetched, or on several lines.
  const dots = hidden && (row.value === SECRET_MASK || lines > 1);
  const chips = !focused && !dots && refsIn(text).length > 0;
  const known = ctx.vars || ctx.databases ? (r: Parameters<typeof refKnown>[1]) => !refKnown(ctx, r) : undefined;
  const choices = refChoices(ctx, row.secret);
  const refs = !fixed && !mref && choices.vars.length + choices.databases.length > 0;
  const insert = (ref: string) => {
    const el = valueInput.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    onEdit({ text: dots ? ref : text.slice(0, start) + ref + text.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + ref.length, start + ref.length);
    });
  };
  const Field = lines > 1 && !dots ? "textarea" : "input";

  let value: ReactNode;
  if (mref) {
    const where = <ManagerRefValue scheme={mref.scheme} path={mref.path} invalid={offline} />;
    value = fixed ? (
      <span className="block px-2">{where}</span>
    ) : (
      <button type="button" aria-label={`Change ${name}`} onClick={onPick} className={cn(field, "flex h-8 cursor-pointer items-center max-sm:h-7")}>
        {where}
      </button>
    );
  } else if (fixed) {
    value = dots ? (
      <span className="px-2 font-mono text-sm">••••••••</span>
    ) : masked && line.shown ? (
      <span className="block max-h-40 overflow-y-auto px-2 font-mono text-sm break-all whitespace-pre-wrap">{text}</span>
    ) : (
      <TemplateValue value={text} maskText={hidden} invalid={known} className="px-2 text-sm" />
    );
  } else {
    value = (
      <>
        <Field
          ref={valueInput}
          aria-label={`Value of ${name}`}
          aria-invalid={(!!errors.value && !waiting) || undefined}
          type={hidden ? "password" : "text"}
          rows={Math.min(lines, 8)}
          autoComplete={row.secret ? "new-password" : "off"}
          spellCheck={false}
          value={dots ? (focused ? "" : SECRET_MASK) : text}
          placeholder={dots ? "••••••••" : focused ? "" : "empty"}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e: { target: { value: string } }) => onEdit({ text: e.target.value })}
          className={cn(field, Field === "input" ? "h-8 max-sm:h-7" : "block py-1.5", refs && "focus:pr-9", chips && "text-transparent")}
        />
        {chips && <TemplateValue value={text} maskText={hidden} invalid={known} className="pointer-events-none absolute inset-y-0 right-2 left-[9px]" />}
        {refs && <InsertReference choices={choices} name={name} onInsert={insert} input={valueInput} />}
      </>
    );
  }
  const kind = mref ? "From password manager" : row.secret ? "Secret" : "Variable";
  const icon = mref ? <Vault /> : row.secret ? <KeyRound /> : <Variable />;
  const readable = dots || hidden ? "" : text;

  return (
    <li
      onKeyDown={onKeyDown}
      className="group/line grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-1 px-2 py-1 sm:grid-cols-[2rem_minmax(0,2fr)_minmax(0,3fr)_auto]"
    >
      <span className="text-muted-foreground">
        {fixed || mref ? (
          <span role="img" aria-label={kind} title={kind} className="flex size-8 items-center justify-center [&>svg]:size-4">
            {icon}
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            role="switch"
            aria-checked={row.secret}
            aria-label={`Secret: ${name}`}
            title={row.secret ? "Secret. Click to make it readable" : "Variable. Click to make it a secret"}
            onClick={() => onEdit({ secret: !row.secret })}
          >
            {icon}
          </Button>
        )}
      </span>
      {fixed ? (
        <span className="truncate px-2 font-mono text-sm">{row.key}</span>
      ) : (
        <div className="relative">
          <input
            ref={nameInput}
            aria-label={`Name of ${name}`}
            aria-invalid={!!errors.name || undefined}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            placeholder="NAME"
            value={row.key}
            onChange={(e) => onEdit({ key: e.target.value.trim() })}
            className={cn(field, "h-8 text-ellipsis max-sm:h-7")}
          />
          {errors.name && <FieldError title={errors.name === "Invalid name" ? "Letters, digits and _; not starting with a digit" : undefined}>{errors.name}</FieldError>}
        </div>
      )}
      <div className="group/value relative min-w-0 max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2">
        {value}
        {errors.value && !waiting && <FieldError className="group-focus-within/value:right-8 group-hover/line:right-8">{errors.value}</FieldError>}
        {offline && <FieldError title={`No connected password manager resolves ${mref?.scheme}:// (Integrations › Password managers)`}>Not connected</FieldError>}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1 sm:min-w-24">
        {!readOnly && signIn && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Unlink the app's sign-in (Overview) to change it">
            <Lock className="size-3.5" />
            Set by sign-in
          </span>
        )}
        {readable && <CopyButton value={readable} label={`Copy ${name}`} />}
        {masked && (row.value === SECRET_MASK ? canShow || !!text : !!text) && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={hidden ? "Show" : "Hide"}
            aria-label={`${hidden ? "Show" : "Hide"} ${name}`}
            onClick={() => onShow(hidden)}
          >
            {hidden ? <Eye /> : <EyeOff />}
          </Button>
        )}
        {!fixed && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="Remove"
            aria-label={`Remove ${name}`}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        )}
      </div>
    </li>
  );
}

/** Why a field is refused, at its end: the line keeps its height. */
const FieldError = ({ title, className, children }: { title?: string; className?: string; children: ReactNode }) => (
  <span title={title} className={cn("absolute top-1/2 right-2 max-w-3/5 -translate-y-1/2 truncate bg-background pl-2 text-xs text-destructive", className)}>
    {children}
  </span>
);
