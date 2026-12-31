"use client";

import type {
  ConsentChannel,
  LeadSource,
  LeadStage,
  ReplyChoice,
  TaskType,
} from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

// Types and calls for the Phase 2 CRM API. Lists take the page's URL query as-is, so the same
// string drives the list, saved views and shared links (MASTER-PLAN §12).

export type Ref = { id: string; name: string };
export type Tag = { id: string; name: string };

export type LeadRow = {
  id: string;
  stage: LeadStage;
  source: LeadSource;
  serviceInterest: string[];
  preferredChannel: ReplyChoice | null;
  valueEstimatePaise: number | null;
  nextActionAt: string | null;
  lostReason: string | null;
  message: string | null;
  businessLine: Ref | null;
  owner: Ref | null;
  contact: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    company: Ref | null;
    existingClient: boolean;
    tags: Tag[];
  };
  createdAt: string;
  updatedAt: string;
};

export type LeadDetail = LeadRow & {
  stageHistory: { id: string; fromStage: string | null; toStage: string; createdAt: string }[];
  /** False when the contact is someone else's, as after a convert onto their contact */
  contactAccess: { canRead: boolean; owner: { name: string } | null };
};

export type ConsentStatus = "active" | "expired" | "withdrawn" | "none";

export type ContactRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: Ref | null;
  owner: Ref | null;
  existingClient: boolean;
  source: string;
  tags: Tag[];
  createdAt: string;
};

export type ContactDetail = {
  id: string;
  name: string;
  email: string | null;
  language: string;
  doNotRecord: boolean;
  existingClient: boolean;
  source: string;
  owner: Ref | null;
  company: Ref | null;
  phones: { id: string; e164: string; label: string; primary: boolean }[];
  tags: Tag[];
  leads: { id: string; stage: LeadStage; serviceInterest: string[]; createdAt: string }[];
  consent: Record<ConsentChannel, ConsentStatus>;
  suppressed: boolean;
  createdAt: string;
};

export type Consent = {
  id: string;
  channel: ConsentChannel;
  purpose: "enquiry" | "promotional";
  basis: "enquiry" | "application" | "relationship" | null;
  expiresAt: string | null;
  renewedAt: string | null;
  renewedBy: string | null;
  wordingVersion: string;
  wordingText: string;
  source: string;
  sourceRef: string | null;
  grantedAt: string;
  withdrawnAt: string | null;
};

export type TimelineItem = {
  id: string;
  kind: "note" | "task" | "stage" | "consent";
  at: string;
  title: string;
  detail?: string | null;
  by?: string | null;
};

export type Task = {
  id: string;
  type: TaskType;
  title: string;
  dueAt: string;
  status: "open" | "done";
  completedAt: string | null;
  priority: "normal" | "high";
  source: string | null;
  sourceRef: string | null;
  escalateAt: string | null;
  escalationAlertedAt: string | null;
  escalationHandledAt: string | null;
  lead: { id: string } | null;
  contact: Ref | null;
  /** Phase 8A: a prospect's callback */
  prospect: Ref | null;
  assignee: Ref;
  createdAt: string;
};

export type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

export type SavedView = { id: string; name: string; query: string; shared: boolean; mine: boolean };
export type ViewModule = "leads" | "contacts" | "companies" | "tasks" | "calls" | "prospects";

export type CompanyRow = {
  id: string;
  name: string;
  website: string | null;
  contacts: number;
  clients: number;
  leads: number;
  createdAt: string;
};

export type CompanyDetail = {
  id: string;
  name: string;
  website: string | null;
  createdAt: string;
  contacts: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    owner: Ref | null;
    existingClient: boolean;
  }[];
  leads: {
    id: string;
    stage: LeadStage;
    serviceInterest: string[];
    owner: Ref | null;
    contact: Ref;
    createdAt: string;
  }[];
};
export type Agent = { id: string; name: string; onDuty: boolean };

