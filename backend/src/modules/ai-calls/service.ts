import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  aiCallOutcomeLabels,
  aiCallLanguages,
  aiProgrammeSchema,
  consentChannels,
  districtsByState,
  websiteRuleSchema,
  istDate,
  istDayStart,
  istNextDayStart,
  parseClock,
  serviceName,
  type CallRejectionReason,
  type AiProgrammeInput,
} from "@leadbase/shared";
import type { ObjectStore } from "../../integrations/r2.js";
import {
  SARVAM_FINISHED_STATUSES,
  type SarvamAttempt,
  type SarvamClient,
  type SarvamDndClient,
  type SarvamCohortUser,
} from "../../integrations/sarvam.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound, providerError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { toE164 } from "../../lib/phone.js";
import { pickAssignee } from "../assignment/service.js";
import {
  AUTO_PAUSE_MIN_ATTEMPTS,
  AUTO_PAUSE_MIN_CONNECTED,
  chooseCallerNumber,
} from "../dialer/rules.js";
import {
  lockPromotionalNumber,
  ordinaryPromotionalUsage,
  promotionalStopKey,
} from "../dialer/promotional-usage.js";
import {
  SARVAM_MAX_CALL_MICRO_INR,
  sarvamCallCostMicroInr,
  type BudgetService,
} from "../budget/service.js";
import type { ConsentService } from "../consent/service.js";
import { leadLink } from "../leads/service.js";
import type { NotificationService } from "../notifications/service.js";
import { addWorkingHours } from "../sales-routing/rules.js";
import type { SalesRoutingService } from "../sales-routing/service.js";
import type { SettingsService } from "../settings/service.js";
import { targetingWhere } from "../sourcing/allocation.js";
import { closeSamePhone } from "../sourcing/outcomes.js";
import type { SourcingService } from "../sourcing/service.js";
import { budgetState } from "../whatsapp/rules.js";
import { readCallList, type CallListRow } from "./call-list.js";
import { syncSarvamDnd } from "./dnd.js";
import {
  aiCallingHours,
  campaignSchedule,
  coldCallingHours,
  crmLanguage,
  isWithinOutboundHours,
  mapAttempt,
  mapColdAttempt,
  nextAttemptAt,
  nextCallingSlot,
  outputVar,
  preferredTimeAt,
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
  prospectId?: string | null;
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
    salesRouting: SalesRoutingService;
    sourcing: SourcingService;
    sarvam: SarvamClient | null;
    sarvamDnd?: SarvamDndClient;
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
      programmeId?: string | null;
      callerAvailable?: boolean;
      preparing?: boolean;
      db?: Tx;
    },
  ): Promise<CallRejectionReason | null> {
    const duplicate = c.e164 ? seen.has(c.e164) : false;
    if (c.e164) seen.add(c.e164);
    if (!c.e164 || !/^\+91\d{10}$/.test(c.e164)) return "invalid_number";
    const db = ctx.db ?? prisma;
    const day = istDate(ctx.now);
    const [
      suppressed,
      consents,
      prospect,
      last,
      attempts,
      activeInAnotherCampaign,
      recentlyCalled,
      aiProspect,
    ] = await Promise.all([
      consent.isSuppressed(db, { e164: c.e164 }, "ai_call"),
      c.contactId
        ? db.consent.findMany({
            where: {
              contactId: c.contactId,
              OR: [{ channel: "ai_call" }, { basis: "relationship" }],
            },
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
      ctx.programmeId
        ? Promise.resolve(false)
        : db.prospect.count({ where: { e164: c.e164 } }).then(
            async (n) =>
              n > 0 ||
              Boolean(
                c.contactId &&
                (await db.contact
                  .count({
                    where: {
                      id: c.contactId,
                      OR: [{ source: "apify" }, { leads: { some: { source: "apify" } } }],
                    },
                  })
                  .then((n) => n > 0)),
              ),
          ),
      // Attempt limits are per number per campaign (§3.1), so a new campaign starts at zero.
      ctx.campaignId
        ? db.call.findFirst({
            where: { channel: "ai", campaignId: ctx.campaignId, e164: c.e164 },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          })
        : Promise.resolve(null),
      ctx.programmeId && c.prospectId
        ? db.call.count({ where: { channel: "ai", prospectId: c.prospectId } })
        : ctx.campaignId
          ? db.call.count({ where: { campaignId: ctx.campaignId, e164: c.e164 } })
          : Promise.resolve(0),
      db.campaignMember
        .count({
          where: {
            e164: c.e164,
            campaignId: ctx.campaignId ? { not: ctx.campaignId } : undefined,
            campaign: { kind: "ai_call", status: { in: ["launching", "running", "failed"] } },
            OR: [{ budgetHeldDay: { not: null } }, { status: { in: ["queued", "retry_wait"] } }],
          },
        })
        .then(Boolean),
      db.call
        .count({
          where: {
            e164: c.e164,
            OR: [
              {
                AND: [
                  { OR: [{ outcome: null }, { outcome: { not: "voicemail" } }] },
                  {
                    OR: [
                      { answeredAt: { gte: istDayStart(day), lt: istNextDayStart(day) } },
                      {
                        status: "connected",
                        answeredAt: null,
                        OR: [
                          { startedAt: { gte: istDayStart(day), lt: istNextDayStart(day) } },
                          {
                            startedAt: null,
                            createdAt: { gte: istDayStart(day), lt: istNextDayStart(day) },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              {
                channel: "ai",
                OR: [
                  { startedAt: { gte: new Date(ctx.now.getTime() - DAY_MS), lte: ctx.now } },
                  {
                    startedAt: null,
                    createdAt: { gte: new Date(ctx.now.getTime() - DAY_MS), lte: ctx.now },
                  },
                ],
                ...(ctx.programmeId
                  ? { NOT: { campaign: { is: { programmeId: ctx.programmeId } } } }
                  : ctx.campaignId
                    ? { campaignId: { not: ctx.campaignId } }
                    : {}),
              },
            ],
          },
        })
        .then(Boolean),
      c.prospectId
        ? db.prospect
            .count({
              where: { id: c.prospectId, operation: "ai", status: { in: ["pool", "retry"] } },
            })
            .then(Boolean)
        : Promise.resolve(false),
    ]);
    return rejectionReason(
      {
        e164: c.e164,
        duplicate,
        activeInAnotherCampaign,
        recentlyCalled,
        realCustomersEnabled: ctx.realCustomers,
        isTestNumber: ctx.testNumbers.includes(c.e164),
        suppressed,
        prospect,
        programme: Boolean(ctx.programmeId),
        callerAvailable: ctx.callerAvailable,
        aiProspect,
        consents,
        attempts,
        lastAttemptAt: c.lastAttemptAt ?? last?.createdAt ?? null,
        withinOutboundHours: ctx.preparing || ctx.withinHours,
      },
      ctx.now,
      ctx.rules,
    );
  }

  async function checkContext(now: Date, cold = false) {
    const [compliance, hours, rules] = await Promise.all([
      settings.compliance(),
      settings.hours(),
      settings.aiCalls(),
    ]);
    const effectiveHours = aiCallingHours(hours, rules);
    const callingHours = cold ? coldCallingHours(effectiveHours) : effectiveHours;
    return {
      now,
      testNumbers: compliance.testNumbers,
      realCustomers: compliance.aiCallsToCustomers,
      sarvamOrdinaryUntil140: compliance.sarvamOrdinaryUntil140,
      withinHours: isWithinOutboundHours(callingHours, now),
      rules,
      hours: callingHours,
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

  function coldAgent(input: { appId: string | null; appVersion: number | null }) {
    return input.appId && input.appVersion && input.appId !== deps.sarvam?.appId
      ? { appId: input.appId, appVersion: input.appVersion }
      : null;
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

  async function callerFor(programme: boolean, sarvam: SarvamClient, ordinaryAllowed: boolean) {
    const numbers = await settings.numbers();
    const choice = chooseCallerNumber({
      purpose: programme ? "promotional" : "service",
      ordinary: sarvam.agentNumber ?? null,
      number140: numbers.sarvam140,
      ordinaryAllowed,
    });
    return {
      choice,
      connectionId: choice.series === "140" ? numbers.sarvam140ConnectionId : sarvam.connectionId,
      cap: numbers.caps.sarvam,
    };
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
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-calls.dispatch'))`;
      const open = await tx.campaignMember.findMany({
        where: { campaignId, status: { in: ["accepted", "queued", "retry_wait"] } },
      });
      for (const member of open) {
        await budget.releaseSarvam(tx, member.id, member.budgetHeldDay);
        await tx.campaignMember.update({
          where: { id: member.id },
          data: { status: "not_dialled", nextAttemptAt: null },
        });
      }
      await tx.campaign.updateMany({
        where: { id: campaignId, status: { notIn: ["ended", "cancelled"] } },
        data: { status, endedAt: new Date() },
      });
    });
  }

  async function dial(campaignId: string, memberIds: string[], cohortName: string, now: Date) {
    const sarvam = requireSarvam();
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    if (!campaign.providerCampaignId)
      throw new AppError("conflict", "The campaign is not launched.");
    const ctx = await checkContext(now, Boolean(campaign.programmeId));
    const snapshot = campaign.settings;
    const allowedLanguages =
      snapshot &&
      typeof snapshot === "object" &&
      !Array.isArray(snapshot) &&
      Array.isArray(snapshot.coldLanguages)
        ? snapshot.coldLanguages.filter(
            (language): language is string => typeof language === "string",
          )
        : [];
    if (campaign.programmeId && !allowedLanguages.length)
      throw new AppError(
        "conflict",
        "A cold campaign needs a committed Sarvam agent and languages.",
      );
    const { choice, connectionId, cap } = await callerFor(
      Boolean(campaign.programmeId),
      sarvam,
      ctx.sarvamOrdinaryUntil140,
    );
    const callerAvailable =
      !campaign.programmeId ||
      Boolean(connectionId && campaign.callerId && campaign.callerId === choice.callerId);
    const dispatch = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-calls.dispatch'))`;
        const requested = await tx.campaignMember.findMany({
          where: { id: { in: memberIds }, status: { in: ["accepted", "retry_wait"] } },
          orderBy: { rowNumber: "asc" },
        });
        const active = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
        if (!["launching", "running"].includes(active.status))
          return { ready: [] as typeof requested, deferred: true };
        const ready: typeof requested = [];
        const seen = new Set<string>();
        const promotionalCaller =
          active.purpose === "promotional" && active.numberSeries === "ordinary"
            ? active.callerId
            : null;
        if (promotionalCaller) await lockPromotionalNumber(tx, promotionalCaller, now);
        const {
          attempts,
          connected,
          queued,
          block: stop,
        } = promotionalCaller
          ? await ordinaryPromotionalUsage(tx, promotionalCaller, now, cap)
          : { attempts: 0, connected: 0, queued: 0, block: null };
        const lowerBound =
          attempts < AUTO_PAUSE_MIN_ATTEMPTS
            ? AUTO_PAUSE_MIN_ATTEMPTS
            : Math.floor(connected / AUTO_PAUSE_MIN_CONNECTED) + 1;
        const safeQueued = Math.min(cap, lowerBound);
        let deferred = false;
        if (stop && promotionalCaller) {
          const key = promotionalStopKey(promotionalCaller, now, stop);
          const claimed = await tx.setting.createMany({
            data: [{ key, value: true }],
            skipDuplicates: true,
          });
          if (claimed.count) {
            const admins = await tx.user.findMany({
              where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
              select: { id: true },
            });
            for (const admin of admins)
              await notifications.notify(tx, {
                userId: admin.id,
                kind: "system",
                title: "Sarvam promotional calling paused",
                body:
                  stop === "promotional_paused"
                    ? "Fewer than 5% of today's promotional calls connected."
                    : "The caller number reached its daily cap.",
                link: "/settings/calls/",
              });
          }
        }
        for (const member of requested) {
          const reason = await check({ ...member, row: member.rowNumber }, seen, {
            ...ctx,
            db: tx,
            campaignId,
            programmeId: active.programmeId,
            callerAvailable,
          });
          if (
            !reason &&
            !stop &&
            promotionalCaller &&
            attempts + queued + ready.length >= safeQueued
          ) {
            deferred = true;
            continue;
          }
          if (!reason && !stop && (await budget.holdSarvam(tx, member.id, now))) ready.push(member);
          else
            await tx.campaignMember.update({
              where: { id: member.id },
              data: {
                status: "rejected",
                rejectionReason: reason ?? (stop ? "promotional_cap" : "budget_used"),
              },
            });
        }
        return { ready, deferred };
      },
      { timeout: 60_000 },
    );
    const members = dispatch.ready;
    if (!members.length && dispatch.deferred) return;
    if (!members.length)
      throw new AppError(
        "conflict",
        "No rows can be called within today's budget and calling rules.",
      );
    const users: SarvamCohortUser[] = [];
    for (const m of members) {
      if (!campaign.programmeId) {
        users.push(await cohortUser(m, now));
        continue;
      }
      const language = sarvamLanguage(m.language);
      users.push({
        user_phone_number: m.e164 ?? "",
        user_identifier: m.id,
        app_variables: {
          business_name: m.name === "Unnamed place" ? "" : m.name,
          language,
          allowed_languages: allowedLanguages.map(sarvamLanguage).join(", "),
        },
        app_overrides: { initial_language_name: language },
      });
    }
    const ids = members.map((m) => m.id);
    await prisma.campaignMember.updateMany({
      where: { id: { in: ids }, status: "queued" },
      data: {
        lastAttemptAt: now,
        nextAttemptAt: null,
        attempts: { increment: 1 },
        cohortCheckedAt: null,
        providerCohortId: null,
      },
    });
    try {
      const cohort = await sarvam.streamCohort(campaign.providerCampaignId, cohortName, users);
      await prisma.campaignMember.updateMany({
        where: { id: { in: ids }, status: "queued" },
        data: { providerCohortId: cohort.cohortId },
      });
    } catch (err) {
      throw providerError("Sarvam", err);
    }
  }

  return {
    async programmes() {
      const [programmes, lines, hours] = await Promise.all([
        prisma.aiProgramme.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }] }),
        prisma.businessLine.findMany({
          where: { active: true },
          select: { id: true, name: true, websiteRule: true, industries: true },
          orderBy: { name: "asc" },
        }),
        settings.hours(),
      ]);
      return {
        programmes,
        lines,
        outbound: hours.outbound,
        defaults: {
          appId: deps.sarvam?.appId ?? null,
          appVersion: deps.sarvam?.appVersion ?? null,
        },
      };
    },

    async saveProgramme(id: string | null, input: AiProgrammeInput, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const line = await tx.businessLine.findFirst({ where: { id: input.lineId, active: true } });
        if (!line) throw notFound("Active business line");
        const catalogue = Array.isArray(line.industries) ? line.industries : [];
        const industryIds = new Set(
          catalogue.flatMap((entry) =>
            entry && typeof entry === "object" && "id" in entry ? [entry.id] : [],
          ),
        );
        if (
          input.states.some((state) =>
            state.districts.some((district) => !districtsByState[state.code]?.includes(district)),
          )
        )
          throw new AppError("validation_failed", "Choose districts from their selected state.");
        if (input.industryIds.some((industry) => !industryIds.has(industry)))
          throw new AppError(
            "validation_failed",
            "Choose industries from the programme's business line.",
          );
        if (input.active && !coldAgent(input))
          throw new AppError(
            "validation_failed",
            "Enter the dedicated Sarvam cold-call agent ID and committed version before activating the programme.",
          );
        const { lineId, states, ...fields } = input;
        const data = {
          ...fields,
          allowedLanguages: [...new Set(fields.allowedLanguages)],
          businessLineId: lineId,
          targets: states,
        };
        const programme = id
          ? await tx.aiProgramme.update({ where: { id }, data })
          : await tx.aiProgramme.create({ data });
        await writeAudit(tx, {
          ...meta,
          action: id ? "ai_programme.updated" : "ai_programme.created",
          entity: "ai_programme",
          entityId: programme.id,
          after: data,
        });
        return programme;
      });
    },

    async prepareProgrammes(now = new Date()) {
      if (!deps.sarvam) return;
      const ctx = await checkContext(now, true);
      if (!ctx.withinHours) return;
      const { choice, connectionId } = await callerFor(
        true,
        deps.sarvam,
        ctx.sarvamOrdinaryUntil140,
      );
      if (!choice.callerId || !connectionId) return;
      const day = istDate(now);
      const programmes = await prisma.aiProgramme.findMany({
        where: { active: true, businessLine: { active: true } },
        orderBy: { id: "asc" },
        include: { businessLine: { select: { websiteRule: true } } },
      });
      for (const programme of programmes) {
        if (!coldAgent(programme)) continue;
        await prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-calls.programmes'))`;
            if (
              await tx.campaign.findUnique({
                where: {
                  programmeId_programmeDay: { programmeId: programme.id, programmeDay: day },
                },
              })
            )
              return;
            const target = aiProgrammeSchema.parse({
              ...programme,
              lineId: programme.businessLineId,
              states: programme.targets,
            });
            const prospects = await tx.prospect.findMany({
              where: {
                businessLineId: programme.businessLineId,
                operation: "ai",
                e164: { not: null },
                status: { in: ["pool", "retry"] },
                ...(ctx.realCustomers ? {} : { e164: { in: ctx.testNumbers } }),
                aiCampaignMembers: {
                  none: {
                    campaign: { programmeDay: day },
                    status: { in: ["accepted", "queued", "retry_wait"] },
                  },
                },
                ...targetingWhere(
                  target,
                  websiteRuleSchema.parse(programme.businessLine.websiteRule),
                ),
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              include: {
                calls: {
                  where: { channel: "ai" },
                  orderBy: { createdAt: "desc" },
                  take: 3,
                  select: { createdAt: true, startedAt: true, status: true },
                },
              },
            });
            const candidates = [];
            const seen = new Set<string>();
            let newNumbers = 0;
            for (const p of prospects) {
              if (!p.e164 || seen.has(p.e164)) continue;
              const last = p.calls[0];
              if (last && (p.calls.length >= ctx.rules.maxAttempts || last.status === "connected"))
                continue;
              if (!last && newNumbers >= programme.dailyNew) continue;
              const due =
                last &&
                nextAttemptAt(
                  p.calls.length,
                  last.startedAt ?? last.createdAt,
                  istNextDayStart(day),
                  ctx.rules,
                  ctx.hours,
                );
              if (last && !due) continue;
              if (
                !last &&
                (await check(
                  {
                    row: candidates.length + 1,
                    rawPhone: p.e164,
                    e164: p.e164,
                    name: p.name,
                    language: programme.startingLanguage,
                    contactId: null,
                    leadId: null,
                    prospectId: p.id,
                  },
                  seen,
                  { ...ctx, programmeId: programme.id, callerAvailable: true, db: tx },
                ))
              )
                continue;
              seen.add(p.e164);
              if (!last) newNumbers++;
              const waiting = due && due > now;
              candidates.push({
                rowNumber: candidates.length + 1,
                prospectId: p.id,
                rawPhone: p.e164,
                e164: p.e164,
                name: p.name.slice(0, 120),
                language: programme.startingLanguage,
                status: waiting ? "retry_wait" : "accepted",
                attempts: p.calls.length,
                lastAttemptAt: last?.startedAt ?? last?.createdAt,
                nextAttemptAt: waiting ? due : null,
              });
            }
            if (!candidates.length) return;
            await tx.campaign.create({
              data: {
                name: programme.name,
                programmeId: programme.id,
                programmeDay: day,
                purpose: "promotional",
                status: "launch_pending",
                callList: {
                  create: {
                    source: "programme",
                    rowCount: candidates.length,
                    acceptedCount: candidates.length,
                    rejectedCount: 0,
                  },
                },
                members: { create: candidates },
              },
            });
          },
          { timeout: 60_000 },
        );
      }
    },

    async sweepLaunches(now = new Date()) {
      if (!deps.sarvam) return;
      const ctx = await checkContext(now, true);
      await prisma.campaign.updateMany({
        where: {
          kind: "ai_call",
          status: "launching",
          providerCampaignId: null,
          updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) },
        },
        data: { status: "launch_pending" },
      });
      await prisma.campaign.updateMany({
        where: {
          kind: "ai_call",
          status: "launching",
          providerCampaignId: { not: null },
          updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) },
        },
        data: {
          status: "failed",
          error: "The worker stopped during dispatch. Check the provider before retrying.",
        },
      });
      const pending = await prisma.campaign.findMany({
        where: { kind: "ai_call", status: "launch_pending" },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      for (const campaign of pending) {
        if (campaign.programmeDay && campaign.programmeDay !== istDate(now)) {
          await closeCampaign(campaign.id, "ended");
          continue;
        }
        if (campaign.programmeDay && !ctx.withinHours) continue;
        await this.launch(campaign.id, { actorId: campaign.createdById }, now).catch(() => {
          logger.warn({ campaignId: campaign.id }, "AI campaign launch did not complete");
        });
      }
    },

    async requestLaunch(campaignId: string, meta: AuditMeta) {
      requireSarvam();
      return prisma.$transaction(async (tx) => {
        const claimed = await tx.campaign.updateMany({
          where: { id: campaignId, kind: "ai_call", status: "draft" },
          data: { status: "launch_pending", error: null },
        });
        if (!claimed.count) throw new AppError("conflict", "This campaign is not ready to launch.");
        await writeAudit(tx, {
          ...meta,
          action: "ai_campaign.launch_requested",
          entity: "campaign",
          entityId: campaignId,
        });
        return tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
      });
    },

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
      for (const c of candidates)
        results.push({ c, reason: await check(c, seen, { ...ctx, preparing: true }) });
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
                warning: Object.hasOwn(aiCallLanguages, c.language)
                  ? null
                  : "Unsupported language. The call will start in English.",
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
        where: { id: campaignId, kind: "ai_call", status: { in: ["draft", "launch_pending"] } },
        data: { status: "launching" },
      });
      if (!claimed.count) {
        if (!(await prisma.campaign.findUnique({ where: { id: campaignId } })))
          throw notFound("Campaign");
        throw new AppError("conflict", "This campaign has already been launched.");
      }
      try {
        const batch = await prisma.campaign.findUniqueOrThrow({
          where: { id: campaignId },
          include: { programme: true },
        });
        const ctx = await checkContext(now, Boolean(batch.programmeId));
        const agent = batch.programme ? coldAgent(batch.programme) : null;
        if (batch.programmeId && (!batch.programme?.active || !agent || !ctx.withinHours))
          throw new AppError(
            "conflict",
            "The AI programme needs an active cold agent, committed version and open calling hours.",
          );
        const { choice, connectionId } = await callerFor(
          Boolean(batch.programmeId),
          sarvam,
          ctx.sarvamOrdinaryUntil140,
        );
        const callerAvailable = !batch.programmeId || Boolean(choice.callerId && connectionId);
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
              prospectId: m.prospectId,
            },
            seen,
            { ...ctx, campaignId, programmeId: batch.programmeId, callerAvailable },
          );
          if (reason)
            await prisma.campaignMember.update({
              where: { id: m.id },
              data: { status: "rejected", rejectionReason: reason },
            });
          else ready.push(m.id);
        }
        const waiting = batch.programmeId
          ? await prisma.campaignMember.count({ where: { campaignId, status: "retry_wait" } })
          : 0;
        if (!ready.length && !waiting)
          throw new AppError(
            "conflict",
            "No rows can be called now; see the reasons in the report.",
          );
        const testOnly = (
          await prisma.campaignMember.findMany({
            where: { campaignId, OR: [{ id: { in: ready } }, { status: "retry_wait" }] },
            select: { e164: true },
          })
        ).every((m) => m.e164 && ctx.testNumbers.includes(m.e164));
        if (!batch.programmeId) await assertBudget(ready.length, now);

        const endsAt = batch.programmeId
          ? new Date(
              istDayStart(istDate(now)).getTime() + parseClock(ctx.hours.outbound.end) * 60_000,
            )
          : new Date(now.getTime() + CAMPAIGN_DAYS * DAY_MS);
        const schedule = campaignSchedule(testOnly, ctx.hours);
        let provider: { campaignId: string; status: string };
        try {
          provider = await sarvam.createCampaign({
            name: `leadbase-${campaignId}`,
            description: batch.programmeId
              ? "Leadbase AI outreach programme"
              : "Leadbase AI callback campaign",
            end: endsAt,
            schedule,
            metadata: { campaignId },
            caller:
              choice.callerId && connectionId
                ? { number: choice.callerId, connectionId }
                : undefined,
            agent: agent ?? undefined,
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
            callerId: choice.callerId,
            numberSeries: choice.series,
            settings: {
              schedule,
              retries: "leadbase",
              maxAttempts: ctx.rules.maxAttempts,
              appId: agent?.appId ?? sarvam.appId,
              appVersion: agent?.appVersion ?? sarvam.appVersion,
              ...(batch.programme ? { coldLanguages: batch.programme.allowedLanguages } : {}),
            },
          },
        });
        if (ready.length) {
          for (let i = 0; i < ready.length; i += 1000)
            await dial(campaignId, ready.slice(i, i + 1000), `initial-${i / 1000 + 1}`, now);
        }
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
          data:
            current?.providerCampaignId || current?.programmeId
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
      if (c.status === "launching")
        throw new AppError("conflict", "Wait for the worker to finish launching this campaign.");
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
            orderBy: [{ startedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
            select: {
              id: true,
              memberId: true,
              status: true,
              outcome: true,
              summary: true,
              durationSec: true,
              costMicroInr: true,
              createdAt: true,
              leadId: true,
            },
          },
        },
      });
      if (!c) throw notFound("Campaign");
      const duration = c.calls.reduce((sum, call) => sum + (call.durationSec ?? 0), 0);
      const count = (status: string) => c.calls.filter((call) => call.status === status).length;
      const outcomes: Record<string, number> = {};
      for (const call of c.calls)
        if (call.outcome) outcomes[call.outcome] = (outcomes[call.outcome] ?? 0) + 1;
      return {
        ...c,
        summary: {
          rows: c.members.length,
          attempted: c.calls.length,
          connected: count("connected"),
          noAnswer: count("no_answer"),
          busy: count("busy"),
          failed: count("failed"),
          totalMinutes: duration / 60,
          averageMinutes:
            duration / (60 * (c.calls.filter((call) => call.durationSec !== null).length || 1)),
          costInr: c.calls.reduce((sum, call) => sum + call.costMicroInr, 0) / 1_000_000,
          outcomes,
        },
      };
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
      if (!event || event.provider !== SARVAM_PROVIDER || event.status === "processed") return;
      const a = event.payload as unknown as SarvamAttempt;
      try {
        await this.recordAttempt(a);
        await prisma.webhookEvent.updateMany({
          where: { id: eventId, status: { not: "processed" } },
          data: { status: "processed", processedAt: new Date(), error: null },
        });
      } catch (err) {
        await prisma.webhookEvent.updateMany({
          where: { id: eventId, status: { not: "processed" } },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message.slice(0, 500) : "Failed",
          },
        });
        throw err;
      }
    },

    async sweepDnd(now = new Date()) {
      if (deps.sarvamDnd) await syncSarvamDnd(prisma, deps.sarvamDnd, logger, now);
    },

    async sweepEvents() {
      const events = await prisma.webhookEvent.findMany({
        where: { provider: SARVAM_PROVIDER, status: { in: ["received", "failed"] } },
        orderBy: { updatedAt: "asc" },
        take: 50,
        select: { id: true },
      });
      for (const event of events) {
        await this.processEvent({ eventId: event.id }).catch(() => {
          logger.warn({ eventId: event.id }, "Sarvam result processing will retry");
        });
      }
    },

    async sweepCohorts(now = new Date()) {
      const sarvam = deps.sarvam;
      if (!sarvam?.cohortResult) return;
      const cohorts = await prisma.campaignMember.findMany({
        where: { providerCohortId: { not: null }, cohortCheckedAt: null, status: "queued" },
        distinct: ["campaignId", "providerCohortId"],
        select: {
          campaignId: true,
          providerCohortId: true,
          campaign: { select: { providerCampaignId: true } },
        },
        take: 50,
      });
      for (const row of cohorts) {
        if (!row.providerCohortId || !row.campaign.providerCampaignId) continue;
        const remote = await sarvam
          .cohortResult(row.campaign.providerCampaignId, row.providerCohortId)
          .catch(() => null);
        if (!remote || remote.status === "processing") continue;
        const rejected = new Map(remote.rejected.map((member) => [member.memberId, member.reason]));
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-calls.dispatch'))`;
          const members = await tx.campaignMember.findMany({
            where: {
              campaignId: row.campaignId,
              providerCohortId: row.providerCohortId,
              status: "queued",
              cohortCheckedAt: null,
            },
          });
          for (const member of members) {
            const reason =
              rejected.get(member.id) ??
              (remote.status === "failed" ? "Sarvam could not process this cohort." : null);
            if (reason) await budget.releaseSarvam(tx, member.id, member.budgetHeldDay);
            await tx.campaignMember.update({
              where: { id: member.id },
              data: {
                cohortCheckedAt: now,
                ...(reason ? { status: "rejected", providerRejection: reason } : {}),
              },
            });
            if (reason && providerDnd(reason))
              await closeSamePhone(tx, {
                e164: member.e164,
                exceptId: null,
                reason: "dnd_blocked",
                actorId: null,
                now,
              });
          }
        });
        await this.closeIfFinished(row.campaignId);
      }
    },

    async recordAttempt(a: SarvamAttempt) {
      const [rules, hours] = await Promise.all([settings.aiCalls(), settings.hours()]);
      const startedAt = parseDate(a.start_datetime ?? a.executed_at);
      const endedAt = parseDate(a.end_datetime);
      const durationSec = a.duration ? Math.round(a.duration) : null;
      const now = startedAt ?? new Date();
      const dnd = providerDnd(a.failure_reason ?? "");

      const out = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-calls.dispatch'))`;
        const existing = await tx.call.findUnique({ where: { providerCallId: a.attempt_id } });
        if (existing) return null;
        const member = await tx.campaignMember.findUnique({
          where: { id: a.user_identifier },
          include: { campaign: true },
        });
        if (!member || member.campaign.providerCampaignId !== a.campaign_id) {
          logger.warn({ attemptId: a.attempt_id }, "Sarvam result did not match a campaign member");
          return null;
        }
        const cold = Boolean(member.campaign.programmeId);
        const result = cold ? mapColdAttempt(a) : { ...mapAttempt(a), evidence: null };
        const cost = sarvamCallCostMicroInr(
          result.status === "connected" || result.status === "voicemail" ? durationSec : null,
        );
        const effectiveHours = aiCallingHours(hours, rules);
        const retryHours = cold ? coldCallingHours(effectiveHours) : effectiveHours;
        const call = await tx.call.create({
          data: {
            channel: "ai",
            direction: "outbound",
            contactId: member.contactId,
            leadId: member.leadId,
            campaignId: member.campaignId,
            memberId: member.id,
            prospectId: member.prospectId,
            numberSeries: member.campaign.numberSeries ?? "ordinary",
            callerId: member.campaign.callerId ?? a.agent_phone_number,
            purpose: member.campaign.purpose,
            providerCallId: a.attempt_id,
            interactionId: a.interaction_id,
            e164: member.e164 ?? a.user_phone_number,
            status: dnd ? "dnd_blocked" : result.status,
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
        const retry =
          !dnd &&
          result.retryable &&
          member.attempts < rules.maxAttempts &&
          member.campaign.status !== "cancelled";
        const retryAt =
          retry &&
          member.campaign.endsAt &&
          ["running", "launching"].includes(member.campaign.status)
            ? nextAttemptAt(
                member.attempts,
                startedAt ?? member.lastAttemptAt ?? now,
                member.campaign.endsAt,
                rules,
                member.campaign.testOnly && !cold ? undefined : retryHours,
              )
            : null;
        await budget.releaseSarvam(tx, member.id, member.budgetHeldDay);
        await budget.record("sarvam", cost, now, tx);
        await tx.campaignMember.update({
          where: { id: member.id },
          data: retryAt
            ? {
                status: "retry_wait",
                nextAttemptAt: retryAt,
                outcome: result.outcome ?? result.status,
              }
            : {
                status: result.status === "connected" || dnd ? "done" : "failed",
                nextAttemptAt: null,
                outcome: dnd
                  ? "dnd_blocked"
                  : member.prospectId && result.retryable && !retry
                    ? "unreachable_ai"
                    : (result.outcome ?? result.status),
              },
        });
        const phone = member.e164;
        if (result.outcome === "opted_out" && phone) {
          const contacts = await tx.contactPhone.findMany({
            where: { e164: phone, contact: { mergedIntoId: null } },
            select: { contactId: true },
            distinct: ["contactId"],
          });
          for (const { contactId } of contacts)
            await consent.stopAll(
              contactId,
              "Asked the AI caller to stop calling",
              { actorId: null },
              tx,
            );
          if (!contacts.length)
            await tx.suppression.create({
              data: {
                e164: phone,
                channels: [...consentChannels],
                reason: "Asked the AI caller to stop calling",
              },
            });
          await closeSamePhone(tx, {
            e164: phone,
            exceptId: null,
            reason: "do_not_contact",
            actorId: null,
            now,
          });
        } else if (dnd || result.outcome === "wrong_number") {
          await closeSamePhone(tx, {
            e164: phone,
            exceptId: null,
            reason: dnd ? "dnd_blocked" : "wrong_number",
            actorId: null,
            now,
          });
        } else if (member.prospectId && member.campaign.programmeId) {
          await applyProgrammeOutcome(
            tx,
            call,
            member.prospectId,
            retry,
            now,
            hours,
            result.evidence,
          );
        }
        if (!member.prospectId && result.status === "connected")
          await applyOutcome(tx, call, member);
        return call;
      });
      if (!out) return;
      if (out.campaignId) await this.closeIfFinished(out.campaignId);
    },

    /** Ends a campaign once no row is waiting for a call or a retry. */
    async closeIfFinished(campaignId: string) {
      const open = await prisma.campaignMember.count({
        where: { campaignId, status: { in: ["accepted", "queued", "retry_wait"] } },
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
      const ctx = await checkContext(now);
      const paused = await prisma.campaign.findMany({
        where: {
          kind: "ai_call",
          status: { in: ["launch_pending", "running", "failed"] },
          OR: [
            { programme: { is: { OR: [{ active: false }, { businessLine: { active: false } }] } } },
            ...(!ctx.realCustomers ? [{ providerCampaignId: { not: null }, testOnly: false }] : []),
            ...(!ctx.sarvamOrdinaryUntil140
              ? [{ programmeId: { not: null }, purpose: "promotional", numberSeries: "ordinary" }]
              : []),
          ],
        },
        select: { id: true },
      });
      for (const campaign of paused) {
        try {
          await this.cancel(campaign.id, { actorId: null });
        } catch (err) {
          logger.warn(
            { err, campaignId: campaign.id },
            "paused AI campaign not cancelled; will retry",
          );
        }
      }
      const due = await prisma.campaignMember.findMany({
        where: {
          OR: [
            { status: "retry_wait", nextAttemptAt: { lte: now } },
            { status: "accepted", campaign: { programmeId: { not: null } } },
          ],
          campaign: {
            status: "running",
            ...(!ctx.realCustomers ? { testOnly: true } : {}),
            OR: [
              { programmeId: null },
              { programme: { active: true, businessLine: { active: true } } },
            ],
          },
        },
        take: 200,
      });
      const byCampaign = new Map<string, typeof due>();
      for (const m of due)
        byCampaign.set(m.campaignId, [...(byCampaign.get(m.campaignId) ?? []), m]);
      for (const [campaignId, members] of byCampaign) {
        // A campaign stopped in Sarvam's dashboard refuses new rows; close it here to match.
        const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
        if (campaign.endsAt && campaign.endsAt <= now) {
          await closeCampaign(campaignId, "ended");
          continue;
        }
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
        const retryCtx = campaign.programmeId ? await checkContext(now, true) : ctx;
        if (campaign.programmeId && !retryCtx.withinHours) continue;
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
              prospectId: m.prospectId,
              lastAttemptAt: m.lastAttemptAt,
            },
            new Set(),
            { ...retryCtx, campaignId, programmeId: campaign.programmeId },
          );
          if (reason === "outside_hours") {
            const next = nextCallingSlot(now, ctx.hours);
            if (next && next < (campaign.endsAt ?? now))
              await prisma.campaignMember.updateMany({
                where: { id: m.id, status: "retry_wait" },
                data: { nextAttemptAt: next },
              });
            continue;
          }
          if (reason)
            await prisma.campaignMember.update({
              where: { id: m.id },
              data: { status: "failed", rejectionReason: reason, nextAttemptAt: null },
            });
          else ready.push(m.id);
        }
        if (ready.length) {
          try {
            const fingerprint = createHash("sha256")
              .update(ready.sort().join(","))
              .digest("hex")
              .slice(0, 12);
            await dial(
              campaignId,
              ready,
              `dispatch-${now.toISOString().slice(0, 16)}-${fingerprint}`,
              now,
            );
          } catch (err) {
            // Over budget or Sarvam unavailable: the rows wait and the next sweep tries again.
            logger.warn({ err, campaignId }, "ai call retry not placed");
          }
        }
        await this.closeIfFinished(campaignId);
      }
      const expired = await prisma.campaign.findMany({
        where: { kind: "ai_call", status: { in: ["running", "failed"] }, endsAt: { lte: now } },
        select: { id: true },
      });
      for (const campaign of expired) await closeCampaign(campaign.id, "ended");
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
        include: { transcript: true, recordings: true, campaign: { select: { settings: true } } },
      });
      if (!call?.interactionId || call.mediaStatus === "done") return;
      const [rules, recording] = await Promise.all([settings.aiCalls(), settings.recording()]);
      const snapshot = call.campaign?.settings;
      const appId =
        snapshot &&
        typeof snapshot === "object" &&
        "appId" in snapshot &&
        typeof snapshot.appId === "string"
          ? snapshot.appId
          : undefined;
      try {
        const month = call.createdAt.toISOString().slice(0, 7);
        if (
          rules.storeRecordings &&
          call.recordingDecision === "record" &&
          call.recordings.length === 0
        ) {
          const wav = await sarvam.getRecording(call.interactionId, appId);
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
        const messages = await sarvam.getTranscript(call.interactionId, appId);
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
        await prisma.call.update({
          where: { id: call.id },
          data: { mediaStatus: "done", mediaNextAt: null },
        });
        await announceRecording(call.id);
      } catch (err) {
        const attempts = call.mediaAttempts + 1;
        await prisma.call.update({
          where: { id: call.id },
          data: {
            mediaAttempts: attempts,
            mediaStatus: attempts >= MEDIA_MAX_ATTEMPTS ? "failed" : "pending",
            mediaNextAt: new Date(
              Date.now() + ([5, 15, 60, 180, 360][attempts - 1] ?? 720) * 60_000,
            ),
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
          AND: [
            { OR: [{ endedAt: null }, { endedAt: { lte: new Date(now.getTime() - 60_000) } }] },
            { OR: [{ mediaNextAt: null }, { mediaNextAt: { lte: now } }] },
          ],
        },
        orderBy: { createdAt: "asc" },
        take: 20,
        select: { id: true },
      });
    },

    async retryMedia(callId: string) {
      await prisma.call.updateMany({
        where: {
          id: callId,
          channel: "ai",
          interactionId: { not: null },
          mediaStatus: { in: ["failed", "pending"] },
        },
        data: { mediaStatus: "pending", mediaAttempts: 0, mediaNextAt: null },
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

  async function applyProgrammeOutcome(
    tx: Tx,
    call: {
      id: string;
      status: string;
      outcome: string | null;
      preferredTime: string | null;
      summary: string | null;
      e164: string;
    },
    prospectId: string,
    retry: boolean,
    at: Date,
    hours: Awaited<ReturnType<SettingsService["hours"]>>,
    evidence: string | null,
  ) {
    const p = await tx.prospect.findUnique({
      where: { id: prospectId },
      include: { businessLine: true, run: { select: { planCell: { select: { cellKey: true } } } } },
    });
    if (!p || p.operation !== "ai" || !["pool", "retry"].includes(p.status)) return;
    const interested = ["booked", "callback", "interested"].includes(call.outcome ?? "");
    const now = new Date();
    const cellKey = p.run?.planCell?.cellKey;
    if (cellKey)
      await tx.sourcingCellHistory.updateMany({
        where: { operation: "ai", cellKey },
        data: { calls: { increment: 1 }, ...(interested ? { interested: { increment: 1 } } : {}) },
      });
    await tx.prospectEvent.create({
      data: {
        prospectId,
        kind: "call_outcome",
        result: interested ? "interested" : (call.outcome ?? call.status),
        data: { callId: call.id },
        createdAt: at,
      },
    });
    if (interested) {
      const route = await deps.salesRouting.route(tx, p.businessLineId, {
        idempotencyKey: `ai:${call.id}`,
      });
      await tx.prospect.update({ where: { id: prospectId }, data: { qualifiedAt: at } });
      const converted = await deps.sourcing.convertProspect(tx, p, route.ownerId, null, {
        actorId: null,
      });
      const stages = p.businessLine.stages as { key: string; kind: string }[];
      const booked = call.outcome === "booked";
      const stage =
        (booked
          ? stages.find(
              (s) => s.kind === "open" && (s.key === "booked" || s.key.endsWith("_booked")),
            )
          : null
        )?.key ??
        stages.find((s) => s.kind === "open")?.key ??
        "new";
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: converted.leadId } });
      if (lead.stage !== stage) {
        await tx.lead.update({ where: { id: lead.id }, data: { stage } });
        await tx.leadStageHistory.create({
          data: { leadId: lead.id, fromStage: lead.stage, toStage: stage },
        });
      }
      if (
        call.outcome === "callback" &&
        evidence &&
        !(await consent.isSuppressed(tx, { e164: call.e164 }, "call"))
      ) {
        await consent.record(tx, {
          contactId: converted.contactId,
          leadId: lead.id,
          channels: ["call"],
          at,
          evidence: {
            source: "ai_call_callback",
            sourceRef: call.id,
            wordingVersion: "sarvam-cold-callback-v1",
            wordingText: evidence.slice(0, 5000),
          },
        });
      }
      const dueAt =
        (booked || call.outcome === "callback" ? preferredTimeAt(call.preferredTime, at) : null) ??
        addWorkingHours(at, route.firstResponseHours, hours);
      const assigneeId = lead.ownerId ?? route.triageAssigneeId;
      await tx.task.create({
        data: {
          type: booked ? "meeting" : call.outcome === "callback" ? "callback" : "follow_up",
          title:
            `${booked ? "Confirm booking with" : call.outcome === "callback" ? "Call back" : "Review interest from"} ${p.name}`.slice(
              0,
              200,
            ),
          assigneeId,
          contactId: converted.contactId,
          leadId: lead.id,
          dueAt,
        },
      });
      await tx.call.update({ where: { id: call.id }, data: { leadId: lead.id } });
      await tx.lead.update({ where: { id: lead.id }, data: { nextActionAt: dueAt } });
      await notifications.notify(tx, {
        userId: assigneeId,
        kind: "ai_call_result",
        title: `Interested AI prospect: ${p.name}`.slice(0, 200),
        body: call.summary,
        link: leadLink(lead.id),
      });
      return;
    }
    const closedReason =
      call.outcome === "not_interested"
        ? "not_interested"
        : call.outcome === "incomplete"
          ? "incomplete_ai"
          : !retry && call.status !== "connected"
            ? "unreachable_ai"
            : null;
    await tx.prospect.update({
      where: { id: prospectId },
      data: {
        firstCallAt: p.firstCallAt ?? at,
        lastActivityAt: now,
        ...(closedReason ? { status: "closed", closedReason } : retry ? { status: "retry" } : {}),
      },
    });
  }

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

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function providerDnd(reason: string) {
  return /\b(?:dnd|do[_\s-]+not[_\s-]+disturb)\b/i.test(reason.replaceAll("_", " "));
}

/** Channels a stop request ends, for the record (§3.2). */
export const STOP_CHANNELS = consentChannels;
