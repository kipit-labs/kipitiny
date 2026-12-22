import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api, type SignInProvider } from "@/api";
import { Button } from "@kipit-labs/kipitidy/button";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@kipit-labs/kipitidy/dialog";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";

/** Adds an OpenID Connect provider kipitiny doesn't run. */
export function AddProvider() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus data-icon="inline-start" />
          Add a provider
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a sign-in provider</DialogTitle>
          <DialogDescription>Any OpenID Connect provider: Authentik, Keycloak, Zitadel, Pocket ID… You make each app&apos;s client there. A kipitid installed on this server is listed by itself.</DialogDescription>
        </DialogHeader>
        <AddForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", issuer: "" });
  const add = useMutation({
    meta: { error: "Couldn't add the provider" },
    mutationFn: () => api.addSignInProvider(form),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["sign-in-providers"] });
      toast.success(`${p.name} is added`);
      onDone();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };
  return (
    <form onSubmit={onSubmit} className="contents">
      <div className="space-y-4">
        <FloatingInput label="Name" required maxLength={40} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <FloatingInput
          label="Issuer URL"
          required
          type="url"
          value={form.issuer}
          onChange={(e) => setForm({ ...form, issuer: e.target.value })}
          placeholder="https://auth.example.com"
          description="Exactly as the provider gives it. kipitiny reads its OpenID configuration before adding it."
        />
      </div>
      <DialogFooter>
        <Button type="submit" loading={add.isPending}>
          Add
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Forgets a provider no app signs in with. */
export function DeleteProvider({ provider: p }: { provider: SignInProvider }) {
  const qc = useQueryClient();
  const remove = useMutation({
    meta: { error: "Couldn't delete the provider" },
    mutationFn: () => api.deleteSignInProvider(p.id),
    onSuccess: () => toast.success(`${p.name} is deleted`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["sign-in-providers"] }),
  });
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" className="mr-auto" loading={remove.isPending} disabled={!!p.apps?.length} title={p.apps?.length ? "Unlink its apps first" : undefined}>
          <Trash2 data-icon="inline-start" />
          Delete
        </Button>
      }
      title={`Delete ${p.name}?`}
      description="Only kipitiny forgets it: nothing changes at the provider."
      confirmLabel="Delete"
      onConfirm={() => remove.mutate()}
    />
  );
}