export type Hours = {
  support: { days: number[]; start: string; end: string };
  outbound: { days: number[]; start: string; end: string };
  staffShift: { days: number[]; start: string; end: string };
  holidays: string[];
};

export type Compliance = {
  enquiryDays: number;
  applicationDays: number;
  stageBasis: { application: LeadStage[]; relationship: LeadStage[] };
  aiCallsToCustomers: boolean;
  teamCallsToCustomers: boolean;
  testNumbers: string[];
  /** Phase 8A: human calls to Apify prospects from the 140-series number (§3.1) */
  prospectCalls: boolean;
  /** Phase 8A.1: agents call prospects from their own phones (§3.1), admin only */
  manualProspectCalls: boolean;
  /** OUTREACH-BLUEPRINT §2.2: promotional calls use the ordinary number until a 140 number is set, admin only */
  ordinaryUntil140: boolean;
  sarvamOrdinaryUntil140?: boolean;
};

export type ImportResult = {
  dryRun: boolean;
  summary: { rows: number; new: number; existing: number; rejected: number; leadsCreated?: number };
  results: {
    row: number;
    status: "new" | "existing" | "rejected";
    reason?: string;
    name?: string;
  }[];
};

export type HomeSummary = {
  today: string;
  dueTodayCount?: number;
  dueToday: Omit<Task, "assignee">[];
  overdue: number;
  /** One per business line, each with only its own stages */
  pipelines: {
    lineId: string;
    name: string;
    stages: { key: string; label: string; kind: string; count: number }[];
  }[];
  newToday: number;
  unassigned: number | null;
  /** Admins only: active people, to hide "Set up your team" once there is a team */
  activeUsers: number | null;
};

/** Home's lead-gen figures; each equals the prospect list it links to */
export type HomeSourcing = {
  today: string;
  toCall: number;
  retry: number;
  dueToday: number;
  overdue: number;
  workedToday: number;
};

export type ConsentSource = {
  channels: ConsentChannel[];
  evidence: string;
  purpose?: "enquiry" | "promotional";
};

export const crmKeys = {
  leads: (query: string) => ["leads", query] as const,
  leadCounts: (query: string) => ["leads", "counts", query] as const,
  lead: (id: string) => ["lead", id] as const,
  contacts: (query: string) => ["contacts", query] as const,
  contact: (id: string) => ["contact", id] as const,
  companies: (query: string) => ["companies", query] as const,
  company: (id: string) => ["company", id] as const,
  timeline: (id: string) => ["contact", id, "timeline"] as const,
  consents: (id: string) => ["contact", id, "consents"] as const,
  duplicates: (id: string) => ["contact", id, "duplicates"] as const,
  tasks: (query: string) => ["tasks", query] as const,
  notifications: ["notifications"] as const,
  views: (module: string) => ["views", module] as const,
  tags: ["tags"] as const,
  agents: ["agents"] as const,
  hours: ["settings", "hours"] as const,
  compliance: ["settings", "compliance"] as const,
  suppressions: ["suppressions"] as const,
  home: ["home"] as const,
};

const withQuery = (path: string, query: string) => (query ? `${path}?${query}` : path);

export const useLeads = (query: string) =>
  useQuery({
    queryKey: crmKeys.leads(query),
    queryFn: () => api<{ leads: LeadRow[]; total: number }>(withQuery("/api/leads", query)),
    placeholderData: (prev) => prev,
  });

export const useLeadCounts = (query: string) =>
  useQuery({
    queryKey: crmKeys.leadCounts(query),
    queryFn: () => api<{ counts: Record<string, number> }>(withQuery("/api/leads/counts", query)),
  });

export const useLead = (id: string) =>
  useQuery({
    queryKey: crmKeys.lead(id),
    queryFn: () => api<{ lead: LeadDetail }>(`/api/leads/${id}`),
    enabled: !!id,
  });

