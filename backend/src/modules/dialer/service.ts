import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  MANUAL_CALL_LABEL,
  MANUAL_SAVE_WINDOW_MS,
  calledTodayReason,
  isDndHangup,
  isUnansweredOutcome,
  liveTeamCallStatuses,
  outsideHoursReason,
  unansweredCallStatuses,
  type CallMode,
  teamCallBlockLabels,
  teamCallOutcomeLabels,
  type RecordingRule,
  type TeamCallBlock,
  type TeamCallOutcome,
  type TeamCallStatus,
} from "@leadbase/shared";
import type { ObjectStore } from "../../integrations/r2.js";
import type { VobizClient } from "../../integrations/vobiz.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { toE164 } from "../../lib/phone.js";
import { inScope, requireScope } from "../access/scope.js";
import { ensureOwnerTask } from "../activity/service.js";
import { isWithinOutboundHours } from "../ai-calls/rules.js";
import { pickAssignee } from "../assignment/service.js";
import type { AuthContext } from "../auth/types.js";
import type { ConsentService } from "../consent/service.js";
import { leadLink } from "../leads/service.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import { istDay } from "../whatsapp/rules.js";
import type { NoticeService } from "./notice.js";
import {
  applyProspectOutcome,
  closeSamePhone,
  followUpTask,
  type CallOutcomeInput,
} from "../sourcing/outcomes.js";
import {
  effectiveCallMode,
  isWithinProspectHours,
  manualAllowed,
  manualCallBlock,
  manualCallStatus,
  prospectCallBlock,
} from "../sourcing/rules.js";
import {
  callBlock,
  dialStatus,
  hasCallBasis,
  noticeLanguage,
  numberSeries,
  recordingPlan,
  teamAttemptAllowed,
  xmlEscape,
  type RecordingPlan,
} from "./rules.js";

// The team dialer (MASTER-PLAN §11.4). Outbound: the agent clicks Call, the API checks every
// rule, Vobiz rings the agent's mobile (A-leg) and, when they answer, our answer XML dials the
// customer (B-leg) with the company caller ID, playing the recording notice to the customer
// first when recording is on. Each Record/Stop is one segment through the Vobiz Record API.
// Inbound: our answer XML plays the notice and rings the on-duty agents. Signed callbacks are
// stored and processed in a job (§4.1); segments are downloaded to R2.

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export const VOBIZ_PROVIDER = "vobiz";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Unanswered calls to a website Phone-call lead before its owner emails instead (§11.1 step 7). */
const PHONE_FALLBACK_ATTEMPTS = 2;
export const PHONE_FALLBACK_TASK =
  "Send the customer one email from the team mailbox: 2 calls to this website enquiry went unanswered";
const DOWNLOAD_MAX_ATTEMPTS = 6;
/** A connected team call ends after 1 hour (§11.4); the panel shows the timer. */
const CALL_TIME_LIMIT_SEC = 60 * 60;
/** A call that never reports its hangup is closed after this, so the agent is not stuck. */
const STALE_CALL_MS = 2 * 60 * 60 * 1000;

/** The outcome an agent saves for a call (§11.4 step 7, owner decision 4 Dec 2026). */
export type OutcomeInput = CallOutcomeInput;

/** The params of one Vobiz callback, already signature-checked. */
export type VobizParams = Record<string, string>;

export type WebhookPaths = {
  answer: string;
  hangup: string;
  status: string;
  recording: string;
  notice: string;
};

/** Outcomes that end a lead (owner decision, 5 Dec 2026). */
const closingOutcomes = new Set<TeamCallOutcome>([
  "not_interested",
  "wrong_number",
  "do_not_contact",
]);

const startsOn = (reason: string | null) =>
  reason === "record_all" || reason === "always" || reason === "agent_on";

