import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api, type SignInAccess, type SignInProvider } from "@/api";
import { ErrorText } from "@/components/common";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { EVERYONE, serviceLabel } from "./link";

/** Who may sign in to an app: everyone its provider knows, or the members of some of the provider's groups. */
export function AccessField({
  provider,
  value,
  onValueChange,
  ownAccounts,
  disabled,
}: {
  provider: SignInProvider;
  value: SignInAccess;
  onValueChange: (v: SignInAccess) => void;
  /** The app also takes accounts of its own, which the provider's groups don't restrict. */
  ownAccounts?: boolean;
  disabled?: boolean;
}) {
  const name = serviceLabel(provider);
  // Groups are added in another tab: read again when coming back.
  const groups = useQuery({ queryKey: ["sign-in-groups", provider.id], queryFn: () => api.signInGroups(provider.id), enabled: value.restricted, refetchOnWindowFocus: "always" });
  return (
    <div className="space-y-3">
      <FloatingSelect
        label="Who can sign in"
        value={value.restricted ? "groups" : "everyone"}
        onValueChange={(v) => onValueChange({ ...EVERYONE, restricted: v === "groups" })}
        disabled={disabled}
        options={[
          { value: "everyone", label: `Everyone in ${name}` },
          { value: "groups", label: "Only some groups" },
        ]}
      />
      {value.restricted && (
        <fieldset className="space-y-3 rounded-lg border p-3" disabled={disabled}>
          <legend className="sr-only">Groups that can sign in</legend>
          {groups.data?.map((g) => (
            <CheckboxField
              key={g}
              label={g}
              checked={value.allowedGroups.includes(g)}
              onCheckedChange={(on) => onValueChange({ restricted: true, allowedGroups: on ? [...value.allowedGroups, g] : value.allowedGroups.filter((x) => x !== g) })}
            />
          ))}
          {groups.data?.length === 0 && <p className="text-sm">{name} has no groups yet.</p>}
          <ErrorText error={groups.error} />
          <p className="text-xs text-muted-foreground">
            {value.allowedGroups.length ? `${name}'s admins can always sign in.` : `No group picked: only ${name}'s admins can sign in.`}{" "}
            {ownAccounts && "Accounts made in the app itself still work: groups only count for people signing in with the provider. "}
            <a href={`${provider.issuer}/admin/groups`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2">
              Manage groups in {name}
              <ExternalLink className="size-3" />
            </a>
          </p>
        </fieldset>
      )}
    </div>
  );
}
