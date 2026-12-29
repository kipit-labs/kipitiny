import type { LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Switch } from "@kipit-labs/kipitidy/switch";
import { cn } from "@/lib/utils";

/** A card's title with the switch that turns what it sets on, at its right. */
export function SwitchTitle({
  children,
  label,
  checked,
  disabled,
  onCheckedChange,
}: {
  children: ReactNode;
  /** Names the switch. */
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <span className="flex items-center gap-1.5">
      {children}
      <Switch className="ml-auto" aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </span>
  );
}

/** A card's state now, under its title. */
export function StatusLine({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className={cn("size-2 shrink-0 rounded-full", color)} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/** Rows of a SettingRow each. */
export function SettingRows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="divide-y rounded-lg border">
      {children}
    </ul>
  );
}

/** What a row is about, and its control or result at the right. */
export function SettingRow({ icon, title, description, children }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{title}</p>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </li>
  );
}

/** A SettingRow turned on or off. */
export function SwitchRow({
  title,
  checked,
  onCheckedChange,
  ...row
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow title={title} {...row}>
      <Switch aria-label={title} checked={checked} onCheckedChange={onCheckedChange} />
    </SettingRow>
  );
}

export type Choice<T extends string> = { value: T; title: string; description?: ReactNode; icon?: LucideIcon; disabled?: boolean };

/** Two or three large choices, side by side, each saying what it does. */
export function ChoiceTiles<T extends string>({
  label,
  value,
  onValueChange,
  options,
  disabled,
}: {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  options: Choice<T>[];
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-3", options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      {options.map(({ value: v, title, description, icon: Icon, disabled: off = disabled }) => (
        <label
          key={v}
          className={cn(
            "relative flex items-center gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            v === value ? "border-primary ring-1 ring-primary" : off ? "text-muted-foreground" : "hover:bg-muted/50",
          )}
        >
          {/* A native radio over the whole tile, so the arrow keys work. */}
          <input
            type="radio"
            name={name}
            checked={v === value}
            disabled={off}
            onChange={() => onValueChange(v)}
            className="absolute inset-0 cursor-pointer appearance-none rounded-lg outline-none disabled:cursor-not-allowed"
          />
          {Icon && (
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md", v === value ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
              <Icon className="size-4" />
            </span>
          )}
          <span className="min-w-0">
            <span className="block text-sm font-medium">{title}</span>
            {description && <span className="block text-xs text-muted-foreground">{description}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
