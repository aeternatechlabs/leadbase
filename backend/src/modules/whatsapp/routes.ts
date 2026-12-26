import type { Prisma, PrismaClient } from "@leadbase/db";
import { conversationStatuses, type Scope } from "@leadbase/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { systemPrompt } from "../ai/prompt.js";
import { costMicroUsd } from "../../integrations/gemini.js";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError, notFound, providerError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import type { Services } from "../../services.js";
import { requireScope } from "../access/scope.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import { knowledgeDraftSchema } from "../knowledge/service.js";
import { aiSchema, budgetsSchema, whatsappSchema } from "../settings/schema.js";
import { templateInputSchema } from "../templates/service.js";
import { idParamSchema } from "../users/schema.js";
import { decideHandoff, isWindowOpen, mentionsPrice } from "./rules.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
const id = (req: Request) => idParamSchema.parse(req.params).id;

/**
 * Inbox scope (§8.2): "own" sees conversations assigned to the user or about contacts they own;
 * "team" adds their team's; "all" sees everything.
 */
export function conversationWhere(auth: AuthContext, scope: Scope): Prisma.ConversationWhereInput {
  if (scope === "all") return {};
  const mine: Prisma.ConversationWhereInput[] = [
    { assigneeId: auth.user.id },
    { contact: { ownerId: auth.user.id } },
  ];
  if (scope === "team" && auth.user.teamId) {
    mine.push({ assignee: { teamId: auth.user.teamId } });
    mine.push({ contact: { owner: { teamId: auth.user.teamId } } });
  }
  return { OR: mine };
}

const listQuery = z.object({
  status: z.enum([...conversationStatuses, "handoff", "mine", "open"]).optional(),
  q: z.string().trim().max(100).optional(),
});

const sendSchema = z.object({ body: z.string().trim().min(1).max(4096) });
const templateSendSchema = z.object({
  templateId: z.string().min(1).max(64),
  params: z.record(z.string(), z.string().max(200)).default({}),
});
const statusSchema = z.object({ status: z.enum(conversationStatuses) });
const assignSchema = z.object({ assigneeId: z.string().min(1).max(64).nullable() });
const testSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  /** Test a draft before approving it; defaults to the live version. */
  versionId: z.string().min(1).max(64).optional(),
});