export const useContacts = (query: string) =>
  useQuery({
    queryKey: crmKeys.contacts(query),
    queryFn: () =>
      api<{ contacts: ContactRow[]; total: number }>(withQuery("/api/contacts", query)),
    placeholderData: (prev) => prev,
  });

export const useContact = (id: string) =>
  useQuery({
    queryKey: crmKeys.contact(id),
    queryFn: () => api<{ contact: ContactDetail }>(`/api/contacts/${id}`),
    enabled: !!id,
  });

export const useTimeline = (id: string) =>
  useQuery({
    queryKey: crmKeys.timeline(id),
    queryFn: () => api<{ items: TimelineItem[] }>(`/api/contacts/${id}/timeline`),
    enabled: !!id,
  });

export const useConsents = (id: string) =>
  useQuery({
    queryKey: crmKeys.consents(id),
    queryFn: () => api<{ consents: Consent[] }>(`/api/contacts/${id}/consents`),
    enabled: !!id,
  });

export const useDuplicates = (id: string) =>
  useQuery({
    queryKey: crmKeys.duplicates(id),
    queryFn: () => api<{ duplicates: ContactRow[] }>(`/api/contacts/${id}/duplicates`),
    enabled: !!id,
  });

export const useTasks = (query: string) =>
  useQuery({
    queryKey: crmKeys.tasks(query),
    queryFn: () => api<{ tasks: Task[]; total: number }>(withQuery("/api/tasks", query)),
    placeholderData: (prev) => prev,
  });

export const useNotifications = () =>
  useQuery({
    queryKey: crmKeys.notifications,
    queryFn: () => api<{ notifications: Notification[]; unread: number }>("/api/notifications"),
  });

export const useCompanies = (query: string) =>
  useQuery({
    queryKey: crmKeys.companies(query),
    queryFn: () =>
      api<{ companies: CompanyRow[]; total: number }>(withQuery("/api/companies", query)),
    placeholderData: (prev) => prev,
  });

export const useCompany = (id: string) =>
  useQuery({
    queryKey: crmKeys.company(id),
    queryFn: () => api<{ company: CompanyDetail }>(`/api/companies/${id}`),
    enabled: !!id,
  });

export const useViews = (module: ViewModule) =>
  useQuery({
    queryKey: crmKeys.views(module),
    queryFn: () => api<{ views: SavedView[] }>(`/api/views?module=${module}`),
  });

export const useTags = () =>
  useQuery({
    queryKey: crmKeys.tags,
    queryFn: () => api<{ tags: Tag[] }>("/api/tags"),
    staleTime: 5 * 60_000,
  });

export const useAgents = () =>
  useQuery({
    queryKey: crmKeys.agents,
    queryFn: () => api<{ agents: Agent[] }>("/api/directory/agents"),
    staleTime: 60_000,
  });

export const useHours = () =>
  useQuery({
    queryKey: crmKeys.hours,
    queryFn: () => api<{ hours: Hours }>("/api/settings/hours"),
  });

export const useCompliance = () =>
  useQuery({
    queryKey: crmKeys.compliance,
    queryFn: () => api<{ compliance: Compliance }>("/api/settings/compliance"),
  });

export const useHome = () =>
  useQuery({
    queryKey: crmKeys.home,
    queryFn: () => api<HomeSummary>("/api/home"),
    refetchInterval: 60_000,
  });

/** Under the "home" key, so everything that refreshes Home refreshes these too. */
export const useHomeSourcing = (enabled: boolean) =>
  useQuery({
    queryKey: [...crmKeys.home, "sourcing"],
    queryFn: () => api<HomeSourcing>("/api/home/sourcing"),
    refetchInterval: 60_000,
    enabled,
  });

