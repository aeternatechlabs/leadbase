"use client";

import type { InventoryCounts, InventoryBucket, RecognitionCategory } from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

// Unified lead generation API hooks (docs/LEADBASE-UNIFIED-WORKFLOW.md §7, §8).

function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export type LeaderboardRow = {
  userId: string;
  name: string;
  credit: number;
  sample?: number | null;
  due?: number | null;
  eligible?: boolean;
  rank: number | null;
  rate: number | null;
  display: string;
  ranked: boolean;
  reason?: "below_sample" | "no_data" | "not_eligible";
};

export type Leaderboard = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects" | "tasks";
  period: {
    weekStart: string;
    from: string;
    to: string;
    timezone: string;
    provisional: boolean;
    frozen?: boolean;
    frozenAt?: string | null;
    version?: number;
  };
  category: RecognitionCategory;
  filters: { scope: string; line: string | null; team: string | null };
  peerVisible: boolean;
  cohort: number;
  minParticipants: number;
  teamRecognitionEnabled: boolean;
  rows: LeaderboardRow[];
  own: LeaderboardRow | null;
  teamProgress: { daysWithPlan: number; note: string };
  sample: { followUpMinDue: number; graceMinutes: number };
};

export type InventoryResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects";
  filters: { scope: string; line: string | null; team: string | null; member: string | null };
  counts: InventoryCounts & Record<InventoryBucket, number> & { activeOwned: number };
  unassignedPool: { total: number; blockedByWebsiteRule: number; eligibleByWebsiteRule: number };
  repairIds: string[];
};

export type ActivityRow = {
  agent: {
    id: string;
    name: string;
    teamId: string | null;
    role: string;
    status: string;
    onDuty: boolean;
  };
  assigned: number;
  worked: number;
  recycled: number;
  converted: number;
  qualified: number;
  calls: {
    attempts: number;
    connected: number;
    distinctProspectsAttempted: number;
    distinctNumbers: number;
    manualCalls: number;
    talkTimeSec: number;
    talkSample: number;
    avgTalkSec: number | null;
    firstCallDelaySamples: number;
    avgFirstCallDelaySec: number | null;
  };
};

export type ActivityResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects";
  from: string;
  to: string;
  filters: { scope: string; line: string | null; team: string | null; member: string | null };
  rows: ActivityRow[];
  totals: { assigned: number; worked: number; recycled: number; converted: number };
};

export function useLeaderboard(
  q: { week?: string; category?: RecognitionCategory; line?: string; team?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-leaderboard", q],
    queryFn: () => api<Leaderboard>(`/api/unified/leaderboard${qs(q)}`),
    enabled,
  });
}

export type OverviewResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects";
  period: { from: string; to: string; timezone: string };
  filters: { scope: string; line: string | null; team: string | null };
  lines: {
    lineId: string;
    name: string;
    counts: InventoryCounts & Record<InventoryBucket, number>;
  }[];
  funnel: {
    cohort: number;
    added: number;
    everAssigned: number;
    worked: number;
    qualified: number;
    converted: number;
    missingLinks: number;
  };
};

export function useUnifiedOverview(
  q: { from?: string; to?: string; line?: string; team?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-overview", q],
    queryFn: () => api<OverviewResponse>(`/api/unified/overview${qs(q)}`),
    refetchInterval: 60_000,
    enabled,
  });
}

export function useUnifiedInventory(
  q: { line?: string; team?: string; member?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-inventory", q],
    queryFn: () => api<InventoryResponse>(`/api/unified/inventory${qs(q)}`),
    enabled,
  });
}

export type DayPlanItem = {
  id: string;
  prospectId: string;
  kind: string;
  state: string;
};

