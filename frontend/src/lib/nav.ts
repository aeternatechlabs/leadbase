import { can, type PermissionKey, type PermissionMap } from "@leadbase/shared";
import { House, ScrollText, ShieldCheck, Users, UsersRound, type LucideIcon } from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; permission?: PermissionKey };
export type NavSection = { label?: string; items: NavItem[] };

/** Sidebar navigation. Modules from later phases are added here as they ship. */
export const navSections: NavSection[] = [
  { items: [{ href: "/home/", label: "Home", icon: House }] },
  {
    label: "Admin",
    items: [
      { href: "/settings/users/", label: "Users", icon: Users, permission: "users.manage" },
      { href: "/settings/roles/", label: "Roles", icon: ShieldCheck, permission: "users.manage" },
      { href: "/settings/teams/", label: "Teams", icon: UsersRound, permission: "users.manage" },
      { href: "/audit/", label: "Audit log", icon: ScrollText, permission: "audit.read" },
    ],
  },
];

/** Only the items this user may open; empty sections are dropped. */
export function visibleNav(
  perms: PermissionMap,
  sections: NavSection[] = navSections,
): NavSection[] {
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !i.permission || can(perms, i.permission)) }))
    .filter((s) => s.items.length > 0);
}

export function isActive(pathname: string, href: string): boolean {
  const norm = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  return norm(pathname).startsWith(norm(href));
}
