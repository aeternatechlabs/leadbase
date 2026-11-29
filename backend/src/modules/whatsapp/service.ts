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
} from "../../integrations/meta.js";
import type { ObjectStore } from "../../integrations/r2.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { publish } from "../../lib/events.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { toE164 } from "../../lib/phone.js";
import { systemPrompt, threadTurns } from "../ai/prompt.js";
import { pickAssignee } from "../assignment/service.js";
import { templateCostMicroInr, type BudgetService } from "../budget/service.js";
import type { ConsentService } from "../consent/service.js";
import { findOrCreateContact } from "../contacts/service.js";
import type { HandoffService } from "../handoffs/service.js";
import type { KnowledgeService } from "../knowledge/service.js";
import type { SettingsService } from "../settings/service.js";
import {
  decideHandoff,
  fillTemplate,
  isOptOut,
  isWindowOpen,
  isWithinHours,
  mentionsPrice,
  windowExpiry,
} from "./rules.js";

type Tx = Prisma.TransactionClient;

export type WhatsappDeps = {
  settings: SettingsService;
  consent: ConsentService;
  budget: BudgetService;
  knowledge: KnowledgeService;
  handoffs: HandoffService;
  logger: Logger;
  /** Null until META_* keys are set; sends then fail with a clear message. */
  meta: MetaClient | null;
  /** Null until GEMINI_API_KEY is set; every message is then handed to a person. */
  ai: AiModel | null;
  /** WhatsApp media is copied here at once, because Meta's links expire (§11.2 step 9). */
  store: ObjectStore;
};

const PROVIDER = "meta";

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
  }) {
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
    try {
      const meta = requireMeta();
      const { waMessageId } = input.template
        ? await meta.sendTemplate(input.to, input.template)
        : await meta.sendText(input.to, input.body);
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
      if (input.template)
        await deps.budget.record("meta", templateCostMicroInr(input.template.category));
      return sent;
    } catch (err) {
      const error =
        err instanceof MetaApiError || err instanceof AppError ? err.message : "Send failed";
      await prisma.message.update({
        where: { id: msg.id },
        data: { status: "failed", error: error.slice(0, 300) },
      });
      logger.warn({ err, conversationId: input.conversationId }, "whatsapp send failed");
      throw err instanceof AppError
        ? err
        : new AppError("service_unavailable", `WhatsApp did not accept the message: ${error}`);
    }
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
    | { next: "opt_out"; conversationId: string; e164: string }
    | { next: "ai"; conversationId: string; messageId: string }
  > {
    const e164 = toE164(`+${m.from}`);
    if (!e164) {
      logger.warn({ waMessageId: m.id }, "inbound whatsapp from an unparseable number");
      return { next: "none" };
    }
    const at = new Date(Number(m.timestamp) * 1000 || Date.now());
    const text = textOf(m);
    const mediaFileId = await saveMedia(m);
    const wa = await deps.settings.whatsapp();

    return prisma.$transaction(async (tx) => {
      const already = await tx.message.findUnique({ where: { waMessageId: m.id } });
      if (already) return { next: "none" as const };

      let conversation = await tx.conversation.findUnique({ where: { e164 } });
      let newContact = false;
      if (!conversation) {
        const contact = await findOrCreateContact(tx, {
          name: profileName?.trim().slice(0, 100) || e164,
          email: null,
          e164,
          source: "whatsapp",
          ownerId: null,
        });
        newContact = contact.created;
        conversation = await tx.conversation.create({
          data: { contactId: contact.id, e164 },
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

      if (newContact) {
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
        return { next: "opt_out" as const, conversationId: conversation.id, e164 };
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
    await sendAndRecord({ conversationId, to: conversation.e164, body, sentBy: "system" }).catch(
      () => undefined,
    );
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
      { e164: conversation.e164 },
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
      to: conversation.e164,
      body: result.reply.reply,
      sentBy: "ai",
    });
  }

  return {
    /**
     * Processes one stored webhook (§4.1): inbound messages, delivery statuses and template status
     * changes. Claims the event first, so a retry never repeats an action.
     */
    async processEvent({ eventId }: { eventId: string }) {
      const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.status === "processed") return;
      const claim = await prisma.webhookEvent.updateMany({
        where: { id: eventId, status: { not: "processed" } },
        data: { status: "processed", processedAt: new Date(), error: null },
      });
      if (!claim.count) return;
      const body = event.payload as unknown as MetaWebhook;
      try {
        for (const entry of body.entry ?? []) {
          for (const change of entry.changes ?? []) {
            const v = change.value;
            const profile = new Map((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
            for (const m of v.messages ?? []) {
              const outcome = await receive(m, profile.get(m.from));
              if (outcome.next === "opt_out") await optOut(outcome.conversationId, outcome.e164);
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
          }
        }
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

    /** Delivery status from Meta. Statuses only move forward: sent → delivered → read. */
    async applyStatus(s: MetaStatus) {
      const order = ["queued", "sent", "delivered", "read"];
      const msg = await prisma.message.findUnique({ where: { waMessageId: s.id } });
      if (!msg) return;
      if (s.status === "failed") {
        const e = s.errors?.[0];
        await prisma.message.update({
          where: { id: msg.id },
          data: { status: "failed", error: e ? `${e.code}: ${e.title}`.slice(0, 300) : "Failed" },
        });
      } else if (order.indexOf(s.status) > order.indexOf(msg.status)) {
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
      if (await deps.consent.isSuppressed(prisma, { e164: c.e164 }, "whatsapp"))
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
        to: c.e164,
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
      const e164 = conversation?.e164 ?? contact.phones[0]?.e164;
      if (!e164) throw new AppError("conflict", "This contact has no phone number.");
      if (await deps.consent.isSuppressed(prisma, { e164 }, "whatsapp"))
        throw new AppError("conflict", "This contact has asked us to stop.");
      const badges = await deps.consent.badges(prisma, contactId);
      const windowOpen = isWindowOpen(conversation?.windowExpiresAt ?? null, new Date());
      if (badges.whatsapp !== "active" && !windowOpen)
        throw new AppError(
          "conflict",
          "This contact has no WhatsApp opt-in. Templates go only to people who chose WhatsApp.",
        );

      conversation ??= await prisma.conversation.upsert({
        where: { e164 },
        create: { contactId, e164, status: "human", assigneeId: meta.actorId ?? null },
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
        to: e164,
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