export type DayPlanResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects";
  plan: {
    id: string;
    userId: string;
    day: string;
    limit: number;
    reserved: number;
    fresh: number;
    planned: number;
    overflow: number;
    policyVersion: string;
    frozenAt: string | null;
  };
  openOwnership: number;
  workTotal: number;
  untouched: number;
  holdingLimit: number | null;
  futureDayDue: number;
  completed: number;
  removed: number;
  remaining: number;
  items: DayPlanItem[];
};

export type ClockResponse = {
  asOf: string;
  day: string;
  workingDay: boolean;
  open: boolean;
  nextOpen?: string | null;
  effectiveStartMinutes: number;
  effectiveEndMinutes: number;
  effectiveStart: string;
  effectiveEnd: string;
  window: { days: number[]; start: string; end: string };
  prospectWindow: { days: number[]; start: string; end: string };
  shift: { start: string; end: string };
  holiday: boolean;
};

export function useUnifiedClock(enabled = true) {
  return useQuery({
    queryKey: ["unified-clock"],
    queryFn: () => api<ClockResponse>("/api/unified/clock"),
    enabled,
    refetchInterval: 60_000,
  });
}

export type RecognitionReview = {
  asOf: string;
  definitionVersion: string;
  weekStart: string;
  category: string | null;
  flags: {
    userId: string;
    name: string;
    code: string;
    count: number;
    evidence: { prospectIds: string[]; detail: string };
  }[];
  flaggedUsers: number;
  adjustments: {
    id: string;
    userId: string;
    name: string;
    category: string;
    delta: number;
    reason: string;
    createdAt: string;
  }[];
  note: string;
};

export function useRecognitionReview(
  q: { week?: string; category?: RecognitionCategory },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-recognition-review", q],
    queryFn: () => api<RecognitionReview>(`/api/unified/recognition/review${qs(q)}`),
    enabled,
  });
}

export function useUnifiedDayPlan(day?: string, enabled = true) {
  return useQuery({
    queryKey: ["unified-day-plan", day],
    refetchInterval: 60_000,
    queryFn: () => api<DayPlanResponse>(`/api/unified/day-plan${qs({ day })}`),
    enabled,
  });
}

export type DailyMetric = "worked" | "assigned" | "qualified" | "converted" | "calls";

export type DailyResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects" | "calls";
  total: number;
  from: string;
  to: string;
  timezone: string;
  metric?: DailyMetric;
  filters?: { scope: string; line: string | null; team: string | null; member: string | null };
  rows: {
    day: string;
    worked: number;
    planned: number;
    completed: number;
    removed: number;
    open: number;
    value: number;
  }[];
  note: string;
};

export function useUnifiedDaily(
  q: {
    from?: string;
    to?: string;
    days?: number;
    metric?: DailyMetric;
    member?: string;
    team?: string;
    line?: string;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-daily", q],
    refetchInterval: 60_000,
    queryFn: () =>
      api<DailyResponse>(
        `/api/unified/daily${qs({
          from: q.from,
          to: q.to,
          days: q.days === undefined ? undefined : String(q.days),
          metric: q.metric,
          member: q.member,
          team: q.team,
          line: q.line,
        })}`,
      ),
    enabled,
  });
}

export type ReconciliationResponse = {
  asOf: string;
  definitionVersion: string;
  unit: "prospects";
  day: string;
  filters: { scope: string; member: string | null };
  rows: {
    userId: string;
    name: string;
    entries: number;
    exits: number;
    openingActive: number;
    closingActive: number;
    balanced: boolean;
    note: string;
  }[];
};

export function useUnifiedReconciliation(q: { day?: string; member?: string }, enabled = true) {
  return useQuery({
    queryKey: ["unified-reconciliation", q],
    queryFn: () => api<ReconciliationResponse>(`/api/unified/reconciliation${qs(q)}`),
    enabled: Boolean(q.day) && enabled,
  });
}

export function useUnifiedActivity(
  q: { from?: string; to?: string; line?: string; team?: string; member?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ["unified-activity", q],
    queryFn: () => api<ActivityResponse>(`/api/unified/activity${qs(q)}`),
    enabled,
  });
}
