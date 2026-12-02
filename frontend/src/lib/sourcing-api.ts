"use client";

import type { CallMode, LineStage, TeamCallBlock, TeamCallOutcome } from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Ref } from "./crm-api";

// Types and calls for the Phase 8A lead sourcing API (MASTER-PLAN §11.5).

export type BusinessLine = {
  id: string;
  name: string;
  stages: LineStage[];
  sortOrder: number;
  active: boolean;
};

export type Run = {
  id: string;
  area: string;
  trigger: string;
  status: string;
  estimateUsd: number;
  capUsd: number;
  chargedUsd: number | null;
  placesFound: number;
  created: number;
  duplicates: number;
  existingContact: number;
  closedDropped: number;
  suppressed: number;
  noPhone: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type SavedSearch = {
  id: string;
  name: string;
  businessLineId: string;
  businessLine: Ref;
  searchTerms: string[];
  categories: string[];
  areas: string[];
  website: "all" | "with" | "without";
  maxPlaces: number;
  skipClosed: boolean;
  minRating: number | null;
  enrichmentRecords: number;
  schedule: "off" | "daily" | "weekly";
  scheduleDay: number;
  /** Used by the automatic refill (owner decision, 2 Dec 2026) */
  autoRefill: boolean;
  areaSearchedAt: Record<string, string>;
  estimateUsd: number;
  nextArea: string | null;
  lastRun?: Run | null;
  runs?: Run[];
  prospects?: number;
};

export type SearchInput = Omit<
  SavedSearch,
  | "id"
  | "businessLine"
  | "estimateUsd"
  | "nextArea"
  | "lastRun"
  | "runs"
  | "prospects"
  | "areaSearchedAt"
>;

export type Estimate = {
  estimateUsd: number;
  capUsd: number;
  capLimitsRun: boolean;
  spentUsd: number;
  budgetUsd: number;
  area: string | null;
  block: string | null;
  reason: string | null;
};

export type ProspectRow = {
  id: string;
  name: string;
  category: string | null;
  e164: string | null;
  website: string | null;
  address: string | null;
  area: string | null;
  pincode: string | null;
  rating: number | null;
  reviewCount: number | null;
  mapsUrl: string | null;
  status: string;
  lastOutcome: TeamCallOutcome | null;
  closedReason: string | null;
  assignedAt: string | null;
  lastActivityAt: string | null;
  unansweredAttempts: number;
  qualifiedAt: string | null;
  convertedLeadId: string | null;
  createdAt: string;
  owner: Ref | null;
  businessLine: Ref;
  search: Ref | null;
};

export type ProspectDetail = ProspectRow & {
  categories: string[];
  phoneRaw: string | null;
  recycled: boolean;
  convertedContactId: string | null;
  run: { id: string; area: string; createdAt: string } | null;
  events: {
    id: string;
    kind: string;
    detail: string | null;
    result: string | null;
    createdAt: string;
  }[];
  calls: {
    id: string;
    status: string;
    outcome: string | null;
    durationSec: number | null;
    hangupCause: string | null;
    /** "Manual, not recorded" (§11.5 step 11) */
    manual: boolean;
    createdAt: string;
    agent: Ref | null;
  }[];
  tasks: { id: string; title: string; dueAt: string }[];
};

export type SourcingSettings = {
  dailyLimit: number;
  getMoreMax: number;
  recycleDays: number;
  unansweredBeforeClose: number;
  distributionTime: string;
  searchTime: string;
  attentionTime: string;
  attentionAgeDays: number;
  defaultMaxPlaces: number;
  pricePer1000Usd: number;
  filterPricePer1000Usd: number;
  runCapUsd: number;
  monthlyBudgetUsd: number;
  callerId140: string | null;
  companySizeEnrichment: boolean;
  defaultLineId: string;
  teamLeadDailyLimit: number;
  refillDays: number;
  areaCooldownDays: number;
  /** Phase 8A.1 call modes (§11.5 step 11) */
  defaultCallMode: CallMode;
  manualFallback: boolean;
};

export type SourcingAgent = {
  id: string;
  name: string;
  email: string;
  onDuty: boolean;
  mobileE164: string | null;
  businessLineIds: string[];
  sourcingPaused: boolean;
  dailyLimitOverride: number | null;
  role: string;
  team: Ref | null;
  /** The lines distribution uses: their own, or the default line */
  effectiveLineIds: string[];
  effectiveLimit: number;
  /** The agent's own call mode; null uses the default */
  callMode: CallMode | null;
  /** The mode the agent works in now (Manual while Automatic is locked) */
  effectiveCallMode: CallMode;
  canSetCallMode: boolean;
};

export type PerformanceRow = {
  agent: { id: string; name: string; onDuty: boolean; paused: boolean };
  assigned: number;
  worked: number;
  carriedOver: number;
  lostToRecycling: number;
  closed: number;
  closedBy: Record<string, number>;
  interested: number;
  callbacks: number;
  unreachable: number;
  converted: number;
  callsMade: number;
  connected: number;
  noAnswer: number;
  busy: number;
  dndBlocked: number;
  talkTimeSec: number;
  avgTalkSec: number;
  recordedCalls: number;
  manualCalls: number;
  callOutcomes: Record<string, number>;
  avgFirstCallMin: number | null;
  today: { worked: number; limit: number };
};

export type Performance = {
  scope: "own" | "team" | "all";
  from: string;
  to: string;
  rows: PerformanceRow[];
  attention: {
    noActivity: Ref[];
    oldUntouched: number;
    oldUntouchedDays: number;
    recycledThisWeek: number;
    attentionTime: string;
  } | null;
};

export type ProspectCheck = {
  block: TeamCallBlock | null;
  reason: string | null;
  e164: string | null;
  mode: CallMode;
  automaticAvailable: boolean;
  /** Manual for this call (own mode or the fallback), with its block; null when not open */
  manual: { block: TeamCallBlock | null; reason: string | null } | null;
};

export type QueueProspect = {
  id: string;
  name: string;
  e164: string | null;
  category: string | null;
  area: string | null;
  status: string;
  lastOutcome: string | null;
  rating: number | null;
  website: string | null;
  businessLine: { name: string };
  callbackDueAt: string | null;
  block: TeamCallBlock | null;
  reason: string | null;
};

const withQuery = (path: string, q: string) => (q ? `${path}?${q}` : path);

export const sourcingKeys = {
  lines: ["business-lines"] as const,
  searches: ["sourcing", "searches"] as const,
  search: (id: string) => ["sourcing", "search", id] as const,
  estimate: (id: string) => ["sourcing", "estimate", id] as const,
  prospects: (q: string) => ["sourcing", "prospects", q] as const,
  prospect: (id: string) => ["sourcing", "prospect", id] as const,
  check: (id: string) => ["sourcing", "check", id] as const,
  settings: ["settings", "sourcing"] as const,
  agents: ["sourcing", "agents"] as const,
  performance: (q: string) => ["team-performance", q] as const,
  queue: ["dialer", "prospect-queue"] as const,
};

export const useBusinessLines = () =>
  useQuery({
    queryKey: sourcingKeys.lines,
    queryFn: () => api<{ lines: BusinessLine[] }>("/api/business-lines"),
    staleTime: 60_000,
  });

export const useSearches = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.searches,
    enabled,
    queryFn: () => api<{ searches: SavedSearch[] }>("/api/sourcing/searches"),
    // Runs finish in a few minutes; refresh while one is going.
    refetchInterval: (q) =>
      q.state.data?.searches.some(
        (s) => s.lastRun && ["starting", "running", "importing"].includes(s.lastRun.status),
      )
        ? 10_000
        : false,
  });

