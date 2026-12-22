import type { StatusPageSettings } from "@/features/settings/status-page";
import type { Route } from "./ops";
import { db, notFound, projectOf, serviceOf } from "./state";

let settings: StatusPageSettings = { enabled: true, domain: "status.acme.example", title: "Acme status", items: [{ serviceId: "web", name: "Website" }] };

const day = 86_400_000;
const incidents = [
  { id: "inc-1", serviceId: "web", startedAt: new Date(Date.now() - 9 * day).toISOString(), endedAt: new Date(Date.now() - 9 * day + 26 * 60_000).toISOString(), message: "Our host had a network outage. Everything is back to normal." },
];

const view = () => {
  const checks = db.uptime.map((c) => {
    const s = serviceOf(c.serviceId);
    return { serviceId: s.id, project: projectOf(s.projectId).name, service: s.name, domain: s.domain };
  });
  const items = settings.items.filter((i) => checks.some((c) => c.serviceId === i.serviceId));
  return { ...settings, items, checks, incidents: incidents.filter((i) => items.some((it) => it.serviceId === i.serviceId)) };
};

export const statusPageRoutes: Route[] = [
  ["GET", /^\/status-page$/, view],
  [
    "PUT",
    /^\/status-page$/,
    ({ body }) => {
      settings = body;
      return view();
    },
  ],
  [
    "PUT",
    /^\/status-page\/incidents\/([^/]+)$/,
    ({ m, body }) => {
      const i = incidents.find((i) => i.id === m[1]);
      if (!i) throw notFound();
      i.message = body.message;
    },
  ],
];
