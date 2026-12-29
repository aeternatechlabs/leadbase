"use client";

import type {
  RecordingRule,
  TeamCallBlock,
  TeamCallOutcome,
  TeamCallStatus,
} from "@leadbase/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Ref } from "./crm-api";
import type { CallOutcomeBody as OutcomeBody } from "./sourcing-api";

// Types and calls for the Phase 5 API: the team dialer, Calls and recordings, and call settings
// (MASTER-PLAN §10, §11.4, §12, §13).

export type CallType = {
  id: string;
  name: string;
  key: string | null;
  purpose: "service" | "promotional";
  recordingRule: RecordingRule;
  defaultOn: boolean;
  sortOrder: number;
};

export type LiveCall = {
  id: string;
  providerCallId: string;
  direction: "outbound" | "inbound";
  status: TeamCallStatus;
  callType: string | null;
  e164: string;
  contact: Ref | null;
  /** lostReasons: the lead's line reasons, asked for with Not interested (5 Dec 2026) */
  lead: { id: string; stage: string; lostReasons: string[] } | null;
  /** An inbound call: every line the caller is a prospect in (5 Dec 2026) */
  prospectLines?: { prospectId: string; line: string; status: string; owner: string | null }[];
  startedAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number | null;
  recordingOn: boolean;
  recordingDecision: string | null;
  recordingControl: boolean;
  outcome: TeamCallOutcome | null;
  notes: string | null;
  failureReason: string | null;
  segments: { id: string; segmentNo: number; status: string; durationSec: number | null }[];
  needsOutcome: boolean;
  prospectCall?: boolean;
  vobiz140?: boolean;
  /** An open prospect: its outcome form has next steps and reasons (4 Dec 2026) */
  prospect?: {
    id: string;
    name: string;
    lostReasons: string[];
    businessLineId: string;
  } | null;
};

export type QueueLead = {
  id: string;
  stage: string;
  source: string;
  serviceInterest: string[];
  message: string | null;
  nextActionAt: string | null;
  e164: string | null;
  block: TeamCallBlock | null;
  reason: string | null;
  contact: {
    id: string;
    name: string;
    existingClient: boolean;
    doNotRecord: boolean;
    language: string;
  };
};

export type CallCheck = {
  block: TeamCallBlock | null;
  reason: string | null;
  series: "ordinary" | "140";
  callerId: string | null;
  e164: string | null;
  doNotRecord: boolean;
  /** Set when the lead was converted from a prospect: it is called as a prospect call */
  prospectId?: string;
};

export type CallLogRow = {
  id: string;
  channel: "ai" | "human";
  direction: "outbound" | "inbound";
  callType: string | null;
  status: string;
  outcome: string | null;
  summary: string | null;
  notes: string | null;
  language: string | null;
  e164: string;
  durationSec: number | null;
  startedAt: string | null;
  createdAt: string;
  agent: Ref | null;
  contact: Ref | null;
  lead: { id: string; stage: string } | null;
  campaign: Ref | null;
  recordingDecision: string | null;
  reviewedAt: string | null;
  /** "Manual, not recorded" (§11.5 step 11) */
  manual: boolean;
  segments: {
    id: string;
    segmentNo: number;
    durationSec: number | null;
    keep: boolean;
    deleteAfter: string | null;
  }[];
  pendingRecording: boolean;
  transcript: { role: string; text: string }[] | null;
};

export type RecordingSettings = {
  recordAll: boolean;
  notice: { en: string; hi: string; kn: string };
  retentionDays: number;
};

export type DialerSettings = {
  provider?: "vobiz" | "plivo";
  vobizCallerId?: string | null;
  plivoCallerId?: string | null;
  plivoMode?: "test" | "service";
  maxAttempts: number;
  hoursBetweenAttempts: number;
  emailFollowUpAfterUnanswered: number;
  wrapUpSeconds: number;
  inboundRing: "simultaneous" | "in_order";
  ringSeconds: number;
};

export const callsKeys = {
  queue: ["dialer", "queue"] as const,
  current: ["dialer", "current"] as const,
  call: (id: string) => ["dialer", "call", id] as const,
  check: (contactId: string, callTypeId = "") =>
    ["dialer", "check", contactId, callTypeId] as const,
  log: (query: string) => ["call-log", query] as const,
  types: ["call-types"] as const,
  recording: ["settings", "recording"] as const,
  dialer: ["settings", "dialer"] as const,
  numbers: ["settings", "numbers"] as const,
};

export const useCallTypes = () =>
  useQuery({
    queryKey: callsKeys.types,
    queryFn: () => api<{ callTypes: CallType[] }>("/api/call-types"),
    staleTime: 60_000,
  });

export const useQueue = (enabled = true) =>
  useQuery({
    queryKey: callsKeys.queue,
    queryFn: () => api<{ leads: QueueLead[] }>("/api/dialer/queue"),
    enabled,
  });

export const useCallCheck = (contactId: string | null, callTypeId = "", leadId?: string) =>
  useQuery({
    queryKey: [...callsKeys.check(contactId ?? "", callTypeId), leadId],
    queryFn: () =>
      api<CallCheck>(
        `/api/dialer/check?contactId=${encodeURIComponent(contactId ?? "")}${callTypeId ? `&callTypeId=${encodeURIComponent(callTypeId)}` : ""}${leadId ? `&leadId=${encodeURIComponent(leadId)}` : ""}`,
      ),
    enabled: Boolean(contactId),
    refetchInterval: 30_000,
  });

