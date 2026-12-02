import { can, type PermissionKey, type PermissionMap } from "@leadbase/shared";
import {
  BookOpenText,
  Bot,
  Building2,
  CalendarCheck,
  ChartColumn,
  MapPinned,
  Store,
  Clock,
  Contact,
  FileText,
  Headphones,
  House,
  KanbanSquare,
  MessageSquare,
  Phone,
  PhoneCall,
  PlugZap,
  Scale,
  ScrollText,
  Settings2,
  ShieldCheck,
  Tags,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  permission?: PermissionKey;
  /** Shown when the user holds any of these (used instead of `permission`). */
  anyPermission?: PermissionKey[];
};
export type NavSection = { label?: string; items: NavItem[] };

/**
 * Sidebar navigation, grouped by the work it supports. Admin pages live in the Settings area
 * (settingsSections), reached from the Settings link at the foot of the sidebar. Import is an
 * action on Leads and Contacts and in the New menu, not a module of its own.
 */
export const navSections: NavSection[] = [
  {
    items: [
      { href: "/home/", label: "Home", icon: House },
      { href: "/inbox/", label: "Inbox", icon: MessageSquare, permission: "inbox.read" },
    ],
  },
  {
    label: "Sales",
    items: [
      { href: "/leads/", label: "Leads", icon: KanbanSquare, permission: "leads.read" },
      { href: "/contacts/", label: "Contacts", icon: Contact, permission: "contacts.read" },
      { href: "/companies/", label: "Companies", icon: Building2, permission: "contacts.read" },
      { href: "/tasks/", label: "Tasks", icon: CalendarCheck },
    ],
  },
  {
    label: "Calling",
    items: [
      { href: "/dialer/", label: "Dialer", icon: Phone, permission: "dialer.use" },
      {
        href: "/calls/",
        label: "Calls and recordings",
        icon: Headphones,
        permission: "calls.read",
      },
      { href: "/ai-calls/", label: "AI calls", icon: PhoneCall, permission: "ai_calls.manage" },
    ],
  },
  {
    label: "Lead sourcing",
    items: [
      {
        href: "/sourcing/searches/",
        label: "Searches",
        icon: MapPinned,
        permission: "sourcing.manage",
      },
      {
        href: "/sourcing/prospects/",
        label: "Prospects",
        icon: Store,
        // Agents work their own prospects; managers see and assign everyone's.
        anyPermission: ["sourcing.work", "sourcing.manage"],
      },
      {
        href: "/team-performance/",
        label: "Team performance",
        icon: ChartColumn,
        anyPermission: ["sourcing.work", "sourcing.manage"],
      },
    ],
  },
  {
    label: "WhatsApp",
    items: [
      { href: "/templates/", label: "Templates", icon: FileText, permission: "templates.manage" },
      {
        href: "/knowledge/",
        label: "Knowledge base",
        icon: BookOpenText,
        permission: "knowledge.edit",
      },
    ],
  },
];

/** The Settings area (MASTER-PLAN §13), shown in its own side menu. */
export const settingsSections: NavSection[] = [
  {
    label: "People and access",
    items: [
      { href: "/settings/users/", label: "Users", icon: Users, permission: "users.manage" },
      { href: "/settings/roles/", label: "Roles", icon: ShieldCheck, permission: "users.manage" },
      { href: "/settings/teams/", label: "Teams", icon: UsersRound, permission: "users.manage" },
      { href: "/settings/tags/", label: "Tags", icon: Tags, permission: "users.manage" },
    ],
  },
  {
    label: "Operations",
    items: [
      {
        href: "/settings/hours/",
        label: "Business hours",
        icon: Clock,
        permission: "users.manage",
      },
      {
        href: "/settings/calls/",
        label: "Calls and dialer",
        icon: Settings2,
        permission: "recording_policy.manage",
      },
      { href: "/settings/ai/", label: "AI settings", icon: Bot, permission: "integrations.manage" },
      {
        href: "/settings/sourcing/",
        label: "Lead sourcing",
        icon: MapPinned,
        // Admins edit the settings; managers and team leads manage their agents here.
        anyPermission: ["sourcing.settings", "sourcing.manage"],
      },
    ],
  },
  {
    label: "Compliance and security",
    items: [
      {
        href: "/settings/compliance/",
        label: "Compliance",
        icon: Scale,
        permission: "compliance.manage",
      },
      { href: "/audit/", label: "Audit log", icon: ScrollText, permission: "audit.read" },
    ],
  },
  {
    label: "Connections",
    items: [
      {
        href: "/settings/integrations/",
        label: "Integrations",
        icon: PlugZap,
        permission: "integrations.manage",
      },
    ],
  },
];

/** Only the items this user may open; empty sections are dropped. */
export function visibleNav(
  perms: PermissionMap,
  sections: NavSection[] = navSections,
): NavSection[] {
  return sections
    .map((s) => ({
      ...s,
      items: s.items.filter((i) =>
        i.anyPermission
          ? i.anyPermission.some((p) => can(perms, p))
          : !i.permission || can(perms, i.permission),
      ),
    }))
    .filter((s) => s.items.length > 0);
}

/** Where the sidebar's Settings link goes: the first settings page this user may open, if any. */
export function settingsHome(perms: PermissionMap): string | null {
  return visibleNav(perms, settingsSections)[0]?.items[0]?.href ?? null;
}

/** True on any page of the Settings area, so the Settings link shows as current there. */
export function isSettingsPath(pathname: string): boolean {
  return settingsSections.some((s) => s.items.some((i) => isActive(pathname, i.href)));
}

export function isActive(pathname: string, href: string): boolean {
  const norm = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  return norm(pathname).startsWith(norm(href));
}
