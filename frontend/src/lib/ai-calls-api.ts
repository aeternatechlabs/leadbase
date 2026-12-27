"use client";

import type {
  AiCallOutcome,
  AiProgrammeInput,
  Industry,
  StateTarget,
  WebsiteRule,
  CallRejectionReason,
  CampaignStatus,
  MemberStatus,
} from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Ref } from "./crm-api";

// Types and calls for the Phase 4 AI calls API (MASTER-PLAN §10, §11.3).

export type CampaignRow = {
  id: string;
  name: string;
  status: CampaignStatus;
  testOnly: boolean;
  error: string | null;
  createdAt: string;
  launchedAt: string | null;
  endedAt: string | null;
  createdBy: Ref | null;
  rows: number;
  accepted: number;
  rejected: number;
  calls: number;
};

export type CampaignMember = {
  id: string;
  rowNumber: number;
  rawPhone: string;
  e164: string | null;
  name: string;
  language: string;
  status: MemberStatus;
  rejectionReason: CallRejectionReason | null;
  providerRejection: string | null;
  warning: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  outcome: string | null;
  leadId: string | null;
};

export type CampaignDetail = {
  id: string;
  name: string;
  status: CampaignStatus;
  testOnly: boolean;
  error: string | null;
  createdAt: string;
  launchedAt: string | null;
  endedAt: string | null;
  createdBy: Ref | null;
  callList: {
    source: "upload" | "view" | "programme";
    fileName: string | null;
    rowCount: number;
    acceptedCount: number;
    rejectedCount: number;
  } | null;
  members: CampaignMember[];
  summary: {
    rows: number;
    attempted: number;
    connected: number;
    noAnswer: number;
    busy: number;
    failed: number;
    totalMinutes: number;
    averageMinutes: number;
    costInr: number;
    outcomes: Record<string, number>;
  };
  calls: {
    id: string;
    memberId: string | null;
    status: string;
    outcome: AiCallOutcome | null;
    summary: string | null;
    durationSec: number | null;
    createdAt: string;
    leadId: string | null;
  }[];
};

export type CallRow = {
  id: string;
  channel: "ai" | "human";
  direction: string;
  status: string;
  outcome: AiCallOutcome | null;
  summary: string | null;
  serviceInterest: string | null;
  timeline: string | null;
  preferredTime: string | null;
  language: string | null;
  durationSec: number | null;
  startedAt: string | null;
  createdAt: string;
  campaign: Ref | null;
  mediaStatus: string | null;
  transcript: { role: "agent" | "user"; text: string }[] | null;
  hasRecording: boolean;
};

export type AiCallSettings = {
  storeRecordings: boolean;
  transferNumber: string | null;
  maxAttempts: number;
  hoursBetweenAttempts: number;
  callingWindow: { days: number[]; start: string; end: string } | null;
  monthlyBudgetUsd: number;
};

export type AiProgramme = Omit<AiProgrammeInput, "lineId" | "states"> & {
  id: string;
  businessLineId: string;
  targets: StateTarget[];
};
export type AiProgrammeSettings = {
  programmes: AiProgramme[];
  lines: { id: string; name: string; industries: Industry[]; websiteRule: WebsiteRule }[];
  defaults: { appId: string | null; appVersion: number | null };
  outbound: NonNullable<AiCallSettings["callingWindow"]>;
};

export type SarvamBudget = { spent: number; cap: number; currency: string };

export const callKeys = {
  campaigns: ["ai-calls", "campaigns"] as const,
  campaign: (id: string) => ["ai-calls", "campaigns", id] as const,
  calls: (leadId: string) => ["calls", leadId] as const,
  settings: ["settings", "ai-calls"] as const,
  programmes: ["settings", "ai-calls", "programmes"] as const,
};

export function useCampaigns() {
  return useQuery({
    queryKey: callKeys.campaigns,
    queryFn: () =>
      api<{ campaigns: CampaignRow[]; budget: SarvamBudget; sarvam: boolean }>(
        "/api/ai-calls/campaigns",
      ),
  });
}

export function useCampaign(id: string | null) {
  return useQuery({
    queryKey: callKeys.campaign(id ?? ""),
    queryFn: () => api<{ campaign: CampaignDetail }>(`/api/ai-calls/campaigns/${id ?? ""}`),
    enabled: Boolean(id),
    // Results arrive by webhook while a campaign runs.
    refetchInterval: (q) =>
      ["launch_pending", "launching", "running"].includes(q.state.data?.campaign.status ?? "")
        ? 3_000
        : false,
  });
}

export function useSubjectCalls(id: string, enabled: boolean, by: "leadId" | "contactId") {
  return useQuery({
    queryKey: [...callKeys.calls(id), by],
    queryFn: () => api<{ calls: CallRow[] }>(`/api/calls?${by}=${encodeURIComponent(id)}`),
    enabled: enabled && Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.calls.some((call) => call.mediaStatus === "pending") ? 10_000 : false,
  });
}

export function useAiCallSettings() {
  return useQuery({
    queryKey: callKeys.settings,
    queryFn: () => api<{ aiCalls: AiCallSettings }>("/api/settings/ai-calls"),
  });
}

export const callApi = {
  programmes: () => api<AiProgrammeSettings>("/api/settings/ai-calls/programmes"),
  saveProgramme: (id: string | null, input: AiProgrammeInput) =>
    api(`/api/settings/ai-calls/programmes${id ? "/" + encodeURIComponent(id) : ""}`, {
      method: id ? "PUT" : "POST",
      body: input,
    }),
  retryMedia: (id: string) =>
    api(`/api/calls/${encodeURIComponent(id)}/media/retry`, { method: "POST" }),
  prepareUpload: (name: string, fileName: string, content: string) =>
    api<{ campaign: CampaignDetail }>("/api/ai-calls/campaigns", {
      method: "POST",
      body: { source: "upload", name, fileName, content },
    }),
  prepareFromLeads: (name: string, leadIds: string[]) =>
    api<{ campaign: CampaignDetail }>("/api/ai-calls/campaigns", {
      method: "POST",
      body: { source: "view", name, leadIds },
    }),
  launch: (id: string) =>
    api<{ campaign: CampaignRow }>(`/api/ai-calls/campaigns/${id}/launch`, { method: "POST" }),
  cancel: (id: string) =>
    api<{ campaign: CampaignRow }>(`/api/ai-calls/campaigns/${id}/cancel`, { method: "POST" }),
  setSettings: (s: AiCallSettings) => api("/api/settings/ai-calls", { method: "PUT", body: s }),
};
