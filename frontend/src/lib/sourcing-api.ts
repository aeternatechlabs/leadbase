"use client";

import { COMPANY_LIMIT_MAX } from "@leadbase/shared";
import type {
  B2BPolicy,
  CallMode,
  CompanyResultRow,
  CompanySearchCounts,
  CompanySearchDraft,
  CompanySearchPreview,
  Industry,
  LineShare,
  LineStage,
  MoveSkipReason,
  ProfileInput,
  RunPlaceDecision,
  TeamCallBlock,
  TeamCallOutcome,
  WebsiteRule,
} from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "./api";
import type { Ref } from "./crm-api";

// Types and calls for the Phase 8A lead sourcing API (MASTER-PLAN §11.5).

export type BusinessLine = {
  id: string;
  name: string;
  stages: LineStage[];
  sortOrder: number;
  active: boolean;
  /** Reasons an agent picks for "Not interested" */
  lostReasons: string[];
  /** Which prospects are handed out automatically (owner decision, 5 Dec 2026) */
  websiteRule: WebsiteRule;
  /** The line's catalogue (OUTREACH-BLUEPRINT §3.3) */
  industries: Industry[];
  products: string[];
};

export type Run = {
  id: string;
  provider?: string | null;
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
  /** Places that still had a website on a "without website" search, dropped at import */
  websiteDropped: number;
  /** "pending" while a "Run now" waits for review; null for the automatic refill */
  review: "pending" | "released" | "assigned" | "discarded" | null;
  /** Apify settled the charge (read again after the run) */
  chargeFinal: boolean;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type RunPlace = {
  id: string;
  placeId: string | null;
  name: string;
  e164: string | null;
  website: string | null;
  category: string | null;
  decision: RunPlaceDecision;
  matchedOn: "place" | "phone" | "website" | null;
  prospectId: string | null;
  contactId: string | null;
  existing: {
    id: string;
    status: string;
    owner: Ref | null;
    businessLine: { name: string };
  } | null;
};

export type RunDetail = {
  provider?: string | null;
  requested: number;
  candidates?: {
    id: string;
    facts: Record<string, string>;
    reasons: string[];
    mobile: string | null;
    decision: string;
    state: string;
    expiresAt: string;
    createdAt: string;
  }[];
  run: Run;
  search: { id: string; name: string; businessLineId: string; website: string };
  review: Run["review"];
  reviewedAt: string | null;
  places: RunPlace[];
  prospects: {
    id: string;
    placeId: string | null;
    name: string;
    e164: string | null;
    phoneType: string | null;
    status: string;
    website: string | null;
  }[];
};

export type SavedSearch = {
  kind?: "maps_v1" | "strict_v1" | "company_v2";
  strict?: import("@leadbase/shared").StrictSearch | null;
  paused?: boolean;
  segments?: {
    leaseRunId: string | null;
    leaseUntil: string | null;
    area: string;
    band: string;
    industry: string;
    id: string;
    reason: string | null;
    due: string | null;
    paused: boolean;
  }[];
  id: string;
  name: string;
  createdAt: string;
  businessLineId: string;
  businessLine: Ref;
  searchTerms: string[];
  categories: string[];
  areas: string[];
  website: "all" | "with" | "without";
  maxPlaces: number;
  /** Places to search for in one run, split evenly across the terms */
  totalPlaces: number | null;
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
  nextAreaIndex: number;
  lastRun?: Run | null;
  runs?: Run[];
  prospects?: number;
  /** Runs waiting for review and the prospects they hold back (list only) */
  waiting?: { runs: number; prospects: number; firstRunId: string | null };
};

export type SearchInput = Omit<
  SavedSearch,
  | "id"
  | "createdAt"
  | "businessLine"
  | "estimateUsd"
  | "nextArea"
  | "nextAreaIndex"
  | "lastRun"
  | "waiting"
  | "runs"
  | "prospects"
  | "areaSearchedAt"
>;

export type Estimate = {
  strict?: {
    agents: number;
    capacity: number;
    shortage: number;
    segment: string;
    remainingInr: number;
  };
  estimateUsd: number;
  capUsd: number;
  capLimitsRun: boolean;
  /** The most places the per-run cap pays for */
  maxPlacesForCap: number | null;
  placesAsked: number;
  placesPerTerm: number;
  /** Share of places found that became callable prospects in past runs, or null */
  pastYield: number | null;
  /** What counts against the budget: Apify's real usage plus held caps, or Leadbase's ledger */
  spentUsd: number;
  /** Apify's own figure for this billing cycle; null when Apify could not be reached */
  apifyUsedUsd: number | null;
  /** Caps held by runs still in progress */
  heldUsd: number;
  cycleEnd: string | null;
  budgetUsd: number;
  remainingUsd: number;
  area: string | null;
  areaSearchedAt: string | null;
  block: string | null;
  reason: string | null;
};

export type ProspectRow = {
  historicalOnly?: boolean;
  additionalPhones?: string[];
  stateCode?: string | null;
  businessCity?: string | null;
  contactName?: string;
  jobTitle?: string;
  sizeLow?: number;
  sizeHigh?: number;
  verified?: boolean;
  preferredLanguage?: string;
  expiresAt?: string;
  recommendation?: string;
  id: string;
  name: string;
  category: string | null;
  industry?: string | null;
  suitabilityTags?: string[];
  operation?: "human" | "ai" | "email";
  e164: string | null;
  website: string | null;
  address: string | null;
  area: string | null;
  pincode: string | null;
  rating: number | null;
  reviewCount: number | null;
  mapsUrl: string | null;
  /** "mobile" | "landline" | "toll_free" | "other" */
  phoneType: string | null;
  status: string;
  lastOutcome: TeamCallOutcome | null;
  closedReason: string | null;
  /** The reason picked with "Not interested" */
  lostReason: string | null;
  assignedAt: string | null;
  workDay?: string | null;
  lastActivityAt: string | null;
  unansweredAttempts: number;
  qualifiedAt: string | null;
  convertedLeadId: string | null;
  createdAt: string;
  owner: Ref | null;
  businessLine: Ref;
  search: Ref | null;
  /** The open next step (owner decision, 5 Dec 2026) */
  nextStep?: { type: string; dueAt: string } | null;
  /** A follow-up its owner keeps after their line was taken away */
  notTheirLine?: boolean;
  /** Breaks its line's current website rule, so it is not handed out automatically */
  outsideRule?: boolean;
};

export type ProspectTabs = {
  all: number;
  to_call: number;
  my_work: number;
  unassigned: number;
  awaiting: number;
  retry: number;
  follow_ups: number;
  converted: number;
  closed: number;
  history: number;
};

export type ProspectDetail = ProspectRow & {
  categories: string[];
  phoneRaw: string | null;
  recycled: boolean;
  convertedContactId: string | null;
  /** Whether the user can open the converted lead, and its owner (5 Dec 2026 linking rule) */
  convertedLead: { canOpen: boolean; owner: { name: string } | null } | null;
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
    outcomeReason: string | null;
    nextStep: string | null;
    notes: string | null;
    durationSec: number | null;
    hangupCause: string | null;
    /** "Manual, not recorded" (§11.5 step 11) */
    manual: boolean;
    startedAt: string | null;
    createdAt: string;
    agent: Ref | null;
  }[];
  tasks: { id: string; type: string; title: string; dueAt: string }[];
  businessLine: Ref & { lostReasons: string[] };
  /** The same business as a prospect in another business line */
  otherLines: {
    id: string;
    status: string;
    lastOutcome: string | null;
    businessLine: { name: string };
    owner: { name: string } | null;
  }[];
};

