import type { SignInProvider, TemplateOIDC } from "@/api";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { serviceLabel } from "./link";
import { providerOptions } from "./link-form";

/** The choice of no provider (a select has no empty value). */
export const OWN_ACCOUNTS = "own";

/** How people will sign in to an app being installed. */
export function SignInFields(props: {
  oidc: TemplateOIDC;
  providers: SignInProvider[];
  value: string;
  onValueChange: (v: string) => void;
  only: boolean;
  onOnlyChange: (v: boolean) => void;
}) {
  const provider = props.providers.find((p) => p.id === props.value);
  return (
    <>
      <FloatingSelect
        label="Sign-in"
        value={props.value}
        onValueChange={props.onValueChange}
        options={[...providerOptions(props.providers), { value: OWN_ACCOUNTS, label: "Its own accounts" }]}
      />
      {provider && props.oidc.env.only && (
        <CheckboxField
          label={`Only sign in with ${serviceLabel(provider)}`}
          description={`No passwords or sign-up of the app's own: ${serviceLabel(provider)}'s admins are its admins.`}
          checked={props.only}
          onCheckedChange={props.onOnlyChange}
        />
      )}
    </>
  );
}
