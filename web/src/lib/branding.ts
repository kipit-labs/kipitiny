import { useQuery } from "@tanstack/react-query";
import { createContext, useEffect } from "react";
import { themeCSS } from "@kipit-labs/kipitidy/app-theme";
import { setPageTitle } from "@kipit-labs/kipitidy/page-title";
import { api, type Branding } from "@/api";

export const defaultBrandName = "kipitiny";

/** The manager's branding, from the auth state every page already has. */
export function useBranding(): Branding {
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.authState, staleTime: Infinity });
  return auth.data?.branding ?? {};
}

/** Shows a theme on the whole UI before it's saved (System › Appearance); null goes back to the saved one. */
export const BrandingPreview = createContext<(b: Branding | null) => void>(() => {});

/** Applies the branding to the page: theme, tab title, favicon and home-screen icon. */
export function useApplyBranding(b: Branding) {
  const css = themeCSS({ ...b, accentDark: b.accentDark || b.accent }); // the kit keeps its own accent in dark mode otherwise
  useEffect(() => {
    let style = document.getElementById("kipitiny-theme");
    if (!style) {
      style = document.createElement("style");
      style.id = "kipitiny-theme";
      document.head.append(style); // after index.css: same selectors, so these win
    }
    style.textContent = css;
  }, [css]);

  useEffect(() => {
    setPageTitle({ app: b.name || defaultBrandName });
  }, [b.name]);

  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!icon) return;
    icon.dataset.default ??= icon.href;
    icon.href = b.logo || icon.dataset.default;
    if (b.logo) icon.removeAttribute("type");
    else icon.type = "image/svg+xml";
    // iOS reads it when the app is added to the home screen
    const touch = document.querySelector<HTMLLinkElement>("link[rel=apple-touch-icon]");
    if (!touch) return;
    touch.dataset.default ??= touch.href;
    touch.href = b.logo || touch.dataset.default;
  }, [b.logo]);
}
