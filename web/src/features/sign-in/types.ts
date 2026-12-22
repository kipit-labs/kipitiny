/** What apps can sign in with: a kipitid the manager runs, or an OpenID Connect provider entered by hand, which has no project. */
export interface SignInProvider {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  /** oidc: entered by hand. People make each app's client there and choose there who can sign in. */
  kind: "kipitid" | "oidc";
  issuer: string;
  /** The apps signing in with it that you may see. */
  apps?: SignInApp[];
}

/** How a template's app signs in with a provider: what it is there, and the env entries a link fills. */
export interface TemplateOIDC {
  /** The app's service in the template. */
  service: string;
  profile: "kipit" | "oidc";
  callback?: string;
  /** only makes the provider the app's only way in, as NAME=value. */
  env: { issuer: string; clientId: string; clientSecret: string; only?: string };
}

/** Who may sign in to an app: everyone its provider knows, or only its admins and the members of some groups. */
export interface SignInAccess {
  restricted: boolean;
  allowedGroups: string[];
}

export interface SignInLink extends SignInAccess {
  providerId: string;
  profile: TemplateOIDC["profile"];
  callback: string;
  issuerEnv: string;
  clientIdEnv: string;
  secretEnv: string;
  onlyEnv: string;
  only: boolean;
  /** The client made at a provider entered by hand; a kipitid makes its own. */
  clientId?: string;
  clientSecret?: string;
}

/** An app's link to a provider; only unlinking changes its three env entries. */
export interface SignIn {
  serviceId: string;
  providerId: string;
  clientId: string;
  profile: TemplateOIDC["profile"];
  issuerEnv: string;
  clientIdEnv: string;
  secretEnv: string;
  /** NAME=value making the provider the only way in; unset for an app without one. */
  onlyEnv?: string;
  createdBy: string;
  createdAt: string;
}

export interface SignInView extends SignIn {
  provider: SignInProvider;
}

/** An app signing in with a provider. */
export interface SignInApp extends SignIn {
  name: string;
  projectId: string;
  projectName: string;
}
