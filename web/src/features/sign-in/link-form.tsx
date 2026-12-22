import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, type SignInProvider, type TemplateOIDC } from "@/api";
import { Button } from "@kipit-labs/kipitidy/button";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { CopyField } from "@kipit-labs/kipitidy/copy-button";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { AccessField } from "./access-field";
import { AppSettingsFields, NO_SETTINGS } from "./app-settings-fields";
import { EVERYONE, linkRequest, serviceLabel, settingsAt, settingsErrors } from "./link";

/** The providers apps can sign in with, and the templates saying how each app does. */
export function useSignInOptions(enabled = true) {
  const providers = useQuery({ queryKey: ["sign-in-providers"], queryFn: api.signInProviders, enabled });
  const templates = useQuery({ queryKey: ["templates"], queryFn: api.templates, staleTime: Infinity, enabled });
  return { providers: providers.data ?? [], templates: templates.data ?? [], loading: providers.isPending || templates.isPending, error: providers.error ?? templates.error };
}

/** Reads again what a link or an unlink of app id changed. */
export function useSignInRefresh(id: string) {
  const qc = useQueryClient();
  return () => {
    for (const queryKey of [["sign-in", id], ["sign-in-providers"], ["service", id], ["deployments", id], ["topology"]]) qc.invalidateQueries({ queryKey });
  };
}

export const providerOptions = (providers: SignInProvider[]) =>
  providers.map((p) => ({ value: p.id, label: `${serviceLabel(p)} (${p.issuer.replace(/^https?:\/\//, "")})` }));

/** An app to link. env is what it has already, where the page knows it. */
export type LinkableApp = { id: string; name: string; domain?: string; env?: Record<string, string> };

/** Links an app to a provider; it redeploys with its new settings. known is how it signs in, asked for when no template says. */
export function LinkForm({ app, known, providers, disabled, onDone }: { app: LinkableApp; known?: TemplateOIDC; providers: SignInProvider[]; disabled?: boolean; onDone?: () => void }) {
  const refresh = useSignInRefresh(app.id);
  const [picked, setPicked] = useState("");
  const [settings, setSettings] = useState(NO_SETTINGS);
  const [checked, setChecked] = useState(false);
  const [client, setClient] = useState({ clientId: "", clientSecret: "" });
  const [only, setOnly] = useState(false);
  const [access, setAccess] = useState(EVERYONE);
  const provider = providers.find((p) => p.id === picked) ?? providers[0];
  const oidc = settingsAt(provider, known ?? settings);
  const byHand = provider.kind === "oidc";
  const errors = known ? {} : settingsErrors(settings);
  const replaced = [oidc.env.issuer, oidc.env.clientId, oidc.env.clientSecret].filter((name) => app.env && Object.hasOwn(app.env, name));
  const link = useMutation({
    meta: { error: "Couldn't link the app" },
    mutationFn: () => api.linkSignIn(app.id, { ...linkRequest(oidc, provider.id, only, access), ...(byHand && client) }),
    onSuccess: () => {
      toast.success(`${app.name} is linked to ${serviceLabel(provider)}`, { description: "It redeploys with its new settings if it's running." });
      onDone?.();
    },
    // Linked but not redeployed fails too.
    onSettled: refresh,
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (!Object.keys(errors).length && !(byHand && (!client.clientId || !client.clientSecret))) link.mutate();
  };
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FloatingSelect label="Provider" value={provider.id} options={providerOptions(providers)} onValueChange={(v) => {
        setPicked(v);
        setAccess(EVERYONE); // groups are the provider's
      }} />
      {!known && <AppSettingsFields domain={app.domain} value={settings} onValueChange={setSettings} errors={checked ? errors : {}} />}
      {replaced.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {replaced.map((name, i) => (
            <span key={name}>
              {i > 0 && ", "}
              <Mono>{name}</Mono>
            </span>
          ))}{" "}
          already set by hand: linking replaces what is there.
        </p>
      )}
      {byHand ? (
        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm text-muted-foreground">Make a client for the app at {serviceLabel(provider)} with this redirect URI, then copy its ID and secret here. Who can sign in is chosen there.</legend>
          <CopyField label="Copy the redirect URI" value={`https://${app.domain}${oidc.callback}`} />
          <FloatingInput
            label="Client ID"
            value={client.clientId}
            onChange={(e) => setClient({ ...client, clientId: e.target.value.trim() })}
            error={checked && !client.clientId && "Required"}
            autoComplete="off"
          />
          <FloatingInput
            label="Client secret"
            type="password"
            value={client.clientSecret}
            onChange={(e) => setClient({ ...client, clientSecret: e.target.value.trim() })}
            error={checked && !client.clientSecret && "Required"}
            autoComplete="new-password"
          />
        </fieldset>
      ) : (
        <AccessField provider={provider} value={access} onValueChange={setAccess} ownAccounts={!only || !oidc.env.only} />
      )}
      {oidc.env.only && (
        <CheckboxField
          label={`Only sign in with ${serviceLabel(provider)}`}
          description="Turns the app's own passwords and sign-up off. Accounts that exist only in the app are locked out."
          checked={only}
          onCheckedChange={setOnly}
        />
      )}
      <Button type="submit" size="sm" loading={link.isPending} disabled={disabled}>
        <Link2 data-icon="inline-start" />
        Link
      </Button>
    </form>
  );
}
