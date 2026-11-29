import { can, type PermissionKey, type PermissionMap } from "@leadbase/shared";
import {
  BookOpenText,
  Bot,
  Building2,
  CalendarCheck,
  Clock,
  Contact,
  FileText,
  House,
  KanbanSquare,
  MessageSquare,
  Headphones,
  Phone,
  PhoneCall,
  Settings2,
  PlugZap,
  Scale,
  ScrollText,
  ShieldCheck,
  Tags,
  Upload,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; permission?: PermissionKey };
export type NavSection = { label?: string; items: NavItem[] };

/** Sidebar navigation. Modules from later phases are added here as they ship. */
export const navSections: NavSection[] = [
  {
    items: [
      { href: "/home/", label: "Home", icon: House },
      { href: "/inbox/", label: "Inbox", icon: MessageSquare, permission: "inbox.read" },
      { href: "/leads/", label: "Leads", icon: KanbanSquare, permission: "leads.read" },
      { href: "/contacts/", label: "Contacts", icon: Contact, permission: "contacts.read" },
      { href: "/companies/", label: "Companies", icon: Building2, permission: "contacts.read" },
      { href: "/tasks/", label: "Tasks", icon: CalendarCheck },
      { href: "/import/", label: "Import", icon: Upload, permission: "leads.write" },
      { href: "/dialer/", label: "Dialer", icon: Phone, permission: "dialer.use" },
      { href: "/calls/", label: "Calls", icon: Headphones, permission: "calls.read" },
      { href: "/ai-calls/", label: "AI calls", icon: PhoneCall, permission: "ai_calls.manage" },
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
  {
    label: "Admin",
    items: [
      { href: "/settings/users/", label: "Users", icon: Users, permission: "users.manage" },
      { href: "/settings/roles/", label: "Roles", icon: ShieldCheck, permission: "users.manage" },
      { href: "/settings/teams/", label: "Teams", icon: UsersRound, permission: "users.manage" },
      { href: "/settings/hours/", label: "Hours", icon: Clock, permission: "users.manage" },
      { href: "/settings/tags/", label: "Tags", icon: Tags, permission: "users.manage" },
      {
        href: "/settings/compliance/",
        label: "Compliance",
        icon: Scale,
        permission: "compliance.manage",
      },
      {
        href: "/settings/calls/",
        label: "Calls and dialer",
        icon: Settings2,
        permission: "recording_policy.manage",
      },
      {
        href: "/settings/ai/",
        label: "AI settings",
        icon: Bot,
        permission: "integrations.manage",
      },
      {
        href: "/settings/integrations/",
        label: "Integrations",
        icon: PlugZap,
        permission: "integrations.manage",
      },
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
