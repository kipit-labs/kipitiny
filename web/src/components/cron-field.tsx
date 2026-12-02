import type { ComponentProps } from "react";
import { CronField as KitCronField, type CronPreset } from "@kipit-labs/kipitidy/cron-field";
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

/** The kit's CronField with the manager's scheduler rules under the custom input; backup presets unless told. */
export function CronField(props: Omit<ComponentProps<typeof KitCronField>, "presets" | "description"> & { presets?: CronPreset[] }) {
  return (
    <KitCronField
      presets={backupPresets}
      description={
        <>
          5 fields, UTC. Prefix with <Mono>CRON_TZ=Europe/Paris</Mono> for another zone.
        </>
      }
      {...props}
    />
  );
}
