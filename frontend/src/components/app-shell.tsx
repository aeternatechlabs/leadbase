"use client";

import {
  Avatar,
  avatarInitials,
  Button,
  Collapse,
  Dialog,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  SheetContent,
  Skeleton,
  Switch,
  Tooltip,
  cn,
  toast,
} from "@leadbase/ui";
import { can } from "@leadbase/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  CircleAlert,
  FileUp,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toastError } from "@/lib/admin-api";
import { meQueryKey, useMe, useSignOut, type Me } from "@/lib/auth";
import { crmApi } from "@/lib/crm-api";
import { useLiveUpdates } from "@/lib/live";
import {
  isActive,
  isSettingsPath,
  settingsHome,
  settingsSections,
  visibleNav,
  type NavItem,
} from "@/lib/nav";
import { BrandLockup, BrandMark } from "./brand";
import { setCharacterShortcuts, useCharacterShortcuts } from "@/lib/list-keys";
import { GlobalSearch } from "./global-search";
import { NotificationsMenu } from "./notifications-menu";

const COLLAPSED_KEY = "leadbase.sidebar.collapsed";

/**
 * Layout class from the viewport width, measured on the client after mount:
 * - wide (≥1280): inline sidebar, expanded by default, saved collapse kept for this browser.
 * - medium (1024–1279): 72 px rail, and the expand control opens the sidebar as an overlay.
 * - phone (<1024): no inline sidebar; navigation opens as an overlay drawer.
 */
type Layout = "phone" | "medium" | "wide";

function subscribeLayout(onChange: () => void) {
  const lg = window.matchMedia("(min-width: 1024px)");
  const xl = window.matchMedia("(min-width: 1280px)");
  lg.addEventListener("change", onChange);
  xl.addEventListener("change", onChange);
  return () => {
    lg.removeEventListener("change", onChange);
    xl.removeEventListener("change", onChange);
  };
}

function readLayout(): Layout {
  if (window.matchMedia("(min-width: 1280px)").matches) return "wide";
  return window.matchMedia("(min-width: 1024px)").matches ? "medium" : "phone";
}

function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, readLayout, () => "wide" as const);
}

const SIDEBAR_EVENT = "leadbase:sidebar-change";

