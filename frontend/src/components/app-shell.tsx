"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Skeleton,
  cn,
} from "@leadbase/ui";
import { Bell, CircleAlert, LogOut, Menu, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useMe, useSignOut, type Me } from "@/lib/auth";
import { isActive, visibleNav } from "@/lib/nav";
import { BrandLockup } from "./brand";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

function Sidebar({ me, onNavigate }: { me: Me; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-6 px-3 py-4">
      <Link href="/home/" className="flex h-9 items-center px-2" onClick={onNavigate}>
        <BrandLockup />
      </Link>
      {visibleNav(me.permissions).map((section, i) => (
        <div key={section.label ?? i} className="flex flex-col gap-0.5">
          {section.label ? (
            <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-text-muted">
              {section.label}
            </p>
          ) : null}
          {section.items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center gap-2.5 rounded-input px-2 text-sm font-medium transition-colors duration-150",
                  active
                    ? "bg-surface text-primary shadow-[0_0_0_1px_var(--lb-border)]"
                    : "text-text-muted hover:bg-surface/70 hover:text-text",
                )}
              >
                <item.icon aria-hidden className="size-4" />
                {item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ me }: { me: Me }) {
  const signOut = useSignOut();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${initials(me.user.name)}, account menu for ${me.user.name}`}
          className="flex size-8 items-center justify-center rounded-full bg-primary-tint text-13 font-semibold text-primary transition-colors hover:bg-primary hover:text-on-primary"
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
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur md:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        aria-label="Open navigation"
        onClick={onMenu}
      >
        <Menu aria-hidden />
      </Button>
      {/* Global search arrives with contacts and leads in Phase 2. */}
      <div
        aria-disabled="true"
        className="hidden h-9 w-full max-w-md items-center gap-2 rounded-input border border-border bg-surface px-3 text-sm text-text-muted sm:flex"
      >
        <Search aria-hidden className="size-4" />
        <span>Search arrives with contacts and leads</span>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Notifications (none yet)">
          <Bell aria-hidden />
        </Button>
        <UserMenu me={me} />
      </div>
    </header>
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
  // The mobile menu closes through Sidebar's onNavigate when a link is followed.
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (me.isSuccess && !me.data) router.replace("/login/");
  }, [me.isSuccess, me.data, router]);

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
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-border bg-subtle md:block">
        <Sidebar me={me.data} />
      </aside>
      {menuOpen ? (
        <div
          className="fixed inset-0 z-40 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-text/30"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="relative h-full w-64 border-r border-border bg-subtle">
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 top-4"
              aria-label="Close navigation"
              onClick={() => setMenuOpen(false)}
            >
              <X aria-hidden />
            </Button>
            <Sidebar me={me.data} onNavigate={() => setMenuOpen(false)} />
          </aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar me={me.data} onMenu={() => setMenuOpen(true)} />
        <main id="main" className="flex-1 px-4 py-6 md:px-8 md:py-8">
          {children}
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
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl text-text">{title}</h1>
        {description ? <p className="mt-1 text-sm text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </div>
  );
}