/** A Manual call the agent tapped Call for and has not saved yet. */
export type ManualAttempt = {
  id: string;
  prospectId: string | null;
  prospectName: string | null;
  e164: string;
  startedAt: string;
  saveBy: string;
};

export type CallOutcomeBody = {
  outcome: TeamCallOutcome;
  notes?: string;
  callbackAt?: string;
  nextStep?: "callback" | "send_info" | "meeting";
  channel?: "whatsapp" | "email";
  reason?: string;
  attemptId?: string;
};

export type SourcingSettings = {
  recycleDays: number;
  unansweredBeforeClose: number;
  distributionTime: string;
  planTime: string;
  topUpTime: string;
  middayTime: string;
  searchTime: string;
  attentionTime: string;
  attentionAgeDays: number;
  defaultMaxPlaces: number;
  pricePer1000Usd: number;
  filterPricePer1000Usd: number;
  runCapUsd: number;
  monthlyBudgetUsd: number;
  companySizeEnrichment: boolean;
  defaultLineId: string;
  /** Suggested states per language for the profile form (OUTREACH-BLUEPRINT §3.4) */
  languageStates: Record<string, string[]>;
  refillDays: number;
  areaCooldownDays: number;
  planningBufferPercent: number;
  maxParallelRuns: number;
  exhaustionPercent: number;
  exhaustionRestDays: number;
  /** Phase 8A.1 call modes (§11.5 step 11) */
  defaultCallMode: CallMode;
  manualFallback: boolean;
};

