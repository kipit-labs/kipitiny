import type { Backup } from "./types";

/** Whether a backup can't be relied on: it failed, or its restore test did. */
export const backupFailed = (b: Pick<Backup, "status" | "verifyStatus">) => b.status === "failed" || b.verifyStatus === "failed";
