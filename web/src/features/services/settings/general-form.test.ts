import { describe, expect, it } from "vitest";
import type { Service } from "../types";
import { followSaved, settingsForm, settingsPatch } from "./general-form";

const service = (over: Partial<Service> = {}) =>
  ({ image: "shop:1", icon: "", replicas: 2, memoryMb: 256, cpus: 0, healthPath: "", preDeploy: "", stopGraceSeconds: 0, ...over }) as Service;

describe("service settings changed elsewhere", () => {
  const seen = settingsForm(service());
  const now = settingsForm(service({ image: "shop:2", replicas: 3 }));

  it("follows the service without edits", () => {
    expect(followSaved(seen, seen, now)).toEqual(now);
    expect(settingsPatch(followSaved(seen, seen, now), now)).toEqual({});
  });

  it("keeps the edited field and sends only it", () => {
    const form = followSaved({ ...seen, memory: "512" }, seen, now);
    expect(form).toEqual({ ...now, memory: "512" });
    expect(settingsPatch(form, now)).toEqual({ memoryMb: 512 });
  });

  it("keeps an edit of the field that changed elsewhere", () => {
    const form = followSaved({ ...seen, image: "shop:hotfix" }, seen, now);
    expect(settingsPatch(form, now)).toEqual({ image: "shop:hotfix" });
  });
});

describe("settingsPatch", () => {
  it("sends cleared fields as their empty value", () => {
    const saved = settingsForm(service({ icon: "redis", cpus: 0.5, healthPath: "/up", preDeploy: "migrate", stopGraceSeconds: 30 }));
    const cleared = settingsForm(service({ replicas: 1, memoryMb: 0 }));
    expect(settingsPatch(cleared, saved)).toEqual({
      icon: "", replicas: 1, memoryMb: 0, cpus: 0, healthPath: "", preDeploy: "", stopGraceSeconds: 0,
    });
  });
});
