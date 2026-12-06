import { imageBase, type IconSource } from "@/components/service-icon";
import { isDatabase, type AppTemplate, type Deployment, type SignIn, type SignInAccess, type SignInLink, type TemplateOIDC, type TopoProject, type TopoService } from "@/api";

/** How app svc signs in with a provider: its template's settings, found by image or icon; undefined for an app no template describes. */
export function oidcOf(svc: IconSource, templates: AppTemplate[]): TemplateOIDC | undefined {
  const names = [svc.image && imageBase(svc.image), svc.icon].filter(Boolean);
  return templates.find((t) => t.oidc && names.includes(t.icon))?.oidc;
}

/** Why an app can't be linked to a provider from the UI, or "". */
export function linkRefusal(
  svc: Pick<TopoService, "name" | "kind" | "image" | "icon" | "domain" | "signIn" | "provider">,
  project: Pick<TopoProject, "name" | "gitPath">,
  templates: AppTemplate[],
) {
  if (svc.provider || isDatabase(svc.kind) || !oidcOf(svc, templates)) return `kipitiny doesn't know how ${svc.name} signs in with a provider; link it through the API or MCP`;
  if (svc.signIn) return `${svc.name} already signs in with ${serviceLabel(svc.signIn)}: unlink it first`;
  if (project.gitPath) return `${project.name} follows ${project.gitPath} in git: set ${svc.name}'s sign-in there`;
  if (!svc.domain) return `${svc.name} needs a domain: the provider sends people back to it`;
  return "";
}

export const EVERYONE: SignInAccess = { restricted: false, allowedGroups: [] };

export function linkRequest({ profile, callback = "", env }: TemplateOIDC, providerId: string, only: boolean, access: SignInAccess): SignInLink {
  return { providerId, profile, callback, issuerEnv: env.issuer, clientIdEnv: env.clientId, secretEnv: env.clientSecret, onlyEnv: env.only ?? "", only: only && !!env.only, ...access };
}

const entry = (onlyEnv: string) => {
  const eq = onlyEnv.indexOf("=");
  return [onlyEnv.slice(0, eq), onlyEnv.slice(eq + 1)] as const;
};

/** Whether the provider is the app's only way in. */
export function isOnly(env: Record<string, string>, onlyEnv: string) {
  const [name, value] = entry(onlyEnv);
  return env[name] === value;
}

/** env with the provider made the only way in, or not. */
export function withOnly(env: Record<string, string>, onlyEnv: string, on: boolean) {
  const [name, value] = entry(onlyEnv);
  const { [name]: _, ...rest } = env;
  return on ? { ...rest, [name]: value } : rest;
}

/** A provider or an app by name: its project's when the service is just "app", as templates call it. */
export const serviceLabel = (s: { name: string; projectName: string }) => (s.name === "app" ? s.projectName : `${s.projectName}/${s.name}`);

/** Whether the app runs without its link's settings, the deploy that should have brought them having failed. */
export function linkNotRunning(link: Pick<SignIn, "createdAt">, deployments: Pick<Deployment, "status" | "createdAt">[]) {
  const since = deployments.filter((d) => Date.parse(d.createdAt) >= Date.parse(link.createdAt));
  return (since[0]?.status === "failed" || since[0]?.status === "skipped") && !since.some((d) => d.status === "succeeded");
}

/** Who administers a kipit app: its provider names its admins only once they passed a second factor there. */
export const adminsNote = (provider: string) => `${provider}'s admins are its admins once they sign in with a second factor.`;

export const sameAccess = (a: SignInAccess, b: SignInAccess) =>
  a.restricted === b.restricted && a.allowedGroups.length === b.allowedGroups.length && a.allowedGroups.every((g) => b.allowedGroups.includes(g));