export function createDialerService(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    consent: ConsentService;
    notifications: NotificationService;
    notice: NoticeService;
    vobiz: VobizClient | null;
    store: ObjectStore;
    logger: Logger;
    /** Public URLs Vobiz calls back, built from WEBHOOK_BASE_URL. Null when it is not set. */
    urls: WebhookPaths | null;
  },
) {
  const { settings, consent, notifications, notice, logger } = deps;

  function requireVobiz(): { vobiz: VobizClient; urls: WebhookPaths } {
    if (!deps.vobiz || !deps.urls)
      throw new AppError("service_unavailable", teamCallBlockLabels.vobiz_not_configured);
    return { vobiz: deps.vobiz, urls: deps.urls };
  }

  /** Stage keys that end a lead in any line: Won, Lost, Enrolled, Do not contact (§10). */
  async function closedStages(db: Db): Promise<string[]> {
    const lines = await db.businessLine.findMany({ select: { stages: true } });
    const keys = lines.flatMap((l) =>
      (l.stages as { key: string; kind: string }[])
        .filter((s) => s.kind !== "open")
        .map((s) => s.key),
    );
    return [...new Set(["won", "lost", "do_not_contact", ...keys])];
  }

  async function contactFor(auth: AuthContext, contactId: string) {
    const closed = await closedStages(prisma);
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, mergedIntoId: null },
      include: {
        owner: { select: { teamId: true } },
        phones: { orderBy: [{ primary: "desc" }, { createdAt: "asc" }] },
        leads: {
          where: { stage: { notIn: closed } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, stage: true, source: true },
        },
      },
    });
    if (!contact) throw notFound("Contact");
    // "The agent has permission for this record" (§11.4 step 2): the contact is in their scope.
    const scope = requireScope(auth, "contacts.read");
    if (!inScope(auth, scope, contact)) throw notFound("Contact");
    return contact;
  }

  type LoadedContact = Awaited<ReturnType<typeof contactFor>>;

  /** The prospect a contact was converted from, if any. */
  async function convertedProspect(contactId: string): Promise<string | null> {
    const p = await prisma.prospect.findFirst({
      where: { convertedContactId: contactId },
      select: { id: true },
    });
    return p?.id ?? null;
  }

  /** A prospect the agent may call: only their own. */
  async function prospectFor(auth: AuthContext, prospectId: string, viaLead = false) {
    const p = await prisma.prospect.findUnique({ where: { id: prospectId } });
    if (!p) throw notFound("Prospect");
    // Only the agent who owns a prospect calls it; managers reassign instead (2 Dec 2026). A
    // converted lead is checked through the lead instead, so its current owner can call it.
    if (!viaLead) {
      const owner =
        p.status === "converted" && p.convertedLeadId
          ? (
              await prisma.lead.findUnique({
                where: { id: p.convertedLeadId },
                select: { ownerId: true },
              })
            )?.ownerId
          : p.ownerId;
      if (owner !== auth.user.id) throw notFound("Prospect");
    }
    if (p.status === "closed")
      throw new AppError("conflict", "This prospect is closed and cannot be called.");
    return p;
  }

  /**
   * When outbound calls to this number went unanswered in the last week, for the attempt limit
   * (§3.1). Manual entries with No answer or Busy count too (§11.5 step 11).
   */
  async function unansweredAt(e164: string, now: Date): Promise<Date[]> {
    const rows = await prisma.call.findMany({
      where: {
        channel: "human",
        direction: "outbound",
        e164,
        status: { in: [...unansweredCallStatuses] },
        createdAt: { gt: new Date(now.getTime() - 7 * DAY_MS) },
      },
      select: { createdAt: true },
    });
    return rows.map((r) => r.createdAt);
  }

  /**
   * A connected call to this number today (IST) from a prospect in another business line (owner
   * decision, 5 Dec 2026, §3.1): at most one connected call per phone per day across lines.
   * Connected means answered; a Manual save is answered unless it was No answer, Busy or Declined.
   * Calls in the same line are allowed. Null when there is none.
   */
  async function calledToday(e164: string | null, lineId: string | null, now: Date) {
    if (!e164 || !lineId) return null;
    const c = await prisma.call.findFirst({
      where: {
        channel: "human",
        direction: "outbound",
        e164,
        answeredAt: { gte: new Date(`${istDay(now)}T00:00:00+05:30`) },
        prospect: { businessLineId: { not: lineId } },
      },
      orderBy: { answeredAt: "desc" },
      select: {
        agentId: true,
        prospect: { select: { businessLine: { select: { name: true } } } },
      },
    });
    if (!c) return null;
    const agent = c.agentId
      ? await prisma.user.findUnique({ where: { id: c.agentId }, select: { name: true } })
      : null;
    return calledTodayReason(
      c.prospect?.businessLine.name ?? "another line",
      agent?.name ?? "a colleague",
    );
  }

  /** The text shown for a block; "called_today" names the line and the person (5 Dec 2026). */
  async function reasonOf(
    block: TeamCallBlock | null,
    p: { e164: string | null; businessLineId: string },
    now: Date,
  ): Promise<string | null> {
    if (!block) return null;
    if (block === "called_today")
      return (await calledToday(p.e164, p.businessLineId, now)) ?? teamCallBlockLabels.called_today;
    return blockText(block);
  }

  /** The text for a block; the hours blocks quote the hours saved in Settings → Hours. */
  async function blockText(block: TeamCallBlock): Promise<string> {
    if (block === "outside_hours" || block === "outside_prospect_hours")
      return outsideHoursReason(block, (await settings.hours()).outbound);
    return teamCallBlockLabels[block];
  }

  /** Throws the block with its reason, so the CRM shows exactly why. */
  async function refuse(
    block: TeamCallBlock | null,
    p: { e164: string | null; businessLineId: string },
    now: Date,
  ) {
    if (block) throw new AppError("conflict", (await reasonOf(block, p, now)) ?? "", { block });
  }

  /** The checks for a prospect call (§3.1 "Prospect calls"), now. */
  async function prospectFacts(
    e164: string | null,
    agentMobile: string | null,
    now: Date,
    lineId: string | null = null,
  ): Promise<TeamCallBlock | null> {
    const [compliance, hours, dialer, sourcing, unanswered, suppressed, today] = await Promise.all([
      settings.compliance(),
      settings.hours(),
      settings.dialer(),
      settings.sourcing(),
      e164 ? unansweredAt(e164, now) : Promise.resolve([]),
      e164 ? consent.isSuppressed(prisma, { e164 }, "call") : Promise.resolve(false),
      calledToday(e164, lineId, now),
    ]);
    const isTest = e164 ? compliance.testNumbers.includes(e164) : false;
    const base = prospectCallBlock({
      e164,
      suppressed,
      isTestNumber: isTest,
      prospectCallsOn: compliance.prospectCalls,
      callerId140: sourcing.callerId140,
      withinHours: isWithinProspectHours(hours, now),
      attemptAllowed: teamAttemptAllowed(unanswered, now, dialer),
      agentHasMobile: Boolean(agentMobile),
      vobizConfigured: Boolean(deps.vobiz && deps.urls),
    });
    // Listed test numbers are exempt from the one-call-a-day rule (5 Dec 2026).
    return base ?? (today && !isTest ? "called_today" : null);
  }

  /** Every fact §11.4 step 2 checks, for one contact and number, now. */
  async function facts(
    contact: LoadedContact,
    e164: string | null,
    agentMobile: string | null,
    now: Date,
  ) {
    const [compliance, hours, dialer, consents, lastInbound, unanswered, suppressed] =
      await Promise.all([
        settings.compliance(),
        settings.hours(),
        settings.dialer(),
        prisma.consent.findMany({
          where: { contactId: contact.id, channel: "call" },
          select: {
            id: true,
            channel: true,
            purpose: true,
            basis: true,
            expiresAt: true,
            withdrawnAt: true,
          },
        }),
        e164
          ? prisma.call.findFirst({
              where: { channel: "human", direction: "inbound", e164 },
              orderBy: { createdAt: "desc" },
              select: { createdAt: true },
            })
          : Promise.resolve(null),
        e164
          ? prisma.call.findMany({
              where: {
                channel: "human",
                direction: "outbound",
                e164,
                status: { in: [...unansweredCallStatuses] },
                createdAt: { gt: new Date(now.getTime() - 7 * DAY_MS) },
              },
              select: { createdAt: true },
            })
          : Promise.resolve([]),
        e164 ? consent.isSuppressed(prisma, { e164 }, "call") : Promise.resolve(false),
      ]);
    const hasBasis = hasCallBasis(
      {
        existingClient: contact.existingClient,
        consents,
        lastInboundCallAt: lastInbound?.createdAt ?? null,
        enquiryDays: compliance.enquiryDays,
      },
      now,
    );
    const scraped = contact.source === "apify" || contact.leads.some((l) => l.source === "apify");
    // A lead converted from a prospect stops being cold once a consent basis is recorded (§11.5
    // step 6); other scraped contacts stay cold whatever is recorded (§3.1).
    const converted =
      scraped && hasBasis
        ? (await prisma.prospect.count({ where: { convertedContactId: contact.id } })) > 0
        : false;
    const coldLead = scraped && !converted;
    const block = callBlock({
      e164,
      suppressed,
      coldLead,
      hasBasis,
      isTestNumber: e164 ? compliance.testNumbers.includes(e164) : false,
      realCustomersEnabled: compliance.teamCallsToCustomers,
      withinOutboundHours: isWithinOutboundHours(hours, now),
      attemptAllowed: teamAttemptAllowed(
        unanswered.map((u) => u.createdAt),
        now,
        dialer,
      ),
      agentHasMobile: Boolean(agentMobile),
      vobizConfigured: Boolean(deps.vobiz && deps.urls),
    });
    return { block, series: numberSeries({ coldLead }).series, coldLead };
  }

  async function planFor(
    db: Db,
    contact: { doNotRecord: boolean } | null,
    type: { recordingRule: string; defaultOn: boolean },
  ): Promise<RecordingPlan> {
    const rec = await settings.recording(db);
    return recordingPlan({
      doNotRecord: contact?.doNotRecord ?? false,
      recordAll: rec.recordAll,
      rule: type.recordingRule as RecordingRule,
      defaultOn: type.defaultOn,
    });
  }

  /** A call this agent has finished talking on but not given an outcome (§11.4 step 7). */
  async function awaitingOutcome(agentId: string) {
    return prisma.call.findFirst({
      where: {
        channel: "human",
        agentId,
        outcome: null,
        answeredAt: { not: null },
        endedAt: { not: null },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
  }

  async function liveCallOf(agentId: string) {
    return prisma.call.findFirst({
      where: {
        channel: "human",
        agentId,
        endedAt: null,
        status: { in: [...liveTeamCallStatuses] },
        createdAt: { gt: new Date(Date.now() - STALE_CALL_MS) },
      },
      select: { id: true },
    });
  }

  async function startSegment(callId: string, legUuid: string) {
    const { vobiz, urls } = requireVobiz();
    const rec = await vobiz.startRecording(legUuid, urls.recording);
    await prisma.$transaction(async (tx) => {
      const count = await tx.callRecording.count({ where: { callId } });
      await tx.callRecording.create({
        data: {
          callId,
          segmentNo: count + 1,
          status: "recording",
          providerRecordingId: rec.recordingId,
          providerUrl: rec.url || null,
        },
      });
      await tx.call.update({ where: { id: callId }, data: { recordingOn: true } });
    });
  }

  /** The lead's stage moves on after a conversation, as a person would move it. */
  async function advanceLead(
    tx: Tx,
    leadId: string,
    step: "contacted" | "booked",
    by: string | null,
  ) {
    const lead = await tx.lead.findUnique({
      where: { id: leadId },
      select: { stage: true, businessLine: { select: { stages: true } } },
    });
    if (!lead) return;
    // Each line has its own stages: "Booked" is Discovery booked or Counselling booked (§10).
    const stages = ((lead.businessLine?.stages ?? []) as { key: string; kind: string }[]).filter(
      (s) => s.kind === "open",
    );
    const order = stages.map((s) => s.key);
    const to =
      step === "contacted" ? "contacted" : (order.find((k) => k.endsWith("_booked")) ?? null);
    if (!to || !order.includes(to)) return;
    const at = order.indexOf(lead.stage);
    if (at === -1 || at >= order.indexOf(to)) return;
    await tx.lead.update({ where: { id: leadId }, data: { stage: to } });
    await tx.leadStageHistory.create({
      data: { leadId, fromStage: lead.stage, toStage: to, changedById: by },
    });
  }

  /**
   * Ends a lead after a call (owner decision, 5 Dec 2026): Not interested and Wrong number move it
   * to its line's Lost stage with the reason; Do not contact to the line's "Do not contact" stage,
   * else Lost. A lead already won or lost is left as it is.
   */
  async function closeLead(
    tx: Tx,
    leadId: string,
    outcome: TeamCallOutcome,
    reason: string | undefined,
    by: string,
  ) {
    const lead = await tx.lead.findUnique({
      where: { id: leadId },
      select: { stage: true, businessLine: { select: { stages: true } } },
    });
    if (!lead) return;
    const stages = (lead.businessLine?.stages ?? []) as { key: string; kind: string }[];
    if (stages.find((s) => s.key === lead.stage)?.kind !== "open") return;
    const lost = stages.find((s) => s.key === "lost") ?? stages.find((s) => s.kind === "lost");
    const dnc = stages.find((s) => s.key === "do_not_contact");
    const to = outcome === "do_not_contact" ? (dnc ?? lost) : lost;
    if (!to) return;
    const lostReason =
      outcome === "not_interested"
        ? (reason ?? teamCallOutcomeLabels.not_interested)
        : teamCallOutcomeLabels[outcome];
    await tx.lead.update({
      where: { id: leadId },
      data: { stage: to.key, lostReason, nextActionAt: null },
    });
    await tx.leadStageHistory.create({
      data: { leadId, fromStage: lead.stage, toStage: to.key, changedById: by },
    });
  }

  /** Who gets a missed call's callback task: the owner, the next on-duty agent, else an admin. */
  async function callbackAssignee(tx: Tx, ownerId: string | null) {
    if (ownerId) return ownerId;
    const next = await pickAssignee(tx, { permission: "dialer.use", pool: "dialer" });
    if (next) return next;
    const admin = await tx.user.findFirst({
      where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    return admin?.id ?? null;
  }

  /** Finds or creates the caller as a contact with an inbound-call lead (§10 sources). */
  async function inboundContact(tx: Tx, e164: string) {
    const closed = await closedStages(tx);
    const phone = await tx.contactPhone.findFirst({
      where: { e164, contact: { mergedIntoId: null } },
      orderBy: [{ primary: "desc" }, { createdAt: "desc" }],
      include: {
        contact: {
          select: {
            id: true,
            ownerId: true,
            doNotRecord: true,
            language: true,
            leads: {
              where: { stage: { notIn: closed } },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { id: true, ownerId: true },
            },
          },
        },
      },
    });
    if (phone)
      return { ...phone.contact, leadId: phone.contact.leads[0]?.id ?? null, created: false };
    const ownerId = await pickAssignee(tx);
    const contact = await tx.contact.create({
      data: {
        name: `Caller ${e164}`,
        source: "inbound_call",
        ownerId,
        phones: { create: { e164, primary: true, label: "mobile" } },
        leads: {
          create: {
            source: "inbound_call",
            ownerId,
            serviceInterest: [],
            stageHistory: { create: { toStage: "new" } },
          },
        },
      },
      include: { leads: { select: { id: true, ownerId: true } } },
    });
    return {
      id: contact.id,
      ownerId,
      doNotRecord: false,
      language: contact.language,
      leadId: contact.leads[0]?.id ?? null,
      created: true,
    };
  }

  /**
   * The prospect an inbound call from this number belongs to (owner decision, 5 Dec 2026): only
   * prospects in the pool, untouched, retry, follow-up or closed; open ones with an owner first,
   * then the most recent activity. Converted, waiting-for-review and discarded ones never match.
   */
  async function inboundProspect(e164: string) {
    const rows = await prisma.prospect.findMany({
      where: { e164, status: { in: ["pool", "assigned", "retry", "follow_up", "closed"] } },
      orderBy: [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: 20,
      select: { id: true, ownerId: true, status: true },
    });
    const openOwned = (r: (typeof rows)[number]) => r.status !== "closed" && Boolean(r.ownerId);
    return rows.find(openOwned) ?? rows[0] ?? null;
  }

  /**
   * On-duty agents' mobiles in ring order. `firstId` (a prospect's owner) rings first: alone in
   * "in order", and also first when ringing simultaneously is the setting (see answer()).
   */
  async function onDutyMobiles(
    firstId: string | null = null,
  ): Promise<{ id: string; mobile: string }[]> {
    const users = await prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        mobileE164: { not: null },
        roleRef: { permissions: { some: { permission: "dialer.use" } } },
        // The prospect's owner rings first, but only while on duty (owner decision, 2 Dec 2026).
        onDuty: true,
      },
      orderBy: { name: "asc" },
      select: { id: true, mobileE164: true },
    });
    const list = users.flatMap((u) => (u.mobileE164 ? [{ id: u.id, mobile: u.mobileE164 }] : []));
    const owner = list.find((u) => u.id === firstId);
    return owner ? [owner, ...list.filter((u) => u.id !== firstId)] : list;
  }

  const dialXml = (
    callerId: string,
    numbers: string[],
    ringSec: number,
    action: string,
    status: string,
    noticeUrl: string | null,
  ) =>
    `<Dial callerId="${xmlEscape(callerId)}" timeout="${String(ringSec)}" timeLimit="${String(CALL_TIME_LIMIT_SEC)}" callbackUrl="${xmlEscape(status)}" action="${xmlEscape(action)}" redirect="true"${noticeUrl ? ` confirmSound="${xmlEscape(noticeUrl)}"` : ""}>${numbers.map((n) => `<Number>${xmlEscape(n)}</Number>`).join("")}</Dial>`;

  const response = (inner: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;

  /**
   * The Phone-call fallback (§11.1 step 7): once a website lead that chose a phone call has 2
   * unanswered team calls, its owner gets one task to email the customer from the team mailbox.
   */
  async function phoneFallbackTask(tx: Tx, leadId: string) {
    const lead = await tx.lead.findUnique({
      where: { id: leadId },
      select: { source: true, preferredChannel: true },
    });
    if (lead?.source !== "website" || lead.preferredChannel !== "phone") return;
    const unanswered = await tx.call.count({
      where: {
        leadId,
        channel: "human",
        direction: "outbound",
        prospectId: null,
        status: { in: [...unansweredCallStatuses] },
      },
    });
    if (unanswered >= PHONE_FALLBACK_ATTEMPTS)
      await ensureOwnerTask(tx, { leadId, title: PHONE_FALLBACK_TASK });
  }

  /**
   * Saves one outcome on a call and applies it (§11.4 step 7), inside the caller's transaction:
   * a prospect moves on (§11.5 step 5), the contact gets a note, the lead advances, Callback
   * creates a task. Used by the dialer's mandatory outcome and by Manual mode (§11.5 step 11).
   */
  async function applyCallOutcome(
    tx: Tx,
    call: {
      id: string;
      prospectId: string | null;
      contactId: string | null;
      leadId: string | null;
      direction: string;
      notes: string | null;
      e164: string;
      answeredAt: Date | null;
      createdAt: Date;
      manual: boolean;
    },
    input: OutcomeInput,
    actorId: string,
    meta: AuditMeta,
    sourcing: { unansweredBeforeClose: number },
  ) {
    const label = teamCallOutcomeLabels[input.outcome];
    // A prospect moves on; a converted prospect is a lead now, so its outcome goes to the lead.
    const prospectApplied = call.prospectId
      ? await applyProspectOutcome(tx, {
          prospectId: call.prospectId,
          outcome: input.outcome,
          actorId,
          unansweredBeforeClose: sourcing.unansweredBeforeClose,
          callbackAt: input.callbackAt,
          nextStep: input.nextStep,
          channel: input.channel,
          reason: input.reason,
          calledAt: call.createdAt,
        })
      : false;
    if (input.outcome === "send_info" && !prospectApplied)
      throw new AppError("validation_failed", "Some fields are invalid.", {
        outcome: ["Send info is for prospects. Choose Callback and add a note instead."],
      });
    // A lost lead needs its reason (§10), so Not interested on a lead asks for one.
    if (input.outcome === "not_interested" && call.leadId && !prospectApplied && !input.reason)
      throw new AppError("validation_failed", "Some fields are invalid.", {
        reason: ["Choose why they are not interested."],
      });
    const notes = input.notes ?? call.notes;
    await tx.call.update({
      where: { id: call.id },
      data: {
        outcome: input.outcome,
        notes,
        outcomeById: actorId,
        outcomeAt: new Date(),
        outcomeReason: input.outcome === "not_interested" ? (input.reason ?? null) : null,
        nextStep: input.outcome === "interested" ? (input.nextStep ?? "callback") : null,
      },
    });
    if (call.contactId) {
      const kind =
        call.direction === "inbound" ? "Inbound" : call.manual ? MANUAL_CALL_LABEL : "Team";
      const body = [`${kind} call: ${label}${input.reason ? ` (${input.reason})` : ""}.`];
      if (notes) body.push(notes);
      await tx.note.create({
        data: {
          contactId: call.contactId,
          leadId: call.leadId,
          authorId: actorId,
          body: body.join(" ").slice(0, 4000),
        },
      });
    }
    // A lead's outcome moves the lead as a prospect's does (owner decision, 5 Dec 2026): every
    // outcome except an unanswered one closes its open callbacks, so a lead has at most one;
    // Not interested, Wrong number and Do not contact end it, with the reason.
    const leadOutcome = Boolean(call.leadId) && !prospectApplied;
    if (leadOutcome && call.leadId && !isUnansweredOutcome(input.outcome))
      await tx.task.updateMany({
        where: { leadId: call.leadId, status: "open", type: "callback" },
        data: { status: "done", completedAt: new Date() },
      });
    if (leadOutcome && call.leadId && closingOutcomes.has(input.outcome))
      await closeLead(tx, call.leadId, input.outcome, input.reason, actorId);
    else if (call.leadId && call.answeredAt && input.outcome !== "wrong_number")
      await advanceLead(
        tx,
        call.leadId,
        input.outcome === "booked" ? "booked" : "contacted",
        actorId,
      );
    // A lead's callback (a lead converted from a prospect included) is a task on the contact.
    if (input.outcome === "callback" && call.contactId && !prospectApplied) {
      const contact = await tx.contact.findUnique({
        where: { id: call.contactId },
        select: { name: true },
      });
      const task = followUpTask(contact?.name ?? call.e164, input, new Date());
      const dueAt = task?.dueAt ?? new Date(Date.now() + DAY_MS);
      await tx.task.create({
        data: {
          type: "callback",
          title: `Call back ${contact?.name ?? call.e164}`.slice(0, 200),
          dueAt,
          assigneeId: actorId,
          contactId: call.contactId,
          leadId: call.leadId,
          createdById: actorId,
        },
      });
      if (call.leadId)
        await tx.lead.update({ where: { id: call.leadId }, data: { nextActionAt: dueAt } });
    }
    await writeAudit(tx, {
      ...meta,
      action: "call.outcome",
      entity: "call",
      entityId: call.id,
      after: {
        outcome: input.outcome,
        callbackAt: input.callbackAt ?? null,
        nextStep: input.nextStep ?? null,
        channel: input.channel ?? null,
        reason: input.reason ?? null,
        manual: call.manual,
      },
    });
  }

  /** The agent's call mode and whether Automatic can be used on this server (§11.5 step 11). */
  async function modeOf(userId: string) {
    const [user, s] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { callMode: true } }),
      settings.sourcing(),
    ]);
    const automaticAvailable = Boolean(deps.vobiz && deps.urls);
    return {
      mode: effectiveCallMode(
        (user?.callMode as CallMode | null) ?? null,
        s.defaultCallMode,
        automaticAvailable,
      ),
      automaticAvailable,
      manualFallback: s.manualFallback,
    };
  }

  /**
   * Whether an Automatic agent may fall back to Manual for this call: the provider cannot place
   * it now (no mobile set, provider gone) or the last automatic call to the prospect failed.
   */
  async function automaticUnavailable(
    agentId: string,
    prospectId: string,
    block: TeamCallBlock | null,
  ) {
    if (block === "no_agent_mobile" || block === "vobiz_not_configured") return true;
    return automaticFailed(agentId, prospectId);
  }

  /**
   * The prospect a Manual call is saved for. Only its owner may save it; a converted prospect is
   * checked through its lead, so the lead's current owner calls it (§11.5 step 6).
   */
  const manualTarget = (auth: AuthContext, prospectId: string) => prospectFor(auth, prospectId);

  /** The checks for a Manual prospect call (§3.1 "Manual prospect calls"), now. */
  async function manualFacts(
    e164: string | null,
    now: Date,
    lineId: string | null = null,
  ): Promise<TeamCallBlock | null> {
    const [compliance, hours, dialer, unanswered, suppressed, today] = await Promise.all([
      settings.compliance(),
      settings.hours(),
      settings.dialer(),
      e164 ? unansweredAt(e164, now) : Promise.resolve([]),
      e164 ? consent.isSuppressed(prisma, { e164 }, "call") : Promise.resolve(false),
      calledToday(e164, lineId, now),
    ]);
    const isTest = e164 ? compliance.testNumbers.includes(e164) : false;
    const base = manualCallBlock({
      e164,
      suppressed,
      isTestNumber: isTest,
      manualProspectCallsOn: compliance.manualProspectCalls,
      withinHours: isWithinProspectHours(hours, now),
      attemptAllowed: teamAttemptAllowed(unanswered, now, dialer),
    });
    return base ?? (today && !isTest ? "called_today" : null);
  }

  /** A fresh provider id for a Manual call: Leadbase placed no call, and the column is unique. */
  const manualCallId = (agentId: string, now: Date) =>
    `manual:${createHash("sha256").update(`${agentId}:${now.toISOString()}:${Math.random()}`).digest("hex").slice(0, 32)}`;

  /** The agent's Manual call still waiting for its outcome, within the save window. */
  async function openManualAttempt(agentId: string, now: Date, prospectId?: string) {
    return prisma.call.findFirst({
      where: {
        agentId,
        manual: true,
        status: "manual_pending",
        startedAt: { gt: new Date(now.getTime() - MANUAL_SAVE_WINDOW_MS) },
        ...(prospectId ? { prospectId } : {}),
      },
      orderBy: { createdAt: "desc" },
      include: { prospect: { select: { id: true, name: true } } },
    });
  }

  const attemptView = (c: {
    id: string;
    prospectId: string | null;
    startedAt: Date | null;
    e164: string;
    prospect?: { id: string; name: string } | null;
  }) => ({
    id: c.id,
    prospectId: c.prospectId,
    prospectName: c.prospect?.name ?? null,
    e164: c.e164,
    startedAt: c.startedAt,
    /** The outcome can be saved until then */
    saveBy: new Date((c.startedAt ?? new Date()).getTime() + MANUAL_SAVE_WINDOW_MS),
  });

  /** Manual is open to the agent: their own mode, or the fallback when Automatic can't call. */
  async function assertManualAllowed(
    auth: AuthContext,
    p: { id: string; e164: string | null; businessLineId: string },
    now: Date,
  ) {
    const m = await modeOf(auth.user.id);
    if (m.mode === "manual") return;
    const agent = await prisma.user.findUnique({
      where: { id: auth.user.id },
      select: { mobileE164: true },
    });
    const auto = await prospectFacts(p.e164, agent?.mobileE164 ?? null, now, p.businessLineId);
    const ok = manualAllowed({
      mode: m.mode,
      manualFallback: m.manualFallback,
      automaticFailed: await automaticUnavailable(auth.user.id, p.id, auto),
    });
    if (!ok)
      throw new AppError(
        "conflict",
        "Your call mode is Automatic. Call this prospect from Leadbase.",
      );
  }

  /** Whether the last automatic call to this prospect could not be placed (the fallback). */
  async function automaticFailed(agentId: string, prospectId: string) {
    const last = await prisma.call.findFirst({
      where: { agentId, prospectId, manual: false, direction: "outbound" },
      orderBy: { createdAt: "desc" },
      select: { status: true },
    });
    return last?.status === "failed";
  }

  const service = {
    /** What the agent sees before clicking Call: the block reason, if any, and the series. */
    async check(
      auth: AuthContext,
      input: { contactId: string; phoneId?: string },
      now = new Date(),
    ) {
      const contact = await contactFor(auth, input.contactId);
      const phone = input.phoneId
        ? contact.phones.find((p) => p.id === input.phoneId)
        : contact.phones[0];
      const agent = await prisma.user.findUnique({
        where: { id: auth.user.id },
        select: { mobileE164: true },
      });
      const f = await facts(contact, phone?.e164 ?? null, agent?.mobileE164 ?? null, now);
      // A lead converted from a prospect with no consent basis yet is a prospect call (§11.5).
      if (f.block === "cold_lead") {
        const from = await convertedProspect(contact.id);
        if (from) return this.checkProspect(auth, from, now, true);
      }
      return {
        block: f.block,
        reason: f.block ? await blockText(f.block) : null,
        series: f.series,
        e164: phone?.e164 ?? null,
        doNotRecord: contact.doNotRecord,
      };
    },

    /**
     * Places a team call (§11.4 steps 1–4). Every check runs again here, on the server, at the
     * moment of the click. The agent's own phone rings first.
     */
    async place(
      auth: AuthContext,
      input: { contactId: string; phoneId?: string; leadId?: string; callTypeId: string },
      meta: AuditMeta,
      now = new Date(),
    ) {
      const pending = await awaitingOutcome(auth.user.id);
      if (pending)
        throw new AppError(
          "conflict",
          "Choose an outcome for your last call before the next one.",
          {
            callId: pending.id,
          },
        );
      if (await liveCallOf(auth.user.id))
        throw new AppError("conflict", "You are already on a call.");
      const contact = await contactFor(auth, input.contactId);
      const phone = input.phoneId
        ? contact.phones.find((p) => p.id === input.phoneId)
        : contact.phones[0];
      const type = await prisma.callType.findUnique({ where: { id: input.callTypeId } });
      if (!type || type.key === "inbound") throw notFound("Call type");
      const agent = await prisma.user.findUniqueOrThrow({
        where: { id: auth.user.id },
        select: { mobileE164: true },
      });
      const f = await facts(contact, phone?.e164 ?? null, agent.mobileE164, now);
      if (f.block === "cold_lead") {
        const from = await convertedProspect(contact.id);
        if (from)
          return this.placeProspect(
            auth,
            { prospectId: from, callTypeId: input.callTypeId },
            meta,
            now,
            true,
          );
      }
      if (f.block) throw new AppError("conflict", await blockText(f.block), { block: f.block });
      const { vobiz, urls } = requireVobiz();
      const e164 = phone?.e164 ?? "";
      const mobile = agent.mobileE164 ?? "";
      const leadId =
        input.leadId &&
        (await prisma.lead.count({ where: { id: input.leadId, contactId: contact.id } }))
          ? input.leadId
          : (contact.leads[0]?.id ?? null);
      const plan = await planFor(prisma, contact, type);

      const call = await prisma.call.create({
        data: {
          channel: "human",
          direction: "outbound",
          callType: type.name,
          callTypeId: type.id,
          agentId: auth.user.id,
          contactId: contact.id,
          leadId,
          numberSeries: f.series,
          // Replaced by the Vobiz call UUID below; unique, so it is a fresh placeholder.
          providerCallId: `pending:${createHash("sha256").update(`${auth.user.id}:${now.toISOString()}:${Math.random()}`).digest("hex").slice(0, 32)}`,
          e164,
          status: "dialing_agent" satisfies TeamCallStatus,
          language: contact.language,
          recordingDecision: plan.reason,
          recordingControl: plan.control,
          startedAt: now,
        },
      });
      try {
        const res = await vobiz.makeCall({
          to: mobile,
          answerUrl: urls.answer,
          hangupUrl: urls.hangup,
          ringTimeoutSec: (await settings.dialer()).ringSeconds,
          timeLimitSec: CALL_TIME_LIMIT_SEC + 120,
        });
        await prisma.call.update({
          where: { id: call.id },
          data: { providerCallId: res.callUuid },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : "Vobiz refused the call";
        await prisma.call.update({
          where: { id: call.id },
          data: { status: "failed", failureReason: message, endedAt: new Date() },
        });
        throw new AppError("service_unavailable", `Vobiz refused the call: ${message}`);
      }
      await writeAudit(prisma, {
        ...meta,
        action: "call.placed",
        entity: "call",
        entityId: call.id,
        after: {
          contactId: contact.id,
          callType: type.name,
          series: f.series,
          recording: plan.reason,
        },
      });
      return this.get(auth, call.id);
    },

    /** One team call for the live panel, if the user may see it. */
    async get(auth: AuthContext, callId: string) {
      const call = await prisma.call.findUnique({
        where: { id: callId },
        include: {
          contact: {
            select: {
              id: true,
              name: true,
              ownerId: true,
              doNotRecord: true,
              owner: { select: { teamId: true } },
            },
          },
          lead: {
            select: {
              id: true,
              stage: true,
              businessLine: { select: { lostReasons: true } },
            },
          },
          recordings: {
            orderBy: { segmentNo: "asc" },
            select: { id: true, segmentNo: true, status: true, durationSec: true },
          },
          prospect: {
            select: {
              id: true,
              name: true,
              status: true,
              ownerId: true,
              closedReason: true,
              businessLineId: true,
              businessLine: { select: { lostReasons: true } },
            },
          },
        },
      });
      if (!call) throw notFound("Call");
      const scope = requireScope(auth, "calls.read");
      const mine = call.agentId === auth.user.id;
      if (!mine && !(call.contact && inScope(auth, scope, call.contact)) && scope !== "all")
        throw notFound("Call");
      // An inbound call lists every line the caller is a prospect in (owner decision, 5 Dec 2026).
      const prospectLines =
        call.direction === "inbound" && call.e164
          ? await prisma.prospect.findMany({
              where: { e164: call.e164, status: { notIn: ["review", "discarded"] } },
              orderBy: { createdAt: "asc" },
              take: 10,
              select: {
                id: true,
                status: true,
                businessLine: { select: { name: true } },
                owner: { select: { name: true } },
              },
            })
          : [];
      return {
        prospectLines: prospectLines.map((x) => ({
          prospectId: x.id,
          line: x.businessLine.name,
          status: x.status,
          owner: x.owner?.name ?? null,
        })),
        id: call.id,
        /** The Vobiz call UUID, for support with Vobiz */
        providerCallId: call.providerCallId,
        direction: call.direction,
        status: call.status as TeamCallStatus,
        callType: call.callType,
        e164: call.e164,
        contact: call.contact ? { id: call.contact.id, name: call.contact.name } : null,
        // The lead's line reasons, so Not interested on a lead asks why (owner decision, 5 Dec 2026).
        lead: call.lead
          ? {
              id: call.lead.id,
              stage: call.lead.stage,
              lostReasons: call.lead.businessLine?.lostReasons ?? [],
            }
          : null,
        startedAt: call.startedAt,
        answeredAt: call.answeredAt,
        endedAt: call.endedAt,
        durationSec: call.durationSec,
        recordingOn: call.recordingOn,
        recordingDecision: call.recordingDecision,
        recordingControl: call.recordingControl,
        outcome: call.outcome,
        notes: call.notes,
        failureReason: call.failureReason,
        segments: call.recordings,
        needsOutcome: call.outcome === null && call.answeredAt !== null && call.endedAt !== null,
        // An open prospect gets the prospect outcomes, next steps and reasons (4 Dec 2026); a
        // converted one is a lead now and keeps the lead outcomes.
        prospect:
          call.prospect && !["closed", "converted", "discarded"].includes(call.prospect.status)
            ? {
                id: call.prospect.id,
                name: call.prospect.name,
                lostReasons: call.prospect.businessLine.lostReasons,
                businessLineId: call.prospect.businessLineId,
              }
            : null,
      };
    },

    /** The agent's live call, or the last one still waiting for an outcome (dialer reload). */
    async current(auth: AuthContext) {
      const live = (await liveCallOf(auth.user.id)) ?? (await awaitingOutcome(auth.user.id));
      return live ? this.get(auth, live.id) : null;
    },

    /** Record / Stop on "Agent decides" call types (§11.4 step 5). Each start is a new segment. */
    async setRecording(auth: AuthContext, callId: string, on: boolean, meta: AuditMeta) {
      const call = await prisma.call.findUnique({
        where: { id: callId },
        include: { contact: { select: { doNotRecord: true, language: true } } },
      });
      if (!call || call.agentId !== auth.user.id) throw notFound("Call");
      if (!call.recordingControl || call.contact?.doNotRecord)
        throw new AppError("forbidden", "Recording on this call follows its call type's rule.");
      if (call.status !== "connected" || call.endedAt)
        throw new AppError("conflict", "Recording can only change while the call is connected.");
      const { vobiz } = requireVobiz();
      if (on === call.recordingOn) return this.get(auth, callId);
      if (on) {
        // The customer hears the notice whenever recording starts (§3.4).
        const p = await notice.playback(noticeLanguage(call.contact?.language));
        if (p.kind === "play") await vobiz.play(call.providerCallId, p.url, "bleg");
        else await vobiz.speak(call.providerCallId, p.text, p.language, "bleg");
        await startSegment(call.id, call.providerCallId);
      } else {
        await vobiz.stopRecording(call.providerCallId);
        await prisma.call.update({ where: { id: call.id }, data: { recordingOn: false } });
      }
      await writeAudit(prisma, {
        ...meta,
        action: on ? "recording.started" : "recording.stopped",
        entity: "call",
        entityId: call.id,
      });
      return this.get(auth, callId);
    },

    async hangup(auth: AuthContext, callId: string, meta: AuditMeta) {
      const call = await prisma.call.findUnique({ where: { id: callId } });
      if (!call || call.agentId !== auth.user.id) throw notFound("Call");
      if (call.endedAt) return this.get(auth, callId);
      const { vobiz } = requireVobiz();
      if (!call.providerCallId.startsWith("pending:")) await vobiz.hangup(call.providerCallId);
      await writeAudit(prisma, {
        ...meta,
        action: "call.hung_up",
        entity: "call",
        entityId: callId,
      });
      return this.get(auth, callId);
    },

    async saveNotes(auth: AuthContext, callId: string, notes: string) {
      const call = await prisma.call.findUnique({ where: { id: callId } });
      if (!call || call.agentId !== auth.user.id) throw notFound("Call");
      await prisma.call.update({ where: { id: callId }, data: { notes } });
      return this.get(auth, callId);
    },

    /**
     * The mandatory outcome (§11.4 step 7). Callback creates a task; Do not contact suppresses
     * the contact on every channel (§3.2); Booked moves the lead to Discovery booked.
     */
    async setOutcome(auth: AuthContext, callId: string, input: OutcomeInput, meta: AuditMeta) {
      const call = await prisma.call.findUnique({ where: { id: callId } });
      if (!call || call.agentId !== auth.user.id || call.channel !== "human")
        throw notFound("Call");
      if (!call.endedAt) throw new AppError("conflict", "Choose the outcome after the call ends.");
      const sourcing = await settings.sourcing();
      await prisma.$transaction((tx) =>
        applyCallOutcome(tx, call, input, auth.user.id, meta, sourcing),
      );
      if (input.outcome === "do_not_contact" && call.contactId)
        await consent.stopAll(call.contactId, "Asked us on a call not to contact them", meta);
      return this.get(auth, callId);
    },

    // ---------- Prospect calls (§3.1 "Prospect calls", §11.5 step 7) ----------

    /** The 140 caller ID must start with +91140 and be on this Vobiz account (§3.1). */
    async assertOwns140(e164: string) {
      if (!/^\+91140\d{7}$/.test(e164))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          callerId140: ["A 140-series number starts with +91140 and has 7 more digits."],
        });
      if (!deps.vobiz)
        throw new AppError("service_unavailable", teamCallBlockLabels.vobiz_not_configured);
      if (!(await deps.vobiz.ownsNumber(e164)))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          callerId140: ["This number is not on the company's Vobiz account."],
        });
    },

    /**
     * What the agent sees before calling a prospect (§11.5 step 11): their call mode, the block
     * reason for that mode, if any, and whether Manual is open to them as a fallback.
     */
    async checkProspect(auth: AuthContext, prospectId: string, now = new Date(), viaLead = false) {
      const p = await prospectFor(auth, prospectId, viaLead);
      const agent = await prisma.user.findUnique({
        where: { id: auth.user.id },
        select: { mobileE164: true },
      });
      const m = await modeOf(auth.user.id);
      const auto =
        m.mode === "automatic"
          ? await prospectFacts(p.e164, agent?.mobileE164 ?? null, now, p.businessLineId)
          : null;
      const manualOk = manualAllowed({
        mode: m.mode,
        manualFallback: m.manualFallback,
        automaticFailed:
          m.mode === "automatic" && (await automaticUnavailable(auth.user.id, p.id, auto)),
      });
      const manualBlock = manualOk ? await manualFacts(p.e164, now, p.businessLineId) : null;
      const block = m.mode === "manual" ? manualBlock : auto;
      return {
        block,
        reason: await reasonOf(block, p, now),
        series: "140" as const,
        e164: p.e164,
        doNotRecord: false,
        prospectId: p.id,
        mode: m.mode,
        automaticAvailable: m.automaticAvailable,
        /** Manual for this call: the agent's own mode, or the fallback; null when not open */
        manual: manualOk
          ? { block: manualBlock, reason: await reasonOf(manualBlock, p, now) }
          : null,
      };
    },

    /**
     * Saves a Manual prospect call (§11.5 step 11): the agent called from their own phone. Every
     * Manual check runs again here. The outcome moves the prospect on exactly as a dialer call
     * does, and the call entry is marked "Manual, not recorded": no talk time, no recording.
     */
    /**
     * Tapping Call in Manual mode (owner decision, 4 Dec 2026): Leadbase records the attempt, who
     * called which prospect and when, before the phone's dialer opens. Every Manual check runs
     * here, at the tap. The outcome is then saved on this attempt within the save window, so a
     * call at 20:58 saved at 21:02 is kept, a double tap saves once, and an outcome can never
     * land on another prospect. Tapping Call again for the same prospect returns the same attempt.
     */
    async startManualProspect(auth: AuthContext, prospectId: string, now = new Date()) {
      const p = await manualTarget(auth, prospectId);
      const open = await openManualAttempt(auth.user.id, now);
      if (open && open.prospectId === p.id) return { attempt: attemptView(open) };
      if (open)
        throw new AppError(
          "conflict",
          `Save the outcome of your call to ${open.prospect?.name ?? "the last prospect"} first, or mark it "Didn't call".`,
          { attemptId: open.id, prospectId: open.prospectId },
        );
      if (await awaitingOutcome(auth.user.id))
        throw new AppError("conflict", "Choose an outcome for your last call before the next one.");
      if (await liveCallOf(auth.user.id))
        throw new AppError("conflict", "You are already on a call.");
      await assertManualAllowed(auth, p, now);
      await refuse(await manualFacts(p.e164, now, p.businessLineId), p, now);
      const created = await prisma.call.create({
        data: {
          channel: "human",
          direction: "outbound",
          agentId: auth.user.id,
          prospectId: p.id,
          contactId: p.convertedContactId,
          leadId: p.convertedLeadId,
          manual: true,
          // Leadbase placed no call, so there is no provider id; unique, so a fresh one.
          providerCallId: manualCallId(auth.user.id, now),
          e164: p.e164 ?? "",
          status: "manual_pending",
          language: "en",
          startedAt: now,
        },
        include: { prospect: { select: { id: true, name: true } } },
      });
      return { attempt: attemptView(created) };
    },

    /** "Didn't call": the agent tapped Call but did not make the call. The attempt is removed. */
    async cancelManualProspect(auth: AuthContext, attemptId: string) {
      const { count } = await prisma.call.deleteMany({
        where: { id: attemptId, agentId: auth.user.id, status: "manual_pending", outcome: null },
      });
      if (!count) throw notFound("Call");
    },

    /** The agent's Manual call still waiting for its outcome, for the CRM after a reload. */
    async manualAttempt(auth: AuthContext, now = new Date()) {
      const open = await openManualAttempt(auth.user.id, now);
      return open ? attemptView(open) : null;
    },

    /**
     * Saves a Manual prospect call (§11.5 step 11): the agent called from their own phone. With
     * the attempt from the tap, the checks use the tap time and the outcome is saved once, on
     * that attempt (owner decision, 4 Dec 2026). Without one (a CRM tab opened before this
     * release), the checks run now, as before. The outcome moves the prospect on exactly as a
     * dialer call does, and the entry is "Manual, not recorded": no talk time, no recording.
     */
    async saveManualProspect(
      auth: AuthContext,
      prospectId: string,
      input: OutcomeInput,
      meta: AuditMeta,
      now = new Date(),
    ) {
      const p = await manualTarget(auth, prospectId);
      const attempt = input.attemptId
        ? await prisma.call.findFirst({
            where: { id: input.attemptId, agentId: auth.user.id, manual: true, prospectId: p.id },
          })
        : await openManualAttempt(auth.user.id, now, p.id);
      if (input.attemptId && !attempt) throw notFound("Call");
      // Saved already (a double tap, or a retry after a lost response): the same answer again.
      if (attempt && attempt.status !== "manual_pending") return { callId: attempt.id };
      if (attempt && now.getTime() - (attempt.startedAt ?? now).getTime() > MANUAL_SAVE_WINDOW_MS)
        throw new AppError(
          "conflict",
          "This call was started more than 2 hours ago, so its outcome can no longer be saved. Tap Call again.",
        );
      if (!attempt) {
        if (await awaitingOutcome(auth.user.id))
          throw new AppError(
            "conflict",
            "Choose an outcome for your last call before the next one.",
          );
        if (await liveCallOf(auth.user.id))
          throw new AppError("conflict", "You are already on a call.");
      }
      const at = attempt?.startedAt ?? now;
      await assertManualAllowed(auth, p, at);
      await refuse(await manualFacts(p.e164, at, p.businessLineId), p, at);
      const s = await settings.sourcing();
      const st = manualCallStatus(input.outcome);
      const result = {
        status: st.status,
        answeredAt: st.connected ? at : null,
        endedAt: now,
      };
      const call = await prisma.$transaction(async (tx) => {
        let saved;
        if (attempt) {
          // Claim the attempt, so two saves at the same moment apply the outcome once.
          const claimed = await tx.call.updateMany({
            where: { id: attempt.id, status: "manual_pending" },
            data: result,
          });
          if (!claimed.count) return null;
          saved = await tx.call.findUniqueOrThrow({ where: { id: attempt.id } });
        } else {
          saved = await tx.call.create({
            data: {
              channel: "human",
              direction: "outbound",
              agentId: auth.user.id,
              prospectId: p.id,
              contactId: p.convertedContactId,
              leadId: p.convertedLeadId,
              manual: true,
              providerCallId: manualCallId(auth.user.id, now),
              e164: p.e164 ?? "",
              language: "en",
              startedAt: now,
              ...result,
            },
          });
        }
        await applyCallOutcome(tx, saved, input, auth.user.id, meta, s);
        await tx.prospect.update({ where: { id: p.id }, data: { lastActivityAt: now } });
        return saved;
      });
      if (!call) return { callId: attempt?.id ?? "" };
      if (input.outcome === "do_not_contact" && call.contactId)
        await consent.stopAll(call.contactId, "Asked us on a call not to contact them", meta);
      return { callId: call.id };
    },

    /** Removes Manual attempts never saved within the save window; they were not real calls. */
    async expireManualAttempts(now = new Date()) {
      const { count } = await prisma.call.deleteMany({
        where: {
          status: "manual_pending",
          outcome: null,
          startedAt: { lt: new Date(now.getTime() - MANUAL_SAVE_WINDOW_MS) },
        },
      });
      return count;
    },

    /**
     * Places a prospect call: the Phase 5 bridge, recording rules and mandatory outcome, with
     * the prospect-call checks instead of the consent basis, and always the 140-series caller ID
     * (§3.1). Listed test numbers can always be called.
     */
    async placeProspect(
      auth: AuthContext,
      input: { prospectId: string; callTypeId: string },
      meta: AuditMeta,
      now = new Date(),
      viaLead = false,
    ) {
      const pending = await awaitingOutcome(auth.user.id);
      if (pending)
        throw new AppError(
          "conflict",
          "Choose an outcome for your last call before the next one.",
          {
            callId: pending.id,
          },
        );
      if (await liveCallOf(auth.user.id))
        throw new AppError("conflict", "You are already on a call.");
      const p = await prospectFor(auth, input.prospectId, viaLead);
      const type = await prisma.callType.findUnique({ where: { id: input.callTypeId } });
      if (!type || type.key === "inbound") throw notFound("Call type");
      const agent = await prisma.user.findUniqueOrThrow({
        where: { id: auth.user.id },
        select: { mobileE164: true },
      });
      // Only an agent in Automatic mode places prospect calls through the provider (§11.5 step 11).
      const m = await modeOf(auth.user.id);
      if (!m.automaticAvailable)
        throw new AppError("conflict", teamCallBlockLabels.automatic_unavailable, {
          block: "automatic_unavailable",
        });
      if (m.mode === "manual")
        throw new AppError(
          "conflict",
          "Your call mode is Manual. Call from your own phone and save the outcome.",
        );
      await refuse(await prospectFacts(p.e164, agent.mobileE164, now, p.businessLineId), p, now);
      const { vobiz, urls } = requireVobiz();
      const s = await settings.sourcing();
      const compliance = await settings.compliance();
      const isTest = compliance.testNumbers.includes(p.e164 ?? "");
      // Always the 140 number for prospects; a test number may be called before one exists.
      const callerId = s.callerId140 ?? (isTest ? vobiz.callerId : null);
      if (!callerId) throw new AppError("conflict", teamCallBlockLabels.no_140_caller_id);
      const plan = await planFor(prisma, null, type);
      const call = await prisma.call.create({
        data: {
          channel: "human",
          direction: "outbound",
          callType: type.name,
          callTypeId: type.id,
          agentId: auth.user.id,
          prospectId: p.id,
          contactId: p.convertedContactId,
          leadId: p.convertedLeadId,
          numberSeries: s.callerId140 ? "140" : "ordinary",
          callerId,
          providerCallId: `pending:${createHash("sha256").update(`${auth.user.id}:${now.toISOString()}:${Math.random()}`).digest("hex").slice(0, 32)}`,
          e164: p.e164 ?? "",
          status: "dialing_agent" satisfies TeamCallStatus,
          language: "en",
          recordingDecision: plan.reason,
          recordingControl: plan.control,
          startedAt: now,
        },
      });
      try {
        const res = await vobiz.makeCall({
          to: agent.mobileE164 ?? "",
          from: callerId,
          answerUrl: urls.answer,
          hangupUrl: urls.hangup,
          ringTimeoutSec: (await settings.dialer()).ringSeconds,
          timeLimitSec: CALL_TIME_LIMIT_SEC + 120,
        });
        await prisma.call.update({
          where: { id: call.id },
          data: { providerCallId: res.callUuid },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : "Vobiz refused the call";
        await prisma.call.update({
          where: { id: call.id },
          data: { status: "failed", failureReason: message, endedAt: new Date() },
        });
        throw new AppError("service_unavailable", `Vobiz refused the call: ${message}`);
      }
      await prisma.prospect.update({
        where: { id: p.id },
        data: { lastActivityAt: now, ...(p.firstCallAt ? {} : { firstCallAt: now }) },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "call.placed",
        entity: "call",
        entityId: call.id,
        after: { prospectId: p.id, callType: type.name, callerId, recording: plan.reason },
      });
      return this.get(auth, call.id);
    },

    /** The agent's call mode now (§11.5 step 11), for the Dialer page. */
    async callMode(auth: AuthContext): Promise<CallMode> {
      return (await modeOf(auth.user.id)).mode;
    },

    /** The power queue on "My prospects" (§11.5 step 7): it loads details and never dials. */
    async prospectQueue(auth: AuthContext, now = new Date()) {
      const SIZE = 25;
      const select = {
        tasks: {
          where: { status: "open" },
          orderBy: { dueAt: "asc" },
          take: 1,
          select: { dueAt: true, type: true },
        },
        id: true,
        name: true,
        e164: true,
        category: true,
        area: true,
        status: true,
        lastOutcome: true,
        rating: true,
        website: true,
        businessLineId: true,
        businessLine: { select: { name: true, lostReasons: true } },
      } satisfies Prisma.ProspectSelect;
      const mine = {
        ownerId: auth.user.id,
        status: { in: ["assigned", "retry", "follow_up"] },
        e164: { not: null },
      } satisfies Prisma.ProspectWhereInput;
      // Due and overdue next steps load in their own query first (owner decision, 5 Dec 2026),
      // so however many untouched prospects an agent holds, a due callback is never left out.
      const due = await prisma.prospect.findMany({
        where: { ...mine, tasks: { some: { status: "open", dueAt: { lte: now } } } },
        select,
        take: SIZE,
      });
      due.sort((a, b) => (a.tasks[0]?.dueAt.getTime() ?? 0) - (b.tasks[0]?.dueAt.getTime() ?? 0));
      // Then untouched prospects, retries and follow-ups with no open task. A next step due later
      // waits in Tasks until it is due (4 Dec 2026), so the queue never offers a callback early.
      const rest = [];
      for (const status of ["assigned", "retry", "follow_up"] as const) {
        if (due.length + rest.length >= SIZE) break;
        rest.push(
          ...(await prisma.prospect.findMany({
            where: { ...mine, status, tasks: { none: { status: "open" } } },
            orderBy: [{ assignedAt: "asc" }, { id: "asc" }],
            select,
            take: SIZE - due.length - rest.length,
          })),
        );
      }
      const agent = await prisma.user.findUnique({
        where: { id: auth.user.id },
        select: { mobileE164: true },
      });
      const { mode } = await modeOf(auth.user.id);
      const out = [];
      for (const { tasks, ...p } of [...due, ...rest]) {
        // Every rule shows its reason, the one-call-a-day rule included (5 Dec 2026).
        const block =
          mode === "manual"
            ? await manualFacts(p.e164, now, p.businessLineId)
            : await prospectFacts(p.e164, agent?.mobileE164 ?? null, now, p.businessLineId);
        out.push({
          ...p,
          callbackDueAt: tasks[0]?.dueAt ?? null,
          nextStep: tasks[0]?.type ?? null,
          block,
          reason: await reasonOf(block, p, now),
        });
      }
      return out;
    },

    /**
     * The power queue (§11.4 step 1): the next leads in the agent's scope with a phone, soonest
     * next action first, each with whether it can be called now. It only loads details; the
     * agent clicks Call for every call (TCCCPR §2(ea)).
     */
    async queue(auth: AuthContext, now = new Date()) {
      const scope = requireScope(auth, "leads.read");
      const ownerFilter =
        scope === "all"
          ? {}
          : scope === "team" && auth.user.teamId
            ? { owner: { teamId: auth.user.teamId } }
            : { ownerId: auth.user.id };
      const closed = await closedStages(prisma);
      const leads = await prisma.lead.findMany({
        where: {
          ...ownerFilter,
          stage: { notIn: closed },
          contact: { mergedIntoId: null, phones: { some: {} } },
        },
        orderBy: [{ nextActionAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        take: 25,
        select: {
          id: true,
          stage: true,
          source: true,
          serviceInterest: true,
          message: true,
          nextActionAt: true,
          contact: {
            select: {
              id: true,
              name: true,
              existingClient: true,
              doNotRecord: true,
              language: true,
              phones: {
                select: { e164: true },
                take: 1,
                orderBy: [{ primary: "desc" }, { createdAt: "asc" }],
              },
            },
          },
        },
      });
      const out = [];
      for (const l of leads) {
        let block: TeamCallBlock | null = null;
        try {
          block = (await this.check(auth, { contactId: l.contact.id }, now)).block;
        } catch {
          continue;
        }
        out.push({
          ...l,
          e164: l.contact.phones[0]?.e164 ?? null,
          block,
          reason: block ? await blockText(block) : null,
        });
      }
      return out;
    },

    // ---------- Vobiz call control (answer XML) ----------

    /**
     * The answer_url (§11.4 step 4). Outbound: the agent picked up, so dial the customer with
     * the company caller ID and the notice as confirmSound when recording is on. Inbound: play
     * the notice to the caller when the Inbound rule records, then ring the on-duty agents.
     */
    async answer(p: VobizParams): Promise<string> {
      const { vobiz, urls } = requireVobiz();
      const uuid = p.CallUUID ?? p.RequestUUID ?? "";
      const dialer = await settings.dialer();
      if ((p.Direction ?? "").toLowerCase() === "outbound") {
        // makeCall returns before the agent can answer, but allow for a slow write.
        let call = null;
        for (let i = 0; i < 10 && !call; i++) {
          call = await prisma.call.findFirst({
            where: { providerCallId: { in: [uuid, p.RequestUUID ?? uuid].filter(Boolean) } },
            include: { contact: { select: { language: true } } },
          });
          if (!call) await new Promise((r) => setTimeout(r, 300));
        }
        if (!call) {
          logger.warn({ uuid }, "vobiz answer for an unknown call");
          return response("<Hangup/>");
        }
        await prisma.call.update({
          where: { id: call.id },
          data: { status: "dialing_customer" satisfies TeamCallStatus },
        });
        const lang = noticeLanguage(call.contact?.language);
        const noticeUrl = startsOn(call.recordingDecision) ? `${urls.notice}?notice=${lang}` : null;
        // Prospect calls carry the 140-series caller ID chosen at the click (§3.1).
        return response(
          `<Speak voice="WOMAN" language="en-IN">Connecting your call.</Speak>${dialXml(call.callerId ?? vobiz.callerId, [call.e164], dialer.ringSeconds, `${urls.status}?step=0`, urls.status, noticeUrl)}`,
        );
      }

      // Inbound (§11.4 step 8).
      const from = toE164(p.From ?? "") ?? p.From ?? "unknown";
      const existing = await prisma.call.findUnique({ where: { providerCallId: uuid } });
      // A call from a prospect's phone is matched to the prospect and rings its owner first
      // (§11.4 step 8, §11.5): 140-series numbers cannot receive calls.
      const prospect = toE164(from) ? await inboundProspect(from) : null;
      const call =
        existing ??
        (await prisma.$transaction(async (tx) => {
          const c = toE164(from) && !prospect ? await inboundContact(tx, from) : null;
          const type = await tx.callType.findUnique({ where: { key: "inbound" } });
          const plan = await planFor(tx, c, type ?? { recordingRule: "always", defaultOn: true });
          return tx.call.create({
            data: {
              channel: "human",
              direction: "inbound",
              callType: type?.name ?? "Inbound",
              callTypeId: type?.id ?? null,
              contactId: c?.id ?? null,
              leadId: c?.leadId ?? null,
              numberSeries: "ordinary",
              providerCallId: uuid,
              prospectId: prospect?.id ?? null,
              e164: from,
              status: "ringing_agents" satisfies TeamCallStatus,
              language: c?.language ?? null,
              recordingDecision: plan.reason,
              recordingControl: false,
              startedAt: new Date(),
            },
          });
        }));
      const agents = await onDutyMobiles(prospect?.ownerId ?? null);
      const lang = noticeLanguage(call.language);
      const noticeXml = startsOn(call.recordingDecision) ? await notice.xml(lang) : "";
      if (!agents.length)
        return response(
          `${noticeXml}<Speak voice="WOMAN" language="en-IN">Thank you for calling Aeterna Tech Labs. Our team will call you back shortly.</Speak><Hangup/>`,
        );
      // A prospect's owner rings first, alone; the dial action then moves to the others.
      const ownerFirst = Boolean(prospect?.ownerId && agents[0]?.id === prospect.ownerId);
      const numbers =
        dialer.inboundRing === "simultaneous" && !ownerFirst
          ? agents.map((a) => a.mobile)
          : [agents[0]?.mobile ?? ""];
      return response(
        `${noticeXml}${dialXml(vobiz.callerId, numbers, dialer.ringSeconds, `${urls.status}?step=1`, urls.status, null)}`,
      );
    },

    /**
     * The Dial action (final result), which may return the next step: for inbound "in order",
     * the next on-duty agent; otherwise hang up the remaining leg.
     */
    async dialAction(p: VobizParams, step: number): Promise<string> {
      const { vobiz, urls } = requireVobiz();
      const status = dialStatus(p.DialStatus);
      const uuid = p.DialALegUUID || p.CallUUID || "";
      const call = await prisma.call.findUnique({
        where: { providerCallId: uuid },
        include: { prospect: { select: { ownerId: true } } },
      });
      if (call?.direction === "inbound" && status !== "completed") {
        const dialer = await settings.dialer();
        const ownerId = call.prospect?.ownerId ?? null;
        const agents = await onDutyMobiles(ownerId);
        // The prospect's owner rang alone first; with simultaneous ringing, the rest ring now.
        if (
          dialer.inboundRing === "simultaneous" &&
          ownerId &&
          agents[0]?.id === ownerId &&
          step === 1
        ) {
          const rest = agents.slice(1).map((a) => a.mobile);
          if (rest.length)
            return response(
              dialXml(
                vobiz.callerId,
                rest,
                dialer.ringSeconds,
                `${urls.status}?step=${String(agents.length)}`,
                urls.status,
                null,
              ),
            );
        }
        if (dialer.inboundRing === "in_order") {
          const next = agents[step];
          if (next)
            return response(
              dialXml(
                vobiz.callerId,
                [next.mobile],
                dialer.ringSeconds,
                `${urls.status}?step=${String(step + 1)}`,
                urls.status,
                null,
              ),
            );
        }
        return response(
          `<Speak voice="WOMAN" language="en-IN">Sorry we missed your call. Our team will call you back shortly.</Speak><Hangup/>`,
        );
      }
      return response("<Hangup/>");
    },

    // ---------- Stored callbacks, processed in a job ----------

    async processEvent({ eventId }: { eventId: string }) {
      const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.status === "processed") return;
      const p = event.payload as unknown as VobizParams & { _kind: string };
      try {
        if (p._kind === "hangup") await this.onHangup(p);
        else if (p._kind === "recording") await this.onRecording(p);
        else await this.onDialEvent(p);
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: { status: "processed", processedAt: new Date(), error: null },
        });
      } catch (err) {
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message.slice(0, 500) : "Failed",
          },
        });
        throw err;
      }
    },

    /** Dial lifecycle on the bridged leg (§11.4 steps 4–6). */
    async onDialEvent(p: VobizParams) {
      const uuid = p.DialALegUUID || p.CallUUID || "";
      const call = await prisma.call.findUnique({ where: { providerCallId: uuid } });
      if (!call) {
        logger.warn({ uuid, event: p.Event }, "vobiz dial event for an unknown call");
        return;
      }
      const event = (p.Event ?? "").toLowerCase();
      if ((event === "dialanswer" || event === "dialconnected") && !call.answeredAt) {
        let agentId = call.agentId;
        if (call.direction === "inbound" && p.DialBLegTo) {
          const to = toE164(p.DialBLegTo);
          const agent = to
            ? await prisma.user.findFirst({ where: { mobileE164: to }, select: { id: true } })
            : null;
          agentId = agent?.id ?? null;
        }
        const claimed = await prisma.call.updateMany({
          where: { id: call.id, answeredAt: null },
          data: {
            status: "connected" satisfies TeamCallStatus,
            answeredAt: new Date(),
            bridgedLegId: p.DialBLegUUID || null,
            agentId,
          },
        });
        if (claimed.count && startsOn(call.recordingDecision) && !call.recordingOn) {
          try {
            await startSegment(call.id, call.providerCallId);
          } catch (err) {
            logger.error({ err, callId: call.id }, "vobiz recording did not start");
          }
        }
        return;
      }
      if (p.DialStatus && !call.answeredAt && !call.endedAt) {
        const s = dialStatus(p.DialStatus);
        const cause = p.DialBLegHangupCause || p.DialHangupCause || null;
        await prisma.call.update({
          where: { id: call.id },
          data: {
            status:
              call.direction === "inbound"
                ? "missed"
                : isDndHangup(cause)
                  ? "dnd_blocked"
                  : s === "completed"
                    ? "failed"
                    : s,
            failureReason: p.DialHangupCause?.slice(0, 200) ?? null,
            hangupCause: cause?.slice(0, 200) ?? null,
          },
        });
      } else if (event === "dialhangup" && !call.answeredAt && p.DialBLegHangupCause) {
        const cause = p.DialBLegHangupCause.slice(0, 200);
        await prisma.call.update({
          where: { id: call.id },
          data: {
            failureReason: cause,
            hangupCause: cause,
            ...(isDndHangup(cause) && call.direction === "outbound"
              ? { status: "dnd_blocked" }
              : {}),
          },
        });
      }
    },

    /** The first leg ended: the authoritative end of the call (§11.4 step 6). */
    async onHangup(p: VobizParams) {
      const uuid = p.CallUUID || p.RequestUUID || "";
      const call = await prisma.call.findFirst({
        where: { providerCallId: { in: [uuid, p.RequestUUID ?? uuid].filter(Boolean) } },
        include: {
          lead: { select: { id: true, ownerId: true } },
          contact: { select: { name: true, ownerId: true } },
          prospect: { select: { id: true, name: true, ownerId: true, status: true } },
        },
      });
      if (!call || call.endedAt) return;
      const now = new Date();
      const status = call.status as TeamCallStatus;
      const cause = call.hangupCause ?? (p.HangupCause ? p.HangupCause.slice(0, 200) : null);
      let final: TeamCallStatus;
      if (call.answeredAt) final = "completed";
      else if (call.direction === "inbound") final = "missed";
      else if (status === "dnd_blocked" || isDndHangup(cause)) final = "dnd_blocked";
      else if (status === "dialing_agent") final = "agent_no_answer";
      else if (status === "dialing_customer") final = "no_answer";
      else final = status;
      // The customer side did not answer: Vobiz says so, so the agent need not choose it.
      const autoOutcome: TeamCallOutcome | null =
        call.direction === "outbound" && (final === "no_answer" || final === "busy") ? final : null;
      const sourcing = await settings.sourcing();
      await prisma.$transaction(async (tx) => {
        if (call.prospectId && autoOutcome && call.prospect)
          await applyProspectOutcome(tx, {
            prospectId: call.prospectId,
            outcome: autoOutcome,
            actorId: call.agentId,
            unansweredBeforeClose: sourcing.unansweredBeforeClose,
            calledAt: call.createdAt,
          });
        await tx.call.update({
          where: { id: call.id },
          data: {
            status: final,
            endedAt: now,
            recordingOn: false,
            durationSec: call.answeredAt
              ? Math.max(0, Math.round((now.getTime() - call.answeredAt.getTime()) / 1000))
              : 0,
            ...(autoOutcome ? { outcome: autoOutcome, outcomeAt: now } : {}),
            failureReason:
              call.failureReason ?? (p.HangupCause ? p.HangupCause.slice(0, 200) : null),
            hangupCause: cause,
          },
        });
        // Segments still running end with the call; their files arrive by callback.
        await tx.callRecording.updateMany({
          where: { callId: call.id, status: "recording" },
          data: { status: "pending" },
        });
        // The operator refused the call for DND: the prospect closes, and is never recycled.
        const pr = call.prospect;
        if (final === "dnd_blocked" && pr && !["closed", "converted"].includes(pr.status)) {
          await tx.prospect.update({
            where: { id: pr.id },
            data: {
              status: "closed",
              closedReason: "dnd_blocked",
              lastOutcome: null,
              lastActivityAt: now,
            },
          });
          await tx.prospectEvent.create({
            data: {
              prospectId: pr.id,
              userId: pr.ownerId ?? call.agentId,
              kind: "closed",
              detail: "dnd_blocked",
              result: "dnd_blocked",
            },
          });
          await tx.task.updateMany({
            where: { prospectId: pr.id, status: "open" },
            data: { status: "done", completedAt: now },
          });
        }
        // DND is about the phone: the same number closes in every line (5 Dec 2026).
        if (final === "dnd_blocked" && pr)
          await closeSamePhone(tx, {
            e164: call.e164,
            exceptId: pr.id,
            reason: "dnd_blocked",
            actorId: call.agentId,
            now,
          });
        // A prospect called back and nobody answered: a callback task for its owner.
        if (final === "missed" && pr?.ownerId && !call.contactId) {
          const dueAt = new Date(now.getTime() + 30 * 60 * 1000);
          await tx.task.create({
            data: {
              type: "callback",
              title: `Missed call: call back ${pr.name}`.slice(0, 200),
              dueAt,
              assigneeId: pr.ownerId,
              prospectId: pr.id,
            },
          });
          await notifications.notify(tx, {
            userId: pr.ownerId,
            kind: "call_result",
            title: `Missed call from ${pr.name}`,
            body: "A callback task is on your list.",
            link: `/sourcing/prospects/detail/?id=${pr.id}`,
          });
        }
        // A website lead that chose a phone call and did not answer twice: the owner sends one
        // email from the team mailbox (§11.1 step 7). Never WhatsApp; prospects are not touched.
        if (
          call.direction === "outbound" &&
          call.leadId &&
          !call.prospectId &&
          (unansweredCallStatuses as readonly string[]).includes(final)
        )
          await phoneFallbackTask(tx, call.leadId);
        if (final === "missed" && call.contactId) {
          // A missed inbound call creates a callback task (§11.4 step 8).
          const assigneeId = await callbackAssignee(
            tx,
            call.lead?.ownerId ?? call.contact?.ownerId ?? null,
          );
          if (assigneeId) {
            const dueAt = new Date(now.getTime() + 30 * 60 * 1000);
            await tx.task.create({
              data: {
                type: "callback",
                title: `Missed call: call back ${call.contact?.name ?? call.e164}`.slice(0, 200),
                dueAt,
                assigneeId,
                contactId: call.contactId,
                leadId: call.leadId,
              },
            });
            if (call.leadId)
              await tx.lead.update({ where: { id: call.leadId }, data: { nextActionAt: dueAt } });
            await notifications.notify(tx, {
              userId: assigneeId,
              kind: "call_result",
              title: `Missed call from ${call.contact?.name ?? call.e164}`,
              body: "A callback task is on your list.",
              link: call.leadId ? leadLink(call.leadId) : null,
            });
          }
        }
      });
    },

    /** A segment finished (§11.4 step 6): note its file, then download it to R2. */
    async onRecording(p: VobizParams) {
      const recordingId = p.recording_id || p.RecordingID || "";
      const url = p.record_url || p.RecordUrl || p.RecordFile || "";
      const duration = Number(p.recording_duration || p.RecordingDuration || "0");
      let seg = recordingId
        ? await prisma.callRecording.findUnique({ where: { providerRecordingId: recordingId } })
        : null;
      if (!seg) {
        // The callback beat our write of the start response; attach it to its call.
        const call = await prisma.call.findUnique({
          where: { providerCallId: p.call_uuid || p.CallUUID || "" },
        });
        if (!call) {
          logger.warn({ recordingId }, "vobiz recording for an unknown call");
          return;
        }
        const count = await prisma.callRecording.count({ where: { callId: call.id } });
        seg = await prisma.callRecording.create({
          data: {
            callId: call.id,
            segmentNo: count + 1,
            status: "pending",
            providerRecordingId: recordingId || null,
          },
        });
      }
      if (seg.status === "stored" || seg.status === "deleted") return;
      await prisma.callRecording.update({
        where: { id: seg.id },
        data: {
          status: "pending",
          providerUrl: url || seg.providerUrl,
          durationSec:
            Number.isFinite(duration) && duration > 0 ? Math.round(duration) : seg.durationSec,
        },
      });
      await this.download(seg.id);
    },

    /** Copies one segment from Vobiz to R2 and removes Vobiz's copy (§3.4). Retried by the sweep. */
    async download(segmentId: string) {
      const vobiz = deps.vobiz;
      const seg = await prisma.callRecording.findUnique({
        where: { id: segmentId },
        include: {
          call: {
            select: {
              id: true,
              createdAt: true,
              agentId: true,
              leadId: true,
              contact: { select: { name: true } },
            },
          },
        },
      });
      if (!seg || seg.status !== "pending" || !seg.providerUrl || !vobiz) return;
      try {
        const { bytes, mime, ext } = await vobiz.downloadRecording(seg.providerUrl);
        const key = `recordings/team/${seg.call.createdAt.toISOString().slice(0, 7)}/${seg.call.id}-${String(seg.segmentNo)}.${ext}`;
        await deps.store.put(key, bytes, mime);
        const retention = (await settings.recording()).retentionDays;
        await prisma.$transaction(async (tx) => {
          const file = await tx.file.upsert({
            where: { key },
            create: {
              bucket: deps.store.bucket,
              key,
              mime,
              size: bytes.length,
              sha256: createHash("sha256").update(bytes).digest("hex"),
              purpose: "recording",
            },
            update: {},
          });
          await tx.callRecording.update({
            where: { id: seg.id },
            data: {
              status: "stored",
              fileId: file.id,
              deleteAfter: seg.keep ? null : new Date(Date.now() + retention * DAY_MS),
            },
          });
          if (seg.call.agentId)
            await notifications.notify(tx, {
              userId: seg.call.agentId,
              kind: "call_result",
              title: "Call recording ready",
              body: seg.call.contact?.name ?? null,
              link: `/calls/?call=${seg.call.id}`,
            });
        });
        if (seg.providerRecordingId) {
          try {
            await vobiz.deleteRecording(seg.providerRecordingId);
            await prisma.callRecording.update({
              where: { id: seg.id },
              data: { providerDeleted: true },
            });
          } catch (err) {
            logger.warn({ err, segmentId }, "vobiz copy of a recording not deleted; retried later");
          }
        }
      } catch (err) {
        const attempts = seg.downloadAttempts + 1;
        await prisma.callRecording.update({
          where: { id: seg.id },
          data: {
            downloadAttempts: attempts,
            status: attempts >= DOWNLOAD_MAX_ATTEMPTS ? "failed" : "pending",
          },
        });
        logger.warn({ err, segmentId }, "vobiz recording download failed");
      }
    },

    /**
     * Every minute (worker): downloads still pending, Vobiz copies still to delete, calls that
     * never reported a hangup, and nonces older than 5 minutes (§4.3).
     */
    async sweep(now = new Date()) {
      const pending = await prisma.callRecording.findMany({
        where: { status: "pending", providerUrl: { not: null }, call: { channel: "human" } },
        take: 20,
        select: { id: true },
      });
      for (const s of pending) await this.download(s.id);
      if (deps.vobiz) {
        const leftovers = await prisma.callRecording.findMany({
          where: {
            status: { in: ["stored", "deleted"] },
            providerDeleted: false,
            providerRecordingId: { not: null },
          },
          take: 20,
          select: { id: true, providerRecordingId: true },
        });
        for (const l of leftovers) {
          try {
            await deps.vobiz.deleteRecording(l.providerRecordingId ?? "");
            await prisma.callRecording.update({
              where: { id: l.id },
              data: { providerDeleted: true },
            });
          } catch {
            // Tried again on the next sweep.
          }
        }
      }
      await prisma.call.updateMany({
        where: {
          channel: "human",
          endedAt: null,
          status: { in: [...liveTeamCallStatuses] },
          createdAt: { lt: new Date(now.getTime() - STALE_CALL_MS) },
        },
        data: {
          status: "failed",
          endedAt: now,
          recordingOn: false,
          failureReason: "No hangup reported",
        },
      });
      await prisma.webhookNonce.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - 5 * 60 * 1000) } },
      });
    },

    /** Points the DID's inbound calls at Leadbase (§11.4 step 8). Admin action in Settings. */
    async configureInbound(meta: AuditMeta) {
      const { vobiz, urls } = requireVobiz();
      const res = await vobiz.configureInbound({ answerUrl: urls.answer, hangupUrl: urls.hangup });
      await writeAudit(prisma, {
        ...meta,
        action: "dialer.inbound_configured",
        entity: "setting",
        entityId: "vobiz",
        after: { appId: res.appId, answerUrl: urls.answer },
      });
      return res;
    },
  };
  return service;
}

export type DialerService = ReturnType<typeof createDialerService>;