/** An employee's profile in effect (OUTREACH-BLUEPRINT §3.4). */
export type EffectiveProfile = {
  allowance: number;
  holding: number;
  shiftStart: string;
  shiftEnd: string;
  workingDays: number[];
  leaveDays: string[];
  teamActive: boolean;
  automatic: boolean;
  shares: LineShare[];
};

/** The employee's own view on their Prospects page, read-only. */
export type MyProfile = Omit<EffectiveProfile, "shares"> & {
  team: Ref | null;
  languages: string[];
  shares: (LineShare & { lineName: string; industries: string[]; websiteRule: string })[];
};

export type SourcingAgent = {
  workingLanguages: import("@leadbase/shared").Language[];
  id: string;
  name: string;
  email: string;
  onDuty: boolean;
  mobileE164: string | null;
  businessLineIds: string[];
  sourcingPaused: boolean;
  dailyLimitOverride: number | null;
  role: string;
  /** The team and the defaults its members start with (OUTREACH-BLUEPRINT §3.2) */
  team:
    | (Ref & {
        active: boolean;
        dailyAllowance: number;
        holdingCapacity: number;
        shiftStart: string;
        shiftEnd: string;
        workingDays: number[];
      })
    | null;
  /** Saved profile values; null or empty uses the team's (OUTREACH-BLUEPRINT §3.4) */
  holdingCapacityOverride: number | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  workingDays: number[];
  leaveDays: string[];
  /** The lines distribution uses: their own, or the default line */
  effectiveLineIds: string[];
  effectiveLimit: number;
  /** The values in effect after team defaults */
  profile: EffectiveProfile;
  /** Untouched prospects held now */
  untouched: number;
  /** The agent's own call mode; null uses the default */
  callMode: CallMode | null;
  /** The mode the agent works in now (Manual while Automatic is locked) */
  effectiveCallMode: CallMode;
  canSetCallMode: boolean;
};

export type PerformanceRow = {
  agent: { id: string; name: string; onDuty: boolean; paused: boolean; inactive?: boolean };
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
  declined: number;
  dndBlocked: number;
  talkTimeSec: number;
  avgTalkSec: number;
  recordedCalls: number;
  manualCalls: number;
  callOutcomes: Record<string, number>;
  avgFirstCallMin: number | null;
  today: {
    worked: number;
    limit: number;
    slotsUsed: number;
    open: number;
    untouched: number;
    holdingLimit: number | null;
  };
  /** Live, not tied to the dates (owner decision, 5 Dec 2026) */
  pending: {
    untouched: number;
    retry: number;
    overdue: number;
    today: number;
    due: number;
    later: number;
    total: number;
  };
};

export type Performance = {
  scope: "own" | "team" | "all";
  from: string;
  to: string;
  asOf: string;
  totals: Pick<
    PerformanceRow,
    | "assigned"
    | "worked"
    | "interested"
    | "callbacks"
    | "converted"
    | "closed"
    | "callsMade"
    | "connected"
  >;
  rows: PerformanceRow[];
  attention: {
    noActivity: Ref[];
    oldUntouched: number;
    oldUntouchedDays: number;
    recycledThisWeek: number;
    /** Next steps overdue by more than a day */
    overdueFollowUps: number;
    attentionTime: string;
  } | null;
};

export type ProspectCheck = {
  doNotRecord: boolean;
  block: TeamCallBlock | null;
  reason: string | null;
  e164: string | null;
  callerId: string | null;
  series: "ordinary" | "140";
  mode: CallMode;
  automaticAvailable: boolean;
  /** Manual for this call (own mode or the fallback), with its block; null when not open */
  manual: { block: TeamCallBlock | null; reason: string | null } | null;
};

export type QueueProspect = {
  contactName?: string;
  jobTitle?: string;
  recommendation?: string;
  id: string;
  name: string;
  e164: string | null;
  category: string | null;
  area: string | null;
  status: string;
  lastOutcome: string | null;
  rating: number | null;
  website: string | null;
  businessLineId: string;
  businessLine: { name: string; lostReasons: string[] };
  callbackDueAt: string | null;
  nextStep: string | null;
  block: TeamCallBlock | null;
  reason: string | null;
};

type LineBody = {
  name: string;
  stages: LineStage[];
  active: boolean;
  lostReasons?: string[];
  websiteRule?: WebsiteRule;
};

/** Someone who can receive prospects of a line in a split (owner decision, 5 Dec 2026). */
export type LineMember = {
  id: string;
  name: string;
  onDuty: boolean;
  untouched: number;
  /** The hold limit */
  limit: number;
};

export type ChangeLineBody =
  | { mode: "pool"; ids: string[]; toLineId: string }
  | { mode: "one"; ids: string[]; toLineId: string; ownerId: string }
  | { mode: "split"; ids: string[]; toLineId: string; memberIds: string[] };