export const crmApi = {
  createLead: (body: {
    name: string;
    email?: string | null;
    phone?: string | null;
    companyName?: string | null;
    businessLineId?: string;
    serviceInterest: string[];
    preferredChannel?: ReplyChoice | null;
    ownerId?: string | null;
    message?: string | null;
    consent: ConsentSource;
  }) =>
    api<{ id: string; contactId: string; matchedExisting: boolean }>("/api/leads", {
      method: "POST",
      body,
    }),
  updateLead: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
    api<{ lead: LeadRow }>(`/api/leads/${id}`, { method: "PATCH", body }),
  bulk: (
    body:
      | { action: "assign"; ids: string[]; ownerId: string | null }
      | { action: "stage"; ids: string[]; stage: LeadStage }
      | { action: "tag"; ids: string[]; tagId: string },
  ) => api<{ updated: number; skipped: number }>("/api/leads/bulk", { method: "POST", body }),
  /** Bulk actions on contacts, or on the contacts of the selected companies (§12). */
  bulkPeople: (
    target: "contacts" | "companies",
    body:
      | { action: "assign"; ids: string[]; ownerId: string | null }
      | { action: "tag"; ids: string[]; tagId: string }
      | { action: "stop"; ids: string[]; reason: string },
  ) => api<{ updated: number; skipped: number }>(`/api/${target}/bulk`, { method: "POST", body }),
  updateCompany: ({ id, ...body }: { id: string; name?: string; website?: string | null }) =>
    api(`/api/companies/${id}`, { method: "PATCH", body }),
  updateContact: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
    api(`/api/contacts/${id}`, { method: "PATCH", body }),
  addPhone: ({ id, phone, label }: { id: string; phone: string; label: string }) =>
    api(`/api/contacts/${id}/phones`, { method: "POST", body: { phone, label } }),
  recordConsent: ({ id, ...body }: { id: string } & ConsentSource) =>
    api(`/api/contacts/${id}/consents`, { method: "POST", body }),
  stop: ({ id, reason }: { id: string; reason: string }) =>
    api(`/api/contacts/${id}/stop`, { method: "POST", body: { reason } }),
  merge: ({ id, duplicateId }: { id: string; duplicateId: string }) =>
    api(`/api/contacts/${id}/merge`, { method: "POST", body: { duplicateId } }),
  addNote: (body: { contactId: string; leadId?: string | null; body: string }) =>
    api("/api/notes", { method: "POST", body }),
  createTask: (body: {
    contactId: string;
    leadId?: string | null;
    type: TaskType;
    title: string;
    dueAt: string;
    assigneeId?: string;
  }) => api<{ task: Task }>("/api/tasks", { method: "POST", body }),
  bulkTasks: (
    body:
      | { action: "complete"; ids: string[] }
      | { action: "reassign"; ids: string[]; assigneeId: string },
  ) => api<{ updated: number; skipped: number }>("/api/tasks/bulk", { method: "POST", body }),
  updateTask: ({ id, ...body }: { id: string; status?: "open" | "done" }) =>
    api(`/api/tasks/${id}`, { method: "PATCH", body }),
  markRead: (id?: string) => api("/api/notifications/read", { method: "POST", body: { id } }),
  createView: (body: { module: ViewModule; name: string; query: string; shared: boolean }) =>
    api<{ view: { id: string } }>("/api/views", { method: "POST", body }),
  deleteView: (id: string) => api(`/api/views/${id}`, { method: "DELETE" }),
  createTag: (name: string) => api<{ tag: Tag }>("/api/tags", { method: "POST", body: { name } }),
  deleteTag: (id: string) => api(`/api/tags/${id}`, { method: "DELETE" }),
  setDuty: (onDuty: boolean) => api("/api/me/duty", { method: "PUT", body: { onDuty } }),
  setHours: (body: Hours) => api("/api/settings/hours", { method: "PUT", body }),
  setCompliance: (body: Compliance) => api("/api/settings/compliance", { method: "PUT", body }),
  runImport: (body: { fileName: string; csv: string; consent: ConsentSource; dryRun: boolean }) =>
    api<ImportResult>("/api/import", { method: "POST", body }),
};
