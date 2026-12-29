import type { BackupTarget, ScheduleInput } from "./types";

/** What a new schedule starts from. */
export const defaultSchedule = {
  cron: "0 3 * * *",
  keepLast: 0,
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 6,
  verify: true,
} satisfies Partial<ScheduleInput>;

/** The storage picked unless told: off the server when possible, a copy beside the database is lost with it. */
export const defaultTarget = <T extends Pick<BackupTarget, "kind">>(targets: T[]): T | undefined =>
  targets.find((t) => t.kind !== "local") ?? targets[0];