export type ChangeLineResult = {
  moved: number;
  assigned: { id: string; name: string; count: number }[];
  skipped: Partial<Record<MoveSkipReason, number>>;
  websiteBlocked: number;
  websiteRule: WebsiteRule;
};

export type HandOverPreview = {
  pool: number;
  toChosen: number;
  toTeamLead: number;
  inCall: number;
  handedOver: number;
  to: string | null;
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
  myProfile: ["sourcing", "my-profile"] as const,
  performance: (q: string) => ["team-performance", q] as const,
  queue: ["dialer", "prospect-queue"] as const,
  attempt: ["sourcing", "manual-attempt"] as const,
  run: (id: string) => ["sourcing", "run", id] as const,
  dailyPlan: (day?: string) => ["sourcing", "daily-plan", day ?? "latest"] as const,
};

/** One run row in Campaign History. Cost is null when no reliable charge is stored. */
export type HistoryRun = {
  id: string;
  searchId: string;
  searchName: string;
  lineId: string;
  lineName: string;
  status: string;
  outcome: string | null;
  kind: string | null;
  area: string;
  trigger: string;
  review: string | null;
  createdAt: string;
  finishedAt: string | null;
  placesFound: number;
  created: number;
  /** Prospects added from this run (waiting review and discarded excluded). */
  added: number;
  /** Prospects from this run ever assigned, including after a removal. */
  everAssigned: number;
  /** Prospects from this run owned now. */
  currentlyOwned: number;
  duplicates: number;
  estimateUsd: number;
  chargedUsd: number | null;
  chargeFinal: boolean;
};

export type HistorySpend = {
  currency: string;
  runs: number;
  settledUsd: number;
  pendingUsd: number;
  addedProspects: number;
  deliveredRows: number;
  costPerAddedUsd: number | null;
  source: string;
};

export type HistoryPage = {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  spend: HistorySpend;
  runs: HistoryRun[];
};

export type DailyPlanRun = {
  id: string;
  status: string;
  retryable: boolean;
  spendUsd: number | null;
  heldUsd: number;
  placesFound: number;
  created: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type DailyPlanResponse = {
  day: string | null;
  status: string;
  bufferPercent: number;
  teams: {
    id: string | null;
    name: string;
    employees: {
      id: string;
      name: string;
      allowance: number;
      carryover: number;
      preAssigned: number;
      filledFromPool: number;
      bought: number;
      short: number;
      shortageReason: string | null;
    }[];
  }[];
  cells: {
    id: string;
    lineId: string;
    industry: string;
    district: string;
    stateCode: string;
    keywords: string[];
    targetPlaces: number;
    requestedPlaces: number;
    status: string;
    reason: string | null;
    learningFlag: boolean;
    runs: DailyPlanRun[];
  }[];
  budget: { usedUsd: number; heldUsd: number; limitUsd: number };
};

/** One page of campaign runs the caller may manage. Filters go to the server before paging. */
export const useRunHistory = (q: string, enabled = true) =>
  useQuery({
    queryKey: ["sourcing", "history", q] as const,
    enabled,
    queryFn: () => api<HistoryPage>(withQuery("/api/sourcing/runs", q)),
  });

export const useDailyPlan = (day?: string) =>
  useQuery({
    queryKey: sourcingKeys.dailyPlan(day),
    queryFn: () =>
      api<DailyPlanResponse>(
        withQuery("/api/sourcing/daily-plan", day ? `day=${encodeURIComponent(day)}` : ""),
      ),
    refetchInterval: (query) =>
      query.state.data?.cells.some((cell) =>
        ["pending", "starting", "running"].includes(cell.status),
      )
        ? 10_000
        : false,
  });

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

export const useProspects = (q: string, enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.prospects(q),
    refetchInterval: 60_000,
    enabled,
    queryFn: () =>
      api<{
        prospects: ProspectRow[];
        total: number;
        tabs?: ProspectTabs;
        /** Rows per line with the same filters, for the line chips */
        lines?: Record<string, number>;
        linesTotal?: number;
      }>(withQuery("/api/sourcing/prospects", q)),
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
    refetchInterval: 30_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status > 0 && error.status < 500) return false;
      return failureCount < 1;
    },
  });

export type SourceStatus =
  | "ready"
  | "plan_unavailable"
  | "needs_approval"
  | "rates_out_of_date"
  | "not_connected"
  | "unavailable";