/** The WhatsApp inbox, templates, knowledge and AI settings API (MASTER-PLAN §10, §11.2, §13). */
export function whatsappRoutes({
  prisma,
  services: s,
  requireAuth,
}: {
  prisma: PrismaClient;
  services: Services;
  requireAuth: RequestHandler;
}): Router {
  const r = Router();
  r.use(
    [
      "/inbox",
      "/templates",
      "/knowledge",
      "/settings/ai",
      "/settings/whatsapp",
      "/settings/budgets",
      "/integrations",
      "/media",
    ],
    requireAuth,
  );

  async function loadConversation(
    auth: AuthContext,
    conversationId: string,
    key: "inbox.read" | "inbox.reply",
  ) {
    const scope = requireScope(auth, key);
    const c = await prisma.conversation.findFirst({
      where: { id: conversationId, ...conversationWhere(auth, scope) },
    });
    if (!c) throw notFound("Conversation");
    return c;
  }

  // ---------- Inbox ----------
  r.get(
    "/inbox",
    handler(async (req, res) => {
      const auth = authOf(req);
      const scope = requireScope(auth, "inbox.read");
      const q = listQuery.parse(req.query);
      const where: Prisma.ConversationWhereInput = { AND: [conversationWhere(auth, scope)] };
      const and = where.AND as Prisma.ConversationWhereInput[];
      if (q.status === "ai" || q.status === "human" || q.status === "closed")
        and.push({ status: q.status });
      if (q.status === "open") and.push({ status: { not: "closed" } });
      if (q.status === "mine") and.push({ assigneeId: auth.user.id });
      if (q.status === "handoff") and.push({ handoffs: { some: { status: "open" } } });
      if (q.q)
        and.push({
          OR: [
            { e164: { contains: q.q.replace(/\s/g, "") } },
            { contact: { name: { contains: q.q, mode: "insensitive" } } },
          ],
        });
      const rows = await prisma.conversation.findMany({
        where,
        orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }],
        take: 100,
        include: {
          contact: { select: { id: true, name: true } },
          prospect: { select: { id: true, name: true, status: true, ownerId: true } },
          assignee: { select: { id: true, name: true } },
          handoffs: {
            where: { status: { in: ["open", "accepted"] } },
            take: 1,
            orderBy: { createdAt: "desc" },
          },
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { body: true, type: true, direction: true, createdAt: true },
          },
        },
      });
      const now = new Date();
      res.json({
        conversations: rows.map((c) => ({
          id: c.id,
          e164: c.e164.startsWith("bsuid:") ? null : c.e164,
          prospect: c.prospect,
          status: c.status,
          language: c.language,
          contact: c.contact,
          assignee: c.assignee,
          windowOpen: isWindowOpen(c.windowExpiresAt, now),
          windowExpiresAt: c.windowExpiresAt,
          lastMessageAt: c.lastMessageAt,
          lastMessage: c.messages[0] ?? null,
          handoff: c.handoffs[0]
            ? {
                id: c.handoffs[0].id,
                reason: c.handoffs[0].reason,
                status: c.handoffs[0].status,
                createdAt: c.handoffs[0].createdAt,
              }
            : null,
        })),
      });
    }),
  );

  r.get(
    "/inbox/:id",
    handler(async (req, res) => {
      const auth = authOf(req);
      const c = await loadConversation(auth, id(req), "inbox.read");
      const [messages, contact, handoff, badges, suppressed, prospect] = await Promise.all([
        prisma.message.findMany({
          where: { conversationId: c.id },
          orderBy: { createdAt: "asc" },
          take: 500,
          select: {
            id: true,
            direction: true,
            type: true,
            body: true,
            status: true,
            sentBy: true,
            error: true,
            templateName: true,
            mediaFileId: true,
            mediaFile: { select: { mime: true, size: true } },
            sender: { select: { id: true, name: true } },
            createdAt: true,
          },
        }),
        prisma.contact.findUniqueOrThrow({
          where: { id: c.contactId },
          select: {
            id: true,
            name: true,
            email: true,
            language: true,
            existingClient: true,
            owner: { select: { id: true, name: true } },
            phones: { select: { e164: true, primary: true } },
            leads: {
              orderBy: { createdAt: "desc" },
              take: 3,
              select: {
                id: true,
                stage: true,
                source: true,
                serviceInterest: true,
                createdAt: true,
              },
            },
          },
        }),
        prisma.handoff.findFirst({
          where: { conversationId: c.id, status: { in: ["open", "accepted"] } },
          orderBy: { createdAt: "desc" },
          include: { assignee: { select: { id: true, name: true } } },
        }),
        s.consent.badges(prisma, c.contactId),
        s.consent.isSuppressed(
          prisma,
          { e164: c.e164, whatsappUserId: c.whatsappUserId },
          "whatsapp",
        ),
        c.prospectId
          ? prisma.prospect.findUnique({
              where: { id: c.prospectId },
              select: {
                id: true,
                name: true,
                status: true,
                owner: { select: { id: true, name: true } },
              },
            })
          : null,
      ]);
      const assignee = c.assigneeId
        ? await prisma.user.findUnique({
            where: { id: c.assigneeId },
            select: { id: true, name: true },
          })
        : null;
      res.json({
        conversation: {
          id: c.id,
          e164: c.e164.startsWith("bsuid:") ? null : c.e164,
          status: c.status,
          language: c.language,
          assignee,
          windowOpen: isWindowOpen(c.windowExpiresAt, new Date()),
          windowExpiresAt: c.windowExpiresAt,
          suppressed,
        },
        messages,
        contact,
        prospect,
        consent: badges,
        handoff,
      });
    }),
  );

  r.post(
    "/inbox/:id/messages",
    handler(async (req, res) => {
      const auth = authOf(req);
      const c = await loadConversation(auth, id(req), "inbox.reply");
      const { body } = sendSchema.parse(req.body);
      res.status(201).json({ message: await s.whatsapp.sendText(c.id, body, requestMeta(req)) });
    }),
  );

  r.post(
    "/inbox/:id/template",
    handler(async (req, res) => {
      const auth = authOf(req);
      const c = await loadConversation(auth, id(req), "inbox.reply");
      const input = templateSendSchema.parse(req.body);
      res.status(201).json({
        message: await s.whatsapp.sendTemplate({ conversationId: c.id }, input, requestMeta(req)),
      });
    }),
  );

  r.post(
    "/inbox/:id/promotional-consent",
    handler(async (req, res) => {
      const auth = authOf(req);
      const conversation = await loadConversation(auth, id(req), "inbox.reply");
      const { messageId } = z.object({ messageId: z.string().min(1).max(64) }).parse(req.body);
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        select: { conversationId: true },
      });
      if (!message || message.conversationId !== conversation.id)
        throw new AppError("validation_failed", "Choose a message from this conversation.");
      res.status(201).json({
        consent: await s.consent.recordPromotionalWhatsapp(messageId, requestMeta(req)),
      });
    }),
  );

  r.post(
    "/inbox/:id/status",
    handler(async (req, res) => {
      const auth = authOf(req);
      const c = await loadConversation(auth, id(req), "inbox.reply");
      const { status } = statusSchema.parse(req.body);
      res.json({ conversation: await s.whatsapp.setStatus(c.id, status, requestMeta(req)) });
    }),
  );

  r.post(
    "/inbox/:id/assign",
    requirePermission("inbox.reply", "all"),
    handler(async (req, res) => {
      const auth = authOf(req);
      const c = await loadConversation(auth, id(req), "inbox.reply");
      const { assigneeId } = assignSchema.parse(req.body);
      if (assigneeId) {
        const u = await prisma.user.findFirst({ where: { id: assigneeId, status: "active" } });
        if (!u) throw new AppError("validation_failed", "Choose an active user.");
      }
      res.json({ conversation: await s.whatsapp.assign(c.id, assigneeId, requestMeta(req)) });
    }),
  );

  r.post(
    "/inbox/handoffs/:id/accept",
    handler(async (req, res) => {
      const auth = authOf(req);
      requireScope(auth, "inbox.reply");
      const h = await prisma.handoff.findUnique({ where: { id: id(req) } });
      if (!h) throw notFound("Handoff");
      // The assignee may accept even if the contact belongs to someone else.
      if (h.assigneeId !== auth.user.id)
        await loadConversation(auth, h.conversationId, "inbox.reply").catch(() => {
          throw notFound("Handoff");
        });
      res.json({ handoff: await s.handoffs.accept(h.id, auth.user.id, requestMeta(req)) });
    }),
  );

  /** WhatsApp media, read through the API after a permission check; every read is audited (§4.1). */
  r.get(
    "/media/:id",
    handler(async (req, res) => {
      const auth = authOf(req);
      const scope = requireScope(auth, "inbox.read");
      const msg = await prisma.message.findFirst({
        where: { mediaFileId: id(req), conversation: conversationWhere(auth, scope) },
      });
      if (!msg) throw notFound("File");
      const { file, bytes } = await s.whatsapp.media(id(req));
      await writeAudit(prisma, {
        ...requestMeta(req),
        action: "media.viewed",
        entity: "file",
        entityId: file.id,
      });
      res
        .set("content-type", file.mime)
        .set("cache-control", "private, no-store")
        .set("content-disposition", `inline; filename="whatsapp-${file.id}"`)
        .set("x-content-type-options", "nosniff")
        .send(bytes);
    }),
  );

  // ---------- Templates (§3.3) ----------
  r.get(
    "/templates",
    requirePermission("inbox.read"),
    handler(async (req, res) => {
      const status = z.object({ status: z.string().max(20).optional() }).parse(req.query).status;
      res.json({ templates: await s.templates.list({ status }) });
    }),
  );
  r.post(
    "/templates",
    requirePermission("templates.manage"),
    handler(async (req, res) => {
      res.status(201).json({
        template: await s.templates.create(templateInputSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );
  r.put(
    "/templates/:id",
    requirePermission("templates.manage"),
    handler(async (req, res) => {
      res.json({
        template: await s.templates.update(
          id(req),
          templateInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.post(
    "/templates/:id/submit",
    requirePermission("templates.manage"),
    handler(async (req, res) => {
      res.json({ template: await s.templates.submit(id(req), requestMeta(req)) });
    }),
  );
  r.post(
    "/templates/sync",
    requirePermission("templates.manage"),
    handler(async (_req, res) => {
      res.json(await s.templates.sync());
    }),
  );

  // ---------- Knowledge (§11.2) ----------
  r.get(
    "/knowledge",
    requirePermission("knowledge.edit"),
    handler(async (_req, res) => {
      res.json({ versions: await s.knowledge.list() });
    }),
  );
  r.get(
    "/knowledge/:id",
    requirePermission("knowledge.edit"),
    handler(async (req, res) => {
      res.json({ version: await s.knowledge.get(id(req)) });
    }),
  );
  r.post(
    "/knowledge",
    requirePermission("knowledge.edit"),
    handler(async (req, res) => {
      res.status(201).json({
        version: await s.knowledge.createDraft(
          knowledgeDraftSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.put(
    "/knowledge/:id",
    requirePermission("knowledge.edit"),
    handler(async (req, res) => {
      res.json({
        version: await s.knowledge.updateDraft(
          id(req),
          knowledgeDraftSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.post(
    "/knowledge/:id/approve",
    requirePermission("knowledge.approve"),
    handler(async (req, res) => {
      res.json({ version: await s.knowledge.approve(id(req), requestMeta(req)) });
    }),
  );
  r.post(
    "/knowledge/:id/publish",
    requirePermission("knowledge.approve"),
    handler(async (req, res) => {
      res.json({ version: await s.knowledge.publish(id(req), requestMeta(req)) });
    }),
  );

  /** The test console (§10): asks the AI one question against a version, without sending anything. */
  r.post(
    "/knowledge/test",
    requirePermission("knowledge.edit"),
    handler(async (req, res) => {
      const input = testSchema.parse(req.body);
      const model = s.integrations.ai;
      if (!model)
        throw new AppError("service_unavailable", "Gemini is not connected on this server.");
      const version = input.versionId
        ? await s.knowledge.get(input.versionId)
        : await s.knowledge.live();
      if (!version) throw new AppError("conflict", "There is no live knowledge yet.");
      const ai = await s.settings.ai();
      const started = Date.now();
      const result = await model
        .generate({
          system: systemPrompt(version.content, ai),
          turns: [
            {
              role: "user",
              text: `<customer_message>\n${input.message.replace(/<\/?customer_message>/gi, "")}\n</customer_message>`,
            },
          ],
        })
        .catch((err: unknown) => {
          throw providerError("Gemini", err);
        });
      const cost = costMicroUsd(result.usage);
      await s.budget.record("gemini", cost);
      let decision = decideHandoff(result.reply, ai);
      if (!decision.handoff && mentionsPrice(result.reply.reply))
        decision = { handoff: true, reason: "price" };
      await prisma.aiRun.create({
        data: {
          knowledgeVersionId: version.id,
          model: result.model,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cachedTokens: result.usage.cachedTokens,
          costMicroUsd: cost,
          intent: result.reply.intent,
          language: result.reply.language,
          confidence: result.reply.confidence,
          decision: "test",
          handoffReason: decision.handoff ? decision.reason : null,
          latencyMs: Date.now() - started,
        },
      });
      res.json({
        reply: result.reply,
        decision,
        usage: result.usage,
        costMicroUsd: cost,
        latencyMs: Date.now() - started,
      });
    }),
  );

  // ---------- Settings (§13) ----------
  r.get(
    "/settings/ai",
    requirePermission("integrations.manage"),
    handler(async (_req, res) => {
      res.json({ ai: await s.settings.ai(), model: s.integrations.ai?.model ?? null });
    }),
  );
  r.put(
    "/settings/ai",
    requirePermission("integrations.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      res.json({ ai: await s.settings.setAi(aiSchema.parse(req.body), requestMeta(req)) });
    }),
  );
  r.get(
    "/settings/whatsapp",
    requirePermission("templates.manage"),
    handler(async (_req, res) => {
      res.json({ whatsapp: await s.settings.whatsapp() });
    }),
  );
  r.put(
    "/settings/whatsapp",
    requirePermission("compliance.manage"),
    handler(async (req, res) => {
      res.json({
        whatsapp: await s.settings.setWhatsapp(whatsappSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );
  r.get(
    "/settings/budgets",
    requirePermission("budgets.manage"),
    handler(async (_req, res) => {
      res.json({ budgets: await s.settings.budgets(), today: await s.budget.today() });
    }),
  );
  r.put(
    "/settings/budgets",
    requirePermission("budgets.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      res.json({
        budgets: await s.settings.setBudgets(budgetsSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );

  /** Settings → Integrations (§13): status and a live test. Secrets are never returned. */
  r.get(
    "/integrations",
    requirePermission("integrations.manage"),
    handler(async (_req, res) => {
      const metaState = await prisma.integrationState.findUnique({ where: { provider: "meta" } });
      res.json({ configured: s.integrations.configured, metaState });
    }),
  );
  r.post(
    "/integrations/meta/resume",
    requirePermission("integrations.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const before = await prisma.integrationState.findUnique({ where: { provider: "meta" } });
      const metaState = await prisma.$transaction(async (tx) => {
        const updated = await tx.integrationState.upsert({
          where: { provider: "meta" },
          create: { provider: "meta", status: "unknown", automaticPaused: false },
          update: { automaticPaused: false, pauseReason: null },
        });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "integrations.meta_resumed",
          entity: "integration_state",
          entityId: updated.id,
          before,
          after: { automaticPaused: false },
        });
        return updated;
      });
      res.json({ metaState });
    }),
  );
  r.post(
    "/integrations/:name/test",
    requirePermission("integrations.manage"),
    handler(async (req, res) => {
      const name = z
        .object({ name: z.enum(["meta", "gemini", "sarvam", "r2", "vobiz", "plivo"]) })
        .parse(req.params).name;
      const started = Date.now();
      try {
        let detail = "";
        if (name === "meta") {
          if (!s.integrations.meta) throw new Error("Not configured");
          const h = await s.integrations.meta.health();
          detail = `${h.name} (${h.phone})`;
        } else if (name === "gemini") {
          if (!s.integrations.ai) throw new Error("Not configured");
          const out = await s.integrations.ai.generate({
            system:
              "Reply with the JSON fields set: reply 'ok', language 'en', intent 'other', confidence 1, handoff false, handoffReason null.",
            turns: [{ role: "user", text: "ping" }],
          });
          detail = out.model;
        } else if (name === "sarvam") {
          if (!s.integrations.sarvam) throw new Error("Not configured");
          const h = await s.integrations.sarvam.health();
          detail = `agent ${s.integrations.sarvam.appId}, ${String(h.campaigns)} campaigns in the workspace`;
        } else if (name === "vobiz") {
          if (!s.integrations.vobiz) throw new Error("Not configured");
          const b = await s.integrations.vobiz.balance();
          detail = `${s.integrations.vobiz.callerId}, balance ${b.currency} ${b.available.toFixed(2)}`;
        } else if (name === "plivo") {
          if (!s.integrations.plivo) throw new Error("Not configured");
          const b = await s.integrations.plivo.balance();
          detail = `Account read succeeded; balance ${b.available.toFixed(2)} ${b.currency}`;
        } else {
          const key = `_leadbase-check/${Date.now()}.txt`;
          await s.integrations.store.put(key, Buffer.from("ok"), "text/plain");
          await s.integrations.store.get(key);
          await s.integrations.store.remove(key);
          detail = s.integrations.configured.r2
            ? s.integrations.store.bucket
            : "in-memory (no R2 keys)";
        }
        res.json({ ok: true, detail, ms: Date.now() - started });
      } catch (err) {
        res.json({
          ok: false,
          detail: err instanceof Error ? err.message.slice(0, 200) : "Failed",
          ms: Date.now() - started,
        });
      }
    }),
  );

  return r;
}
