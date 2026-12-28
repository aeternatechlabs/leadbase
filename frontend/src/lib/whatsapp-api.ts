"use client";

import type { ConsentChannel, ConversationStatus, HandoffReason } from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { ConsentStatus, Ref } from "./crm-api";

// Types and calls for the Phase 3 WhatsApp API (MASTER-PLAN §10, §11.2, §13).

export type InboxFilter = "open" | "handoff" | "mine" | "ai" | "human" | "closed";

export type ConversationRow = {
  id: string;
  e164: string | null;
  prospect: { id: string; name: string; status: string; ownerId: string | null } | null;
  status: ConversationStatus;
  language: string;
  contact: Ref;
  assignee: Ref | null;
  windowOpen: boolean;
  windowExpiresAt: string | null;
  lastMessageAt: string | null;
  lastMessage: { body: string | null; type: string; direction: string; createdAt: string } | null;
  handoff: { id: string; reason: HandoffReason; status: string; createdAt: string } | null;
};

export type Message = {
  id: string;
  direction: "in" | "out";
  type: string;
  body: string | null;
  status: string;
  sentBy: "customer" | "ai" | "user" | "system";
  error: string | null;
  templateName: string | null;
  mediaFileId: string | null;
  mediaFile: { mime: string; size: number } | null;
  sender: Ref | null;
  createdAt: string;
};

export type ConversationDetail = {
  conversation: {
    id: string;
    e164: string | null;
    status: ConversationStatus;
    language: string;
    assignee: Ref | null;
    windowOpen: boolean;
    windowExpiresAt: string | null;
    suppressed: boolean;
  };
  messages: Message[];
  contact: {
    id: string;
    name: string;
    email: string | null;
    language: string;
    existingClient: boolean;
    owner: Ref | null;
    phones: { e164: string; primary: boolean }[];
    leads: {
      id: string;
      stage: string;
      source: string;
      serviceInterest: string[];
      createdAt: string;
    }[];
  };
  prospect: { id: string; name: string; status: string; owner: Ref | null } | null;
  consent: Record<ConsentChannel, ConsentStatus>;
  handoff: {
    id: string;
    reason: HandoffReason;
    status: "open" | "accepted";
    createdAt: string;
    assignee: Ref | null;
  } | null;
};

export type Template = {
  id: string;
  name: string;
  language: string;
  category: string;
  purpose: "enquiry" | "service" | "promotional";
  qualityScore: string | null;
  status: string;
  body: string;
  footer: string | null;
  variables: { name: string; example: string }[];
  rejectedReason: string | null;
  submittedAt: string | null;
  syncedAt: string | null;
};

export type KnowledgeVersion = {
  id: string;
  version: number;
  status: "draft" | "approved" | "live" | "retired";
  note: string | null;
  createdAt: string;
  approvedAt: string | null;
  liveAt: string | null;
  createdBy: Ref | null;
  approvedBy: Ref | null;
};

export type AiSettings = {
  enabled: boolean;
  confidenceThreshold: number;
  handoffTopics: string[];
  tone: string;
  escalateAfterMinutes: number;
  historyMessages: number;
};

export type WhatsappSettings = {
  optOutKeywords: string[];
  optOutConfirmation: string;
  outOfHoursReply: string;
  handoffReply: string;
};

export type BudgetSettings = {
  geminiUsdPerDay: number;
  metaInrPerDay: number;
  sarvamInrPerDay: number;
};
export type BudgetToday = Record<
  "gemini" | "meta" | "sarvam",
  { spent: number; cap: number; currency: string }
>;

export type TestResult = {
  reply: {
    reply: string;
    language: string;
    intent: string;
    confidence: number;
    handoff: boolean;
    handoffReason: string | null;
  };
  decision: { handoff: false } | { handoff: true; reason: HandoffReason };
  usage: { inputTokens: number; outputTokens: number; cachedTokens: number };
  costMicroUsd: number;
  latencyMs: number;
};

export const waKeys = {
  inbox: (filter: InboxFilter, q: string) => ["inbox", filter, q] as const,
  conversation: (id: string) => ["inbox", "detail", id] as const,
  templates: ["templates"] as const,
  knowledge: ["knowledge"] as const,
  knowledgeVersion: (id: string) => ["knowledge", id] as const,
  ai: ["settings", "ai"] as const,
  whatsapp: ["settings", "whatsapp"] as const,
  budgets: ["settings", "budgets"] as const,
  integrations: ["integrations"] as const,
};

export function useInbox(filter: InboxFilter, q: string) {
  return useQuery({
    queryKey: waKeys.inbox(filter, q),
    queryFn: () =>
      api<{ conversations: ConversationRow[] }>(
        `/api/inbox?${new URLSearchParams({ status: filter, ...(q ? { q } : {}) }).toString()}`,
      ),
  });
}