export type SourceApproval = {
  approval: string;
  rateDate: string;
  retentionDays: number;
  maps: boolean;
  discoverySources?: ("crafter" | "b2bsearch")[];
  allowCalls?: boolean;
};
export type SourcingCapabilities = {
  sources: {
    maps: SourceStatus;
    crafter: SourceStatus;
    b2bsearch: SourceStatus;
    companyDirectory: SourceStatus;
  };
  rollout: {
    discovery: boolean;
    enrichment: boolean;
    release: boolean;
    manualAssignment?: boolean;
    refill?: boolean;
    autoAssign?: boolean;
  };
  addToProspects: boolean;
  sourceApproval: SourceApproval | null;
  sourceRates?: Pick<B2BPolicy, "crafter" | "b2bsearch"> | null;
  networkCheck?: boolean;
  spending: {
    monthlyBudgetUsd: number;
    runCapUsd: number;
    spentThisMonthMicroUsd: number;
    providerLimitUsd: number | null;
    providerUsedUsd: number | null;
    pendingMicroUsd: number;
    availableMicroUsd: number | null;
  };
  canManage: boolean;
};

export const useSourcingSettings = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.settings,
    enabled,
    queryFn: () =>
      api<{
        sourcing: SourcingSettings;
        apify: boolean;
        automaticCalling: boolean;
        capabilities?: SourcingCapabilities;
      }>("/api/settings/sourcing"),
  });

/** The employee's own targeting, read-only on their Prospects page (OUTREACH-BLUEPRINT §3.4). */
export const useMyProfile = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.myProfile,
    queryFn: () => api<{ profile: MyProfile }>("/api/sourcing/my-profile"),
    enabled,
  });

export const useSourcingAgents = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.agents,
    queryFn: () => api<{ agents: SourcingAgent[] }>("/api/sourcing/agents"),
    enabled,
  });

/** Teams for the Team performance picker (sourcing.manage, no users.manage needed). */
export const useSourcingTeams = (enabled = true) =>
  useQuery({
    queryKey: ["sourcing", "teams"] as const,
    queryFn: () => api<{ teams: { id: string; name: string }[] }>("/api/sourcing/teams"),
    enabled,
  });

export type CampaignMode = "one_time" | "assisted" | "automatic";
export type CampaignSegment = {
  id: string;
  planId: string;
  pairKey: string;
  industry: string;
  location: string;
  pincode: string | null;
  enabled: boolean;
  held: boolean;
  holdReason: string | null;
  lastSearchedAt: string | null;
};
export type CampaignPlan = {
  id: string;
  name: string;
  businessLineId: string;
  teamId: string | null;
  mode: CampaignMode;
  status: string;
  savedSearchId: string | null;
  provider: string;
  maxListingsPerBatch: number;
  maxPaidBatchesPerDay: number;
  dailyBudgetMicroUsd: number | null;
  monthlyBudgetMicroUsd: number | null;
  revision: number;
  approvedById: string | null;
  approvedAt: string | null;
  pausedAt: string | null;
  stoppedAt: string | null;
  segments: CampaignSegment[];
};
export type CampaignPreview = {
  allowed: boolean;
  researchOnly: boolean;
  automationSwitchOn: boolean;
  blockers: { code: string; message: string }[];
  maxListingsPerBatch: number;
  maxPaidBatchesPerDay: number;
  estimate: {
    usableYield: number | null;
    rawEstimate: number | null;
    sampleSize: number;
    hold: boolean;
    reason: string;
  };
  maxAuthorizedChargeMicroUsd: number;
  budgetLeftMicroUsd: { daily: number | null; monthly: number | null };
  forecast: {
    demand: number;
    compatibleAvailable: number;
    shortage: number;
    pendingReview: number;
    usableInStock: number;
    unfilledSlotsByDay: number[];
    workingDays: string[];
    capacityPerDay: number;
    rotation: { segmentId: string; pairKey: string }[];
    held: { segmentId: string; pairKey: string; reason: string }[];
  };
  scope: {
    pairs: string[];
    websiteRule: string;
    phoneRule: string;
    personRequirement: string | null;
  };
  destination: { businessLineId: string; teamId: string | null };
  asOf: string;
};
export type CampaignPlanInput = {
  id?: string;
  name: string;
  businessLineId: string;
  teamId?: string | null;
  mode: CampaignMode;
  maxListingsPerBatch: number;
  maxPaidBatchesPerDay: number;
  dailyBudgetMicroUsd?: number | null;
  monthlyBudgetMicroUsd?: number | null;
  segments: { industry: string; location: string; pincode?: string }[];
  schedule: {
    reserveDays?: number;
    dailySlots?: number;
    rateMicroUsd?: number;
    lineMonthlyBudgetMicroUsd?: number;
  };
};
export const useCampaignPlans = () =>
  useQuery({
    queryKey: ["sourcing", "campaign-plans"] as const,
    queryFn: () => api<CampaignPlan[]>("/api/unified/campaigns"),
  });
