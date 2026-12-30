import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ImageUp, RotateCcw, Trash2 } from "lucide-react";
import { useContext, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { sameTheme, themeReady, type AppTheme } from "@kipit-labs/kipitidy/app-theme";
import { ConfirmDialog } from "@kipit-labs/kipitidy/confirm-dialog";
import { Logo } from "@/features/layout/logo";
import { Button } from "@kipit-labs/kipitidy/button";
import { FloatingInput } from "@kipit-labs/kipitidy/floating-input";
import { SettingsGroup } from "@kipit-labs/kipitidy/settings-group";
import { ThemeEditor } from "@kipit-labs/kipitidy/theme-editor";
import { BrandingPreview, useBranding } from "@/lib/branding";
import { api, type AuthState, type Branding } from "@/api";
import { SettingsPage } from "./page";
import { SaveBar } from "@kipit-labs/kipitidy/save-bar";

const maxLogo = 128 << 10;

/** The kit's words, but for what is kipitiny's: black and white, and one accent for both modes until there are two. */
const labels = {
  preset_own: "kipitiny",
  accent: "Accent",
  accentHint: "Buttons, focus rings and the bar on top of emails.",
  accentOwn: "Black and white",
  accentDark: "Accent in dark mode",
  accentDarkHint: "A lighter shade reads better on dark backgrounds.",
  accentDarkOwn: "Same as light",
};

const themeOf = ({ accent, accentDark, tint, radius, font, density }: AppTheme): AppTheme => ({ accent, accentDark, tint, radius, font, density });

export function Appearance() {
  const qc = useQueryClient();
  const saved = useBranding();
  const setPreview = useContext(BrandingPreview);
  const [name, setName] = useState(saved.name ?? "");
  /** A data URL picked here, "" once removed, undefined while unchanged. */
  const [logo, setLogo] = useState<string>();
  const [theme, setTheme] = useState(() => themeOf(saved));
  const formId = useId();
  const fileRef = useRef<HTMLInputElement>(null);

  const show = (b: Branding) => {
    setName(b.name ?? "");
    setLogo(undefined);
    setTheme(themeOf(b));
  };
  const onSaved = (b: Branding) => {
    qc.setQueryData<AuthState>(["auth"], (a) => a && { ...a, branding: b });
    show(b);
  };
  const save = useMutation({ meta: { error: "Couldn't save the appearance" }, mutationFn: api.setBranding, onSuccess: onSaved });
  const reset = useMutation({ meta: { error: "Couldn't reset the appearance" }, mutationFn: api.resetBranding, onSuccess: onSaved });

  const preview: Branding = {
    ...theme,
    name: name.trim() || undefined,
    logo: logo === undefined ? saved.logo : logo || undefined,
  };
  const dirty = logo !== undefined || name.trim() !== (saved.name ?? "") || !sameTheme(theme, saved);

  // The whole UI shows the unsaved theme while it's edited here.
  const previewKey = JSON.stringify(preview);
  useEffect(() => {
    setPreview(dirty ? (JSON.parse(previewKey) as Branding) : null);
  }, [dirty, previewKey, setPreview]);
  useEffect(() => () => setPreview(null), [setPreview]);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > maxLogo) {
      toast.error("Logo too big", { description: `At most ${maxLogo >> 10} KB; an SVG is usually smallest.` });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogo(reader.result as string);
    reader.readAsDataURL(file);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (themeReady(theme)) save.mutate({ ...theme, name: name.trim(), logo });
  };

  const customized = !!saved.name || !!saved.logo || !sameTheme(saved, {});
  const actions = customized && (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" loading={reset.isPending}>
          <RotateCcw data-icon="inline-start" />
          Reset
        </Button>
      }
      title="Back to kipitiny's look?"
      description="The name, logo and theme go back to kipitiny's own."
      confirmLabel="Reset"
      destructive={false}
      onConfirm={() => reset.mutate()}
    />
  );

  return (
    <SettingsPage actions={actions}>
      <form id={formId} onSubmit={onSubmit} className="space-y-6">
        <SettingsGroup title="Name and logo" description="Shown in the sidebar, on the sign-in page, in the browser tab and in emails.">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Logo branding={preview} className="text-lg" />
            <div className="flex gap-2">
              <Button type="button" size="sm" tabIndex={-1}>
                Deploy
              </Button>
              <Button type="button" size="sm" variant="outline" tabIndex={-1}>
                Logs
              </Button>
            </div>
          </div>
          <FloatingInput label="Name" maxLength={40} placeholder="kipitiny" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex size-14 items-center justify-center rounded-xl border bg-muted/40">
              {preview.logo ? <img src={preview.logo} alt="" className="size-10 object-contain" /> : <ImageUp className="size-5 text-muted-foreground" />}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={onFile} />
            <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <ImageUp data-icon="inline-start" />
              {preview.logo ? "Replace logo" : "Upload logo"}
            </Button>
            {preview.logo && (
              <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setLogo("")}>
                <Trash2 data-icon="inline-start" />
                Remove
              </Button>
            )}
            <p className="w-full text-xs text-muted-foreground">Square works best. PNG, JPEG, WebP or SVG, up to 128 KB.</p>
          </div>
        </SettingsGroup>
        <ThemeEditor value={theme} onChange={setTheme} labels={labels} />
      </form>
      <SaveBar form={formId} dirty={dirty} saving={save.isPending} onReset={() => show(saved)} />
    </SettingsPage>
  );
}