export const useSearch = (id: string) =>
  useQuery({
    queryKey: sourcingKeys.search(id),
    queryFn: () => api<{ search: SavedSearch }>(`/api/sourcing/searches/${id}`),
    enabled: Boolean(id),
  });

export const useEstimate = (id: string | null) =>
  useQuery({
    queryKey: sourcingKeys.estimate(id ?? ""),
    queryFn: () => api<Estimate>(`/api/sourcing/searches/${id ?? ""}/estimate`),
    enabled: Boolean(id),
  });

export const useProspects = (q: string) =>
  useQuery({
    queryKey: sourcingKeys.prospects(q),
    queryFn: () =>
      api<{ prospects: ProspectRow[]; total: number }>(withQuery("/api/sourcing/prospects", q)),
  });

export const useProspect = (id: string) =>
  useQuery({
    queryKey: sourcingKeys.prospect(id),
    queryFn: () => api<{ prospect: ProspectDetail }>(`/api/sourcing/prospects/${id}`),
    enabled: Boolean(id),
  });

export const useProspectCheck = (id: string | null) =>
  useQuery({
    queryKey: sourcingKeys.check(id ?? ""),
    queryFn: () => api<ProspectCheck>(`/api/sourcing/prospects/${id ?? ""}/call-check`),
    enabled: Boolean(id),
  });

