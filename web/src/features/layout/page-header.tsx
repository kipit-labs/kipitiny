import type { ReactNode } from "react";
import { Link } from "react-router";
import { TopBar } from "@kipit-labs/kipitidy/top-bar";

export { PageBody } from "@kipit-labs/kipitidy/top-bar";

/** A step in the breadcrumb; the last one is the current page and needs no link. */
export type Crumb = { label: ReactNode; to?: string };

/** The kit's top bar with the app's router links. */
export function PageHeader({ crumbs, actions }: { crumbs: Crumb[]; actions?: ReactNode }) {
  return <TopBar crumbs={crumbs.map(({ label, to }) => ({ label, link: to ? <Link to={to} /> : undefined }))} actions={actions} />;
}
