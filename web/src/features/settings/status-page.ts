import { json, request } from "@/lib/api";

/** An app on the public page, under the name visitors read. */
export type StatusPageItem = { serviceId: string; name: string };

export type StatusPageSettings = { enabled: boolean; domain: string; title: string; items: StatusPageItem[] };

export type StatusIncident = { id: string; serviceId: string; startedAt: string; endedAt?: string; message: string };

/** The settings, with the apps that have an uptime check and the incidents the page shows. */
export type StatusPageView = StatusPageSettings & {
  checks: { serviceId: string; project: string; service: string; domain: string }[];
  incidents: StatusIncident[];
};

export const statusPageApi = {
  get: () => request<StatusPageView>("/status-page"),
  save: (s: StatusPageSettings) => request<StatusPageView>("/status-page", json("PUT", s)),
  setMessage: (id: string, message: string) => request<void>(`/status-page/incidents/${id}`, json("PUT", { message })),
};