export const campaignPlanApi = {
  preview: (body: CampaignPlanInput) =>
    api<CampaignPreview>("/api/unified/campaigns/preview", { method: "POST", body }),
  save: (body: CampaignPlanInput) =>
    api<CampaignPlan>("/api/unified/campaigns", { method: "POST", body }),
  activate: (id: string, revision: number) =>
    api<CampaignPlan>(`/api/unified/campaigns/${id}/activate`, {
      method: "POST",
      body: { revision },
    }),
  pause: (id: string) => api(`/api/unified/campaigns/${id}/pause`, { method: "POST" }),
  resume: (id: string) => api(`/api/unified/campaigns/${id}/resume`, { method: "POST" }),
  stop: (id: string) => api(`/api/unified/campaigns/${id}/stop`, { method: "POST" }),
  archive: (id: string) => api(`/api/unified/campaigns/${id}/archive`, { method: "POST" }),
  cutover: (lineId: string, acknowledge: boolean) =>
    api<{
      lineId: string;
      legacyPaused: string[];
      plans: { id: string; name: string; status: string; mode: string }[];
      autoEnabled: boolean;
    }>("/api/unified/campaigns/cutover", { method: "POST", body: { lineId, acknowledge } }),
};

export const usePerformance = (q: string, enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.performance(q),
    queryFn: () => api<Performance>(withQuery("/api/team-performance", q)),
    placeholderData: (prev) => prev,
    enabled,
    refetchInterval: 60_000,
  });

/** The agent's Manual call still waiting for its outcome, so a reload never loses it. */
export const useManualAttempt = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.attempt,
    queryFn: () => api<{ attempt: ManualAttempt | null }>("/api/sourcing/manual-attempt"),
    enabled,
  });

export const useRun = (id: string) =>
  useQuery({
    queryKey: sourcingKeys.run(id),
    queryFn: () => api<RunDetail>(`/api/sourcing/runs/${id}`),
    enabled: Boolean(id),
    // A run still going refreshes until Apify finishes.
    refetchInterval: (q) =>
      q.state.data?.run && ["starting", "running", "importing"].includes(q.state.data.run.status)
        ? 10_000
        : false,
  });

export const useLineMembers = (lineId: string | null) =>
  useQuery({
    queryKey: ["sourcing", "line-members", lineId ?? ""],
    queryFn: () => api<{ members: LineMember[] }>(`/api/sourcing/lines/${lineId ?? ""}/members`),
    enabled: Boolean(lineId),
  });

export const useHandOverPreview = (userId: string | null, to: string | null) =>
  useQuery({
    queryKey: ["sourcing", "hand-over", userId ?? "", to ?? ""],
    queryFn: () =>
      api<HandOverPreview>(
        withQuery(
          `/api/sourcing/hand-over-preview/${userId ?? ""}`,
          to ? `to=${encodeURIComponent(to)}` : "",
        ),
      ),
    enabled: Boolean(userId),
  });

export const useProspectQueue = (enabled = true) =>
  useQuery({
    queryKey: sourcingKeys.queue,
    queryFn: () =>
      api<{ prospects: QueueProspect[]; mode: CallMode }>("/api/dialer/prospect-queue"),
    enabled,
  });

export type CompanyRunDetail = {
  quality: {
    reviewMinutes: number;
    confirmed: number;
    qualifiedYield: number | null;
    totalInr: number;
    provisional: boolean;
    perConfirmed: number | null;
    perCorrectBusiness: number | null;
    connections: number;
    assigned: number;
    correctBusiness: number;
    decisionMaker: number;
    wrongNumber: number;
    interested: number;
    appointments: number;
    conversions: number;
    association: number;
    phoneTypes: Record<string, number>;
    network: Record<string, number>;
    attribution: {
      stage: string;
      source: string;
      territory: string;
      physical: number;
      diagnostics: number;
      reasons: Record<string, number>;
      chargedMicro: number | null;
      heldMicro: number;
    }[];
  };
  batch: {
    unified?: boolean;
    manualEnabled?: boolean;
    id: string;
    state: string;
    searchId: string;
    rootRunId: string | null;
    line: { id: string; name: string; websiteRule: string } | null;
    teamId: string | null;
    effectiveLimit: number;
    requestedLimit: number;
    createdAt: string;
  };
  search: { id: string; name: string; businessLineId: string; website: string };
  request: CompanySearchDraft;
  runs: Run[];
  counts: CompanySearchCounts;
  rows: CompanyResultRow[];
  total: number;
  cursor: number;
  nextCursor: number | null;
};

