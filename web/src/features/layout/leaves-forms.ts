type Place = { pathname: string; search: string; state?: unknown };

/** A navigation away from something just deleted: its forms have nothing left to save. */
export const deleted = { state: { deleted: true } };

/** Whether going from one place to the other drops the forms shown: another page, or another of its tabs. */
export function leavesForms(from: Place, to: Place): boolean {
  if ((to.state as { deleted?: boolean } | null)?.deleted) return false;
  // The page's tab, then the service open beside the map and its own tab. A nested ?section= keeps its forms mounted.
  const shown = (p: Place) => ["tab", "service", "service-tab"].map((k) => new URLSearchParams(p.search).get(k)).join();
  return from.pathname !== to.pathname || shown(from) !== shown(to);
}
