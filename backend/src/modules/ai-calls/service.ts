import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  aiCallOutcomeLabels,
  consentChannels,
  serviceName,
  type CallRejectionReason,
} from "@leadbase/shared";
import type { ObjectStore } from "../../integrations/r2.js";
import {
  SARVAM_FINISHED_STATUSES,
  type SarvamAttempt,
  type SarvamClient,
  type SarvamCohortUser,
} from "../../integrations/sarvam.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound, providerError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { toE164 } from "../../lib/phone.js";
import { pickAssignee } from "../assignment/service.js";
import {
  SARVAM_MAX_CALL_MICRO_INR,
  sarvamCallCostMicroInr,
  type BudgetService,
} from "../budget/service.js";
import type { ConsentService } from "../consent/service.js";
import { leadLink } from "../leads/service.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import { budgetState } from "../whatsapp/rules.js";
import { readCallList, type CallListRow } from "./call-list.js";
import {
  campaignSchedule,
  crmLanguage,
  isWithinOutboundHours,
  mapAttempt,
  nextAttemptAt,
  outputVar,
  rejectionReason,
  sarvamLanguage,
  transferAllowed,
} from "./rules.js";

// AI call campaigns (MASTER-PLAN §11.3). Prepare validates a call list and stores every row with
// its result; launch re-checks the accepted rows and sends them to Sarvam as one campaign;
// Sarvam's signed webhook reports each attempt, which a job maps onto the call, lead, tasks and
// suppression list, then fetches the recording and transcript to R2.

type Tx = Prisma.TransactionClient;

export const SARVAM_PROVIDER = "sarvam";
/** How long a campaign may keep dialling: long enough for the second attempt 24 h later (§3.1). */
const CAMPAIGN_DAYS = 3;
const MEDIA_MAX_ATTEMPTS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CallListInput =
  | { source: "upload"; name: string; fileName: string; content: string }
  | { source: "view"; name: string; leadIds: string[] };

type Candidate = {
  row: number;
  rawPhone: string;
  e164: string | null;
  name: string;
  language: string;
  contactId: string | null;
  leadId: string | null;
  /** When this row was last dialled in its campaign; the 24-hour gap runs dial to dial (§3.1). */
  lastAttemptAt?: Date | null;
};

