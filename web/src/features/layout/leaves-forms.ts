type Place = { pathname: string; search: string; state?: unknown };

/** A navigation away from something just deleted: its forms have nothing left to save. */
export const deleted = { state: { deleted: true } };

/** Whether going from one place to the other drops the forms shown: another page, or another of its tabs. */
export function leavesForms(from: Place, to: Place): boolean {
  if ((to.state as { deleted?: boolean } | null)?.deleted) return false;
  // A nested ?section= keeps its forms mounted.
  const tab = (p: Place) => new URLSearchParams(p.search).get("tab");
  return from.pathname !== to.pathname || tab(from) !== tab(to);
}
