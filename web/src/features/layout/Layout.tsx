import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DatabaseBackup,
  ExternalLink,
  FolderKanban,
  LoaderCircle,
  LogOut,
  SlidersHorizontal,
  UserRound,
  Waypoints,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { toast } from "sonner";
import { UpdateDialog } from "@/features/layout/update-dialog";
import { Button } from "@kipit-labs/kipitidy/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@kipit-labs/kipitidy/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@kipit-labs/kipitidy/sidebar";
import { SidebarBrand } from "@kipit-labs/kipitidy/sidebar-brand";
import { SidebarUser } from "@kipit-labs/kipitidy/sidebar-user";
import { Tip } from "@kipit-labs/kipitidy/tooltip";
import { cn } from "@/lib/utils";
import { LogoMark } from "@/features/layout/logo";
import { DemoBanner } from "@/demo/banner";
import { api, type Branding, type Status } from "../../api";
import { useAccess } from "@/lib/access";
import { friendlyError } from "@/lib/errors";
import { BrandingPreview, defaultBrandName, useApplyBranding, useBranding } from "@/lib/branding";
import { takeSSOParam } from "@/lib/sso";
import { AcceptInvite, Login, Setup } from "../auth/Auth";
import { settingsGroups, settingsPages, useSettingsAccess } from "../settings";
import { invitePath } from "../settings/Users";
import { usePageTitle } from "@kipit-labs/kipitidy/page-title";
import { SaveBarHost } from "@kipit-labs/kipitidy/save-bar";

export function Layout() {
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.authState, staleTime: Infinity });
  const { pathname } = useLocation();
  const [preview, setPreview] = useState<Branding | null>(null);
  useApplyBranding(preview ?? auth.data?.branding ?? {});
  // Signed out, the tab no longer names the page left.
  usePageTitle(auth.data && !auth.data.user ? "" : undefined);

  if (auth.isPending) return null;
  if (auth.error) return <p className="p-8 text-sm text-destructive">{auth.error.message}</p>;
  if (pathname === invitePath) return <AcceptInvite signedIn={!!auth.data.user} />;
  if (auth.data.setupRequired) return <Setup />;
  if (!auth.data.user) return <Login sso={auth.data.sso} ssoOnly={auth.data.ssoRequired} />;
  return (
    <BrandingPreview.Provider value={setPreview}>
      <App username={auth.data.user.username} />
    </BrandingPreview.Provider>
  );
}

const nav = [
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/map", label: "Map", icon: Waypoints },
  { to: "/backups", label: "Backups", icon: DatabaseBackup },
];

