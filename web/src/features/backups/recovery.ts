import { json, request } from "@/lib/api";
import type { Backup } from "./types";

export type RecoveryInput = { enabled: boolean; targetId: string; /** How far back the database can be recovered. */ days: number };

export type Recovery = RecoveryInput & {
  /** False for PostgreSQL older than 15. */
  supported: boolean;
  turningOff?: boolean;
  /** When it can be recovered to, oldest first; several after a gap. */
  ranges: { from: string; until: string }[];
  sizeBytes: number;
  /** WAL kept on the server's disk until it's stored, and the most PostgreSQL keeps. */
  pendingBytes: number;
  limitBytes: number;
  baseRunning?: boolean;
  error?: string;
  failingSince?: string;
};

export const recoveryApi = {
  get: (serviceId: string) => request<Recovery>(`/services/${serviceId}/recovery`),
  set: (serviceId: string, input: RecoveryInput) => request<Recovery>(`/services/${serviceId}/recovery`, json("PUT", input)),
  /** Starts a backup of a database as it was at a past moment. */
  recover: (serviceId: string, at: Date, database: string) =>
    request<Backup>(`/services/${serviceId}/recovery/backups`, json("POST", { at: at.toISOString(), database })),
};

/** The moment a day (YYYY-MM-DD) and a time (HH:MM or HH:MM:SS) name in the browser's time zone, or why there is none. */
export function momentOf(day: string, time: string, ranges: Recovery["ranges"], now = new Date()): Date | string {
  if (!/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time.trim())) return "Write the time as 14:05 or 14:05:30.";
  const at = new Date(`${day}T${time.trim().replace(/^(\d):/, "0$1:")}`);
  if (Number.isNaN(at.getTime())) return "Pick a day.";
  if (at > now) return "Pick a moment in the past.";
  // The last range goes on: what was written since is stored first.
  const i = ranges.findIndex((r, i) => at >= new Date(r.from) && (i === ranges.length - 1 || at <= new Date(r.until)));
  if (i >= 0) return at;
  return at < new Date(ranges[0]?.from ?? now) ? "That's before the first moment kept." : "That's in a gap: pick a moment before or after it.";
}