export const useSourcingSettings = () =>
  useQuery({
    queryKey: sourcingKeys.settings,
    queryFn: () =>
      api<{ sourcing: SourcingSettings; apify: boolean; automaticCalling: boolean }>(
        "/api/settings/sourcing",
      ),
  });

export const useSourcingAgents = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.agents,
    queryFn: () => api<{ agents: SourcingAgent[] }>("/api/sourcing/agents"),
    enabled,
  });

export const usePerformance = (q: string) =>
  useQuery({
    queryKey: sourcingKeys.performance(q),
    queryFn: () => api<Performance>(withQuery("/api/team-performance", q)),
  });

export const useProspectQueue = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.queue,
    queryFn: () =>
      api<{ prospects: QueueProspect[]; mode: CallMode }>("/api/dialer/prospect-queue"),
    enabled,
  });

export const sourcingApi = {
  createSearch: (body: SearchInput) =>
    api<{ search: SavedSearch }>("/api/sourcing/searches", { method: "POST", body }),
  updateSearch: (id: string, body: SearchInput) =>
    api<{ search: SavedSearch }>(`/api/sourcing/searches/${id}`, { method: "PUT", body }),
  deleteSearch: (id: string) => api(`/api/sourcing/searches/${id}`, { method: "DELETE" }),
  run: (id: string) => api<{ run: Run }>(`/api/sourcing/searches/${id}/run`, { method: "POST" }),
  assign: (ids: string[], ownerId: string | null) =>
    api<{ updated: number; skipped: number }>("/api/sourcing/prospects/assign", {
      method: "POST",
      body: { ids, ownerId },
    }),
  getMore: () => api<{ assigned: number }>("/api/sourcing/get-more", { method: "POST" }),
  convert: (id: string) =>
    api<{ contactId: string; leadId: string }>(`/api/sourcing/prospects/${id}/convert`, {
      method: "POST",
    }),
  manualCall: (
    id: string,
    body: { outcome: TeamCallOutcome; notes?: string; callbackAt?: string },
  ) =>
    api<{ callId: string }>(`/api/sourcing/prospects/${id}/manual-call`, {
      method: "POST",
      body,
    }),
  call: (id: string, callTypeId: string) =>
    api(`/api/sourcing/prospects/${id}/call`, { method: "POST", body: { callTypeId } }),
  setSettings: (body: SourcingSettings) =>
    api<{ sourcing: SourcingSettings }>("/api/settings/sourcing", { method: "PUT", body }),
  updateAgent: (
    id: string,
    body: Partial<
      Pick<
        SourcingAgent,
        "businessLineIds" | "onDuty" | "sourcingPaused" | "dailyLimitOverride" | "callMode"
      >
    >,
  ) => api(`/api/sourcing/agents/${id}`, { method: "PATCH", body }),
  createLine: (body: { name: string; stages: LineStage[]; active: boolean }) =>
    api<{ line: BusinessLine }>("/api/business-lines", { method: "POST", body }),
  updateLine: (id: string, body: { name: string; stages: LineStage[]; active: boolean }) =>
    api<{ line: BusinessLine }>(`/api/business-lines/${id}`, { method: "PUT", body }),
};