export function useConversation(id: string | null) {
  return useQuery({
    queryKey: waKeys.conversation(id ?? ""),
    queryFn: () => api<ConversationDetail>(`/api/inbox/${id ?? ""}`),
    enabled: Boolean(id),
  });
}

export function useTemplates(enabled = true) {
  return useQuery({
    queryKey: waKeys.templates,
    queryFn: () => api<{ templates: Template[] }>("/api/templates"),
    enabled,
  });
}

export function useKnowledge() {
  return useQuery({
    queryKey: waKeys.knowledge,
    queryFn: () => api<{ versions: KnowledgeVersion[] }>("/api/knowledge"),
  });
}

export function useKnowledgeVersion(id: string | null) {
  return useQuery({
    queryKey: waKeys.knowledgeVersion(id ?? ""),
    queryFn: () =>
      api<{ version: KnowledgeVersion & { content: string } }>(`/api/knowledge/${id ?? ""}`),
    enabled: Boolean(id),
  });
}

export const waApi = {
  send: (id: string, body: string) =>
    api<{ message: Message }>(`/api/inbox/${id}/messages`, { method: "POST", body: { body } }),
  sendTemplate: (id: string, templateId: string, params: Record<string, string>) =>
    api<{ message: Message }>(`/api/inbox/${id}/template`, {
      method: "POST",
      body: { templateId, params },
    }),
  recordPromotionalConsent: (id: string, messageId: string) =>
    api(`/api/inbox/${id}/promotional-consent`, { method: "POST", body: { messageId } }),
  setStatus: (id: string, status: ConversationStatus) =>
    api(`/api/inbox/${id}/status`, { method: "POST", body: { status } }),
  assign: (id: string, assigneeId: string | null) =>
    api(`/api/inbox/${id}/assign`, { method: "POST", body: { assigneeId } }),
  acceptHandoff: (id: string) => api(`/api/inbox/handoffs/${id}/accept`, { method: "POST" }),
  createTemplate: (
    t: Omit<
      Template,
      "id" | "status" | "qualityScore" | "rejectedReason" | "submittedAt" | "syncedAt"
    >,
  ) => api<{ template: Template }>("/api/templates", { method: "POST", body: t }),
  submitTemplate: (id: string) =>
    api<{ template: Template }>(`/api/templates/${id}/submit`, { method: "POST" }),
  syncTemplates: () =>
    api<{ updated: number; remote: number }>("/api/templates/sync", { method: "POST" }),
  createKnowledge: (content: string, note?: string) =>
    api<{ version: KnowledgeVersion }>("/api/knowledge", {
      method: "POST",
      body: { content, note },
    }),
  updateKnowledge: (id: string, content: string, note?: string) =>
    api(`/api/knowledge/${id}`, { method: "PUT", body: { content, note } }),
  approveKnowledge: (id: string) => api(`/api/knowledge/${id}/approve`, { method: "POST" }),
  publishKnowledge: (id: string) => api(`/api/knowledge/${id}/publish`, { method: "POST" }),
  testKnowledge: (message: string, versionId?: string) =>
    api<TestResult>("/api/knowledge/test", { method: "POST", body: { message, versionId } }),
  getAi: () => api<{ ai: AiSettings; model: string | null }>("/api/settings/ai"),
  setAi: (ai: AiSettings) => api("/api/settings/ai", { method: "PUT", body: ai }),
  getWhatsapp: () => api<{ whatsapp: WhatsappSettings }>("/api/settings/whatsapp"),
  setWhatsapp: (w: WhatsappSettings) => api("/api/settings/whatsapp", { method: "PUT", body: w }),
  getBudgets: () => api<{ budgets: BudgetSettings; today: BudgetToday }>("/api/settings/budgets"),
  setBudgets: (b: BudgetSettings) => api("/api/settings/budgets", { method: "PUT", body: b }),
  integrations: () =>
    api<{
      configured: {
        meta: boolean;
        gemini: boolean;
        sarvam: boolean;
        r2: boolean;
        vobiz: boolean;
        plivo?: boolean;
      };
      metaState: {
        status: string;
        detail: string | null;
        qualityRating: string | null;
        messagingLimit: string | null;
        checkedAt: string | null;
        automaticPaused: boolean;
        pauseReason: string | null;
      } | null;
    }>("/api/integrations"),
  resumeMeta: () => api("/api/integrations/meta/resume", { method: "POST" }),
  testIntegration: (name: "meta" | "gemini" | "sarvam" | "r2" | "vobiz" | "plivo") =>
    api<{ ok: boolean; detail: string; ms: number }>(`/api/integrations/${name}/test`, {
      method: "POST",
    }),
};
