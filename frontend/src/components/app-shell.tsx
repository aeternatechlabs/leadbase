"use client";

import {
  Button,
  Checkbox,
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
import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { GlobalSearch } from "./global-search";
import { NotificationsMenu } from "./notifications-menu";

const COLLAPSED_KEY = "leadbase.sidebar.collapsed";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

/**
 * Whether the desktop sidebar is collapsed to icons. A choice the user made is kept in this
 * browser; without one, tablets start collapsed and wider screens start expanded.
 */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const saved = window.localStorage.getItem(COLLAPSED_KEY);
    return saved === null ? window.innerWidth < 1024 : saved === "1";
  });
  function toggle() {
    const next = !collapsed;
    window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    setCollapsed(next);
  }
  return { collapsed, toggle };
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
        "relative flex h-9 items-center gap-3 rounded-input text-sm font-medium transition-colors duration-150",
        collapsed ? "w-10 justify-center" : "px-2.5",
        active
          ? "bg-primary-tint text-primary before:absolute before:inset-y-2 before:-left-3 before:w-0.5 before:rounded-full before:bg-primary"
          : "text-text-muted hover:bg-surface hover:text-text",
      )}
    >
      <item.icon aria-hidden className="size-[18px] shrink-0" />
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
  const settingsHref = settingsHome(me.permissions);
  const settingsItem: NavItem | null = settingsHref
    ? { href: settingsHref, label: "Settings", icon: Settings }
    : null;

  return (
    <nav aria-label="Main" className="flex h-full min-h-0 flex-col">
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b border-border",
          collapsed ? "justify-center" : "px-5",
        )}
      >
        <Link href="/home/" onClick={onNavigate} className="flex items-center rounded-input">
          {collapsed ? (
            <>
              <BrandMark size={28} />
              <span className="sr-only">Leadbase home</span>
            </>
          ) : (
            <BrandLockup />
          )}
        </Link>
      </div>

      {/* Only this middle part scrolls, so Settings and Collapse stay in reach on short screens. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-3 py-3 [scrollbar-width:thin]">
        {visibleNav(me.permissions).map((section, i) => (
          <div key={section.label ?? i} className="flex flex-col gap-0.5">
            {section.label ? (
              collapsed ? (
                <div aria-hidden className="mx-auto mb-1 h-px w-6 bg-border" />
              ) : (
                <p className="px-2.5 pb-1.5 text-xs font-medium uppercase tracking-wider text-text-muted">
                  {section.label}
                </p>
              )
            ) : null}
            <ul className={cn("flex flex-col gap-0.5", collapsed && "items-center")}>
              {section.items.map((item) => (
                <li key={item.href}>
                  <NavLink
                    item={item}
                    active={isActive(pathname, item.href)}
                    collapsed={collapsed}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div
        className={cn(
          "flex shrink-0 flex-col gap-0.5 border-t border-border px-3 py-2",
          collapsed && "items-center",
        )}
      >
        {settingsItem ? (
          <NavLink
            item={settingsItem}
            active={isSettingsPath(pathname)}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ) : null}
        {onToggle ? (
          <Tooltip content={collapsed ? "Expand (Ctrl+B)" : "Collapse (Ctrl+B)"} side="right">
            <button
              type="button"
              onClick={onToggle}
              aria-label={collapsed ? "Expand sidebar" : undefined}
              className={cn(
                "flex h-9 items-center gap-3 rounded-input text-sm font-medium text-text-muted transition-colors duration-150 hover:bg-surface hover:text-text",
                collapsed ? "w-10 justify-center" : "w-full px-2.5",
              )}
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden className="size-[18px]" />
              ) : (
                <>
                  <PanelLeftClose aria-hidden className="size-[18px]" />
                  <span>
                    Collapse<span className="sr-only"> sidebar</span>
                  </span>
                </>
              )}
            </button>
          </Tooltip>
        ) : null}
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
        "hidden h-8 items-center gap-2 rounded-full border px-3 transition-colors duration-150 sm:inline-flex",
        duty.onDuty ? "border-success/40 bg-success-tint" : "border-border bg-surface",
        duty.pending && "cursor-progress",
      )}
    >
      <Checkbox
        id="on-duty"
        checked={duty.onDuty}
        className={duty.pending ? "cursor-progress" : undefined}
        onCheckedChange={(v) => void duty.toggle(v === true)}
      />
      <label
        htmlFor="on-duty"
        className={cn(
          "text-13 font-medium",
          duty.pending ? "cursor-progress" : "cursor-pointer",
          duty.onDuty ? "text-success" : "text-text-muted",
        )}
      >
        On duty
      </label>
    </div>
  );
}

function NewMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="px-2.5 sm:px-3">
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

function UserMenu({ me }: { me: Me }) {
  const signOut = useSignOut();
  const duty = useDuty(me);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${initials(me.user.name)}, account menu for ${me.user.name}`}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-tint text-13 font-semibold text-primary transition-colors hover:bg-primary hover:text-on-primary"
        >
          {initials(me.user.name)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5 text-sm font-normal">
          <span className="font-medium text-text">{me.user.name}</span>
          <span className="truncate text-13 text-text-muted">{me.user.email}</span>
          <span className="text-xs text-text-muted">{me.user.role.name}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {takesLeads(me) ? (
          // Phones have no room for the duty switch in the top bar, so it is here instead.
          <DropdownMenuCheckboxItem
            className={cn("sm:hidden", duty.pending && "cursor-progress")}
            aria-busy={duty.pending || undefined}
            checked={duty.onDuty}
            onCheckedChange={(v) => void duty.toggle(v === true)}
          >
            On duty
          </DropdownMenuCheckboxItem>
        ) : null}
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TopBar({ me, onMenu }: { me: Me; onMenu: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-bg/90 px-3 backdrop-blur sm:gap-3 sm:px-6 lg:px-8">
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 md:hidden"
        aria-label="Open navigation"
        onClick={onMenu}
      >
        <Menu aria-hidden />
      </Button>
      <GlobalSearch />
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        {takesLeads(me) ? <DutySwitch me={me} /> : null}
        {can(me.permissions, "leads.write") ? <NewMenu /> : null}
        <NotificationsMenu />
        <UserMenu me={me} />
      </div>
    </header>
  );
}

/** The Settings area's own menu: a list beside the page on wide screens, a menu above it otherwise. */
function SettingsNav({ me }: { me: Me }) {
  const pathname = usePathname();
  const sections = visibleNav(me.permissions, settingsSections);
  const current = sections.flatMap((s) => s.items).find((i) => isActive(pathname, i.href));
  return (
    <>
      <nav aria-label="Settings" className="hidden w-52 shrink-0 lg:block">
        <div className="sticky top-22 flex flex-col gap-5">
          <p className="px-2.5 font-display text-xl text-text">Settings</p>
          {sections.map((s) => (
            <div key={s.label}>
              <p className="px-2.5 pb-1.5 text-xs font-medium uppercase tracking-wider text-text-muted">
                {s.label}
              </p>
              <ul className="flex flex-col gap-0.5">
                {s.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-8 items-center gap-2.5 rounded-input px-2.5 text-sm transition-colors duration-150",
                          active
                            ? "bg-surface font-medium text-primary shadow-[0_0_0_1px_var(--lb-border)]"
                            : "text-text-muted hover:bg-subtle hover:text-text",
                        )}
                      >
                        <item.icon aria-hidden className="size-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      <div className="mb-5 lg:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm">
              <Settings aria-hidden />
              Settings
              {current ? <span className="text-text-muted">/ {current.label}</span> : null}
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            {sections.map((s, i) => (
              <div key={s.label}>
                {i ? <DropdownMenuSeparator /> : null}
                <DropdownMenuLabel className="text-xs font-medium uppercase tracking-wider text-text-muted">
                  {s.label}
                </DropdownMenuLabel>
                {s.items.map((item) => (
                  <DropdownMenuItem key={item.href} asChild>
                    <Link href={item.href}>
                      <item.icon aria-hidden />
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
    <div className="flex flex-1" aria-busy="true" aria-label="Loading Leadbase">
      <div className="hidden w-60 border-r border-border bg-subtle p-4 md:block">
        <Skeleton className="h-8 w-32" />
        <div className="mt-8 space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-3/4" />
        </div>
      </div>
      <div className="flex-1 p-8">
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
  // The mobile menu closes through Sidebar's onNavigate when a link is followed.
  const [menuOpen, setMenuOpen] = useState(false);
  const { collapsed, toggle } = useCollapsed();
  // One SSE stream per signed-in tab; it refreshes notifications, leads and tasks (§14).
  useLiveUpdates(!!me.data);

  useEffect(() => {
    if (me.isSuccess && !me.data) router.replace("/login/");
  }, [me.isSuccess, me.data, router]);

  // Ctrl+B (Cmd+B on a Mac) collapses or expands the sidebar, or opens the menu on phones.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "b" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey)
        return;
      e.preventDefault();
      if (window.matchMedia("(min-width: 768px)").matches) toggle();
      else setMenuOpen((o) => !o);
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
          "sticky top-0 hidden h-dvh shrink-0 border-r border-border bg-subtle transition-[width] duration-200 md:block",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <Sidebar me={me.data} collapsed={collapsed} onToggle={toggle} />
      </aside>
      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="left"
          closeLabel="Close navigation"
          aria-describedby={undefined}
          className="bg-subtle md:hidden"
        >
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <Sidebar me={me.data} onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar me={me.data} onMenu={() => setMenuOpen(true)} />
        <main
          id="main"
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            // The inbox is a full-height workspace with its own panes, so it gets no page padding.
            !isActive(pathname, "/inbox/") && "px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
          )}
        >
          {isActive(pathname, "/inbox/") ? (
            children
          ) : isSettingsPath(pathname) ? (
            // Below lg the settings menu is a button above the page, so the two stack.
            <div className="mx-auto flex w-full max-w-7xl flex-col lg:flex-row lg:gap-10">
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
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-2xl text-text sm:text-3xl">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-3xl text-sm text-text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