function subscribeCollapsed(onChange: () => void) {
  window.addEventListener(SIDEBAR_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SIDEBAR_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readCollapsed(): boolean {
  return window.localStorage.getItem(COLLAPSED_KEY) === "1";
}

/** The saved wide-screen sidebar choice. It never changes because of a resize. */
function useWideCollapsed() {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  function setCollapsed(next: boolean) {
    window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  }
  return { collapsed, setCollapsed };
}

function NavLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex items-center gap-3 rounded-input text-sm transition-colors duration-150",
        collapsed ? "size-10 justify-center" : "h-9 px-3 max-lg:min-h-11",
        active
          ? "bg-primary-tint font-semibold text-primary-ink hover:bg-primary-tint"
          : "font-medium text-text-muted hover:bg-subtle",
      )}
    >
      <item.icon
        aria-hidden
        strokeWidth={1.8}
        className={cn("size-[19px] shrink-0", active && "text-primary")}
      />
      <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
    </Link>
  );
  return collapsed ? (
    <Tooltip content={item.label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

function Sidebar({
  me,
  collapsed = false,
  onToggle,
  onNavigate,
}: {
  me: Me;
  collapsed?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const navId = useId();
  const links = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rail = links.current;
    const current = rail?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!rail || !current) return;
    const bounds = rail.getBoundingClientRect();
    const active = current.getBoundingClientRect();
    if (active.top < bounds.top || active.bottom > bounds.bottom) {
      rail.scrollTop += active.top - bounds.top - (bounds.height - active.height) / 2;
    }
  }, [pathname, collapsed]);
  // Groups the user folded away. Kept for this visit only; the default is everything open.
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const sections = visibleNav(me.permissions).flatMap((section) => {
    if (!me.user.isGuest) return [section];
    const items = section.items.filter((item) =>
      [
        "/home/",
        "/leads/",
        "/contacts/",
        "/tasks/",
        "/dialer/",
        "/sourcing/searches/",
        "/sourcing/prospects/",
        "/sourcing/employees/",
      ].includes(item.href),
    );
    return items.length ? [{ ...section, items }] : [];
  });

  return (
    <nav aria-label="Main" className="flex h-full min-h-0 flex-col bg-surface">
      <div
        className={cn(
          "flex shrink-0 items-center border-b border-border",
          collapsed ? "flex-col gap-1 px-3 py-2" : "h-16 justify-between gap-3 px-4",
        )}
      >
        <Link
          href="/home/"
          onClick={onNavigate}
          className="flex items-center rounded-input"
          aria-label="Leadbase home"
        >
          {collapsed ? <BrandMark size={40} /> : <BrandLockup />}
        </Link>
        {onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "grid shrink-0 place-items-center rounded-input text-text-subtle transition-colors duration-150 hover:bg-subtle hover:text-text",
              collapsed ? "size-10" : "size-8",
            )}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden className="size-[18px]" />
            ) : (
              <PanelLeftClose aria-hidden className="size-[18px]" />
            )}
          </button>
        ) : null}
      </div>

      {/* Keep all work destinations in one scrollable area. */}
      <div
        ref={links}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-3 py-3 [scrollbar-width:thin]"
      >
        {sections.map((section, i) => {
          const sectionId = `${navId}-section-${i}`;
          const key = section.label ?? `group-${i}`;
          const open = collapsed || !closed[key];
          return (
            <div key={key} className="flex flex-col gap-0.5">
              {section.label ? (
                collapsed ? (
                  <div aria-hidden className="mx-auto mb-2 h-px w-7 bg-border" />
                ) : (
                  <button
                    type="button"
                    onClick={() => setClosed((c) => ({ ...c, [key]: !c[key] }))}
                    aria-expanded={open}
                    aria-controls={sectionId}
                    className="flex h-7 items-center justify-between gap-2 rounded-input px-3 text-left text-xs font-semibold text-text-muted transition-colors duration-150 hover:bg-subtle max-lg:min-h-11"
                  >
                    <span>{section.label}</span>
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 text-text-subtle transition-transform duration-150",
                        !open && "-rotate-90",
                      )}
                    />
                  </button>
                )
              ) : null}
              <Collapse open={open} id={sectionId}>
                <ul className={cn("flex flex-col gap-0.5", collapsed && "items-center")}>
                  {section.items.map((item) => (
                    <li key={item.href} className={cn(!collapsed && "w-full")}>
                      <NavLink
                        item={item}
                        active={isActive(pathname, item.href)}
                        collapsed={collapsed}
                        onNavigate={onNavigate}
                      />
                    </li>
                  ))}
                </ul>
              </Collapse>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

/** On duty decides who gets new leads round-robin (MASTER-PLAN §10). */
function useDuty(me: Me) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  // A ref, not `disabled`, blocks a double click, so the switch never greys out while saving.
  const saving = useRef(false);
  async function toggle(onDuty: boolean) {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    const before = qc.getQueryData<Me>(meQueryKey);
    if (before) qc.setQueryData<Me>(meQueryKey, { ...before, user: { ...before.user, onDuty } });
    try {
      await crmApi.setDuty(onDuty);
      toast.success(onDuty ? "You're on duty. New leads can come to you." : "You're off duty.");
    } catch (err) {
      if (before) qc.setQueryData<Me>(meQueryKey, before);
      toastError(err);
    } finally {
      saving.current = false;
      setPending(false);
      void qc.invalidateQueries({ queryKey: meQueryKey });
    }
  }
  return { onDuty: me.user.onDuty, pending, toggle };
}

/** Only people who work leads are part of the round-robin; break-glass never is. */
function takesLeads(me: Me): boolean {
  return can(me.permissions, "leads.write") && !me.user.isBreakGlass;
}

function DutySwitch({ me }: { me: Me }) {
  const duty = useDuty(me);
  return (
    <div
      title={duty.onDuty ? "You're receiving new leads" : "You're not receiving new leads"}
      aria-busy={duty.pending || undefined}
      className={cn(
        "hidden h-8 items-center gap-2 rounded-full border pl-3 pr-1.5 transition-colors duration-150 sm:inline-flex",
        duty.onDuty ? "border-success-border bg-success-tint" : "border-border bg-subtle",
        duty.pending && "cursor-progress",
      )}
    >
      <label
        htmlFor="on-duty"
        className={cn(
          "text-13 font-medium",
          duty.pending ? "cursor-progress" : "cursor-pointer",
          duty.onDuty ? "text-success" : "text-text-muted",
        )}
      >
        {duty.onDuty ? "On duty" : "Off duty"}
      </label>
      <Switch
        id="on-duty"
        checked={duty.onDuty}
        aria-label="On duty"
        className={duty.pending ? "cursor-progress" : undefined}
        onCheckedChange={(v) => void duty.toggle(v === true)}
      />
    </div>
  );
}

function NewMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="min-w-11 px-2.5 sm:px-3">
          <Plus aria-hidden />
          {/* The visible word is the name; phones show only the icon but still announce "New". */}
          <span className="sr-only sm:not-sr-only">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem asChild>
          <Link href="/leads/?new=1">
            <Plus aria-hidden />
            New lead
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/import/">
            <FileUp aria-hidden />
            Import leads from CSV
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Account and workspace access from the same location at every width. */
function AccountMenu({ me, children }: { me: Me; children: ReactNode }) {
  const signOut = useSignOut();
  const shortcuts = useCharacterShortcuts();
  const duty = useDuty(me);
  const settingsHref = settingsHome(me.permissions);
  const pathname = usePathname();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 text-sm font-normal">
          <span className="font-medium text-text">{me.user.name}</span>
          <span className="truncate text-13 text-text-muted">{me.user.email}</span>
          <span className="text-xs text-text-muted">{me.user.role.name}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {takesLeads(me) ? (
          <DropdownMenuCheckboxItem
            className={cn("min-h-11 sm:hidden", duty.pending && "cursor-progress")}
            aria-busy={duty.pending || undefined}
            checked={duty.onDuty}
            onCheckedChange={(v) => void duty.toggle(v === true)}
          >
            On duty
          </DropdownMenuCheckboxItem>
        ) : null}
        <DropdownMenuCheckboxItem
          checked={shortcuts}
          onCheckedChange={setCharacterShortcuts}
          className="max-lg:min-h-11"
        >
          Single-key shortcuts
        </DropdownMenuCheckboxItem>
        {settingsHref ? (
          <DropdownMenuItem asChild className="max-sm:min-h-11">
            <Link href={settingsHref} aria-current={isSettingsPath(pathname) ? "page" : undefined}>
              <Settings aria-hidden />
              Settings
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className="max-sm:min-h-11"
          onSelect={() => void signOut().catch(toastError)}
        >
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ me }: { me: Me }) {
  return (
    <AccountMenu me={me}>
      <button
        type="button"
        aria-label={`${avatarInitials(me.user.name)}, account menu for ${me.user.name}`}
        className="grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-subtle data-[state=open]:bg-primary-tint md:size-10"
      >
        <Avatar name={me.user.name} />
      </button>
    </AccountMenu>
  );
}

function TopBar({ me, onMenu }: { me: Me; onMenu: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-4 sm:gap-3 sm:px-6 md:h-16 lg:px-6 xl:px-8">
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 lg:hidden"
        aria-label="Open navigation"
        onClick={onMenu}
      >
        <Menu aria-hidden />
      </Button>
      {me.user.isGuest ? null : <GlobalSearch />}
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />
        {takesLeads(me) ? <DutySwitch me={me} /> : null}
        {!me.user.isGuest && can(me.permissions, "leads.write") ? <NewMenu /> : null}
        {me.user.isGuest ? null : <NotificationsMenu />}
        <UserMenu me={me} />
      </div>
    </header>
  );
}

/** The Settings area's own menu: a list beside the page on wide screens, a menu above it otherwise. */
function SettingsNav({ me }: { me: Me }) {
  const pathname = usePathname();
  const desktopNav = useRef<HTMLElement>(null);
  const sections = visibleNav(me.permissions, settingsSections);
  const current = sections.flatMap((s) => s.items).find((i) => isActive(pathname, i.href));
  useEffect(() => {
    const nav = desktopNav.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active || !nav.clientHeight) return;
    const bounds = nav.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.top < bounds.top) nav.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) nav.scrollTop += item.bottom - bounds.bottom;
  }, [pathname]);
  return (
    <>
      <nav
        ref={desktopNav}
        aria-label="Settings"
        className="sticky top-22 hidden max-h-[calc(100dvh-6rem)] w-56 shrink-0 self-start overflow-y-auto overscroll-contain pb-2 pr-1 min-[1180px]:block"
      >
        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2.5 px-3 text-lg font-semibold tracking-tight text-text">
            <Settings aria-hidden className="size-5 text-primary" />
            Settings
          </p>
          {sections.map((s) => (
            <div key={s.label}>
              <p className="px-3 pb-1.5 text-xs font-semibold text-text-muted">{s.label}</p>
              <ul className="flex flex-col gap-0.5">
                {s.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <NavLink item={item} active={active} collapsed={false} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      <div className="mb-5 min-[1180px]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" className="group">
              <Settings aria-hidden />
              Settings
              {current ? <span className="text-text-muted">/ {current.label}</span> : null}
              <ChevronDown
                aria-hidden
                className="motion-safe:transition-transform group-data-[state=open]:rotate-180"
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-64 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
          >
            {sections.map((s, i) => (
              <div key={s.label}>
                {i ? <DropdownMenuSeparator /> : null}
                <DropdownMenuLabel className="text-xs font-semibold text-text-muted">
                  {s.label}
                </DropdownMenuLabel>
                {s.items.map((item) => (
                  <DropdownMenuItem key={item.href} asChild>
                    <Link
                      href={item.href}
                      aria-current={item.href === current?.href ? "page" : undefined}
                      className="min-h-10 gap-3 aria-[current=page]:bg-primary-tint aria-[current=page]:text-primary-ink"
                    >
                      <item.icon aria-hidden className="size-[18px] shrink-0" strokeWidth={1.8} />
                      {item.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}

function ShellSkeleton() {
  return (
    <div className="flex flex-1">
      <span role="status" className="sr-only">
        Loading Leadbase
      </span>
      <div className="hidden w-[264px] border-r border-border bg-surface p-4 lg:block">
        <Skeleton className="h-8 w-32" />
        <div className="mt-8 space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-3/4" />
        </div>
      </div>
      <div className="flex-1 p-4 md:p-6 xl:p-8">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mt-6 h-40 w-full" />
      </div>
    </div>
  );
}

/** Signed-in layout: sidebar, top bar and a guard that sends signed-out visitors to /login/. */
export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  // The overlay menu closes through Sidebar's onNavigate when a link is followed.
  const [menuOpen, setMenuOpen] = useState(false);
  // The control that opened the overlay gets focus back when the overlay closes.
  const menuOpener = useRef<HTMLElement | null>(null);
  function openMenu() {
    const active = document.activeElement;
    menuOpener.current = active instanceof HTMLElement ? active : null;
    setMenuOpen(true);
  }
  const layout = useLayout();
  const { collapsed: wideCollapsed, setCollapsed: setWideCollapsed } = useWideCollapsed();
  const rail = layout === "medium" || wideCollapsed;
  // One SSE stream per signed-in tab; it refreshes notifications, leads and tasks (§14).
  useLiveUpdates(!!me.data && !me.data.user.isGuest);

  useEffect(() => {
    if (me.isSuccess && !me.data) router.replace("/login/");
  }, [me.isSuccess, me.data, router]);

  // Ctrl+B (Cmd+B on a Mac) collapses or expands the sidebar, or opens the menu on phones.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "b" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey)
        return;
      e.preventDefault();
      if (layout === "wide") setWideCollapsed(!wideCollapsed);
      else if (menuOpen) setMenuOpen(false);
      else openMenu();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (me.isError) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          icon={CircleAlert}
          tone="danger"
          title="Leadbase can't be reached"
          description="Check your connection. If it keeps happening, the service may be down."
          action={<Button onClick={() => void me.refetch()}>Try again</Button>}
        />
      </main>
    );
  }
  if (!me.data) return <ShellSkeleton />;

  return (
    <div className="flex min-h-full flex-1">
      <a
        href="#main"
        className="sr-only z-50 rounded-input bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 overflow-x-clip border-r border-border bg-surface lg:block motion-safe:transition-[width] motion-safe:duration-250 motion-safe:ease-out",
          rail ? "w-[72px]" : "w-[264px]",
        )}
      >
        <Sidebar
          me={me.data}
          collapsed={rail}
          onToggle={layout === "wide" ? () => setWideCollapsed(!wideCollapsed) : openMenu}
        />
      </aside>
      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="left"
          closeLabel="Close navigation"
          aria-describedby={undefined}
          className="w-[288px] max-w-[calc(100vw-48px)] bg-surface"
          onCloseAutoFocus={(event) => {
            const opener = menuOpener.current;
            menuOpener.current = null;
            if (opener && opener.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
        >
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <Sidebar me={me.data} onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar me={me.data} onMenu={openMenu} />
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            // Inset: 16 below 768, 24 at 768–1279, 32 from 1280. The inbox has its own panes.
            !isActive(pathname, "/inbox/") && "px-4 py-4 md:px-6 md:py-5 xl:px-8 xl:py-6",
          )}
        >
          {isActive(pathname, "/inbox/") ? (
            children
          ) : isSettingsPath(pathname) ? (
            // Below 1180 the settings menu is a selector above the page, so the two stack.
            <div className="mx-auto flex w-full max-w-7xl flex-col min-[1180px]:flex-row min-[1180px]:gap-8">
              <SettingsNav me={me.data} />
              <div className="min-w-0 flex-1">{children}</div>
            </div>
          ) : (
            <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-1 flex-col">{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  leading,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** An avatar or icon shown before the title, for detail pages. */
  leading?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 md:mb-5">
      <div className="flex min-w-0 shrink items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold leading-8 tracking-tight text-text sm:text-3xl sm:leading-9">
            {title}
          </h1>
          {description ? (
            <p className="mt-1 max-w-3xl break-words text-sm leading-5 text-text-muted">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
