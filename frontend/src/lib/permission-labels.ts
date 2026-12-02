import type { PermissionKey } from "@leadbase/shared";

export type PermissionGroup = { label: string; keys: PermissionKey[] };

export const permissionLabels: Record<PermissionKey, string> = {
  "leads.read": "View leads",
  "leads.write": "Edit leads",
  "leads.assign": "Assign leads",
  "contacts.read": "View contacts",
  "contacts.write": "Edit contacts",
  "contacts.assign": "Assign contacts",
  "inbox.read": "View inbox",
  "inbox.reply": "Reply in inbox",
  "calls.read": "View calls",
  "recordings.listen": "Listen to recordings",
  "reports.read": "View reports",
  "dialer.use": "Use the dialer",
  "recordings.download": "Download recordings",
  "recordings.control": "Start/stop recording",
  "recordings.delete": "Delete recordings",
  "campaigns.manage": "Manage campaigns",
  "ai_calls.manage": "Manage AI calls",
  "sourcing.manage": "Manage lead sourcing (searches, assigning, agents)",
  "sourcing.work": "Receive and work prospects",
  "sourcing.settings": "Edit Lead sourcing settings",
  "knowledge.edit": "Edit knowledge base",
  "knowledge.approve": "Approve knowledge base",
  "templates.manage": "Manage WhatsApp templates",
  "data.export": "Export data",
  "users.manage": "Manage users",
  "roles.manage": "Manage roles",
  "integrations.manage": "Manage integrations",
  "budgets.manage": "Manage budgets",
  "recording_policy.manage": "Manage recording policy",
  "audit.read": "View audit log",
  "compliance.manage": "Manage compliance",
};

export const permissionGroups: PermissionGroup[] = [
  {
    label: "Leads and contacts",
    keys: [
      "leads.read",
      "leads.write",
      "leads.assign",
      "contacts.read",
      "contacts.write",
      "contacts.assign",
    ],
  },
  { label: "Inbox", keys: ["inbox.read", "inbox.reply", "templates.manage"] },
  {
    label: "Calls",
    keys: [
      "dialer.use",
      "calls.read",
      "recordings.listen",
      "recordings.download",
      "recordings.control",
      "recordings.delete",
    ],
  },
  {
    label: "Campaigns and AI",
    keys: ["campaigns.manage", "ai_calls.manage", "knowledge.edit", "knowledge.approve"],
  },
  { label: "Lead sourcing", keys: ["sourcing.manage", "sourcing.work", "sourcing.settings"] },
  { label: "Reports and data", keys: ["reports.read", "data.export"] },
  {
    label: "Administration (Admin only)",
    keys: [
      "users.manage",
      "roles.manage",
      "integrations.manage",
      "budgets.manage",
      "recording_policy.manage",
      "audit.read",
      "compliance.manage",
    ],
  },
];

export const scopeLabels = { own: "Own", team: "Team", all: "All" } as const;
