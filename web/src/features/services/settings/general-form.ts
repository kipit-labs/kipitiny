import type { Service, ServicePatch } from "../types";

/** Radix selects can't hold "": this stands for an empty icon. */
export const AUTO_ICON = "auto";

/** The settings form's fields, as saved. */
export const settingsForm = (s: Service) => ({
  image: s.image,
  icon: s.icon || AUTO_ICON,
  replicas: String(s.replicas),
  memory: s.memoryMb ? String(s.memoryMb) : "",
  cpus: s.cpus ? String(s.cpus) : "",
  healthPath: s.healthPath,
  preDeploy: s.preDeploy,
  stopGrace: s.stopGraceSeconds ? String(s.stopGraceSeconds) : "",
});

export type SettingsForm = ReturnType<typeof settingsForm>;

/** The form once the service changed elsewhere: edited fields stay, the others follow it. */
export function followSaved(form: SettingsForm, seen: SettingsForm, now: SettingsForm): SettingsForm {
  const edits = Object.entries(form).filter(([k, v]) => v !== seen[k as keyof SettingsForm]);
  return { ...now, ...Object.fromEntries(edits) };
}

/** Only the edited fields: the API keeps the ones left out. */
export function settingsPatch(form: SettingsForm, saved: SettingsForm): ServicePatch {
  const edited = (k: keyof SettingsForm) => form[k] !== saved[k];
  return {
    ...(edited("image") && { image: form.image.trim() }),
    ...(edited("icon") && { icon: form.icon === AUTO_ICON ? "" : form.icon }),
    ...(edited("replicas") && { replicas: Number(form.replicas) || 1 }),
    ...(edited("memory") && { memoryMb: Number(form.memory) || 0 }),
    ...(edited("cpus") && { cpus: Number(form.cpus) || 0 }),
    ...(edited("healthPath") && { healthPath: form.healthPath.trim() }),
    ...(edited("preDeploy") && { preDeploy: form.preDeploy.trim() }),
    ...(edited("stopGrace") && { stopGraceSeconds: Number(form.stopGrace) || 0 }),
  };
}
