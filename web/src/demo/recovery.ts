import type { Recovery } from "@/features/backups/recovery";
import { backingUp, startBackup, type Route } from "./ops";
import { db, save, serviceOf } from "./state";
import { newBackup } from "./views";

const day = 86_400_000;
const off: Recovery = { enabled: false, supported: true, targetId: "", days: 0, ranges: [], sizeBytes: 0, pendingBytes: 0, limitBytes: 2 ** 30 };
/** By service: when it was turned on, and its settings. */
const on = new Map([["db", { since: Date.now() - 6.4 * day, targetId: "local", days: 7 }]]);

const view = (id: string): Recovery => {
  const r = on.get(id);
  if (!r) return off;
  const from = Math.max(r.since, Date.now() - r.days * day);
  return {
    ...off,
    enabled: true,
    targetId: r.targetId,
    days: r.days,
    ranges: [{ from: new Date(from).toISOString(), until: new Date(Date.now() - 2 * 60_000 > from ? Date.now() - 2 * 60_000 : Date.now()).toISOString() }],
    sizeBytes: 38_600_000,
    pendingBytes: 412_000,
  };
};

export const recoveryRoutes: Route[] = [
  ["GET", /^\/services\/([^/]+)\/recovery$/, ({ m }) => view(m[1])],
  [
    "PUT",
    /^\/services\/([^/]+)\/recovery$/,
    ({ m, body }) => {
      if (body.enabled) on.set(m[1], { since: on.get(m[1])?.since ?? Date.now() - 1000, targetId: body.targetId, days: body.days });
      else on.delete(m[1]);
      return view(m[1]);
    },
  ],
  [
    "POST",
    /^\/services\/([^/]+)\/recovery\/backups$/,
    ({ m, body }) => {
      const b = startBackup({ ...newBackup(serviceOf(m[1]), view(m[1]).targetId), asOf: body.at, database: body.database || "postgres" });
      db.backups.unshift(b);
      save();
      return backingUp(b);
    },
  ],
];