export function createAiCallService(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    consent: ConsentService;
    budget: BudgetService;
    notifications: NotificationService;
    sarvam: SarvamClient | null;
    store: ObjectStore;
    logger: Logger;
  },
) {
  const { settings, consent, budget, notifications, logger } = deps;

  function requireSarvam(): SarvamClient {
    if (!deps.sarvam)
      throw new AppError("service_unavailable", "Sarvam is not connected on this server.");
    return deps.sarvam;
  }

  /** The newest open lead of a contact, which an AI call is about. */
  async function latestLead(db: PrismaClient | Tx, contactId: string) {
    return db.lead.findFirst({
      where: { contactId, stage: { notIn: ["won", "lost", "do_not_contact"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, ownerId: true, serviceInterest: true, source: true },
    });
  }

  /** Rows from an uploaded file, matched to contacts by phone. */
  async function fromUpload(rows: CallListRow[]): Promise<Candidate[]> {
    const out: Candidate[] = [];
    for (const r of rows) {
      const e164 = toE164(r.phone);
      const phone = e164
        ? await prisma.contactPhone.findFirst({
            where: { e164, contact: { mergedIntoId: null } },
            orderBy: [{ primary: "desc" }, { createdAt: "desc" }],
            include: { contact: { select: { id: true, name: true, language: true } } },
          })
        : null;
      const lead = phone ? await latestLead(prisma, phone.contact.id) : null;
      out.push({
        row: r.row,
        rawPhone: r.phone,
        e164,
        name: r.name || phone?.contact.name || "",
        language: r.language || phone?.contact.language || "en",
        contactId: phone?.contact.id ?? null,
        leadId: lead?.id ?? null,
      });
    }
    return out;
  }

  /** Leads selected from a filtered view (§11.3 step 1), with each contact's primary phone. */
  async function fromLeads(leadIds: string[]): Promise<Candidate[]> {
    const leads = await prisma.lead.findMany({
      where: { id: { in: leadIds } },
      include: {
        contact: {
          select: {
            id: true,
            name: true,
            language: true,
            phones: { orderBy: [{ primary: "desc" }, { createdAt: "asc" }], take: 1 },
          },
        },
      },
    });
    const byId = new Map(leads.map((l) => [l.id, l]));
    return leadIds.flatMap((id, i) => {
      const l = byId.get(id);
      if (!l) return [];
      const phone = l.contact.phones[0]?.e164 ?? "";
      return [
        {
          row: i + 1,
          rawPhone: phone,
          e164: phone ? toE164(phone) : null,
          name: l.contact.name,
          language: l.contact.language,
          contactId: l.contact.id,
          leadId: l.id,
        },
      ];
    });
  }

  /** Checks one row against every rule in §11.3 step 2. */
  async function check(
    c: Candidate,
    seen: Set<string>,
    ctx: {
      now: Date;
      testNumbers: string[];
      realCustomers: boolean;
      withinHours: boolean;
      rules: Awaited<ReturnType<SettingsService["aiCalls"]>>;
      campaignId?: string;
    },
  ): Promise<CallRejectionReason | null> {
    const duplicate = c.e164 ? seen.has(c.e164) : false;
    if (c.e164) seen.add(c.e164);
    if (!c.e164) return "invalid_number";
    const [suppressed, consents, prospect, last, attempts] = await Promise.all([
      consent.isSuppressed(prisma, { e164: c.e164 }, "ai_call"),
      c.contactId
        ? prisma.consent.findMany({
            where: { contactId: c.contactId, channel: "ai_call" },
            select: {
              id: true,
              channel: true,
              purpose: true,
              basis: true,
              expiresAt: true,
              withdrawnAt: true,
            },
          })
        : Promise.resolve([]),
      c.contactId
        ? prisma.contact
            .count({
              where: {
                id: c.contactId,
                OR: [{ source: "apify" }, { leads: { some: { source: "apify" } } }],
              },
            })
            .then((n) => n > 0)
        : Promise.resolve(false),
      // Attempt limits are per number per campaign (§3.1), so a new campaign starts at zero.
      ctx.campaignId
        ? prisma.call.findFirst({
            where: { channel: "ai", campaignId: ctx.campaignId, e164: c.e164 },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          })
        : Promise.resolve(null),
      ctx.campaignId
        ? prisma.call.count({ where: { campaignId: ctx.campaignId, e164: c.e164 } })
        : Promise.resolve(0),
    ]);
    return rejectionReason(
      {
        e164: c.e164,
        duplicate,
        realCustomersEnabled: ctx.realCustomers,
        isTestNumber: ctx.testNumbers.includes(c.e164),
        suppressed,
        prospect,
        consents,
        attempts,
        lastAttemptAt: c.lastAttemptAt ?? last?.createdAt ?? null,
        withinOutboundHours: ctx.withinHours,
      },
      ctx.now,
      ctx.rules,
    );
  }

  async function checkContext(now: Date) {
    const [compliance, hours, rules] = await Promise.all([
      settings.compliance(),
      settings.hours(),
      settings.aiCalls(),
    ]);
    return {
      now,
      testNumbers: compliance.testNumbers,
      realCustomers: compliance.aiCallsToCustomers,
      withinHours: isWithinOutboundHours(hours, now),
      rules,
      hours,
    };
  }

  /** The variables one campaign row carries into the call (input variables on the agent). */
  async function cohortUser(
    m: {
      id: string;
      e164: string | null;
      name: string;
      language: string;
      leadId: string | null;
      contactId: string | null;
    },
    now: Date,
  ): Promise<SarvamCohortUser> {
    const lead = m.leadId
      ? await prisma.lead.findUnique({ where: { id: m.leadId }, select: { serviceInterest: true } })
      : null;
    const whatsapp = m.contactId ? await hasWhatsappConsent(m.contactId, now) : false;
    const services = (lead?.serviceInterest ?? []).filter((s) => s !== "not-sure").map(serviceName);
    return {
      user_phone_number: m.e164 ?? "",
      user_identifier: m.id,
      app_variables: {
        member_id: m.id,
        lead_id: m.leadId ?? "",
        name: m.name.split(/\s+/)[0] || "there",
        service_interest: services.length ? services.join(" and ") : "your enquiry",
        language: sarvamLanguage(m.language),
        whatsapp_consent: whatsapp ? "yes" : "no",
        transfer_allowed: "no",
      },
      app_overrides: { initial_language_name: sarvamLanguage(m.language) },
    };
  }

  async function hasWhatsappConsent(contactId: string, now: Date) {
    const n = await prisma.consent.count({
      where: {
        contactId,
        channel: "whatsapp",
        withdrawnAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    return n > 0;
  }

  /** Sarvam calls a number once per launch; reserved spend keeps a launch inside the cap (§4.1). */
  async function assertBudget(rows: number, now: Date) {
    const today = (await budget.today(now)).sarvam;
    const reserved = rows * SARVAM_MAX_CALL_MICRO_INR;
    const spent = Math.round(today.spent * 1_000_000);
    const cap = Math.round(today.cap * 1_000_000);
    if (budgetState(spent, cap) === "exhausted")
      throw new AppError(
        "conflict",
        "Today's Sarvam budget is used up. AI calls stop until tomorrow or until an admin raises the cap.",
      );
    if (spent + reserved > cap)
      throw new AppError(
        "conflict",
        `These calls could cost up to ₹${String(reserved / 1_000_000)}, more than today's remaining Sarvam budget of ₹${String((cap - spent) / 1_000_000)}.`,
      );
  }

  /** Ends a campaign in Leadbase: no row waits for a call or a retry any more. */
  async function closeCampaign(campaignId: string, status: "ended" | "cancelled") {
    await prisma.campaignMember.updateMany({
      where: { campaignId, status: { in: ["accepted", "queued", "retry_wait"] } },
      data: { status: "done", nextAttemptAt: null },
    });
    await prisma.campaign.updateMany({
      where: { id: campaignId, status: { notIn: ["ended", "cancelled"] } },
      data: { status, endedAt: new Date() },
    });
  }

  async function dial(campaignId: string, memberIds: string[], cohortName: string, now: Date) {
    const sarvam = requireSarvam();
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    if (!campaign.providerCampaignId)
      throw new AppError("conflict", "The campaign is not launched.");
    const members = await prisma.campaignMember.findMany({ where: { id: { in: memberIds } } });
    const users = [];
    for (const m of members) users.push(await cohortUser(m, now));
    try {
      await sarvam.streamCohort(campaign.providerCampaignId, cohortName, users);
    } catch (err) {
      throw providerError("Sarvam", err);
    }
    await prisma.campaignMember.updateMany({
      where: { id: { in: memberIds } },
      data: {
        status: "queued",
        lastAttemptAt: now,
        nextAttemptAt: null,
        attempts: { increment: 1 },
      },
    });
  }

  return {
    /**
     * Validates a call list and stores it as a draft campaign with every row and its result, so
     * the report shows why each rejected row was rejected (§11.3 step 2). Nothing is dialled yet.
     */
    async prepare(input: CallListInput, meta: AuditMeta, now = new Date()) {
      const candidates =
        input.source === "upload"
          ? await fromUpload(await readCallList(input))
          : await fromLeads(input.leadIds);
      if (candidates.length === 0) throw new AppError("validation_failed", "The list has no rows.");
      const ctx = await checkContext(now);
      const seen = new Set<string>();
      const results: { c: Candidate; reason: CallRejectionReason | null }[] = [];
      for (const c of candidates) results.push({ c, reason: await check(c, seen, ctx) });
      const accepted = results.filter((r) => !r.reason);
      const testOnly =
        accepted.length > 0 &&
        accepted.every((r) => r.c.e164 && ctx.testNumbers.includes(r.c.e164));

      return prisma.$transaction(async (tx) => {
        let fileId: string | null = null;
        if (input.source === "upload") {
          const bytes = Buffer.from(
            input.content,
            /\.xlsx$/i.test(input.fileName) ? "base64" : "utf8",
          );
          const key = `call-lists/${now.toISOString().slice(0, 7)}/${createHash("sha256").update(bytes).digest("hex")}`;
          await deps.store.put(
            key,
            bytes,
            /\.xlsx$/i.test(input.fileName)
              ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              : "text/csv",
          );
          const file = await tx.file.upsert({
            where: { key },
            create: {
              bucket: deps.store.bucket,
              key,
              mime: /\.xlsx$/i.test(input.fileName)
                ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                : "text/csv",
              size: bytes.length,
              sha256: createHash("sha256").update(bytes).digest("hex"),
              purpose: "import",
            },
            update: {},
          });
          fileId = file.id;
        }
        const campaign = await tx.campaign.create({
          data: {
            name: input.name,
            kind: "ai_call",
            status: "draft",
            testOnly,
            createdById: meta.actorId ?? null,
            callList: {
              create: {
                source: input.source,
                fileId,
                fileName: input.source === "upload" ? input.fileName : null,
                rowCount: results.length,
                acceptedCount: accepted.length,
                rejectedCount: results.length - accepted.length,
              },
            },
            members: {
              create: results.map(({ c, reason }) => ({
                rowNumber: c.row,
                contactId: c.contactId,
                leadId: c.leadId,
                rawPhone: c.rawPhone.slice(0, 40),
                e164: c.e164,
                name: c.name.slice(0, 120),
                language: c.language,
                status: reason ? "rejected" : "accepted",
                rejectionReason: reason,
              })),
            },
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "ai_campaign.prepared",
          entity: "campaign",
          entityId: campaign.id,
          after: {
            source: input.source,
            rows: results.length,
            accepted: accepted.length,
            testOnly,
          },
        });
        return this.get(campaign.id, tx);
      });
    },

    /**
     * Sends the accepted rows to Sarvam (§11.3 step 3). Every row is checked again, because
     * consent, suppression and the hours can change between preparing and launching.
     */
    async launch(campaignId: string, meta: AuditMeta, now = new Date()) {
      const sarvam = requireSarvam();
      const claimed = await prisma.campaign.updateMany({
        where: { id: campaignId, status: "draft" },
        data: { status: "launching" },
      });
      if (!claimed.count) {
        if (!(await prisma.campaign.findUnique({ where: { id: campaignId } })))
          throw notFound("Campaign");
        throw new AppError("conflict", "This campaign has already been launched.");
      }
      try {
        const ctx = await checkContext(now);
        const members = await prisma.campaignMember.findMany({
          where: { campaignId, status: "accepted" },
          orderBy: { rowNumber: "asc" },
        });
        const seen = new Set<string>();
        const ready: string[] = [];
        for (const m of members) {
          const reason = await check(
            {
              row: m.rowNumber,
              rawPhone: m.rawPhone,
              e164: m.e164,
              name: m.name,
              language: m.language,
              contactId: m.contactId,
              leadId: m.leadId,
            },
            seen,
            ctx,
          );
          if (reason)
            await prisma.campaignMember.update({
              where: { id: m.id },
              data: { status: "rejected", rejectionReason: reason },
            });
          else ready.push(m.id);
        }
        if (!ready.length)
          throw new AppError(
            "conflict",
            "No rows can be called now; see the reasons in the report.",
          );
        const testOnly = (
          await prisma.campaignMember.findMany({
            where: { id: { in: ready } },
            select: { e164: true },
          })
        ).every((m) => m.e164 && ctx.testNumbers.includes(m.e164));
        await assertBudget(ready.length, now);

        const endsAt = new Date(now.getTime() + CAMPAIGN_DAYS * DAY_MS);
        const schedule = campaignSchedule(testOnly, ctx.hours);
        let provider: { campaignId: string; status: string };
        try {
          provider = await sarvam.createCampaign({
            name: `leadbase-${campaignId}`,
            description: "Leadbase AI callback campaign",
            end: endsAt,
            schedule,
            metadata: { campaignId },
          });
        } catch (err) {
          throw providerError("Sarvam", err);
        }
        await prisma.campaign.update({
          where: { id: campaignId },
          data: {
            providerCampaignId: provider.campaignId,
            testOnly,
            launchedAt: now,
            endsAt,
            settings: { schedule, retries: "leadbase", maxAttempts: ctx.rules.maxAttempts },
          },
        });
        await dial(campaignId, ready, "attempt-1", now);
        const campaign = await prisma.campaign.update({
          where: { id: campaignId },
          data: { status: "running", error: null },
        });
        await writeAudit(prisma, {
          ...meta,
          action: "ai_campaign.launched",
          entity: "campaign",
          entityId: campaignId,
          after: { rows: ready.length, testOnly, providerCampaignId: provider.campaignId },
        });
        return campaign;
      } catch (err) {
        const current = await prisma.campaign.findUnique({ where: { id: campaignId } });
        // Before Sarvam has the campaign, the draft can be fixed and launched again.
        await prisma.campaign.update({
          where: { id: campaignId },
          data: current?.providerCampaignId
            ? {
                status: "failed",
                error: err instanceof Error ? err.message.slice(0, 300) : "Failed",
              }
            : {
                status: "draft",
                error: err instanceof Error ? err.message.slice(0, 300) : "Failed",
              },
        });
        throw err;
      }
    },

    async cancel(campaignId: string, meta: AuditMeta) {
      const c = await prisma.campaign.findUnique({ where: { id: campaignId } });
      if (!c) throw notFound("Campaign");
      if (["ended", "cancelled"].includes(c.status))
        throw new AppError("conflict", "This campaign has already finished.");
      if (c.providerCampaignId) {
        const sarvam = requireSarvam();
        try {
          // Sarvam refuses any action on a finished campaign (HTTP 422), for example one
          // cancelled in its dashboard. Then there is nothing left to stop there.
          const remote = await sarvam.getCampaignStatus(c.providerCampaignId);
          if (!SARVAM_FINISHED_STATUSES.includes(remote))
            await sarvam.cancelCampaign(c.providerCampaignId);
        } catch (err) {
          throw providerError("Sarvam", err);
        }
      }
      await closeCampaign(campaignId, "cancelled");
      await writeAudit(prisma, {
        ...meta,
        action: "ai_campaign.cancelled",
        entity: "campaign",
        entityId: campaignId,
      });
      return prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    },

    async list() {
      const rows = await prisma.campaign.findMany({
        where: { kind: "ai_call" },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          callList: true,
          createdBy: { select: { id: true, name: true } },
          _count: { select: { calls: true } },
        },
      });
      return rows.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        testOnly: c.testOnly,
        error: c.error,
        createdAt: c.createdAt,
        launchedAt: c.launchedAt,
        endedAt: c.endedAt,
        createdBy: c.createdBy,
        rows: c.callList?.rowCount ?? 0,
        accepted: c.callList?.acceptedCount ?? 0,
        rejected: c.callList?.rejectedCount ?? 0,
        calls: c._count.calls,
      }));
    },

    async get(campaignId: string, db: PrismaClient | Tx = prisma) {
      const c = await db.campaign.findUnique({
        where: { id: campaignId },
        include: {
          callList: true,
          createdBy: { select: { id: true, name: true } },
          members: { orderBy: { rowNumber: "asc" } },
          calls: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              memberId: true,
              status: true,
              outcome: true,
              summary: true,
              durationSec: true,
              createdAt: true,
              leadId: true,
            },
          },
        },
      });
      if (!c) throw notFound("Campaign");
      return c;
    },

    /**
     * The on-start hook (§11.3 step 4): context the agent needs before it speaks. Returns null when
     * the member is unknown, so the hook answers 404 and the call keeps its default variables.
     */
    async callContext(memberId: string, now = new Date()) {
      const m = await prisma.campaignMember.findUnique({
        where: { id: memberId },
        include: { contact: { select: { name: true } } },
      });
      if (!m) return null;
      const [hours, rules] = await Promise.all([settings.hours(), settings.aiCalls()]);
      return {
        name: (m.contact?.name ?? m.name).split(/\s+/)[0] || "there",
        whatsapp_consent:
          m.contactId && (await hasWhatsappConsent(m.contactId, now)) ? "yes" : "no",
        transfer_allowed: transferAllowed(hours, rules, now) ? "yes" : "no",
      };
    },

    /**
     * One stored Sarvam attempt (§11.3 step 7): the call record, the member's status and next
     * attempt, the budget, and for a conversation the outcome on the lead, tasks and suppression.
     */
    async processEvent({ eventId }: { eventId: string }) {
      const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.status === "processed") return;
      const a = event.payload as unknown as SarvamAttempt;
      try {
        await this.recordAttempt(a);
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

    async recordAttempt(a: SarvamAttempt) {
      const member = await prisma.campaignMember.findUnique({
        where: { id: a.user_identifier },
        include: { campaign: true },
      });
      if (!member) {
        logger.warn({ attemptId: a.attempt_id }, "sarvam attempt for an unknown member");
        return;
      }
      const result = mapAttempt(a);
      const rules = await settings.aiCalls();
      const startedAt = a.start_datetime ? new Date(a.start_datetime) : null;
      const endedAt = a.end_datetime ? new Date(a.end_datetime) : null;
      const durationSec = a.duration ? Math.round(a.duration) : null;
      const cost = sarvamCallCostMicroInr(result.status === "connected" ? durationSec : null);
      const now = new Date();

      const out = await prisma.$transaction(async (tx) => {
        const existing = await tx.call.findUnique({ where: { providerCallId: a.attempt_id } });
        if (existing) return null;
        const call = await tx.call.create({
          data: {
            channel: "ai",
            direction: "outbound",
            contactId: member.contactId,
            leadId: member.leadId,
            campaignId: member.campaignId,
            memberId: member.id,
            numberSeries: "ordinary",
            providerCallId: a.attempt_id,
            interactionId: a.interaction_id,
            e164: member.e164 ?? a.user_phone_number,
            status: result.status,
            outcome: result.outcome,
            summary: outputVar(a, "summary")?.slice(0, 2000) ?? null,
            serviceInterest: outputVar(a, "service_interest")?.slice(0, 200) ?? null,
            timeline: outputVar(a, "timeline")?.slice(0, 200) ?? null,
            preferredTime: outputVar(a, "preferred_time")?.slice(0, 200) ?? null,
            language: crmLanguage(outputVar(a, "language")),
            variables: (a.output_agent_variables ?? a.final_agent_variables ?? undefined) as
              Prisma.InputJsonValue | undefined,
            failureReason:
              a.failure_reason && a.failure_reason !== "NO_FAILURE_REASON"
                ? a.failure_reason.slice(0, 200)
                : null,
            startedAt,
            answeredAt: result.status === "connected" ? startedAt : null,
            endedAt,
            durationSec,
            recordingDecision:
              result.status === "connected" ? (rules.storeRecordings ? "record" : "skip") : null,
            mediaStatus: a.interaction_id ? "pending" : null,
            costMicroInr: cost,
          },
        });
        if (a.interaction_transcript?.length) {
          const turns = a.interaction_transcript.map((t) => ({
            role: t.role === "user" ? "user" : "agent",
            text: t.en_text,
          }));
          await tx.callTranscript.create({
            data: {
              callId: call.id,
              turns,
              text: turns.map((t) => `${t.role}: ${t.text}`).join("\n"),
              source: "webhook",
            },
          });
        }
        const retryAt =
          result.retryable && member.campaign.endsAt
            ? nextAttemptAt(
                member.attempts,
                member.lastAttemptAt ?? now,
                member.campaign.endsAt,
                rules,
              )
            : null;
        await tx.campaignMember.update({
          where: { id: member.id },
          data: retryAt
            ? {
                status: "retry_wait",
                nextAttemptAt: retryAt,
                outcome: result.outcome ?? result.status,
              }
            : {
                status: result.status === "connected" ? "done" : "failed",
                nextAttemptAt: null,
                outcome: result.outcome ?? result.status,
              },
        });
        if (result.status === "connected") await applyOutcome(tx, call, member);
        return call;
      });
      if (!out) return;
      await budget.record("sarvam", cost, now);
      if (result.outcome === "opted_out" && member.contactId) {
        // Every channel at once (§3.2), with its own audit row.
        await consent.stopAll(member.contactId, "Asked the AI caller to stop calling", {
          actorId: null,
        });
      }
      await this.closeIfFinished(member.campaignId);
    },

    /** Ends a campaign once no row is waiting for a call or a retry. */
    async closeIfFinished(campaignId: string) {
      const open = await prisma.campaignMember.count({
        where: { campaignId, status: { in: ["queued", "retry_wait"] } },
      });
      if (open === 0)
        await prisma.campaign.updateMany({
          where: { id: campaignId, status: "running" },
          data: { status: "ended", endedAt: new Date() },
        });
    },

    /**
     * Places due second attempts, at least 24 hours after the first (§3.1). Every row is checked
     * again first, and the budget cap stops the sweep at 100% (§4.1). Runs every minute.
     */
    async sweepRetries(now = new Date()) {
      const due = await prisma.campaignMember.findMany({
        where: {
          status: "retry_wait",
          nextAttemptAt: { lte: now },
          campaign: { status: "running" },
        },
        take: 200,
      });
      const byCampaign = new Map<string, typeof due>();
      for (const m of due)
        byCampaign.set(m.campaignId, [...(byCampaign.get(m.campaignId) ?? []), m]);
      const ctx = await checkContext(now);
      for (const [campaignId, members] of byCampaign) {
        // A campaign stopped in Sarvam's dashboard refuses new rows; close it here to match.
        const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
        if (campaign.providerCampaignId && deps.sarvam) {
          let remote: string;
          try {
            remote = await deps.sarvam.getCampaignStatus(campaign.providerCampaignId);
          } catch (err) {
            logger.warn({ err, campaignId }, "sarvam campaign status unavailable; retry waits");
            continue;
          }
          if (SARVAM_FINISHED_STATUSES.includes(remote)) {
            await closeCampaign(campaignId, remote === "cancelled" ? "cancelled" : "ended");
            continue;
          }
        }
        const ready: string[] = [];
        for (const m of members) {
          const reason = await check(
            {
              row: m.rowNumber,
              rawPhone: m.rawPhone,
              e164: m.e164,
              name: m.name,
              language: m.language,
              contactId: m.contactId,
              leadId: m.leadId,
              lastAttemptAt: m.lastAttemptAt,
            },
            new Set(),
            { ...ctx, campaignId },
          );
          if (reason)
            await prisma.campaignMember.update({
              where: { id: m.id },
              data: { status: "failed", rejectionReason: reason, nextAttemptAt: null },
            });
          else ready.push(m.id);
        }
        if (ready.length) {
          try {
            await assertBudget(ready.length, now);
            await dial(campaignId, ready, `attempt-2-${now.toISOString().slice(0, 16)}`, now);
          } catch (err) {
            // Over budget or Sarvam unavailable: the rows wait and the next sweep tries again.
            logger.warn({ err, campaignId }, "ai call retry not placed");
          }
        }
        await this.closeIfFinished(campaignId);
      }
      await prisma.campaign.updateMany({
        where: { status: "running", endsAt: { lt: now } },
        data: { status: "ended", endedAt: now },
      });
    },

    /**
     * Copies a call's recording and transcript from Sarvam's Analytics API to R2 (§11.3 step 7).
     * The recording is stored only while "Store AI call recordings" is on (step 8); the transcript
     * is stored either way. Sarvam builds both after the call, so this retries a few times.
     */
    async fetchMedia(callId: string) {
      const sarvam = requireSarvam();
      const call = await prisma.call.findUnique({
        where: { id: callId },
        include: { transcript: true, recordings: true },
      });
      if (!call?.interactionId || call.mediaStatus === "done") return;
      const [rules, recording] = await Promise.all([settings.aiCalls(), settings.recording()]);
      try {
        const month = call.createdAt.toISOString().slice(0, 7);
        if (
          rules.storeRecordings &&
          call.recordingDecision === "record" &&
          call.recordings.length === 0
        ) {
          const wav = await sarvam.getRecording(call.interactionId);
          if (!wav) throw new Error("The recording is not ready yet.");
          const key = `recordings/ai/${month}/${call.id}.wav`;
          await deps.store.put(key, wav, "audio/wav");
          const file = await prisma.file.upsert({
            where: { key },
            create: {
              bucket: deps.store.bucket,
              key,
              mime: "audio/wav",
              size: wav.length,
              sha256: createHash("sha256").update(wav).digest("hex"),
              purpose: "recording",
            },
            update: {},
          });
          await prisma.callRecording.create({
            data: {
              callId: call.id,
              fileId: file.id,
              durationSec: call.durationSec,
              deleteAfter: new Date(Date.now() + recording.retentionDays * DAY_MS),
            },
          });
        }
        const messages = await sarvam.getTranscript(call.interactionId);
        if (messages.length) {
          const turns = messages.map((m) => ({
            role: m.role === "user" ? "user" : "agent",
            text: m.content,
            language: m.language_name,
          }));
          const text = turns.map((t) => `${t.role}: ${t.text}`).join("\n");
          const key = `transcripts/ai/${month}/${call.id}.json`;
          const body = Buffer.from(JSON.stringify(turns));
          await deps.store.put(key, body, "application/json");
          const file = await prisma.file.upsert({
            where: { key },
            create: {
              bucket: deps.store.bucket,
              key,
              mime: "application/json",
              size: body.length,
              sha256: createHash("sha256").update(body).digest("hex"),
              purpose: "transcript",
            },
            update: {},
          });
          await prisma.callTranscript.upsert({
            where: { callId: call.id },
            create: { callId: call.id, turns, text, source: "analytics", fileId: file.id },
            update: { turns, text, source: "analytics", fileId: file.id },
          });
        } else if (!call.transcript) {
          throw new Error("The transcript is not ready yet.");
        }
        await prisma.call.update({ where: { id: call.id }, data: { mediaStatus: "done" } });
        await announceRecording(call.id);
      } catch (err) {
        const attempts = call.mediaAttempts + 1;
        await prisma.call.update({
          where: { id: call.id },
          data: {
            mediaAttempts: attempts,
            mediaStatus: attempts >= MEDIA_MAX_ATTEMPTS ? "failed" : "pending",
          },
        });
        logger.warn({ err, callId }, "ai call media fetch failed");
      }
    },

    /** Calls whose recording or transcript is still to fetch, oldest first (worker sweep). */
    async pendingMedia(now = new Date()) {
      return prisma.call.findMany({
        where: {
          mediaStatus: "pending",
          // Sarvam builds the stitched recording after the call; give it a minute.
          OR: [{ endedAt: null }, { endedAt: { lte: new Date(now.getTime() - 60_000) } }],
        },
        orderBy: { createdAt: "asc" },
        take: 20,
        select: { id: true },
      });
    },

    /** A stored AI call recording, for playback after the permission check (§3.4). */
    async recording(callId: string) {
      const rules = await settings.aiCalls();
      if (!rules.storeRecordings) throw new AppError("not_found", "Recordings are not stored.");
      const rec = await prisma.callRecording.findFirst({
        where: { callId },
        orderBy: { segmentNo: "asc" },
        include: { file: true },
      });
      if (!rec?.file || rec.status !== "stored") throw notFound("Recording");
      return { file: rec.file, bytes: await deps.store.get(rec.file.key) };
    },
  };

  /** The lead owner, or the next on-duty agent, gets an in-app note when a recording is ready. */
  async function announceRecording(callId: string) {
    const call = await prisma.call.findUnique({
      where: { id: callId },
      include: { lead: { select: { id: true, ownerId: true } }, recordings: { take: 1 } },
    });
    if (!call?.lead?.ownerId || !call.recordings.length) return;
    await notifications.notify(prisma, {
      userId: call.lead.ownerId,
      kind: "ai_call_result",
      title: "AI call recording ready",
      body: call.outcome
        ? aiCallOutcomeLabels[call.outcome as keyof typeof aiCallOutcomeLabels]
        : null,
      link: leadLink(call.lead.id),
    });
  }

  /**
   * The outcome on the lead and tasks (§11.3 step 7). "booked" means the person gave a preferred
   * time for a discovery call; staff confirm it (§11.6), so it creates a task and does not move
   * the lead to "Discovery booked". A callback creates a callback task. The note keeps the summary.
   */
  async function applyOutcome(
    tx: Tx,
    call: {
      id: string;
      outcome: string | null;
      summary: string | null;
      preferredTime: string | null;
      timeline: string | null;
    },
    member: { contactId: string | null; leadId: string | null; name: string },
  ) {
    if (!member.contactId) return;
    const lead = member.leadId
      ? await tx.lead.findUnique({
          where: { id: member.leadId },
          select: { id: true, ownerId: true, stage: true },
        })
      : null;
    const label = call.outcome
      ? aiCallOutcomeLabels[call.outcome as keyof typeof aiCallOutcomeLabels]
      : "No outcome recorded";
    const parts = [`AI call: ${label}.`];
    if (call.summary) parts.push(call.summary);
    if (call.preferredTime) parts.push(`Preferred time: ${call.preferredTime}.`);
    if (call.timeline) parts.push(`Timeline: ${call.timeline}.`);
    await tx.note.create({
      data: {
        contactId: member.contactId,
        leadId: lead?.id ?? null,
        body: parts.join(" ").slice(0, 4000),
      },
    });
    if (lead && lead.stage === "new" && call.outcome && call.outcome !== "wrong_number") {
      await tx.lead.update({ where: { id: lead.id }, data: { stage: "contacted" } });
      await tx.leadStageHistory.create({
        data: { leadId: lead.id, fromStage: "new", toStage: "contacted" },
      });
    }
    const taskFor = async (type: "callback" | "meeting", title: string) => {
      const assigneeId = lead?.ownerId ?? (await pickAssignee(tx));
      if (!assigneeId) return;
      const task = await tx.task.create({
        data: {
          type,
          title: `${title}${call.preferredTime ? ` (${call.preferredTime})` : ""}`.slice(0, 200),
          // The preferred time is free text; staff set the real time when they confirm it.
          dueAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
          assigneeId,
          contactId: member.contactId,
          leadId: lead?.id ?? null,
        },
      });
      if (lead)
        await tx.lead.update({ where: { id: lead.id }, data: { nextActionAt: task.dueAt } });
      await notifications.notify(tx, {
        userId: assigneeId,
        kind: "ai_call_result",
        title: `${title}: ${member.name || "a contact"}`,
        body: call.summary?.slice(0, 200) ?? null,
        link: lead ? leadLink(lead.id) : null,
      });
    };
    if (call.outcome === "booked") await taskFor("meeting", "Confirm discovery call");
    else if (call.outcome === "callback" || call.outcome === "transferred")
      await taskFor(
        "callback",
        call.outcome === "callback" ? "Call back" : "Follow up transferred AI call",
      );
  }
}

export type AiCallService = ReturnType<typeof createAiCallService>;

/** Channels a stop request ends, for the record (§3.2). */
export const STOP_CHANNELS = consentChannels;