export type CompanySearchStart = CompanySearchDraft & {
  quoteFingerprint: string;
  idempotencyKey: string;
};

export const companySearchApi = {
  preview: (body: CompanySearchDraft) =>
    api<CompanySearchPreview>("/api/sourcing/company-searches/preview", { method: "POST", body }),
  start: (body: CompanySearchStart) =>
    api<{ searchId: string; batchId: string; rootRunId: string; runs: Run[] }>(
      "/api/sourcing/company-searches",
      { method: "POST", body },
    ),
  run: (id: string, cursor = 0, limit = 100) =>
    api<CompanyRunDetail>(
      `/api/sourcing/runs/${id}/companies?cursor=${String(cursor)}&limit=${String(limit)}`,
    ),
  release: (
    id: string,
    items: { resultId: string; phoneId?: string | null; revision: number }[],
    assignment?: { key: string; teamId?: string; agentId?: string; workDay?: string },
  ) =>
    api<{
      released: number;
      outcomes: {
        resultId: string;
        status: string;
        reason: string | null;
        prospectId: string | null;
        assigned?: boolean;
      }[];
    }>(`/api/sourcing/runs/${id}/release-companies`, {
      method: "POST",
      body: { items, assignment },
    }),
  reviewTime: (id: string, minutes: number) =>
    api<{ ok: boolean }>(`/api/sourcing/runs/${id}/review-time`, {
      method: "POST",
      body: { minutes },
    }),
  directory: (body: unknown) =>
    api<{
      columns: string[];
      sourceIds: string[];
      excluded: number;
      duplicates: number;
      permission: string;
      retention: number;
      quoteFingerprint: string;
      rootRunId?: string;
      subscriptionInr: number;
    }>("/api/sourcing/company-directory", { method: "POST", body }),
  network: (id: string, body: { phoneId: string; revision: number; quoteFingerprint?: string }) =>
    api<{
      quoteFingerprint: string;
      provider: string;
      maximumMicroUsd: number;
      maximumInr: number;
      status?: string;
    }>(`/api/sourcing/runs/${id}/network`, { method: "POST", body }),
  enrichmentPreview: (id: string, resultIds: string[]) =>
    api<{
      companies: number;
      domains: string[];
      skipped: number;
      maxResults: number;
      estimateMicroUsd: number;
      maximumMicroUsd: number;
      availableMicroUsd: number;
      blockers: string[];
      quoteFingerprint: string;
      quoteExpiresAt: string;
    }>(`/api/sourcing/runs/${id}/enrichment/preview`, { method: "POST", body: { resultIds } }),
  startEnrichment: (
    id: string,
    body: { quoteFingerprint: string; idempotencyKey: string; resultIds: string[] },
  ) =>
    api<{ run: Run; batchId: string }>(`/api/sourcing/runs/${id}/enrichment`, {
      method: "POST",
      body,
    }),
  correctEvidence: (
    id: string,
    companyId: string,
    body: {
      target: "website" | "phone";
      targetId?: string;
      evidence: string;
      effective: string;
      revision: number;
    },
  ) =>
    api<{ company: { id: string; revision: number; state: string } }>(
      `/api/sourcing/runs/${id}/companies/${companyId}/evidence`,
      { method: "POST", body },
    ),
};

export const useCompanyRun = (id: string) =>
  useQuery({
    queryKey: ["sourcing", "company-run", id],
    queryFn: () => companySearchApi.run(id, 0, COMPANY_LIMIT_MAX),
    enabled: Boolean(id),
    refetchInterval: (q) =>
      q.state.data && ["running", "checking"].includes(q.state.data.batch.state) ? 4000 : false,
  });

export function useAssignmentCapacity(ownerId: string | undefined, workDay: string) {
  return useQuery({
    queryKey: ["sourcing", "assignment-capacity", ownerId, workDay],
    queryFn: () =>
      api<{
        day: string;
        limit: number;
        untouched: number;
        holdingLimit: number | null;
        open: number;
        room: number;
        used: number;
        hasOverride: boolean;
      }>(
        `/api/sourcing/agents/${ownerId}/assignment-capacity${workDay ? "?day=" + encodeURIComponent(workDay) : ""}`,
      ),
    enabled: !!ownerId && workDay !== "custom",
  });
}

