import { imageBase, type IconSource } from "@/components/service-icon";
import type { AppTemplate, SignInLink, TemplateOIDC } from "@/api";

/** How app svc signs in with a provider: its template's settings, found by image or icon; undefined for an app no template describes. */
export function oidcOf(svc: IconSource, templates: AppTemplate[]): TemplateOIDC | undefined {
  const names = [svc.image && imageBase(svc.image), svc.icon].filter(Boolean);
  return templates.find((t) => t.oidc && names.includes(t.icon))?.oidc;
}

export function linkRequest({ profile, callback = "", env }: TemplateOIDC, providerId: string, only: boolean): SignInLink {
  return { providerId, profile, callback, issuerEnv: env.issuer, clientIdEnv: env.clientId, secretEnv: env.clientSecret, onlyEnv: env.only ?? "", only: only && !!env.only };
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
