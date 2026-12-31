import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@leadbase/db";
import { languages, type HandoffReason } from "@leadbase/shared";
import { costMicroUsd, type AiModel } from "../../integrations/gemini.js";
import {
  mediaOf,
  MetaApiError,
  textOf,
  type MetaClient,
  type MetaInboundMessage,
  type MetaStatus,
  type MetaWebhook,
  type MetaWebhookChange,
} from "../../integrations/meta.js";
import type { ObjectStore } from "../../integrations/r2.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { publish } from "../../lib/events.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { toE164 } from "../../lib/phone.js";
import { jobNames, type JobQueue } from "../../lib/queue.js";
import { ensureOwnerTask } from "../activity/service.js";
import { systemPrompt, threadTurns } from "../ai/prompt.js";
import { pickAssignee } from "../assignment/service.js";
import { templateCostMicroInr, type BudgetService } from "../budget/service.js";
import type { ConsentService } from "../consent/service.js";
import { findOrCreateContact } from "../contacts/service.js";
import type { HandoffService } from "../handoffs/service.js";
import type { KnowledgeService } from "../knowledge/service.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import {
  AUTO_TEMPLATE_LANGUAGE,
  autoBlockText,
  customerFirstName,
  decideFirstReply,
  decideFollowUp,
  decideHandoff,
  FIRST_REPLY_TEMPLATE,
  FOLLOW_UP_DELAY_MS,
  FOLLOW_UP_TEMPLATE,
  serviceValue,
  type AutoBlockReason,
  fillTemplate,
  isOptOut,
  isWindowOpen,
  isWithinHours,
  mentionsPrice,
  providerErrorAction,
  windowExpiry,
} from "./rules.js";

type Tx = Prisma.TransactionClient;

export type WhatsappDeps = {
  settings: SettingsService;
  consent: ConsentService;
  budget: BudgetService;
  knowledge: KnowledgeService;
  handoffs: HandoffService;
  notifications: NotificationService;
  logger: Logger;
  /** Null until META_* keys are set; sends then fail with a clear message. */
  meta: MetaClient | null;
  /** Null until GEMINI_API_KEY is set; every message is then handed to a person. */
  ai: AiModel | null;
  /** For the reply flow's follow-on jobs (the follow-up after the first reply). */
  queue: () => JobQueue;
  /** WhatsApp media is copied here at once, because Meta's links expire (§11.2 step 9). */
  store: ObjectStore;
};

const PROVIDER = "meta";

/** An Inbox thread may be keyed by a phone or by a scoped ID when Meta hid the phone. */
function conversationAddress(c: { e164: string; whatsappUserId: string | null }) {
  return c.e164.startsWith("bsuid:") ? (c.whatsappUserId ?? c.e164) : c.e164;
}
/** Meta error: the message could not be delivered, mostly a number not on WhatsApp. */
const META_UNREACHABLE = 131026;
/** An automatic send still "sending" after this long was cut off by a crash. */
const STALE_SENDING_MS = 10 * 60 * 1000;

/** Webhook event keys (§4.1): one per message or status, so retries are ignored. */
export function metaEventKeys(body: MetaWebhook): string[] {
  const keys: string[] = [];
  for (const e of body.entry ?? []) {
    for (const c of e.changes ?? []) {
      for (const m of c.value.messages ?? []) keys.push(`msg:${m.id}`);
      for (const s of c.value.statuses ?? []) keys.push(`status:${s.id}:${s.status}`);
      if (c.field === "message_template_status_update" || c.field === "template_category_update")
        keys.push(
          `tpl:${String(c.value.message_template_id)}:${c.value.event ?? c.value.new_category ?? ""}`,
        );
    }
  }
  return keys;
}

const knownLanguage = (code: string) =>
  (languages as readonly string[]).includes(code) ? code : "en";

/** Notifies everyone who should see a conversation change: its assignee, or all inbox readers. */
async function announce(tx: Tx, conversationId: string, assigneeId: string | null) {
  const readers = assigneeId
    ? [{ id: assigneeId }]
    : await tx.user.findMany({
        where: {
          status: "active",
          roleRef: { permissions: { some: { permission: "inbox.read", scope: "all" } } },
        },
        select: { id: true },
      });
  const ids = new Set(readers.map((r) => r.id));
  // Admins and managers with "all" always see the inbox move.
  if (assigneeId) {
    const all = await tx.user.findMany({
      where: {
        status: "active",
        roleRef: { permissions: { some: { permission: "inbox.read", scope: "all" } } },
      },
      select: { id: true },
    });
    for (const u of all) ids.add(u.id);
  }
  for (const userId of ids)
    await publish(tx, { userId, type: "conversation.changed", data: { id: conversationId } });
}

