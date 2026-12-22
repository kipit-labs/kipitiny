import type { TemplateOIDC } from "@/api";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { Mono } from "@kipit-labs/kipitidy/mono";
import type { settingsErrors } from "./link";

export const NO_SETTINGS: TemplateOIDC = { service: "app", profile: "oidc", callback: "", env: { issuer: "", clientId: "", clientSecret: "", only: "" } };

/** How an app no template describes signs in with a provider: where people come back to, and the env entries it reads. */
export function AppSettingsFields({
  domain,
  value,
  onValueChange,
  errors,
}: {
  domain?: string;
  value: TemplateOIDC;
  onValueChange: (v: TemplateOIDC) => void;
  errors: ReturnType<typeof settingsErrors>;
}) {
  const field = (key: keyof TemplateOIDC["env"]) => ({
    value: value.env[key] ?? "",
    onChange: (e: { target: { value: string } }) => onValueChange({ ...value, env: { ...value.env, [key]: e.target.value.trim() } }),
    error: errors[key],
    inputClassName: "font-mono",
    autoCapitalize: "none",
    autoComplete: "off",
    spellCheck: false,
  });
  return (
    <fieldset className="space-y-3">
      <legend className="mb-3 text-sm text-muted-foreground">
        kipitiny doesn&apos;t know how this app signs in: its documentation on OpenID Connect gives these.
      </legend>
      <FloatingInput
        label="Callback path"
        placeholder="/oauth2/oidc/callback"
        value={value.callback}
        onChange={(e) => onValueChange({ ...value, callback: e.target.value.trim() })}
        error={errors.callback}
        description={
          <span className="break-words">
            People come back to <Mono>{`https://${domain}${value.callback || "/…"}`}</Mono>
          </span>
        }
        inputClassName="font-mono"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <FloatingInput label="Issuer variable" placeholder="OIDC_ISSUER" description="Takes the provider's URL." {...field("issuer")} />
        <FloatingInput label="Client ID variable" placeholder="OIDC_CLIENT_ID" {...field("clientId")} />
        <FloatingInput label="Client secret variable" placeholder="OIDC_CLIENT_SECRET" {...field("clientSecret")} />
        <FloatingInput label="Own sign-in off (optional)" placeholder="DISABLE_LOCAL_AUTH=true" description="What turns it off, as NAME=value, if the app has one." {...field("only")} />
      </div>
    </fieldset>
  );
}
