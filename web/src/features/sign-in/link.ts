import { imageBase, type IconSource } from "@/components/service-icon";
import { isDatabase, type AppTemplate, type Deployment, type SignIn, type SignInAccess, type SignInLink, type SignInProvider, type TemplateOIDC, type TopoProject, type TopoService } from "@/api";

/** How app svc signs in with a provider: its template's settings, found by image or icon; undefined for an app no template describes: the person gives them. */
export function oidcOf(svc: IconSource, templates: AppTemplate[]): TemplateOIDC | undefined {
  const names = [svc.image && imageBase(svc.image), svc.icon].filter(Boolean);
  return templates.find((t) => t.oidc && names.includes(t.icon))?.oidc;
}

/** Why an app can't be linked to a provider from the UI, or "". */
export function linkRefusal(
  svc: Pick<TopoService, "name" | "kind" | "domain" | "signIn" | "provider">,
  project: Pick<TopoProject, "name" | "gitPath">,
) {
  if (svc.provider || isDatabase(svc.kind)) return "Only apps sign in with a provider";
  if (svc.signIn) return `${svc.name} already signs in with ${serviceLabel(svc.signIn)}: unlink it first`;
  if (project.gitPath) return `${project.name} follows ${project.gitPath} in git: set ${svc.name}'s sign-in there`;
  if (!svc.domain) return `${svc.name} needs a domain: the provider sends people back to it`;
  return "";
}

/** How an app signs in with provider p: at one that isn't a kipitid, a kipit app is an app like any other. */
export function settingsAt(p: Pick<SignInProvider, "kind">, oidc: TemplateOIDC): TemplateOIDC {
  return p.kind === "oidc" && oidc.profile === "kipit" ? { ...oidc, profile: "oidc", callback: "/api/auth/oidc/callback" } : oidc;
}

export const EVERYONE: SignInAccess = { restricted: false, allowedGroups: [] };

export function linkRequest({ profile, callback = "", env }: TemplateOIDC, providerId: string, only: boolean, access: SignInAccess): SignInLink {
  return { providerId, profile, callback, issuerEnv: env.issuer, clientIdEnv: env.clientId, secretEnv: env.clientSecret, onlyEnv: env.only ?? "", only: only && !!env.only, ...access };
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What is wrong in the settings given for an app no template describes, by field; empty when they can be linked. */
export function settingsErrors({ callback = "", env }: TemplateOIDC) {
  const names = { issuer: env.issuer, clientId: env.clientId, clientSecret: env.clientSecret, only: env.only?.split("=")[0] ?? "" };
  const errors: Partial<Record<"callback" | keyof typeof names, string>> = {};
  if (!callback.startsWith("/") || /[?#\s]/.test(callback)) errors.callback = "A path of the app, starting with /";
  for (const [field, name] of Object.entries(names) as [keyof typeof names, string][]) {
    if (field === "only" && !env.only) continue;
    if (!ENV_NAME.test(name)) errors[field] = field === "only" ? "An entry with its value, as NAME=value" : name ? "Letters, digits and _ only" : "Required";
    else if (Object.values(names).filter((n) => n === name).length > 1) errors[field] = "Each setting goes in an entry of its own";
  }
  if (env.only && !errors.only && !env.only.split("=").slice(1).join("=")) errors.only = "An entry with its value, as NAME=value";
  return errors;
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

/** A provider or an app by name: its project's when the service is just "app", as templates call it; a provider entered by hand has no project. */
export const serviceLabel = (s: { name: string; projectName: string }) => (!s.projectName ? s.name : s.name === "app" ? s.projectName : `${s.projectName}/${s.name}`);

/** Where a provider is shown: its service, or, entered by hand, the providers page. */
export const providerPath = (p: { id: string; projectName: string }) => (p.projectName ? `/services/${p.id}` : "/sign-in-providers");

/** Whether the app runs without its link's settings, the deploy that should have brought them having failed. */
export function linkNotRunning(link: Pick<SignIn, "createdAt">, deployments: Pick<Deployment, "status" | "createdAt">[]) {
  const since = deployments.filter((d) => Date.parse(d.createdAt) >= Date.parse(link.createdAt));
  return (since[0]?.status === "failed" || since[0]?.status === "skipped") && !since.some((d) => d.status === "succeeded");
}

/** Who administers a kipit app: its provider names its admins only once they passed a second factor there. */
export const adminsNote = (provider: string) => `${provider}'s admins are its admins once they sign in with a second factor.`;

export const sameAccess = (a: SignInAccess, b: SignInAccess) =>
  a.restricted === b.restricted && a.allowedGroups.length === b.allowedGroups.length && a.allowedGroups.every((g) => b.allowedGroups.includes(g));