export function createWhatsappService(prisma: PrismaClient, deps: WhatsappDeps) {
  const { logger } = deps;

  function requireMeta(): MetaClient {
    if (!deps.meta)
      throw new AppError(
        "service_unavailable",
        "WhatsApp is not connected. Add the Meta keys to the server settings.",
      );
    return deps.meta;
  }

  /** Stores an outbound message row, then sends it; the row records success or failure. */
  async function sendAndRecord(input: {
    conversationId: string;
    to: string;
    body: string;
    sentBy: "ai" | "user" | "system";
    sentById?: string | null;
    template?: {
      name: string;
      language: string;
      params: { name: string; value: string }[];
      category: string;
    };
    /** Called with the stored row's id before Meta is called (the automatic sends' ledger). */
    onQueued?: (messageId: string) => Promise<unknown>;
    /** Automatic sends record spend through their ledger so recovery cannot charge twice. */
    recordTemplateBudget?: boolean;
  }) {
    if (input.sentBy !== "user") {
      const [state, conversation] = await Promise.all([
        prisma.integrationState.findUnique({ where: { provider: "meta" } }),
        prisma.conversation.findUnique({
          where: { id: input.conversationId },
          select: { retryAfter: true },
        }),
      ]);
      if (state?.automaticPaused)
        throw new AppError(
          "service_unavailable",
          state.pauseReason ?? "Automatic WhatsApp sends are paused.",
        );
      if (conversation?.retryAfter && conversation.retryAfter > new Date())
        throw new AppError(
          "service_unavailable",
          "Automatic WhatsApp sends are temporarily delayed for this recipient.",
        );
    }
    // §3.3: outside the 24-hour window only templates may be sent, whoever sends (AI, person,
    // automatic reply). Checked here so no path can skip it.
    if (!input.template) {
      const c = await prisma.conversation.findUniqueOrThrow({
        where: { id: input.conversationId },
        select: { windowExpiresAt: true },
      });
      if (!isWindowOpen(c.windowExpiresAt, new Date()))
        throw new AppError(
          "conflict",
          "The 24-hour window has closed. Send an approved template instead.",
        );
    }
    const msg = await prisma.message.create({
      data: {
        conversationId: input.conversationId,
        direction: "out",
        type: input.template ? "template" : "text",
        body: input.body,
        status: "queued",
        sentBy: input.sentBy,
        sentById: input.sentById ?? null,
        templateName: input.template?.name ?? null,
        templateLang: input.template?.language ?? null,
      },
    });
    await input.onQueued?.(msg.id);
    if (input.template)
      await deps.budget.holdMeta(
        msg.id,
        templateCostMicroInr(input.template.category),
        input.sentBy !== "user",
      );
    let waMessageId: string;
    try {
      const meta = requireMeta();
      ({ waMessageId } = input.template
        ? await meta.sendTemplate(input.to, input.template)
        : await meta.sendText(input.to, input.body));
    } catch (err) {
      if (err instanceof MetaApiError && err.code !== undefined) {
        const action = providerErrorAction(err.code);
        if (action === "retry_24h")
          await prisma.conversation.update({
            where: { id: input.conversationId },
            data: { retryAfter: new Date(Date.now() + 24 * 60 * 60 * 1000) },
          });
        if (action === "pause_automatic")
          await prisma.integrationState.upsert({
            where: { provider: PROVIDER },
            create: {
              provider: PROVIDER,
              status: "degraded",
              automaticPaused: true,
              pauseReason: `Meta error ${err.code}`,
            },
            update: {
              status: "degraded",
              automaticPaused: true,
              pauseReason: `Meta error ${err.code}`,
              failedAt: new Date(),
            },
          });
        if (action === "withdraw_promotional") {
          const conversation = await prisma.conversation.findUniqueOrThrow({
            where: { id: input.conversationId },
            select: { contactId: true },
          });
          await prisma.consent.updateMany({
            where: {
              contactId: conversation.contactId,
              channel: "whatsapp",
              purpose: "promotional",
              withdrawnAt: null,
            },
            data: { withdrawnAt: new Date(), withdrawnBy: "meta:131050" },
          });
        }
      }
      const error =
        err instanceof MetaApiError || err instanceof AppError ? err.message : "Send failed";
      // A lost response is not a rejection. Preserve the queued row for automatic sends so a
      // retry cannot send again when Meta may already have accepted it.
      const uncertain =
        input.onQueued &&
        !(err instanceof AppError) &&
        !(err instanceof MetaApiError && err.code !== undefined);
      if (!uncertain) await deps.budget.releaseMeta(msg.id);
      await prisma.message.update({
        where: { id: msg.id },
        data: { status: uncertain ? "queued" : "failed", error: error.slice(0, 300) },
      });
      logger.warn({ err, conversationId: input.conversationId }, "whatsapp send failed");
      throw err instanceof AppError
        ? err
        : new AppError("service_unavailable", `WhatsApp did not accept the message: ${error}`);
    }
    // Persist Meta's accepted id before the status/notification transaction. If that later
    // transaction fails, the retry can recover this message instead of sending a duplicate.
    await prisma.message.update({ where: { id: msg.id }, data: { waMessageId } });
    // Meta has accepted it. From here the row is never marked failed, so a retry of the job that
    // sent it can see it went out and never sends a second copy.
    const sent = await prisma.$transaction(async (tx) => {
      const row = await tx.message.update({
        where: { id: msg.id },
        data: { status: "sent", waMessageId },
      });
      const c = await tx.conversation.update({
        where: { id: input.conversationId },
        data: { lastMessageAt: new Date() },
      });
      await announce(tx, c.id, c.assigneeId);
      return row;
    });
    return sent;
  }

  // ---------- Website reply flow (§11.1 steps 6–9) ----------

  type AutoKind = "first_reply" | "follow_up";

  const autoTaskTitle = {
    blocked: (reason: AutoBlockReason) =>
      `Reply to this WhatsApp lead by hand: the automatic WhatsApp reply was not sent because ${autoBlockText[reason]}`,
    followUpBlocked: (reason: AutoBlockReason) =>
      `Follow up with this WhatsApp lead by hand: the automatic follow-up was not sent because ${autoBlockText[reason]}`,
    failed: (kind: AutoKind) =>
      kind === "first_reply"
        ? "Reply to this WhatsApp lead by hand: the automatic WhatsApp reply failed after every retry"
        : "Follow up with this WhatsApp lead by hand: the automatic follow-up failed after every retry",
    unreachable:
      "Email the customer from the team mailbox: WhatsApp could not reach this number (Meta error 131026)",
    uncertain: (kind: AutoKind) =>
      `Check WhatsApp delivery before contacting the customer: the automatic ${kind === "first_reply" ? "reply" : "follow-up"} may have been sent, but confirmation was lost`,
  };

  async function ownerTask(leadId: string, title: string) {
    await prisma.$transaction((tx) => ensureOwnerTask(tx, { leadId, title }));
  }

  /** The approved English template, or null when it is missing or not approved. */
  async function approvedTemplate(name: string) {
    const t = await prisma.template.findUnique({
      where: { name_language: { name, language: AUTO_TEMPLATE_LANGUAGE } },
    });
    return t?.status === "APPROVED" ? t : null;
  }

  async function lastAutoReplyAt(
    address: string,
    exceptLegacyId?: string,
    exceptAttemptId?: string,
  ) {
    const [legacy, flow] = await Promise.all([
      prisma.whatsappAutoSend.findFirst({
        where: {
          e164: address,
          kind: "first_reply",
          status: "sent",
          ...(exceptLegacyId ? { id: { not: exceptLegacyId } } : {}),
        },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      }),
      prisma.whatsappEnquiryAttempt.findFirst({
        where: {
          kind: "first_reply",
          status: "sent",
          flow: { address },
          ...(exceptAttemptId ? { id: { not: exceptAttemptId } } : {}),
        },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      }),
    ]);
    const times = [legacy?.sentAt, flow?.sentAt].filter((value): value is Date => Boolean(value));
    return times.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  }

  async function autoParams(leadId: string) {
    const lead = await prisma.lead.findUniqueOrThrow({
      where: { id: leadId },
      select: { serviceInterest: true, contact: { select: { name: true } } },
    });
    const firstName = customerFirstName(lead.contact.name);
    return { customer_name: firstName || "there", service: serviceValue(lead.serviceInterest) };
  }

  /**
   * The conversation for an automatic send: created in ai mode, so the customer's reply gets the
   * AI's answer (§11.2 step 4); a closed one reopens to ai; a human one stays with its person.
   * Never the manual sendTemplate path, which creates it in human mode.
   */
  async function autoConversation(contactId: string, e164: string) {
    const c = await prisma.conversation.upsert({
      where: { e164 },
      create: { contactId, e164, status: "ai" },
      update: {},
    });
    if (c.status !== "closed") return c;
    return prisma.conversation.update({ where: { id: c.id }, data: { status: "ai" } });
  }

  /** Sends a template, or the same filled text, as `system`, recording it on the ledger row. */
  async function autoSend(input: {
    rowId: string;
    conversationId: string;
    e164: string;
    template: {
      name: string;
      language: string;
      body: string;
      category: string;
      variables: unknown;
    };
    params: Record<string, string>;
    asText: boolean;
  }) {
    const names = (input.template.variables as { name: string }[]).map((v) => v.name);
    const body = fillTemplate(input.template.body, input.params);
    const budgetAmountMicro = input.asText ? null : templateCostMicroInr(input.template.category);
    const sent = await sendAndRecord({
      conversationId: input.conversationId,
      to: input.e164,
      body,
      sentBy: "system",
      recordTemplateBudget: false,
      onQueued: (messageId) =>
        prisma.$transaction(async (tx) => {
          await tx.whatsappAutoSend.update({
            where: { id: input.rowId },
            data: { messageId, budgetAmountMicro },
          });
          await syncLegacyAttempt(tx, input.rowId, {
            status: "sending",
            messageId,
          });
        }),
      ...(input.asText
        ? {}
        : {
            template: {
              name: input.template.name,
              language: input.template.language,
              params: names.map((name) => ({ name, value: input.params[name] ?? "" })),
              category: input.template.category,
            },
          }),
    });
    return sent;
  }

  async function syncLegacyAttempt(
    tx: Tx,
    rowId: string,
    data: {
      status: string;
      reason?: string | null;
      sentAt?: Date | null;
      messageId?: string | null;
    },
  ) {
    const legacy = await tx.whatsappAutoSend.findUnique({
      where: { id: rowId },
      select: { sourceRef: true, kind: true },
    });
    if (!legacy?.sourceRef) return;
    const flow = await tx.whatsappEnquiryFlow.findUnique({
      where: { sourceRef: legacy.sourceRef },
    });
    if (!flow) return;
    await tx.whatsappEnquiryAttempt.updateMany({
      where: { flowId: flow.id, kind: legacy.kind },
      data,
    });
  }

  /** Persist the fallback and terminal state together; failure leaves the job retryable. */
  async function finishWithTask(
    rowId: string,
    leadId: string,
    status: "blocked" | "failed",
    reason: string,
    title: string,
  ) {
    await prisma.$transaction(async (tx) => {
      await ensureOwnerTask(tx, { leadId, title });
      await tx.whatsappAutoSend.update({ where: { id: rowId }, data: { status, reason } });
      await syncLegacyAttempt(tx, rowId, { status, reason });
    });
  }

  /** A linked message without a confirmed rejection or a Meta id may already have gone out. */
  async function recoverAttempt(
    row: { id: string; leadId: string; messageId: string | null },
    kind: AutoKind,
  ) {
    if (!row.messageId) return null;
    const earlier = await prisma.message.findUnique({ where: { id: row.messageId } });
    if (earlier?.waMessageId) {
      await markSent(row.id, row.leadId, kind, earlier.createdAt, "recovered");
      return { sentAt: earlier.createdAt };
    }
    if (earlier?.status === "failed") return null;
    await finishWithTask(
      row.id,
      row.leadId,
      "failed",
      "delivery_unknown",
      autoTaskTitle.uncertain(kind),
    );
    return { sentAt: null };
  }

  async function scheduleFollowUp(leadId: string, firstSentAt: Date) {
    await deps.queue().send(
      jobNames.whatsappFollowUp,
      { leadId, kind: "follow_up" },
      {
        startAfter: new Date(firstSentAt.getTime() + FOLLOW_UP_DELAY_MS),
        deadLetter: jobNames.whatsappAutoFailed,
      },
    );
  }

  /**
   * Takes a ledger row for this run, so two jobs for the same lead never both send. A failed
   * attempt puts the row back to pending for the retry; a row left "sending" by a crashed worker
   * is taken again once it is older than any send could take.
   */
  async function claim(rowId: string, now: Date) {
    const r = await prisma.whatsappAutoSend.updateMany({
      where: {
        id: rowId,
        OR: [
          { status: "pending" },
          { status: "sending", updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } },
        ],
      },
      data: { status: "sending", updatedAt: now },
    });
    if (r.count) return true;
    const current = await prisma.whatsappAutoSend.findUnique({ where: { id: rowId } });
    // A crash can leave a lease in place. Keep retrying until it can be recovered.
    if (current?.status === "sending") throw new Error("Automatic WhatsApp send is still claimed");
    return false;
  }

  /** Runs the send; a failure puts the row back for the queue's retry and rethrows. */
  async function attempt<T>(rowId: string, send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (err) {
      await prisma.whatsappAutoSend.updateMany({
        where: { id: rowId, status: "sending" },
        data: {
          status: "pending",
          reason: (err instanceof Error ? err.message : "Send failed").slice(0, 300),
        },
      });
      throw err;
    }
  }

  /** Suppressed on WhatsApp by phone, or by the contact's email (§4.1). */
  async function autoSuppressed(contactId: string, e164: string) {
    const contact = await prisma.contact.findUnique({
      where: { id: contactId },
      select: { emailKey: true },
    });
    return deps.consent.isSuppressed(prisma, { e164, emailKey: contact?.emailKey }, "whatsapp");
  }

  async function markSent(rowId: string, leadId: string, kind: AutoKind, at: Date, how: string) {
    await prisma.$transaction(async (tx) => {
      await tx.whatsappAutoSend.update({
        where: { id: rowId },
        data: { status: "sent", sentAt: at, reason: null },
      });
      await syncLegacyAttempt(tx, rowId, { status: "sent", sentAt: at, reason: null });
      await writeAudit(tx, {
        actorId: null,
        action: kind === "first_reply" ? "whatsapp.auto_reply_sent" : "whatsapp.follow_up_sent",
        entity: "lead",
        entityId: leadId,
        after: { how },
      });
    });
  }

  /** Copies inbound media to R2 at once (§11.2 step 9). Failure keeps the message without media. */
  async function saveMedia(m: MetaInboundMessage): Promise<string | null> {
    const media = mediaOf(m);
    if (!media || !deps.meta) return null;
    try {
      const { bytes, mime } = await deps.meta.downloadMedia(media.id);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const ext =
        mime
          .split("/")[1]
          ?.split(";")[0]
          ?.replace(/[^a-z0-9]/gi, "") || "bin";
      const key = `whatsapp/${new Date().toISOString().slice(0, 7)}/${m.id}.${ext}`;
      await deps.store.put(key, bytes, mime);
      const file = await prisma.file.upsert({
        where: { key },
        create: {
          bucket: deps.store.bucket,
          key,
          mime,
          size: bytes.length,
          sha256,
          purpose: "whatsapp_media",
        },
        update: {},
      });
      return file.id;
    } catch (err) {
      logger.warn({ err, waMessageId: m.id }, "whatsapp media download failed");
      return null;
    }
  }

  /**
   * One inbound customer message (§11.2 steps 2–4). Finds or creates the contact and
   * conversation, opens the 24-hour window, extends existing enquiry consents (§3.1), and handles
   * an opt-out. Returns what should happen next, outside the transaction.
   */
  async function receive(
    m: MetaInboundMessage,
    profileName: string | undefined,
  ): Promise<
    | { next: "none" }
    | { next: "opt_out"; conversationId: string; address: string }
    | { next: "ai"; conversationId: string; messageId: string }
  > {
    const whatsappUserId = m.user_id ?? m.from_user_id ?? null;
    const e164 = m.from ? toE164(`+${m.from}`) : null;
    if (!e164 && !whatsappUserId) {
      logger.warn(
        { waMessageId: m.id },
        "inbound whatsapp has no phone or business-scoped user id",
      );
      return { next: "none" };
    }
    const address = e164 ?? `bsuid:${whatsappUserId}`;
    const at = new Date(Number(m.timestamp) * 1000 || Date.now());
    const text = textOf(m);
    const mediaFileId = await saveMedia(m);
    const wa = await deps.settings.whatsapp();

    return prisma.$transaction(async (tx) => {
      const already = await tx.message.findUnique({
        where: { waMessageId: m.id },
        include: { conversation: true },
      });
      if (already) {
        const laterOutbound = await tx.message.count({
          where: {
            conversationId: already.conversationId,
            direction: "out",
            status: { in: ["queued", "sent", "delivered", "read"] },
            createdAt: { gte: already.createdAt },
          },
        });
        if (laterOutbound) return { next: "none" as const };
        if (isOptOut(text, wa.optOutKeywords)) {
          const stopped = await tx.suppression.count({
            where: { contactId: already.conversation.contactId, channels: { has: "whatsapp" } },
          });
          return stopped
            ? { next: "none" as const }
            : {
                next: "opt_out" as const,
                conversationId: already.conversationId,
                address: conversationAddress(already.conversation),
              };
        }
        if (already.conversation.status === "human") return { next: "none" as const };
        return {
          next: "ai" as const,
          conversationId: already.conversationId,
          messageId: already.id,
        };
      }

      const [bsuidConversation, phoneConversation] = await Promise.all([
        whatsappUserId ? tx.conversation.findUnique({ where: { whatsappUserId } }) : null,
        e164 ? tx.conversation.findUnique({ where: { e164 } }) : null,
      ]);
      let conversation = bsuidConversation ?? phoneConversation;
      if (
        bsuidConversation &&
        phoneConversation &&
        bsuidConversation.contactId !== phoneConversation.contactId
      ) {
        const incidentKey = `meta:identity:${m.id}`;
        const created = await tx.systemAlert.createMany({
          data: [
            {
              incidentKey,
              kind: "meta_identity",
              title: "WhatsApp identity conflict",
              detail: `message:${m.id}`,
            },
          ],
          skipDuplicates: true,
        });
        if (created.count) {
          const admins = await tx.user.findMany({
            where: { status: "active", roleRef: { name: "Admin" } },
            select: { id: true },
          });
          for (const admin of admins)
            await deps.notifications.notify(tx, {
              userId: admin.id,
              kind: "system",
              title: "WhatsApp identity conflict",
              body: `Review message ${m.id}.`,
              link: "/settings/integrations/",
            });
        }
        conversation = bsuidConversation;
      }
      let newContact = false;
      let matchedProspect: { id: string; ownerId: string | null } | null = null;
      if (!conversation) {
        matchedProspect = e164
          ? await tx.prospect.findFirst({
              where: {
                e164,
                operation: "human",
                status: { in: ["pool", "assigned", "follow_up", "retry"] },
              },
              orderBy: [{ ownerId: "desc" }, { lastActivityAt: "desc" }, { id: "asc" }],
              select: { id: true, ownerId: true },
            })
          : null;
        let contact = whatsappUserId
          ? await tx.contact.findUnique({ where: { whatsappUserId } })
          : null;
        if (!contact) {
          const matched = await findOrCreateContact(tx, {
            name: profileName?.trim().slice(0, 100) || (e164 ?? "WhatsApp customer"),
            email: null,
            e164,
            source: "whatsapp",
            ownerId: null,
          });
          newContact = matched.created;
          contact = await tx.contact.findUniqueOrThrow({ where: { id: matched.id } });
        }
        if (whatsappUserId && !contact.whatsappUserId)
          contact = await tx.contact.update({
            where: { id: contact.id },
            data: { whatsappUserId },
          });
        let assigneeId = matchedProspect?.ownerId ?? null;
        if (matchedProspect && !assigneeId) {
          assigneeId =
            (
              await tx.user.findFirst({
                where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
                orderBy: { id: "asc" },
                select: { id: true },
              })
            )?.id ?? null;
        }
        if (matchedProspect?.ownerId && !contact.ownerId)
          contact = await tx.contact.update({
            where: { id: contact.id },
            data: { ownerId: matchedProspect.ownerId },
          });
        conversation = await tx.conversation.create({
          data: {
            contactId: contact.id,
            e164: address,
            whatsappUserId,
            prospectId: matchedProspect?.id,
            status: matchedProspect ? "human" : "ai",
            assigneeId,
          },
        });
        if (matchedProspect && assigneeId)
          await deps.notifications.notify(tx, {
            userId: assigneeId,
            kind: "sourcing",
            title: "WhatsApp reply from a prospect",
            link: `/sourcing/prospects/detail/?id=${matchedProspect.id}`,
          });
      } else if (whatsappUserId && !conversation.whatsappUserId) {
        conversation = await tx.conversation.update({
          where: { id: conversation.id },
          data: { whatsappUserId },
        });
        await tx.contact.updateMany({
          where: { id: conversation.contactId, whatsappUserId: null },
          data: { whatsappUserId },
        });
      }

      const message = await tx.message.create({
        data: {
          conversationId: conversation.id,
          direction: "in",
          type: ["text", "image", "document", "audio", "video", "sticker"].includes(m.type)
            ? m.type
            : m.type === "button" || m.type === "interactive"
              ? "text"
              : "other",
          body: text,
          mediaFileId,
          prospectId: conversation.prospectId,
          waMessageId: m.id,
          status: "received",
          sentBy: "customer",
          // Stored at receive time, not Meta's timestamp: Meta's is whole seconds, so a customer
          // message could sort before the AI reply it came after. The window still uses `at`.
        },
      });

      // §3.1 and §3.3: every inbound message opens the window; it extends enquiry consents the
      // customer already has, and never adds a channel.
      conversation = await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          windowExpiresAt: windowExpiry(at),
          lastInboundAt: at,
          lastMessageAt: at,
          ...(conversation.status === "closed" ? { status: "ai" as const } : {}),
        },
      });
      await deps.consent.renewFromMessage(tx, conversation.contactId, at, `whatsapp:${m.id}`);

      if (newContact && !matchedProspect) {
        // An inbound WhatsApp is a lead source (§10). Owner by round-robin, as for website leads.
        const ownerId = await pickAssignee(tx);
        await tx.contact.update({ where: { id: conversation.contactId }, data: { ownerId } });
        await tx.lead.create({
          data: {
            contactId: conversation.contactId,
            source: "whatsapp",
            ownerId,
            preferredChannel: "whatsapp",
            message: text?.slice(0, 5000) ?? null,
            stageHistory: { create: { toStage: "new" } },
          },
        });
      }

      await announce(tx, conversation.id, conversation.assigneeId);

      if (isOptOut(text, wa.optOutKeywords))
        return { next: "opt_out" as const, conversationId: conversation.id, address };
      if (conversation.status === "human") return { next: "none" as const };
      return { next: "ai" as const, conversationId: conversation.id, messageId: message.id };
    });
  }

  /** STOP (§3.2, §11.2 step 3): suppress on every channel, confirm once, and stop. */
  async function optOut(conversationId: string, e164: string) {
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    await deps.consent.stopAll(conversation.contactId, "WhatsApp opt-out keyword", {
      actorId: null,
    });
    await prisma.$transaction(async (tx) => {
      await deps.handoffs.resolveFor(tx, conversationId);
      await tx.conversation.update({ where: { id: conversationId }, data: { status: "closed" } });
    });
    const wa = await deps.settings.whatsapp();
    // The confirmation is a service reply inside the window the STOP itself opened.
    await sendAndRecord({
      conversationId,
      to: e164,
      body: wa.optOutConfirmation,
      sentBy: "system",
    }).catch(() => undefined);
  }

  /** Hands off and tells the customer a person will reply, or when the team opens (§11.2 step 6). */
  async function handOff(conversationId: string, reason: HandoffReason, detail: string | null) {
    const conversation = await prisma.$transaction(async (tx) => {
      await deps.handoffs.open(tx, { conversationId, reason, detail });
      const c = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
      await announce(tx, c.id, c.assigneeId);
      return c;
    });
    const [wa, hours] = await Promise.all([deps.settings.whatsapp(), deps.settings.hours()]);
    const body = isWithinHours(hours.support, new Date())
      ? wa.handoffReply
      : wa.outOfHoursReply.replaceAll("{start}", hours.support.start);
    await sendAndRecord({
      conversationId,
      to: conversationAddress(conversation),
      body,
      sentBy: "system",
    }).catch(() => undefined);
  }

  /**
   * The AI reply (§11.2 steps 5–8). Gemini answers from the live knowledge as structured JSON;
   * the handoff rules, the price rule and the budget cap decide whether the reply is sent.
   */
  async function reply(conversationId: string, messageId: string) {
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    if (conversation.status !== "ai") return;
    // A late webhook for a message over 24 hours old: no free-form reply is allowed, so don't
    // spend a model call on one (§3.3). The team sees the message and can send a template.
    if (!isWindowOpen(conversation.windowExpiresAt, new Date())) return;
    const suppressed = await deps.consent.isSuppressed(
      prisma,
      { e164: conversation.e164, whatsappUserId: conversation.whatsappUserId },
      "whatsapp",
    );
    if (suppressed) return;

    const ai = await deps.settings.ai();
    const knowledge = await deps.knowledge.live();
    if (!ai.enabled || !deps.ai || !knowledge) {
      await handOff(conversationId, "ai_error", !knowledge ? "No live knowledge" : "AI off");
      return;
    }
    if (!(await deps.budget.canSpend("gemini"))) {
      await prisma.aiRun.create({
        data: {
          conversationId,
          messageId,
          knowledgeVersionId: knowledge.id,
          model: deps.ai.model,
          decision: "budget_handoff",
          handoffReason: "budget",
        },
      });
      await handOff(conversationId, "budget", null);
      return;
    }

    // The model must see the message it is answering last. Earlier context is every reply plus
    // the customer messages stored before this one; later customer messages get their own job.
    const trigger = await prisma.message.findUniqueOrThrow({
      where: { id: messageId },
      select: { direction: true, body: true, type: true, createdAt: true },
    });
    const earlier = await prisma.message.findMany({
      where: {
        conversationId,
        id: { not: messageId },
        status: { not: "failed" },
        OR: [{ direction: "out" }, { direction: "in", createdAt: { lt: trigger.createdAt } }],
      },
      orderBy: { createdAt: "desc" },
      take: ai.historyMessages - 1,
      select: { direction: true, body: true, type: true },
    });
    const turns = threadTurns([...earlier.reverse(), trigger]);
    if (!turns.length) return;

    const started = Date.now();
    let result;
    try {
      result = await deps.ai.generate({ system: systemPrompt(knowledge.content, ai), turns });
    } catch (err) {
      logger.warn({ err, conversationId }, "gemini call failed");
      await prisma.aiRun.create({
        data: {
          conversationId,
          messageId,
          knowledgeVersionId: knowledge.id,
          model: deps.ai.model,
          decision: "error",
          error: err instanceof Error ? err.message.slice(0, 300) : "unknown",
          latencyMs: Date.now() - started,
        },
      });
      await handOff(conversationId, "ai_error", null);
      return;
    }

    const cost = costMicroUsd(result.usage);
    await deps.budget.record("gemini", cost);
    let decision = decideHandoff(result.reply, ai);
    if (!decision.handoff && mentionsPrice(result.reply.reply))
      decision = { handoff: true, reason: "price" };
    const language = knownLanguage(result.reply.language);

    await prisma.$transaction(async (tx) => {
      await tx.aiRun.create({
        data: {
          conversationId,
          messageId,
          knowledgeVersionId: knowledge.id,
          model: result.model,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cachedTokens: result.usage.cachedTokens,
          costMicroUsd: cost,
          intent: result.reply.intent,
          language,
          confidence: result.reply.confidence,
          decision: decision.handoff ? "handoff" : "replied",
          handoffReason: decision.handoff ? decision.reason : null,
          latencyMs: Date.now() - started,
        },
      });
      await tx.conversation.update({ where: { id: conversationId }, data: { language } });
      await tx.contact.update({ where: { id: conversation.contactId }, data: { language } });
    });

    if (decision.handoff) {
      await handOff(conversationId, decision.reason, result.reply.intent);
      return;
    }
    await sendAndRecord({
      conversationId,
      to: conversationAddress(conversation),
      body: result.reply.reply,
      sentBy: "ai",
    });
  }

  async function applyIntegrationIncident(change: MetaWebhookChange) {
    if (
      ![
        "account_update",
        "phone_number_quality_update",
        "business_capability_update",
        "message_template_quality_update",
        "message_template_status_update",
      ].includes(change.field)
    )
      return;
    const value = change.value;
    const rawQuality =
      typeof value.quality_score === "string" ? value.quality_score : value.quality_score?.score;
    const state = (
      value.event ??
      value.status ??
      rawQuality ??
      value.quality_rating ??
      "unknown"
    ).toUpperCase();
    const degraded = [
      "RED",
      "FLAGGED",
      "REJECTED",
      "PAUSED",
      "DISABLED",
      "RESTRICTED",
      "DISCONNECTED",
      "OFFBOARDED",
    ].some((token) => state.includes(token));
    const subject = value.message_template_id
      ? `template:${String(value.message_template_id)}:${value.message_template_language ?? "unknown"}`
      : change.field === "phone_number_quality_update"
        ? "phone:configured"
        : change.field === "business_capability_update"
          ? "capability:configured"
          : "account:configured";
    await prisma.$transaction(async (tx) => {
      const current = await tx.integrationIncident.findUnique({
        where: { provider_subject: { provider: PROVIDER, subject } },
      });
      if (degraded && !current?.recoveredAt && current?.openedAt) return;
      const sequence = degraded
        ? (current?.incidentSequence ?? 0) + 1
        : (current?.incidentSequence ?? 0);
      await tx.integrationIncident.upsert({
        where: { provider_subject: { provider: PROVIDER, subject } },
        create: {
          provider: PROVIDER,
          subject,
          state,
          incidentSequence: sequence,
          episodeKey: degraded ? `${subject}:${sequence}` : null,
          openedAt: degraded ? new Date() : null,
          recoveredAt: degraded ? null : new Date(),
        },
        update: {
          state,
          incidentSequence: sequence,
          episodeKey: degraded ? `${subject}:${sequence}` : current?.episodeKey,
          ...(degraded ? { openedAt: new Date(), recoveredAt: null } : { recoveredAt: new Date() }),
        },
      });
      if (degraded) {
        const incidentKey = `meta:${subject}:${sequence}`;
        const alert = await tx.systemAlert.createMany({
          data: [
            {
              incidentKey,
              kind: "meta",
              title: "Meta WhatsApp needs attention",
              detail: `${subject}: ${state}`,
            },
          ],
          skipDuplicates: true,
        });
        if (alert.count) {
          const admins = await tx.user.findMany({
            where: { status: "active", roleRef: { name: "Admin" } },
            select: { id: true },
          });
          for (const admin of admins)
            await deps.notifications.notify(tx, {
              userId: admin.id,
              kind: "system",
              title: "Meta WhatsApp needs attention",
              body: `${subject}: ${state}`,
              link: "/settings/integrations/",
            });
        }
      }
      const open = await tx.integrationIncident.count({
        where: { provider: PROVIDER, recoveredAt: null, openedAt: { not: null } },
      });
      await tx.integrationState.upsert({
        where: { provider: PROVIDER },
        create: {
          provider: PROVIDER,
          status: open ? "degraded" : "healthy",
          detail: open ? `${open} open incident(s)` : null,
          checkedAt: new Date(),
        },
        update: {
          status: open ? "degraded" : "healthy",
          detail: open ? `${open} open incident(s)` : null,
          checkedAt: new Date(),
        },
      });
    });
  }

  function webhookWorkKey(change: MetaWebhookChange, index: number) {
    const key = metaEventKeys({
      object: "whatsapp_business_account",
      entry: [{ id: "work", changes: [change] }],
    })[0];
    return (
      key ?? `change:${index}:${createHash("sha256").update(JSON.stringify(change)).digest("hex")}`
    );
  }

  return {
    /** Processes one stored Meta webhook delivery with durable child work. */
    async processEvent({ eventId }: { eventId: string }) {
      const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.status === "processed") return;
      const claim = await prisma.webhookEvent.updateMany({
        where: { id: eventId, status: { not: "processed" } },
        data: { status: "processing", processedAt: null, error: null },
      });
      if (!claim.count) return;
      const body = event.payload as unknown as MetaWebhook;
      const changes = (body.entry ?? []).flatMap((entry) =>
        (entry.changes ?? []).flatMap((change) => {
          const messageItems = (change.value.messages ?? []).map((message) => ({
            ...change,
            value: { ...change.value, messages: [message], statuses: undefined },
          }));
          const statusItems = (change.value.statuses ?? []).map((status) => ({
            ...change,
            value: { ...change.value, messages: undefined, statuses: [status] },
          }));
          return messageItems.length || statusItems.length
            ? [...messageItems, ...statusItems]
            : [change];
        }),
      );
      await prisma.webhookWorkItem.createMany({
        data: changes.map((change, index) => ({
          eventId,
          providerKey: webhookWorkKey(change, index),
          kind: change.field,
          pendingAction: change,
        })),
        skipDuplicates: true,
      });
      try {
        for (const [index, change] of changes.entries()) {
          const providerKey = webhookWorkKey(change, index);
          const leased = await prisma.webhookWorkItem.updateMany({
            where: {
              eventId,
              providerKey,
              OR: [
                { state: { in: ["pending", "failed"] } },
                {
                  state: "processing",
                  processingStartedAt: { lt: new Date(Date.now() - 10 * 60_000) },
                },
              ],
              attempts: { lt: 10 },
            },
            data: {
              state: "processing",
              processingStartedAt: new Date(),
              attempts: { increment: 1 },
              error: null,
            },
          });
          if (!leased.count) {
            const done = await prisma.webhookWorkItem.findUnique({
              where: { eventId_providerKey: { eventId, providerKey } },
              select: { state: true },
            });
            if (done?.state === "terminal") continue;
            throw new Error(`Meta work item ${providerKey} is already leased.`);
          }
          try {
            const v = change.value;
            const profile = new Map((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
            for (const m of v.messages ?? []) {
              const identity = m.user_id ?? m.from_user_id ?? m.from;
              const outcome = await receive(m, identity ? profile.get(identity) : undefined);
              if (outcome.next === "opt_out") await optOut(outcome.conversationId, outcome.address);
              else if (outcome.next === "ai")
                await reply(outcome.conversationId, outcome.messageId);
              if (outcome.next !== "none") await deps.meta?.markRead(m.id).catch(() => undefined);
            }
            for (const s of v.statuses ?? []) await this.applyStatus(s);
            if (change.field === "message_template_status_update") {
              await prisma.template.updateMany({
                where: { metaTemplateId: String(v.message_template_id) },
                data: {
                  status: v.event ?? "PENDING",
                  rejectedReason: v.reason && v.reason !== "NONE" ? v.reason : null,
                  syncedAt: new Date(),
                },
              });
            }
            if (change.field === "template_category_update" && v.new_category) {
              await prisma.template.updateMany({
                where: { metaTemplateId: String(v.message_template_id) },
                data: { category: v.new_category, syncedAt: new Date() },
              });
            }
            await applyIntegrationIncident(change);
            await prisma.webhookWorkItem.update({
              where: { eventId_providerKey: { eventId, providerKey } },
              data: { state: "terminal", terminalAt: new Date(), processingStartedAt: null },
            });
          } catch (error) {
            await prisma.webhookWorkItem.update({
              where: { eventId_providerKey: { eventId, providerKey } },
              data: {
                state: "failed",
                processingStartedAt: null,
                error: error instanceof Error ? error.message.slice(0, 500) : "unknown",
              },
            });
            throw error;
          }
        }
        const unfinished = await prisma.webhookWorkItem.count({
          where: { eventId, state: { not: "terminal" } },
        });
        if (unfinished) throw new Error(`${unfinished} Meta work item(s) remain unfinished.`);
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: { status: "processed", processedAt: new Date(), error: null },
        });
      } catch (err) {
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message.slice(0, 500) : "unknown",
          },
        });
        throw err;
      }
    },

    async sendFlowFirstReply(flowId: string, attemptId: string, now = new Date()) {
      const attempt = await prisma.whatsappEnquiryAttempt.findFirst({
        where: { id: attemptId, flowId, kind: "first_reply" },
        include: { flow: true },
      });
      if (!attempt || ["sent", "blocked", "skipped"].includes(attempt.status)) return;
      const legacyState = await prisma.whatsappAutoSend.findFirst({
        where: { sourceRef: attempt.flow.sourceRef, kind: "first_reply" },
      });
      if (legacyState && ["sent", "blocked", "skipped", "failed"].includes(legacyState.status)) {
        await prisma.whatsappEnquiryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: legacyState.status,
            reason: legacyState.reason,
            messageId: legacyState.messageId,
            sentAt: legacyState.sentAt,
          },
        });
        return;
      }
      const claimed = await prisma.whatsappEnquiryAttempt.updateMany({
        where: { id: attempt.id, status: { in: ["pending", "failed"] } },
        data: { status: "sending", reason: null },
      });
      if (!claimed.count) return;
      const row = attempt.flow;
      try {
        const [suppressed, badges, template, budgetAvailable, lastAuto, conversation] =
          await Promise.all([
            autoSuppressed(row.contactId, row.address),
            deps.consent.badges(prisma, row.contactId),
            approvedTemplate(FIRST_REPLY_TEMPLATE),
            deps.budget.canSpend("meta", now),
            lastAutoReplyAt(row.address, undefined, attempt.id),
            prisma.conversation.findUnique({ where: { e164: row.address } }),
          ]);
        const decision = decideFirstReply({
          suppressed,
          consentActive: badges.whatsapp === "active",
          templateApproved: template !== null,
          budgetAvailable,
          lastAutoReplyAt: lastAuto,
          windowExpiresAt: conversation?.windowExpiresAt ?? null,
          now,
        });
        if (decision.send === "none" || !template) {
          const reason = decision.send === "none" ? decision.reason : "template_not_approved";
          await prisma.$transaction(async (tx) => {
            await ensureOwnerTask(tx, { leadId: row.leadId, title: autoTaskTitle.blocked(reason) });
            await tx.whatsappEnquiryAttempt.update({
              where: { id: attempt.id },
              data: { status: "blocked", reason },
            });
            await tx.whatsappAutoSend.updateMany({
              where: { sourceRef: row.sourceRef, kind: "first_reply" },
              data: { status: "blocked", reason },
            });
          });
          return;
        }
        const c = await autoConversation(row.contactId, row.address);
        const params = await autoParams(row.leadId);
        const names = (template.variables as { name: string }[]).map((value) => value.name);
        const body = fillTemplate(template.body, params);
        const sent = await sendAndRecord({
          conversationId: c.id,
          to: row.address,
          body,
          sentBy: "system",
          onQueued: async (messageId) => {
            await prisma.$transaction([
              prisma.whatsappEnquiryAttempt.update({
                where: { id: attempt.id },
                data: {
                  messageId,
                  budgetAmountMicro:
                    decision.send === "text" ? null : templateCostMicroInr(template.category),
                },
              }),
              prisma.whatsappAutoSend.updateMany({
                where: { sourceRef: row.sourceRef, kind: "first_reply" },
                data: { messageId, status: "sending" },
              }),
            ]);
          },
          ...(decision.send === "text"
            ? {}
            : {
                template: {
                  name: template.name,
                  language: template.language,
                  params: names.map((name) => ({
                    name,
                    value: (params as Record<string, string>)[name] ?? "",
                  })),
                  category: template.category,
                },
              }),
        });
        await prisma.$transaction(async (tx) => {
          await tx.whatsappEnquiryAttempt.update({
            where: { id: attempt.id },
            data: { status: "sent", sentAt: sent.createdAt },
          });
          await tx.whatsappAutoSend.updateMany({
            where: { sourceRef: row.sourceRef, kind: "first_reply" },
            data: { status: "sent", sentAt: sent.createdAt },
          });
        });
        const follow = await prisma.whatsappEnquiryAttempt.upsert({
          where: { flowId_kind: { flowId, kind: "follow_up" } },
          create: { flowId, kind: "follow_up" },
          update: {},
        });
        await deps.queue().send(
          jobNames.whatsappFlowFollowUp,
          { flowId, attemptId: follow.id, kind: "follow_up" },
          {
            startAfter: new Date(sent.createdAt.getTime() + FOLLOW_UP_DELAY_MS),
            deadLetter: jobNames.whatsappFlowFailed,
          },
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 300) : "failed";
        const [conversation, state] = await Promise.all([
          prisma.conversation.findUnique({
            where: { e164: row.address },
            select: { retryAfter: true },
          }),
          prisma.integrationState.findUnique({ where: { provider: PROVIDER } }),
        ]);
        const retryAt =
          conversation?.retryAfter && conversation.retryAfter > now
            ? conversation.retryAfter
            : null;
        await prisma.$transaction([
          prisma.whatsappEnquiryAttempt.updateMany({
            where: { id: attempt.id, status: "sending" },
            data: { status: "pending", reason, retryAt },
          }),
          prisma.whatsappAutoSend.updateMany({
            where: { sourceRef: row.sourceRef, kind: "first_reply", status: "sending" },
            data: { status: "pending", reason },
          }),
        ]);
        if (retryAt) {
          await deps
            .queue()
            .send(
              jobNames.whatsappFlowFirstReply,
              { flowId, attemptId, kind: "first_reply" },
              { startAfter: retryAt, deadLetter: jobNames.whatsappFlowFailed },
            );
          return;
        }
        if (state?.automaticPaused) return;
        throw error;
      }
    },

    async sendFlowFollowUp(flowId: string, attemptId: string, now = new Date()) {
      const attempt = await prisma.whatsappEnquiryAttempt.findFirst({
        where: { id: attemptId, flowId, kind: "follow_up" },
        include: { flow: { include: { attempts: true } } },
      });
      if (!attempt || ["sent", "blocked", "skipped"].includes(attempt.status)) return;
      const first = attempt.flow.attempts.find((value) => value.kind === "first_reply");
      if (!first?.sentAt) return;
      const dueAt = new Date(first.sentAt.getTime() + FOLLOW_UP_DELAY_MS);
      if (now < dueAt) {
        await deps
          .queue()
          .send(
            jobNames.whatsappFlowFollowUp,
            { flowId, attemptId, kind: "follow_up" },
            { startAfter: dueAt, deadLetter: jobNames.whatsappFlowFailed },
          );
        return;
      }
      const legacy = await prisma.whatsappAutoSend.upsert({
        where: { leadId_kind: { leadId: attempt.flow.leadId, kind: "follow_up" } },
        create: {
          leadId: attempt.flow.leadId,
          contactId: attempt.flow.contactId,
          kind: "follow_up",
          e164: attempt.flow.address,
          sourceRef: attempt.flow.sourceRef,
        },
        update: {},
      });
      const [suppressed, badges] = await Promise.all([
        autoSuppressed(attempt.flow.contactId, attempt.flow.address),
        deps.consent.badges(prisma, attempt.flow.contactId),
      ]);
      if (first.status !== "sent" || suppressed || badges.whatsapp !== "active") {
        const reason =
          first.status !== "sent" ? "first_failed" : suppressed ? "suppressed" : "no_consent";
        await prisma.$transaction([
          prisma.whatsappEnquiryAttempt.update({
            where: { id: attempt.id },
            data: { status: "skipped", reason },
          }),
          prisma.whatsappAutoSend.update({
            where: { id: legacy.id },
            data: { status: "skipped", reason },
          }),
        ]);
        return;
      }
      const replied = await prisma.message.count({
        where: {
          conversation: { e164: attempt.flow.address },
          direction: "in",
          createdAt: { gt: first.sentAt },
        },
      });
      if (replied) {
        await prisma.$transaction([
          prisma.whatsappEnquiryAttempt.update({
            where: { id: attempt.id },
            data: { status: "skipped", reason: "replied" },
          }),
          prisma.whatsappAutoSend.update({
            where: { id: legacy.id },
            data: { status: "skipped", reason: "replied" },
          }),
        ]);
        return;
      }
      const template = await approvedTemplate(FOLLOW_UP_TEMPLATE);
      if (!template) {
        await prisma.$transaction(async (tx) => {
          await ensureOwnerTask(tx, {
            leadId: attempt.flow.leadId,
            title: autoTaskTitle.followUpBlocked("template_not_approved"),
          });
          await tx.whatsappEnquiryAttempt.update({
            where: { id: attempt.id },
            data: { status: "blocked", reason: "template_not_approved" },
          });
          await tx.whatsappAutoSend.update({
            where: { id: legacy.id },
            data: { status: "blocked", reason: "template_not_approved" },
          });
        });
        return;
      }
      const c = await autoConversation(attempt.flow.contactId, attempt.flow.address);
      const params = await autoParams(attempt.flow.leadId);
      const names = (template.variables as { name: string }[]).map((value) => value.name);
      const sent = await sendAndRecord({
        conversationId: c.id,
        to: attempt.flow.address,
        body: fillTemplate(template.body, params),
        sentBy: "system",
        onQueued: async (messageId) => {
          await prisma.$transaction([
            prisma.whatsappEnquiryAttempt.update({
              where: { id: attempt.id },
              data: { status: "sending", messageId },
            }),
            prisma.whatsappAutoSend.update({
              where: { id: legacy.id },
              data: { status: "sending", messageId },
            }),
          ]);
        },
        template: {
          name: template.name,
          language: template.language,
          params: names.map((name) => ({
            name,
            value: (params as Record<string, string>)[name] ?? "",
          })),
          category: template.category,
        },
      }).catch(async (error: unknown) => {
        const reason = error instanceof Error ? error.message.slice(0, 300) : "failed";
        await prisma.$transaction([
          prisma.whatsappEnquiryAttempt.updateMany({
            where: { id: attempt.id, status: "sending" },
            data: { status: "pending", reason },
          }),
          prisma.whatsappAutoSend.updateMany({
            where: { id: legacy.id, status: "sending" },
            data: { status: "pending", reason },
          }),
        ]);
        throw error;
      });
      await prisma.$transaction([
        prisma.whatsappEnquiryAttempt.update({
          where: { id: attempt.id },
          data: { status: "sent", sentAt: sent.createdAt },
        }),
        prisma.whatsappAutoSend.update({
          where: { id: legacy.id },
          data: { status: "sent", sentAt: sent.createdAt },
        }),
      ]);
    },

    async markFlowFailed(flowId: string, attemptId: string) {
      const attempt = await prisma.whatsappEnquiryAttempt.findFirst({
        where: { id: attemptId, flowId },
        include: { flow: true },
      });
      if (!attempt || ["sent", "blocked", "skipped"].includes(attempt.status)) return;
      await prisma.$transaction(async (tx) => {
        await ensureOwnerTask(tx, {
          leadId: attempt.flow.leadId,
          title: autoTaskTitle.failed(attempt.kind as AutoKind),
        });
        await tx.whatsappEnquiryAttempt.update({
          where: { id: attempt.id },
          data: { status: "failed", reason: "retry_exhausted" },
        });
      });
    },

    /**
     * The automatic first reply to a website lead that chose WhatsApp (§11.1 step 6). Runs in the
     * worker. Safe to run again: the ledger row records each step, and a message Meta already
     * accepted is never sent twice.
     */
    async sendFirstReply(leadId: string, now = new Date()) {
      const existing = await prisma.whatsappAutoSend.findUnique({
        where: { leadId_kind: { leadId, kind: "first_reply" } },
      });
      if (!existing) return;
      // Sent: only the follow-up may still need queueing (a duplicate is harmless, it runs once).
      if (existing.status === "sent" && existing.sentAt)
        return scheduleFollowUp(leadId, existing.sentAt);
      if (!(await claim(existing.id, now))) return;
      const sentAt = await attempt(existing.id, async () => {
        const row = await prisma.whatsappAutoSend.findUniqueOrThrow({ where: { id: existing.id } });
        const recovered = await recoverAttempt(row, "first_reply");
        if (recovered) return recovered.sentAt;

        const [suppressed, badges, template, budgetAvailable, lastAuto, conversation] =
          await Promise.all([
            autoSuppressed(row.contactId, row.e164),
            deps.consent.badges(prisma, row.contactId),
            approvedTemplate(FIRST_REPLY_TEMPLATE),
            deps.budget.canSpend("meta", now),
            lastAutoReplyAt(row.e164, row.id),
            prisma.conversation.findUnique({ where: { e164: row.e164 } }),
          ]);
        const decision = decideFirstReply({
          suppressed,
          consentActive: badges.whatsapp === "active",
          templateApproved: template !== null,
          budgetAvailable,
          lastAutoReplyAt: lastAuto,
          windowExpiresAt: conversation?.windowExpiresAt ?? null,
          now,
        });
        if (decision.send === "none" || !template) {
          const reason = decision.send === "none" ? decision.reason : "template_not_approved";
          await finishWithTask(row.id, leadId, "blocked", reason, autoTaskTitle.blocked(reason));
          return null;
        }

        const c = await autoConversation(row.contactId, row.e164);
        const params = await autoParams(leadId);
        const accepted = await autoSend({
          rowId: row.id,
          conversationId: c.id,
          e164: row.e164,
          template,
          params,
          asText: decision.send === "text",
        });
        await markSent(row.id, leadId, "first_reply", accepted.createdAt, decision.send);
        return accepted.createdAt;
      });
      if (sentAt) await scheduleFollowUp(leadId, sentAt);
    },

    /**
     * The one follow-up, 24 hours after the first reply (§11.1 step 6). Everything is checked
     * again just before sending; a reply from the customer, a stop or an ended consent skips it.
     */
    async sendFollowUp(leadId: string, now = new Date()) {
      const first = await prisma.whatsappAutoSend.findUnique({
        where: { leadId_kind: { leadId, kind: "first_reply" } },
      });
      if (!first) return;
      const existing = await prisma.whatsappAutoSend.upsert({
        where: { leadId_kind: { leadId, kind: "follow_up" } },
        create: { leadId, contactId: first.contactId, kind: "follow_up", e164: first.e164 },
        update: {},
      });
      if (["sent", "skipped", "blocked", "failed"].includes(existing.status)) return;
      if (!(await claim(existing.id, now))) return;
      await attempt(existing.id, async () => {
        const row = await prisma.whatsappAutoSend.findUniqueOrThrow({ where: { id: existing.id } });
        if (await recoverAttempt(row, "follow_up")) return;

        const firstMessage = first.messageId
          ? await prisma.message.findUnique({ where: { id: first.messageId } })
          : null;
        const conversation = await prisma.conversation.findUnique({ where: { e164: first.e164 } });
        const repliedSince =
          conversation && first.sentAt
            ? (await prisma.message.count({
                where: {
                  conversationId: conversation.id,
                  direction: "in",
                  createdAt: { gt: first.sentAt },
                },
              })) > 0
            : false;
        const [suppressed, badges, template, budgetAvailable] = await Promise.all([
          autoSuppressed(first.contactId, first.e164),
          deps.consent.badges(prisma, first.contactId),
          approvedTemplate(FOLLOW_UP_TEMPLATE),
          deps.budget.canSpend("meta", now),
        ]);
        const decision = decideFollowUp({
          alreadySent: false,
          firstSentAt: first.status === "sent" ? first.sentAt : null,
          firstFailed: firstMessage?.status === "failed",
          repliedSince,
          suppressed,
          consentActive: badges.whatsapp === "active",
          templateApproved: template !== null,
          budgetAvailable,
          now,
        });
        if (decision.send === "not_due") {
          // Run early (a clock difference): put it back for its time.
          await prisma.whatsappAutoSend.update({
            where: { id: row.id },
            data: { status: "pending" },
          });
          if (first.sentAt) await scheduleFollowUp(leadId, first.sentAt);
          return;
        }
        if (decision.send === "skip") {
          await prisma.whatsappAutoSend.update({
            where: { id: row.id },
            data: { status: "skipped", reason: decision.why },
          });
          return;
        }
        if (decision.send === "none" || !template) {
          const reason = decision.send === "none" ? decision.reason : "template_not_approved";
          await finishWithTask(
            row.id,
            leadId,
            "blocked",
            reason,
            autoTaskTitle.followUpBlocked(reason),
          );
          return;
        }
        const c = await autoConversation(first.contactId, first.e164);
        const params = await autoParams(leadId);
        const sent = await autoSend({
          rowId: row.id,
          conversationId: c.id,
          e164: first.e164,
          template,
          params,
          asText: false,
        });
        await markSent(row.id, leadId, "follow_up", sent.createdAt, "template");
      });
    },

    /** An automatic send that failed after every retry (pg-boss dead letter): a task, once. */
    async markAutoFailed(leadId: string, kind: AutoKind) {
      const row = await prisma.whatsappAutoSend.findUnique({
        where: { leadId_kind: { leadId, kind } },
      });
      if (row?.status === "sent") {
        if (kind === "first_reply" && row.sentAt) await scheduleFollowUp(leadId, row.sentAt);
        return;
      }
      if (row && ["skipped", "blocked", "failed"].includes(row.status)) return;
      // Meta accepted it before the job failed: it went out, so record it and carry on.
      if (row) {
        if (!(await claim(row.id, new Date()))) return;
        const sentAt = await attempt(row.id, async () => {
          const claimed = await prisma.whatsappAutoSend.findUniqueOrThrow({
            where: { id: row.id },
          });
          const recovered = await recoverAttempt(claimed, kind);
          if (recovered) return recovered.sentAt;
          await finishWithTask(
            row.id,
            leadId,
            "failed",
            "retries_exhausted",
            autoTaskTitle.failed(kind),
          );
          return null;
        });
        if (kind === "first_reply" && sentAt) await scheduleFollowUp(leadId, sentAt);
      } else await ownerTask(leadId, autoTaskTitle.failed(kind));
    },

    /** Delivery status from Meta. Statuses only move forward: sent → delivered → read. */
    async applyStatus(s: MetaStatus) {
      const order = ["queued", "sent", "delivered", "read"];
      const msg = await prisma.message.findUnique({ where: { waMessageId: s.id } });
      if (!msg) return;
      if (s.status === "failed") {
        await deps.budget.releaseMeta(msg.id);
        const e = s.errors?.[0];
        const flowAttempt = await prisma.whatsappEnquiryAttempt.findFirst({
          where: { messageId: msg.id },
        });
        if (flowAttempt)
          await prisma.whatsappEnquiryAttempt.update({
            where: { id: flowAttempt.id },
            data: { status: "failed", reason: e ? String(e.code) : "delivery_failed" },
          });
        if (e) {
          const action = providerErrorAction(e.code);
          if (action === "retry_24h") {
            const retryAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
            await prisma.conversation.update({
              where: { id: msg.conversationId },
              data: { retryAfter: retryAt },
            });
            const attempt = await prisma.whatsappEnquiryAttempt.findFirst({
              where: { messageId: msg.id },
            });
            if (attempt) {
              await prisma.whatsappEnquiryAttempt.update({
                where: { id: attempt.id },
                data: { status: "pending", retryAt, reason: String(e.code) },
              });
              if (attempt.kind === "first_reply")
                await deps
                  .queue()
                  .send(
                    jobNames.whatsappFlowFirstReply,
                    { flowId: attempt.flowId, attemptId: attempt.id, kind: "first_reply" },
                    { startAfter: retryAt, deadLetter: jobNames.whatsappFlowFailed },
                  );
              else
                await deps
                  .queue()
                  .send(
                    jobNames.whatsappFlowFollowUp,
                    { flowId: attempt.flowId, attemptId: attempt.id, kind: "follow_up" },
                    { startAfter: retryAt, deadLetter: jobNames.whatsappFlowFailed },
                  );
            }
          }
          if (action === "pause_automatic")
            await prisma.integrationState.upsert({
              where: { provider: PROVIDER },
              create: {
                provider: PROVIDER,
                status: "degraded",
                automaticPaused: true,
                pauseReason: `Meta error ${e.code}`,
              },
              update: {
                status: "degraded",
                automaticPaused: true,
                pauseReason: `Meta error ${e.code}`,
              },
            });
        }
        await prisma.$transaction(async (tx) => {
          await tx.message.update({
            where: { id: msg.id },
            data: { status: "failed", error: e ? `${e.code}: ${e.title}`.slice(0, 300) : "Failed" },
          });
          // For an unreachable automatic enquiry message the owner emails the customer.
          if (e?.code === META_UNREACHABLE && msg.direction === "out") {
            const auto = await tx.whatsappAutoSend.findFirst({ where: { messageId: msg.id } });
            if (auto)
              await ensureOwnerTask(tx, { leadId: auto.leadId, title: autoTaskTitle.unreachable });
          }
        });
      } else if (order.indexOf(s.status) > order.indexOf(msg.status)) {
        if (s.status === "delivered" || s.status === "read") {
          const deliveredAt = new Date(Number(s.timestamp) * 1000 || Date.now());
          await deps.budget.settleMeta(msg.id, deliveredAt);
        }
        await prisma.message.update({ where: { id: msg.id }, data: { status: s.status } });
      } else return;
      await prisma.$transaction(async (tx) => {
        const c = await tx.conversation.findUniqueOrThrow({ where: { id: msg.conversationId } });
        await announce(tx, c.id, c.assigneeId);
      });
    },

    /**
     * A person's free-form reply (§3.3): only inside the 24-hour window, never to a suppressed
     * number. Replying takes the conversation into human mode.
     */
    async sendText(conversationId: string, body: string, meta: AuditMeta) {
      const c = await prisma.conversation.findUnique({ where: { id: conversationId } });
      if (!c) throw notFound("Conversation");
      if (!isWindowOpen(c.windowExpiresAt, new Date()))
        throw new AppError(
          "conflict",
          "The 24-hour window has closed. Send an approved template instead.",
        );
      if (
        await deps.consent.isSuppressed(
          prisma,
          { e164: c.e164, whatsappUserId: c.whatsappUserId },
          "whatsapp",
        )
      )
        throw new AppError("conflict", "This contact has asked us to stop.");
      await prisma.$transaction(async (tx) => {
        await tx.conversation.update({
          where: { id: conversationId },
          data: { status: "human", assigneeId: c.assigneeId ?? meta.actorId ?? null },
        });
        await tx.handoff.updateMany({
          where: { conversationId, status: "open" },
          data: { status: "accepted", acceptedAt: new Date(), assigneeId: meta.actorId ?? null },
        });
        await writeAudit(tx, {
          ...meta,
          action: "whatsapp.sent",
          entity: "conversation",
          entityId: conversationId,
          after: { type: "text", length: body.length },
        });
      });
      return sendAndRecord({
        conversationId,
        to: conversationAddress(c),
        body,
        sentBy: "user",
        sentById: meta.actorId,
      });
    },

    /**
     * Sends an approved template (§3.3). Business-initiated messages need a WhatsApp opt-in
     * (an active whatsapp consent) or an open window; suppressed numbers are always refused.
     * Accepts either an existing conversation or a contact with a WhatsApp consent.
     */
    async sendTemplate(
      target: { conversationId?: string; contactId?: string },
      input: { templateId: string; params: Record<string, string> },
      meta: AuditMeta,
    ) {
      const template = await prisma.template.findUnique({ where: { id: input.templateId } });
      if (!template) throw notFound("Template");
      if (template.status !== "APPROVED")
        throw new AppError("conflict", "Only templates Meta has approved can be sent.");
      const vars = (template.variables as { name: string }[]).map((v) => v.name);
      const missing = vars.filter((n) => !input.params[n]?.trim());
      if (missing.length)
        throw new AppError("validation_failed", `Fill in: ${missing.join(", ")}.`, {
          params: missing,
        });

      let conversation = target.conversationId
        ? await prisma.conversation.findUnique({ where: { id: target.conversationId } })
        : null;
      if (target.conversationId && !conversation) throw notFound("Conversation");
      const contactId = conversation?.contactId ?? target.contactId;
      if (!contactId) throw new AppError("bad_request", "Choose a conversation or a contact.");

      const contact = await prisma.contact.findUnique({
        where: { id: contactId },
        include: { phones: { orderBy: { primary: "desc" } } },
      });
      if (!contact) throw notFound("Contact");
      const address = conversation
        ? conversationAddress(conversation)
        : (contact.phones[0]?.e164 ?? contact.whatsappUserId);
      if (!address) throw new AppError("conflict", "This contact has no WhatsApp address.");
      if (
        await deps.consent.isSuppressed(
          prisma,
          {
            e164: conversation?.e164 ?? contact.phones[0]?.e164,
            whatsappUserId: conversation?.whatsappUserId ?? contact.whatsappUserId,
          },
          "whatsapp",
        )
      )
        throw new AppError("conflict", "This contact has asked us to stop.");
      const badges = await deps.consent.badges(prisma, contactId);
      const windowOpen = isWindowOpen(conversation?.windowExpiresAt ?? null, new Date());
      if (template.purpose === "promotional") {
        const promotional = await prisma.consent.findFirst({
          where: {
            contactId,
            channel: "whatsapp",
            purpose: "promotional",
            withdrawnAt: null,
            source: { in: ["whatsapp", "email"] },
            sourceRef: { not: null },
            wordingText: { not: "" },
          },
        });
        if (!promotional)
          throw new AppError("conflict", "Promotional WhatsApp requires written customer opt-in.");
      } else if (badges.whatsapp !== "active" && !windowOpen)
        throw new AppError(
          "conflict",
          "This contact has no WhatsApp opt-in. Templates go only to people who chose WhatsApp.",
        );

      const conversationKey = contact.phones[0]?.e164 ?? `bsuid:${contact.whatsappUserId}`;
      conversation ??= await prisma.conversation.upsert({
        where: { e164: conversationKey },
        create: {
          contactId,
          e164: conversationKey,
          whatsappUserId: contact.whatsappUserId,
          status: "human",
          assigneeId: meta.actorId ?? null,
        },
        update: {},
      });
      const params = vars.map((name) => ({ name, value: input.params[name]?.trim() ?? "" }));
      await writeAudit(prisma, {
        ...meta,
        action: "whatsapp.template_sent",
        entity: "conversation",
        entityId: conversation.id,
        after: { template: template.name, language: template.language },
      });
      return sendAndRecord({
        conversationId: conversation.id,
        to: address,
        body: fillTemplate(template.body, input.params),
        sentBy: "user",
        sentById: meta.actorId,
        template: {
          name: template.name,
          language: template.language,
          params,
          category: template.category,
        },
      });
    },

    /** A person hands the conversation back to the AI, or closes it. */
    async setStatus(conversationId: string, status: "ai" | "human" | "closed", meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const c = await tx.conversation.findUnique({ where: { id: conversationId } });
        if (!c) throw notFound("Conversation");
        if (status !== "human") await deps.handoffs.resolveFor(tx, conversationId);
        const updated = await tx.conversation.update({
          where: { id: conversationId },
          data: {
            status,
            ...(status === "human" && !c.assigneeId ? { assigneeId: meta.actorId } : {}),
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "conversation.status",
          entity: "conversation",
          entityId: conversationId,
          before: { status: c.status },
          after: { status },
        });
        await announce(tx, conversationId, updated.assigneeId);
        return updated;
      });
    },

    async assign(conversationId: string, assigneeId: string | null, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const c = await tx.conversation.findUnique({ where: { id: conversationId } });
        if (!c) throw notFound("Conversation");
        const updated = await tx.conversation.update({
          where: { id: conversationId },
          data: { assigneeId },
        });
        await tx.handoff.updateMany({
          where: { conversationId, status: { in: ["open", "accepted"] } },
          data: { assigneeId },
        });
        await writeAudit(tx, {
          ...meta,
          action: "conversation.assigned",
          entity: "conversation",
          entityId: conversationId,
          before: { assigneeId: c.assigneeId },
          after: { assigneeId },
        });
        await announce(tx, conversationId, assigneeId);
        return updated;
      });
    },

    /** Reads a stored media file; the route checks permission and audits the read. */
    async media(fileId: string) {
      const file = await prisma.file.findUnique({ where: { id: fileId } });
      if (!file || file.purpose !== "whatsapp_media") throw notFound("File");
      return { file, bytes: await deps.store.get(file.key) };
    },

    /** For tests and the event processor: the steps of §11.2 on their own. */
    _internals: { receive, reply, optOut, handOff },
  };
}

export type WhatsappService = ReturnType<typeof createWhatsappService>;

export { PROVIDER as META_PROVIDER };
