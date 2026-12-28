import { can, type PermissionKey, type PermissionMap, type Scope } from "@leadbase/shared";
import {
  Mail,
  BookOpenText,
  BrainCircuit,
  Building2,
  CalendarCheck,
  CalendarDays,
  ChartColumn,
  Target,
  ScanSearch,
  CalendarClock,
  Contact,
  FileText,
  AudioLines,
  LayoutDashboard,
  KanbanSquare,
  MessageSquare,
  Phone,
  MicVocal,
  Cable,
  Search,
  ShieldCheck,
  ClipboardList,
  PhoneForwarded,
  ShieldUser,
  Tag,
  ContactRound,
  Network,
  Route,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  permission?: PermissionKey;
  scope?: Scope;
  /** Shown when the user holds any of these (used instead of `permission`). */
  anyPermission?: PermissionKey[];
};
export type NavSection = { label?: string; items: NavItem[] };

/**
 * Workspaces share one navigation shell and the same CRM records. Settings is reached from the account menu.
 */
export const navSections: NavSection[] = [
  {
    items: [{ href: "/home/", label: "Home", icon: LayoutDashboard }],
  },
  {
    label: "Sales CRM",
    items: [
      { href: "/leads/", label: "Leads", icon: KanbanSquare, permission: "leads.read" },
      { href: "/contacts/", label: "Contacts", icon: Contact, permission: "contacts.read" },
      { href: "/companies/", label: "Companies", icon: Building2, permission: "contacts.read" },
      { href: "/tasks/", label: "Tasks", icon: CalendarCheck },
    ],
  },
  {
    label: "Lead sourcing",
    items: [
      {
        href: "/sourcing/searches/",
        label: "Find leads",
        icon: Search,
        permission: "sourcing.manage",
      },
      {
        href: "/sourcing/prospects/",
        label: "Prospects",
        icon: ScanSearch,
        // Agents work their own prospects; managers see and assign everyone's.
        anyPermission: ["sourcing.work", "sourcing.manage"],
      },
      {
        href: "/sourcing/daily-plan/",
        label: "Daily plan",
        icon: CalendarDays,
        permission: "sourcing.manage",
      },
      {
        href: "/sourcing/outreach/",
        label: "Outreach report",
        icon: ChartColumn,
        permission: "sourcing.manage",
        scope: "all",
      },
      {
        // Employee profiles (OUTREACH-BLUEPRINT §3.4): lines, shares, targeting and capacity.
        href: "/sourcing/employees/",
        label: "Employees",
        icon: UsersRound,
        permission: "sourcing.manage",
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
    label: "Phone calls",
    items: [
      { href: "/dialer/", label: "Dialer", icon: Phone, permission: "dialer.use" },
      { href: "/calls/", label: "Call history", icon: AudioLines, permission: "calls.read" },
      {
        href: "/ai-calls/",
        label: "AI call campaigns",
        icon: MicVocal,
        permission: "ai_calls.manage",
      },
    ],
  },
  {
    label: "WhatsApp",
    items: [
      { href: "/inbox/", label: "Inbox", icon: MessageSquare, permission: "inbox.read" },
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
      { href: "/settings/users/", label: "Users", icon: ContactRound, permission: "users.manage" },
      { href: "/settings/roles/", label: "Roles", icon: ShieldUser, permission: "users.manage" },
      { href: "/settings/teams/", label: "Teams", icon: Network, permission: "users.manage" },
      { href: "/settings/tags/", label: "Tags", icon: Tag, permission: "users.manage" },
    ],
  },
  {
    label: "Operations",
    items: [
      {
        href: "/settings/hours/",
        label: "Business hours",
        icon: CalendarClock,
        permission: "users.manage",
      },
      {
        href: "/settings/sales-routing/",
        label: "Sales routing",
        icon: Route,
        permission: "users.manage",
      },
      {
        href: "/settings/calls/",
        label: "Calls and dialer",
        icon: PhoneForwarded,
        permission: "recording_policy.manage",
      },
      {
        href: "/settings/ai/",
        label: "AI settings",
        icon: BrainCircuit,
        permission: "integrations.manage",
      },
      {
        href: "/settings/sourcing/",
        label: "Lead sourcing",
        icon: Target,
        // Admins edit the settings; managers and team leads manage their agents here.
        anyPermission: ["sourcing.settings", "sourcing.manage"],
      },
      {
        href: "/settings/cold-email/",
        label: "Cold email",
        icon: Mail,
        permission: "campaigns.manage",
      },
    ],
  },
  {
    label: "Compliance and security",
    items: [
      {
        href: "/settings/compliance/",
        label: "Compliance",
        icon: ShieldCheck,
        permission: "compliance.manage",
      },
      { href: "/audit/", label: "Audit log", icon: ClipboardList, permission: "audit.read" },
    ],
  },
  {
    label: "Connections",
    items: [
      {
        href: "/settings/integrations/",
        label: "Integrations",
        icon: Cable,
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
          : !i.permission || can(perms, i.permission, i.scope),
      ),
    }))
    .filter((s) => s.items.length > 0);
}

/** The first settings page this user may open, if any. */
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
