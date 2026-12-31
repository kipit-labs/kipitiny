import { isDatabase, type Perm, type TopoService } from "@/api";
import { serviceTabIcons } from "@/features/services/service-tabs";

/** The sections of a service worth going straight to, among those its page shows this user. */
export const shortcuts = (svc: TopoService, may: (p: Perm) => boolean) =>
  (
    [
      ["logs", "Logs", true],
      ["terminal", "Terminal", may("terminal")],
      ["data", "Data", isDatabase(svc.kind) && may("data")],
      ["deployments", "Deployments", true],
      ["environment", "Environment", true],
      ["settings", "Settings", may("settings") || may("delete")],
    ] as const
  ).flatMap(([tab, label, shown]) => (shown ? [{ tab, label, icon: serviceTabIcons[tab] }] : []));
