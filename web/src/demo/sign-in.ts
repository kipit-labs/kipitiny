import type { SignIn, SignInAccess, SignInLink, SignInProvider } from "@/api";
import type { Route } from "./ops";
import { HttpError, db, invalid, newId, notFound, now, projectOf, save, serviceOf } from "./state";

/* Sign-in links: a kipitid installed in the demo is a provider, as any with its provision secret is to the manager. */

/** The provider keeps who may sign in; the demo keeps it on the link. */
type DemoLink = SignIn & Partial<SignInAccess>;

/** Links whose app and provider are still there. */
const links = () => (db.signIns = (db.signIns ?? []).filter((l) => [l.serviceId, l.providerId].every((id) => db.services.some((s) => s.id === id))));

export const signInOf = (id: string): DemoLink | undefined => links().find((l) => l.serviceId === id);

const named = (id: string) => {
  const s = serviceOf(id);
  return { id, name: s.name, projectId: s.projectId, projectName: projectOf(s.projectId).name };
};

/** What the topology says an app signs in with. */
export const topoSignIn = (id: string) => {
  const l = signInOf(id);
  return l && named(l.providerId);
};

const providerView = (id: string): SignInProvider => ({ ...named(id), kind: "kipitid", issuer: `https://${serviceOf(id).domain}` });
export const isProvider = (s: { icon?: string; domain?: string }) => s.icon === "kipitid" && !!s.domain;
const providers = (): SignInProvider[] =>
  db.services.filter(isProvider).map((s) => ({
    ...providerView(s.id),
    apps: links().filter((l) => l.providerId === s.id).map((l) => ({ ...l, ...named(l.serviceId) })),
  }));

export function linkSignIn(id: string, req: SignInLink) {
  const s = serviceOf(id);
  const provider = providers().find((p) => p.id === req.providerId);
  if (!provider) throw invalid(`no sign-in provider ${req.providerId}`);
  if (signInOf(id)) throw new HttpError(409, `${s.name} already signs in with a provider: unlink it first`);
  if (!s.domain) throw invalid(`${s.name} needs a domain and a port to sign in`);
  const { only, callback: _, ...rest } = req;
  const clientId = s.name === "app" ? projectOf(s.projectId).name : s.name;
  const link: DemoLink = { ...rest, serviceId: id, clientId, createdBy: "demo", createdAt: now() };
  links().push(link);
  const [name, value] = req.onlyEnv.split("=");
  s.env = { ...s.env, [req.issuerEnv]: provider.issuer, [req.clientIdEnv]: clientId, [req.secretEnv]: newId("secret"), ...(only && { [name]: value }) };
  s.secrets = [...new Set([...s.secrets, req.secretEnv])];
  save();
  return { ...link, provider: providerView(provider.id) };
}

export const signInRoutes: Route[] = [
  ["GET", /^\/sign-in-providers$/, providers],
  [
    "GET",
    /^\/services\/([^/]+)\/sign-in$/,
    ({ m }) => {
      const l = signInOf(serviceOf(m[1]).id);
      return { signIn: l ? { ...l, provider: providerView(l.providerId) } : null };
    },
  ],
  ["GET", /^\/sign-in-providers\/[^/]+\/groups$/, () => ["family", "friends"]],
  [
    "GET",
    /^\/services\/([^/]+)\/sign-in\/access$/,
    ({ m }) => {
      const l = signInOf(serviceOf(m[1]).id);
      if (!l) throw notFound();
      return { restricted: !!l.restricted, allowedGroups: l.allowedGroups ?? [] };
    },
  ],
  [
    "PUT",
    /^\/services\/([^/]+)\/sign-in\/access$/,
    ({ m, body }) => {
      const l = signInOf(serviceOf(m[1]).id);
      if (!l) throw notFound();
      Object.assign(l, { restricted: body.restricted, allowedGroups: body.allowedGroups });
      save();
    },
  ],
  ["PUT", /^\/services\/([^/]+)\/sign-in$/, ({ m, body }) => linkSignIn(m[1], body)],
  [
    "DELETE",
    /^\/services\/([^/]+)\/sign-in$/,
    ({ m, q }) => {
      const s = serviceOf(m[1]);
      const l = signInOf(s.id);
      if (!l) throw notFound();
      if (l.profile === "kipit" && q.get("force") !== "true") throw invalid("this app holds its provider's people: once unlinked it won't start until linked again. Unlink it with force if that's wanted");
      const gone = [l.issuerEnv, l.clientIdEnv, l.secretEnv, l.onlyEnv?.split("=")[0]];
      s.env = Object.fromEntries(Object.entries(s.env).filter(([k]) => !gone.includes(k)));
      s.secrets = s.secrets.filter((k) => k !== l.secretEnv);
      db.signIns = links().filter((x) => x !== l);
      save();
    },
  ],
];
