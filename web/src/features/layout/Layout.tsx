import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookOpen,
  Boxes,
  DatabaseBackup,
  ExternalLink,
  FolderKanban,
  LogOut,
  Plug,
  Rocket,
  Settings,
  SlidersHorizontal,
  UserRound,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { toast } from "sonner";
import { UnsavedGuard } from "@/features/layout/unsaved-guard";
import { UpdateNotice, UpdateProvider } from "@/features/layout/update";
import { DropdownMenuItem, DropdownMenuSeparator } from "@kipit-labs/kipitidy/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@kipit-labs/kipitidy/sidebar";
import { SidebarBrand } from "@kipit-labs/kipitidy/sidebar-brand";
import { SidebarFold } from "@kipit-labs/kipitidy/sidebar-fold";
import { SidebarUser } from "@kipit-labs/kipitidy/sidebar-user";
import { Tip } from "@kipit-labs/kipitidy/tooltip";
import { cn } from "@/lib/utils";
import { LogoMark } from "@/features/layout/logo";
import { DemoBanner } from "@/demo/banner";
import { api, type Branding } from "../../api";
import { useAccess } from "@/lib/access";
import { docsUrl } from "@/lib/docs";
import { friendlyError } from "@/lib/errors";
import { BrandingPreview, defaultBrandName, useApplyBranding, useBranding } from "@/lib/branding";
import { takeSSOParam } from "@/lib/sso";
import { AcceptInvite, Login, Setup } from "../auth/Auth";
import { Search, SearchButton } from "../search/search";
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
      <UpdateProvider>
        <App username={auth.data.user.username} avatarId={auth.data.user.avatarId} />
      </UpdateProvider>
    </BrandingPreview.Provider>
  );
}

const nav = [
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/map", label: "Map", icon: Waypoints },
  { to: "/deployments", label: "Deployments", icon: Rocket },
  { to: "/backups", label: "Backups", icon: DatabaseBackup },
];

function App({ username, avatarId }: { username: string; avatarId?: string }) {
  const [searching, setSearching] = useState(false);
  // Back from a single sign-on provider (linking an identity, confirming a change).
  useEffect(() => {
    const error = takeSSOParam("sso-error");
    if (error) toast.error("Single sign-on failed", { description: friendlyError(new Error(error)), duration: 12000 });
    if (takeSSOParam("sso-connected")) toast.success("Account linked: you can sign in with it");
    if (takeSSOParam("sso-confirmed")) toast.success("Confirmed", { description: "Sensitive changes go through for the next 10 minutes." });
  }, []);
  return (
    // The kit keeps how it was left in this cookie.
    <SidebarProvider defaultOpen={!document.cookie.includes("sidebar_state=false")}>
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
      <Sidebar variant="inset" collapsible="icon">
        <SidebarHeader>
          <Brand />
          <SearchButton onOpen={() => setSearching(true)} />
        </SidebarHeader>
        <SidebarContent>
          <Nav />
        </SidebarContent>
        <SidebarFooter>
          <UpdateNotice />
          <DockerStatus />
          <NavUser username={username} avatarId={avatarId} />
        </SidebarFooter>
      </Sidebar>
      {/* The inset variant adds an m-2 margin from md up, so the height gives it back. */}
      <SidebarInset id="content" tabIndex={-1} className="h-svh overflow-y-auto outline-none md:h-[calc(100svh-1rem)]">
        {import.meta.env.MODE === "demo" && <DemoBanner />}
        <SaveBarHost>
          <Outlet />
          <UnsavedGuard />
          <Search open={searching} onOpenChange={setSearching} />
        </SaveBarHost>
      </SidebarInset>
    </SidebarProvider>
  );
}

function MainNav() {
  const allowed = useSettingsAccess();
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      {nav.map(({ to, label, icon: Icon }) => (
        <SidebarMenuItem key={to}>
          <SidebarMenuButton asChild tooltip={label} isActive={pathname.startsWith(to)}>
            <NavLink to={to} onClick={() => setOpenMobile(false)}>
              <Icon />
              <span>{label}</span>
            </NavLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
      {settingsPages.filter((p) => p.group === "Main" && allowed(p)).map((p) => (
        <PageLink key={p.slug} page={p} tooltip />
      ))}
    </SidebarMenu>
  );
}

/** tooltip: the label, once the sidebar shows icons alone. */
function PageLink({ page: { slug, label, icon: Icon }, tooltip }: { page: (typeof settingsPages)[number]; tooltip?: boolean }) {
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={tooltip ? label : undefined} isActive={inPage(pathname, slug)}>
        <NavLink to={`/${slug}`} onClick={() => setOpenMobile(false)}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const inPage = (pathname: string, slug: string) => pathname === `/${slug}` || pathname.startsWith(`/${slug}/`);

const groupIcons: Record<(typeof settingsGroups)[number], LucideIcon> = { Infrastructure: Boxes, Connections: Plug, Alerts: Bell, Access: Users, System: Settings };

/** The everyday pages, then the settings in groups that fold. */
function Nav() {
  const { pathname } = useLocation();
  const allowed = useSettingsAccess();
  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent>
          <MainNav />
        </SidebarGroupContent>
      </SidebarGroup>
      {settingsGroups.map((group) => {
        const pages = settingsPages.filter((p) => p.group === group && allowed(p));
        const Icon = groupIcons[group];
        return (
          pages.length > 0 && (
            <SidebarFold key={group} label={group} icon={<Icon />} active={pages.some((p) => inPage(pathname, p.slug))}>
              <SidebarMenu>
                {pages.map((p) => (
                  <PageLink key={p.slug} page={p} />
                ))}
              </SidebarMenu>
            </SidebarFold>
          )
        );
      })}
    </>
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
      <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:justify-center">
        <span className={cn("size-2 shrink-0 rounded-full", docker ? "bg-emerald-500" : "bg-red-500")} />
        <span className="truncate group-data-[collapsible=icon]:sr-only">
          {docker ? `Docker ${docker.version}` : "Docker unreachable"}
        </span>
      </div>
    </Tip>
  );
}

function NavUser({ username, avatarId }: { username: string; avatarId?: string }) {
  const status = useQuery({ queryKey: ["status"], queryFn: api.status });
  const qc = useQueryClient();
  const { setOpenMobile } = useSidebar();
  const logout = useMutation({ meta: { error: "Couldn't sign out" }, mutationFn: api.logout, onSettled: () => qc.resetQueries() });
  return (
    <SidebarUser person={{ id: username, name: username, avatarId }} label={`${username}, account menu`}>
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
      <DropdownMenuItem asChild className="gap-2">
        <a href={docsUrl(status.data?.version)} target="_blank" rel="noreferrer">
          <BookOpen />
          Docs
          <ExternalLink className="ml-auto size-3.5! text-muted-foreground" />
        </a>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" className="gap-2" onClick={() => logout.mutate()}>
        <LogOut />
        Sign out
      </DropdownMenuItem>
    </SidebarUser>
  );
}