function App({ username }: { username: string }) {
  // Back from a single sign-on provider (linking an identity, confirming a change).
  useEffect(() => {
    const error = takeSSOParam("sso-error");
    if (error) toast.error("Single sign-on failed", { description: friendlyError(new Error(error)), duration: 12000 });
    if (takeSSOParam("sso-connected")) toast.success("Account linked: you can sign in with it");
    if (takeSSOParam("sso-confirmed")) toast.success("Confirmed", { description: "Sensitive changes go through for the next 10 minutes." });
  }, []);
  return (
    <SidebarProvider>
      <a
        href="#content"
        onClick={(e) => {
          // Focus alone: the address stays the page's.
          e.preventDefault();
          document.getElementById("content")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-md focus:ring-3 focus:ring-ring/50 focus:outline-none"
      >
        Skip to content
      </a>
      <Sidebar variant="inset">
        <SidebarHeader>
          <Brand />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <MainNav />
            </SidebarGroupContent>
          </SidebarGroup>
          <SettingsNav />
        </SidebarContent>
        <SidebarFooter>
          <UpdateNotice />
          <DockerStatus />
          <NavUser username={username} />
        </SidebarFooter>
      </Sidebar>
      {/* The inset variant adds an m-2 margin from md up, so the height gives it back. */}
      <SidebarInset id="content" tabIndex={-1} className="h-svh overflow-y-auto outline-none md:h-[calc(100svh-1rem)]">
        {import.meta.env.MODE === "demo" && <DemoBanner />}
        <SaveBarHost>
          <Outlet />
        </SaveBarHost>
      </SidebarInset>
    </SidebarProvider>
  );
}

function MainNav() {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      {nav.map(({ to, label, icon: Icon }) => (
        <SidebarMenuItem key={to}>
          <SidebarMenuButton asChild isActive={pathname.startsWith(to)}>
            <NavLink to={to} onClick={() => setOpenMobile(false)}>
              <Icon />
              {label}
            </NavLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

/** One sidebar group per kind of settings. */
function SettingsNav() {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const status = useQuery({ queryKey: ["status"], queryFn: api.status });
  const allowed = useSettingsAccess();
  return settingsGroups.map((group) => {
    const pages = settingsPages.filter((p) => p.group === group && allowed(p));
    if (!pages.length) return null;
    return (
      <SidebarGroup key={group}>
        <SidebarGroupLabel>{group}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {pages.map(({ slug, label, icon: Icon, href }) => (
              <SidebarMenuItem key={slug}>
                {href ? (
                  <SidebarMenuButton asChild>
                    <a href={href(status.data?.version)} target="_blank" rel="noreferrer">
                      <Icon />
                      {label}
                      <ExternalLink className="ml-auto size-3.5! text-muted-foreground" />
                    </a>
                  </SidebarMenuButton>
                ) : (
                  <SidebarMenuButton asChild isActive={pathname.startsWith(`/${slug}`)}>
                    <NavLink to={`/${slug}`} onClick={() => setOpenMobile(false)}>
                      <Icon />
                      {label}
                    </NavLink>
                  </SidebarMenuButton>
                )}
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  });
}

function DownloadBar({ version, bytes, totalBytes }: { version?: string; bytes: number; totalBytes: number }) {
  const percent = Math.floor((100 * bytes) / totalBytes);
  return (
    <>
      <div className="flex items-center gap-2">
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
        <span>Downloading {version}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Image download"
        aria-valuenow={percent}
        className="mt-2 h-1 overflow-hidden rounded-full bg-border"
      >
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
    </>
  );
}

const UPDATE_GIVE_UP_MS = 10 * 60_000;

/** Offers a newer published version and follows the manager's restart. */
function UpdateNotice() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 15_000 });
  const update = status.data?.update;
  const [waiting, setWaiting] = useState(false);
  const from = useRef("");
  const apply = useMutation({
    meta: { error: "Couldn't start the update" },
    mutationFn: api.applyUpdate,
    onSuccess: (u) => {
      from.current = u.current;
      setWaiting(true);
    },
  });
  const updating = waiting || !!update?.updating;

  // The manager goes away while it's replaced: reload once another version
  // answers. The same version answering after an outage means the new one
  // failed its health check and the previous one was restored.
  useEffect(() => {
    if (!updating) return;
    const start = Date.now();
    const version = from.current || update?.current;
    let wentDown = false;
    const stop = (message: string) => {
      setWaiting(false);
      toast.error(message, { description: "The manager's log has the details." });
    };
    const id = setInterval(async () => {
      try {
        const s = await api.status();
        if (s.version !== version) return window.location.reload();
        qc.setQueryData(["status"], s); // moves the download bar
        if (wentDown) stop("The update failed; the previous version was restored");
        else if (!s.update.updating && s.update.error) setWaiting(false);
      } catch {
        wentDown = true;
        // The restart can begin before a status without the download was read.
        qc.setQueryData<Status>(["status"], (s) => s && { ...s, update: { ...s.update, download: undefined } });
      }
      if (Date.now() - start > UPDATE_GIVE_UP_MS) stop("The update is taking too long");
    }, 1000);
    return () => clearInterval(id);
  }, [updating]); // runs per update attempt, not per status refresh

  if (!update || (!update.available && !updating)) return null;
  return (
    <div className="mx-2 rounded-lg border bg-sidebar-accent/50 p-3 text-xs">
      {update.download ? (
        <DownloadBar version={update.latest} {...update.download} />
      ) : updating ? (
        <div className="flex items-center gap-2">
          <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
          <span>Updating to {update.latest}. The page reloads when it's done.</span>
        </div>
      ) : (
        <>
          <div className="text-sm font-medium">Update available</div>
          <div className="text-muted-foreground">
            {update.current} → {update.latest} ·{" "}
            <a
              className="underline underline-offset-2"
              href={`https://github.com/kipit-labs/kipitiny/releases/tag/${update.latest}`}
              target="_blank"
              rel="noreferrer"
            >
              notes
            </a>
          </div>
          {update.notices?.some((n) => n.level === "warning") && (
            <div className="mt-1 flex items-start gap-1 text-amber-600 dark:text-amber-400">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span>
                {update.notices.filter((n) => n.level === "warning").length === 1
                  ? "1 warning"
                  : `${update.notices.filter((n) => n.level === "warning").length} warnings`}
                : read them before updating
              </span>
            </div>
          )}
          {update.canApply ? (
            <UpdateDialog
              trigger={
                <Button size="sm" className="mt-2 w-full" disabled={apply.isPending}>
                  Update now
                </Button>
              }
              latest={update.latest!}
              notices={update.notices}
              onUpdate={() => apply.mutate()}
            />
          ) : (
            <div className="mt-1 text-muted-foreground">{update.reason}</div>
          )}
          {update.error && <div className="mt-1 text-destructive">{update.error}</div>}
        </>
      )}
    </div>
  );
}

/** The manager's name and logo, an admin's own if set, and the running version. */
function Brand() {
  const b = useBranding();
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 15_000 });
  return <SidebarBrand logo={b.logo ? <img src={b.logo} alt="" /> : <LogoMark />} name={b.name || defaultBrandName} version={status.data?.version ?? "…"} />;
}

function DockerStatus() {
  const status = useQuery({ queryKey: ["status"], queryFn: api.status, refetchInterval: 15_000 });
  const docker = status.data?.docker;
  const { admin } = useAccess();
  // The server's state is the admins'.
  if (!admin) return null;
  return (
    <Tip content={status.data?.dockerError}>
      <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
        <span className={cn("size-2 shrink-0 rounded-full", docker ? "bg-emerald-500" : "bg-red-500")} />
        <span className="truncate">
          {docker ? `Docker ${docker.version}` : "Docker unreachable"}
        </span>
      </div>
    </Tip>
  );
}

function NavUser({ username }: { username: string }) {
  const qc = useQueryClient();
  const { setOpenMobile } = useSidebar();
  const logout = useMutation({ meta: { error: "Couldn't sign out" }, mutationFn: api.logout, onSettled: () => qc.resetQueries() });
  return (
    <SidebarUser person={{ id: username, name: username }} label={`${username}, account menu`}>
      <DropdownMenuItem asChild className="gap-2">
        <Link to="/account" onClick={() => setOpenMobile(false)}>
          <UserRound />
          Account
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild className="gap-2">
        <Link to="/preferences" onClick={() => setOpenMobile(false)}>
          <SlidersHorizontal />
          Preferences
        </Link>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" className="gap-2" onClick={() => logout.mutate()}>
        <LogOut />
        Sign out
      </DropdownMenuItem>
    </SidebarUser>
  );
}
