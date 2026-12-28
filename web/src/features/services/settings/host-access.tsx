import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CheckboxField } from "@kipit-labs/kipitidy/checkbox-field";
import { Section } from "@kipit-labs/kipitidy/section";
import { FloatingSelect } from "@kipit-labs/kipitidy/floating-select";
import { api, type Service as ServiceT } from "../../../api";
import { Applies } from "./parts";
import { Mono } from "@kipit-labs/kipitidy/mono";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";

/** Host network and Docker socket, for agents that report on or manage the server (Beszel, node-exporter…). */
export function HostAccessCard({ svc }: { svc: ServiceT }) {
  const qc = useQueryClient();
  const initial = { hostNetwork: svc.hostNetwork, dockerSocket: svc.dockerSocket };
  const [form, setForm] = useState(initial);
  const dirty = form.hostNetwork !== initial.hostNetwork || form.dockerSocket !== initial.dockerSocket;
  const formId = useId();
  const blocked = form.hostNetwork && (!!svc.domain || svc.publishedPorts.length > 0);
  const save = useMutation({
    meta: { error: "Couldn't save host access" },
    mutationFn: () =>
      api.updateService(svc.id, {
        ...form,
        // An app in the host network runs one replica.
        ...(form.hostNetwork && svc.replicas !== 1 ? { replicas: 1 } : {}),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(["service", svc.id], updated);
      setForm({ hostNetwork: updated.hostNetwork, dockerSocket: updated.dockerSocket });
      toast.success("Host access saved", { description: "Deploy to apply." });
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Section
      title={<Applies title="Host access" when="deploy" />}
      description="For agents you trust, e.g. to monitor the server."
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <CheckboxField
          label="Host network"
          description={
            form.hostNetwork
              ? "No domain, published ports or project network. One replica, with a short downtime on each deploy."
              : "Uses the server's network and ports directly."
          }
          checked={form.hostNetwork}
          onCheckedChange={(v) => setForm({ ...form, hostNetwork: v })}
        />
        {blocked && <p className="text-sm text-destructive">Remove the domain and published ports first.</p>}
        <FloatingSelect
          label="Docker socket"
          value={form.dockerSocket || "none"}
          onValueChange={(v) => setForm({ ...form, dockerSocket: v === "none" ? "" : (v as "ro" | "rw") })}
          options={[
            { value: "none", label: "Not mounted" },
            { value: "ro", label: "Read-only (container stats, e.g. Beszel)" },
            { value: "rw", label: "Read-write (manages containers)" },
          ]}
          description={
            form.dockerSocket && (
              <>
                Gives control of the server, even read-only. Mounted at <Mono>/var/run/docker.sock</Mono>.
              </>
            )
          }
        />
      </form>
      <SaveBar form={formId} dirty={dirty && !blocked} saving={save.isPending} onReset={() => setForm(initial)} label="Save host access" />
    </Section>
  );
}