/** The agent's live call. Polls every 2 s while it rings or is connected. */
export const useCurrentCall = (enabled = true) =>
  useQuery({
    queryKey: callsKeys.current,
    queryFn: () => api<{ call: LiveCall | null }>("/api/dialer/current"),
    enabled,
    refetchInterval: (q) => {
      const c = q.state.data?.call;
      return c && !c.endedAt ? 2_000 : false;
    },
  });

export const useCallLog = (query: string) =>
  useQuery({
    queryKey: callsKeys.log(query),
    queryFn: () =>
      api<{ calls: CallLogRow[]; total: number; page: number; pageSize: number }>(
        `/api/call-log${query ? `?${query}` : ""}`,
      ),
  });

export const useRecordingSettings = () =>
  useQuery({
    queryKey: callsKeys.recording,
    queryFn: () => api<{ recording: RecordingSettings }>("/api/settings/recording"),
  });

export const useDialerSettings = (enabled = true) =>
  useQuery({
    queryKey: callsKeys.dialer,
    enabled,
    queryFn: () =>
      api<{
        dialer: DialerSettings;
        vobiz: boolean;
        inboundConfigured: boolean;
        callerId: string | null;
        has140: boolean;
        provider: "vobiz" | "plivo";
        plivo: {
          configured: boolean;
          mode: "test" | "service";
          callerId: string | null;
          has140: boolean;
          missingKeys: string[];
          automaticCallingReady: boolean;
        };
      }>("/api/settings/dialer"),
  });

/** Settings → Calls → Numbers (OUTREACH-BLUEPRINT §2.1). */
export type NumbersSettings = {
  vobiz140: string | null;
  plivo140: string | null;
  sarvam140: string | null;
  sarvam140ConnectionId: string | null;
  caps: { vobiz: number; plivo: number; sarvam: number };
};

export const useNumbersSettings = () =>
  useQuery({
    queryKey: callsKeys.numbers,
    queryFn: () =>
      api<{
        numbers: NumbersSettings;
        ordinary: {
          vobiz: string | null;
          plivo: string | null;
          sarvam: string | null;
          sarvamConnectionId: string | null;
        };
      }>("/api/settings/numbers"),
  });

export const callsApi = {
  setNumbers: (body: NumbersSettings) =>
    api<{ numbers: NumbersSettings }>("/api/settings/numbers", { method: "PUT", body }),
  place: (body: {
    contactId: string;
    leadId?: string;
    callTypeId: string;
    recordingPreference?: "default" | "record" | "skip";
  }) => api<{ call: LiveCall }>("/api/dialer/calls", { method: "POST", body }),
  setRecording: (id: string, on: boolean) =>
    api<{ call: LiveCall }>(`/api/dialer/calls/${id}/recording`, { method: "POST", body: { on } }),
  hangup: (id: string) =>
    api<{ call: LiveCall }>(`/api/dialer/calls/${id}/hangup`, { method: "POST" }),
  saveNotes: (id: string, notes: string) =>
    api<{ call: LiveCall }>(`/api/dialer/calls/${id}/notes`, { method: "PATCH", body: { notes } }),
  setOutcome: (id: string, body: OutcomeBody) =>
    api<{ call: LiveCall }>(`/api/dialer/calls/${id}/outcome`, { method: "POST", body }),
  link: (segmentId: string, kind: "play" | "download") =>
    api<{ url: string; expiresInSec: number; mime: string }>(`/api/recordings/${segmentId}/link`, {
      method: "POST",
      body: { kind },
    }),
  setKeep: (segmentId: string, keep: boolean) =>
    api(`/api/recordings/${segmentId}/keep`, { method: "POST", body: { keep } }),
  deleteRecording: (segmentId: string) => api(`/api/recordings/${segmentId}`, { method: "DELETE" }),
  markReviewed: (callId: string) => api(`/api/call-log/${callId}/review`, { method: "POST" }),
  createType: (body: {
    name: string;
    purpose: "service" | "promotional";
    recordingRule: RecordingRule;
    defaultOn: boolean;
  }) => api<{ callType: CallType }>("/api/call-types", { method: "POST", body }),
  updateType: (
    id: string,
    body: {
      name: string;
      purpose: "service" | "promotional";
      recordingRule: RecordingRule;
      defaultOn: boolean;
    },
  ) => api<{ callType: CallType }>(`/api/call-types/${id}`, { method: "PATCH", body }),
  deleteType: (id: string) => api(`/api/call-types/${id}`, { method: "DELETE" }),
  setRecordingSettings: (body: RecordingSettings) =>
    api<{ recording: RecordingSettings; clips: Record<string, boolean> }>(
      "/api/settings/recording",
      {
        method: "PUT",
        body,
      },
    ),
  setDialerSettings: (body: DialerSettings) =>
    api<{ dialer: DialerSettings }>("/api/settings/dialer", { method: "PUT", body }),
  configureInbound: () =>
    api<{
      provider: "vobiz" | "plivo";
      appId: string;
      previousAppId?: string | null;
      callerId?: string;
    }>("/api/settings/dialer/inbound", { method: "POST" }),
  setMobile: (userId: string, mobileE164: string | null) =>
    api(`/api/users/${userId}`, { method: "PATCH", body: { mobileE164 } }),
};