export const sourcingApi = {
  retryPlanRun: (id: string) =>
    api<DailyPlanRun>(`/api/sourcing/daily-plan/runs/${id}/retry`, { method: "POST" }),
  createSearch: (body: SearchInput) =>
    api<{ search: SavedSearch }>("/api/sourcing/searches", { method: "POST", body }),
  updateSearch: (id: string, body: SearchInput) =>
    api<{ search: SavedSearch }>(`/api/sourcing/searches/${id}`, { method: "PUT", body }),
  archive: (id: string, commit = false) =>
    api<{ pending: number; protected: number; removable: number }>(
      `/api/sourcing/searches/${id}/archive`,
      { method: commit ? "POST" : "GET" },
    ),
  stopRefill: (id: string) =>
    api("/api/sourcing/searches/" + id + "/control", { method: "POST", body: { action: "pause" } }),
  deleteSearch: (id: string) => api(`/api/sourcing/searches/${id}`, { method: "DELETE" }),
  run: (id: string) => api<{ run: Run }>(`/api/sourcing/searches/${id}/run`, { method: "POST" }),
  assign: (ids: string[], ownerId: string | null, workDay?: string) =>
    api<{
      updated: number;
      skipped: number;
      skippedBy?: Partial<Record<MoveSkipReason, number>>;
    }>("/api/sourcing/prospects/assign", {
      method: "POST",
      body: { ids, ownerId, workDay },
    }),
  changeLine: (body: ChangeLineBody) =>
    api<ChangeLineResult>("/api/sourcing/prospects/change-line", { method: "POST", body }),
  refer: (id: string, body: { toLineId: string; note?: string }) =>
    api<{ prospectId: string; created: boolean }>(`/api/sourcing/prospects/${id}/refer`, {
      method: "POST",
      body,
    }),
  getMore: () => api<{ assigned: number }>("/api/sourcing/get-more", { method: "POST" }),
  convert: (id: string) =>
    api<{
      contactId: string;
      leadId: string;
      linkedToOpenLead: boolean;
      /** False when the lead linked is someone else's, outside the user's lead access */
      canOpenLead: boolean;
      leadOwner: { name: string } | null;
    }>(`/api/sourcing/prospects/${id}/convert`, {
      method: "POST",
    }),
  /** Tapping Call in Manual mode records the attempt before the phone's dialer opens. */
  manualStart: (id: string) =>
    api<{ attempt: ManualAttempt }>(`/api/sourcing/prospects/${id}/manual-start`, {
      method: "POST",
    }),
  manualCall: (id: string, body: CallOutcomeBody) =>
    api<{ callId: string }>(`/api/sourcing/prospects/${id}/manual-call`, {
      method: "POST",
      body,
    }),
  /** "Didn't call": removes an attempt the agent did not make */
  cancelAttempt: (attemptId: string) =>
    api(`/api/sourcing/manual-attempt/${attemptId}`, { method: "DELETE" }),
  reviewRun: (
    runId: string,
    body: { action: "release" } | { action: "discard" } | { action: "assign"; ownerId: string },
  ) =>
    api<{
      prospects: number;
      /** Assign only: how many went to the person and how many to the pool (§3.18) */
      assigned?: number;
      pooled?: number;
      owner?: { name: string; limit: number };
    }>(`/api/sourcing/runs/${runId}/review`, { method: "POST", body }),
  rebalance: (userId: string) =>
    api<{ moved: number; inCall: number }>("/api/sourcing/rebalance", {
      method: "POST",
      body: { userId },
    }),
  call: (
    id: string,
    callTypeId: string,
    recordingPreference: "default" | "record" | "skip" = "default",
  ) =>
    api(`/api/sourcing/prospects/${id}/call`, {
      method: "POST",
      body: { callTypeId, recordingPreference },
    }),
  setSettings: (body: SourcingSettings) =>
    api<{ sourcing: SourcingSettings }>("/api/settings/sourcing", { method: "PUT", body }),
  updateAgent: (id: string, body: Partial<Pick<SourcingAgent, "onDuty" | "callMode">>) =>
    api(`/api/sourcing/agents/${id}`, { method: "PATCH", body }),
  updateProfile: ({ id, ...body }: ProfileInput & { id: string }) =>
    api<{ profile: EffectiveProfile }>(`/api/sourcing/employees/${id}/profile`, {
      method: "PUT",
      body,
    }),
  requestChange: (message: string) =>
    api<{ requested: number }>("/api/sourcing/my-profile/change-request", {
      method: "POST",
      body: { message },
    }),
  updateCatalogue: ({ id, ...body }: { id: string; industries: Industry[]; products: string[] }) =>
    api<{ line: BusinessLine }>(`/api/business-lines/${id}/catalogue`, { method: "PUT", body }),
  createLine: (body: LineBody) =>
    api<{ line: BusinessLine }>("/api/business-lines", { method: "POST", body }),
  updateLine: (id: string, body: LineBody) =>
    api<{ line: BusinessLine }>(`/api/business-lines/${id}`, { method: "PUT", body }),
};
