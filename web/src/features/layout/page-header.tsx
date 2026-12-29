import type { ReactNode } from "react";
import { Link } from "react-router";
import { usePageTitle } from "@kipit-labs/kipitidy/page-title";
import { TopBar } from "@kipit-labs/kipitidy/top-bar";

export { PageBody } from "@kipit-labs/kipitidy/top-bar";

/** A step in the breadcrumb; the last one is the current page and needs no link. */
export type Crumb = { label: ReactNode; to?: string };

/** The tab's name for a page: "api · Shop", without the list it comes from. Undefined while a name is loading. */
export function pageTitle(crumbs: Crumb[]): string | undefined {
  const labels = crumbs.slice(crumbs.length > 1 ? 1 : 0).map((c) => c.label);
  return labels.every((l) => typeof l === "string") ? labels.reverse().join(" · ") : undefined;
}

/** The kit's top bar with the app's router links. It names the browser tab too. */
export function PageHeader({ crumbs, actions }: { crumbs: Crumb[]; actions?: ReactNode }) {
  usePageTitle(pageTitle(crumbs));
  return <TopBar crumbs={crumbs.map(({ label, to }) => ({ label, link: to ? <Link to={to} /> : undefined }))} actions={actions} />;
}
