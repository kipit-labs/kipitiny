import { useState, type ComponentProps } from "react";
import { CronField as KitCronField, type CronPreset } from "@kipit-labs/kipitidy/cron-field";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { SentenceSelect } from "@kipit-labs/kipitidy/sentence";
import { Mono } from "@kipit-labs/kipitidy/mono";

export const backupPresets: CronPreset[] = [
  ["0 * * * *", "Every hour"],
  ["0 */6 * * *", "Every 6 hours"],
  ["0 3 * * *", "Daily at 03:00 UTC"],
  ["0 3 * * 0", "Weekly, Sunday 03:00 UTC"],
  ["0 3 1 * *", "Monthly, on the 1st at 03:00 UTC"],
];

export const jobPresets: CronPreset[] = [
  ["* * * * *", "Every minute"],
  ["*/5 * * * *", "Every 5 minutes"],
  ["*/15 * * * *", "Every 15 minutes"],
  ["0 * * * *", "Every hour"],
  ["0 3 * * *", "Daily at 03:00 UTC"],
  ["0 3 * * 0", "Weekly, Sunday 03:00 UTC"],
];

export const cleanupPresets: CronPreset[] = [
  ["0 5 * * *", "Daily at 05:00 UTC"],
  ["0 5 * * 0", "Weekly, Sunday 05:00 UTC"],
  ["0 5 1 * *", "Monthly, on the 1st at 05:00 UTC"],
];

const cronHelp = (
  <>
    5 fields, UTC. Prefix with <Mono>CRON_TZ=Europe/Paris</Mono> for another zone.
  </>
);

/** A cron schedule inside a Sentence: the select goes between its words, the input under it for a custom one. */
export function useSentenceCron(value: string, onChange: (cron: string) => void, presets: CronPreset[]) {
  // The expression kept as custom though it's a preset's: until it changes from outside, e.g. a reset.
  const [custom, setCustom] = useState<string>();
  const isCustom = custom === value || !presets.some(([cron]) => cron === value);
  return {
    select: (
      <SentenceSelect
        aria-label="When"
        value={isCustom ? "custom" : value}
        onValueChange={(v) => (v === "custom" ? setCustom(value) : (setCustom(undefined), onChange(v)))}
        options={[
          ...presets.map(([cron, label]) => ({ value: cron, label: label.charAt(0).toLowerCase() + label.slice(1) })),
          { value: "custom", label: "on a custom schedule" },
        ]}
      />
    ),
    input: isCustom && (
      <FloatingInput
        label="Cron expression"
        required
        value={value}
        onChange={(e) => {
          setCustom(e.target.value);
          onChange(e.target.value);
        }}
        inputClassName="font-mono"
        description={cronHelp}
      />
    ),
  };
}

/** The kit's CronField with the manager's scheduler rules under the custom input; backup presets unless told. */
export function CronField(props: Omit<ComponentProps<typeof KitCronField>, "presets" | "description"> & { presets?: CronPreset[] }) {
  return (
    <KitCronField
      presets={backupPresets}
      description={cronHelp}
      {...props}
    />
  );
}
