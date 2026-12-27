import type { PrismaClient } from "@leadbase/db";
import { aiProgrammeSchema } from "@leadbase/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import { jobNames } from "../../lib/queue.js";
import type { Services } from "../../services.js";
import { contactOwnerWhere, requireScope } from "../access/scope.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import { aiCallsSchema } from "../settings/schema.js";
import { idParamSchema } from "../users/schema.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
const id = (req: Request) => idParamSchema.parse(req.params).id;

const prepareSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("upload"),
    name: z.string().trim().min(1).max(100),
    fileName: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/\.(csv|xlsx)$/i, "Upload a .csv or .xlsx file."),
    /** CSV text, or base64 of an XLSX file. The body limit caps its size. */
    content: z.string().min(1, "The file is empty.").max(2_000_000, "The file is too large."),
  }),
  z.object({
    source: z.literal("view"),
    name: z.string().trim().min(1).max(100),
    leadIds: z.array(z.string().min(1).max(64)).min(1).max(1000),
  }),
]);

/** The AI calls module (MASTER-PLAN §10, §11.3): call lists, campaigns, results and recordings. */
export function aiCallRoutes({
  prisma,
  services: s,
  requireAuth,
}: {
  prisma: PrismaClient;
  services: Services;
  requireAuth: RequestHandler;
}): Router {
  const r = Router();
  r.use(["/ai-calls", "/calls", "/settings/ai-calls"], requireAuth);

  r.get(
    "/settings/ai-calls/programmes",
    requirePermission("ai_calls.manage"),
    handler(async (_req, res) => {
      res.json(await s.aiCalls.programmes());
    }),
  );
  r.post(
    "/settings/ai-calls/programmes",
    requirePermission("ai_calls.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const programme = await s.aiCalls.saveProgramme(
        null,
        aiProgrammeSchema.parse(req.body),
        requestMeta(req),
      );
      res.status(201).json({ programme });
    }),
  );
  r.put(
    "/settings/ai-calls/programmes/:id",
    requirePermission("ai_calls.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      res.json({
        programme: await s.aiCalls.saveProgramme(
          id(req),
          aiProgrammeSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );

  r.get(
    "/ai-calls/campaigns",
    requirePermission("ai_calls.manage"),
    handler(async (_req, res) => {
      res.json({
        campaigns: await s.aiCalls.list(),
        budget: (await s.budget.today()).sarvam,
        sarvam: s.integrations.configured.sarvam,
      });
    }),
  );

  r.post(
    "/ai-calls/campaigns",
    requirePermission("ai_calls.manage"),
    handler(async (req, res) => {
      const auth = authOf(req);
      const input = prepareSchema.parse(req.body);
      if (input.source === "view") {
        // Only leads the manager can see may be added from a view.
        const scope = requireScope(auth, "leads.read");
        const visible = await prisma.lead.count({
          where: { id: { in: input.leadIds }, contact: contactOwnerWhere(auth, scope) },
        });
        if (visible !== new Set(input.leadIds).size) throw notFound("Lead");
      }
      res.status(201).json({ campaign: await s.aiCalls.prepare(input, requestMeta(req)) });
    }),
  );

  r.get(
    "/ai-calls/campaigns/:id",
    requirePermission("ai_calls.manage"),
    handler(async (req, res) => {
      res.json({ campaign: await s.aiCalls.get(id(req)) });
    }),
  );

  r.post(
    "/ai-calls/campaigns/:id/launch",
    requirePermission("ai_calls.manage"),
    handler(async (req, res) => {
      const campaign = await s.aiCalls.requestLaunch(id(req), requestMeta(req));
      await s.queue.send(jobNames.aiCallSweep, {});
      res.status(202).json({ campaign });
    }),
  );

  r.post(
    "/ai-calls/campaigns/:id/cancel",
    requirePermission("ai_calls.manage"),
    handler(async (req, res) => {
      res.json({ campaign: await s.aiCalls.cancel(id(req), requestMeta(req)) });
    }),
  );

  /** AI calls on a lead's or contact's timeline, within the caller's calls.read scope (§8.2). */
  r.get(
    "/calls",
    handler(async (req, res) => {
      const auth = authOf(req);
      const scope = requireScope(auth, "calls.read");
      const q = z
        .object({
          leadId: z.string().min(1).max(64).optional(),
          contactId: z.string().min(1).max(64).optional(),
        })
        .parse(req.query);
      const [rules, calls] = await Promise.all([
        s.settings.aiCalls(),
        prisma.call.findMany({
          where: {
            // Team calls are in Calls and recordings; this list is the lead's AI calls (§11.3).
            channel: "ai",
            ...(q.leadId ? { leadId: q.leadId } : {}),
            ...(q.contactId ? { contactId: q.contactId } : {}),
            contact: contactOwnerWhere(auth, scope),
          },
          orderBy: { createdAt: "desc" },
          take: 100,
          include: {
            transcript: { select: { turns: true } },
            // A recording deleted by retention or an admin is no longer playable (§3.4).
            recordings: {
              where: { status: "stored" },
              select: { id: true, durationSec: true },
              take: 1,
            },
            campaign: { select: { id: true, name: true } },
          },
        }),
      ]);
      res.json({
        calls: calls.map((c) => ({
          id: c.id,
          channel: c.channel,
          direction: c.direction,
          status: c.status,
          outcome: c.outcome,
          summary: c.summary,
          serviceInterest: c.serviceInterest,
          timeline: c.timeline,
          preferredTime: c.preferredTime,
          language: c.language,
          durationSec: c.durationSec,
          startedAt: c.startedAt,
          createdAt: c.createdAt,
          campaign: c.campaign,
          mediaStatus: c.mediaStatus,
          transcript: c.transcript?.turns ?? null,
          // Hidden while "Store AI call recordings" is off (§11.3 step 8).
          hasRecording: rules.storeRecordings && c.recordings.length > 0,
        })),
      });
    }),
  );

  r.post(
    "/calls/:id/media/retry",
    handler(async (req, res) => {
      const auth = authOf(req);
      const scope = requireScope(auth, "recordings.listen");
      const call = await prisma.call.findFirst({
        where: { id: id(req), channel: "ai", contact: contactOwnerWhere(auth, scope) },
        select: { id: true },
      });
      if (!call) throw notFound("Call");
      await s.aiCalls.retryMedia(call.id);
      res.status(202).json({ accepted: true });
    }),
  );

  /** Playback after the permission check; every playback is audited (§3.4). */
  r.get(
    "/calls/:id/recording",
    handler(async (req, res) => {
      const auth = authOf(req);
      const scope = requireScope(auth, "recordings.listen");
      const call = await prisma.call.findFirst({
        where: { id: id(req), contact: contactOwnerWhere(auth, scope) },
      });
      if (!call) throw notFound("Recording");
      const { file, bytes } = await s.aiCalls.recording(call.id);
      await writeAudit(prisma, {
        ...requestMeta(req),
        action: "recording.played",
        entity: "call",
        entityId: call.id,
      });
      res
        .set("content-type", file.mime)
        .set("cache-control", "private, no-store")
        .set("content-disposition", `inline; filename="call-${call.id}.wav"`)
        .set("x-content-type-options", "nosniff")
        .send(bytes);
    }),
  );

  r.get(
    "/settings/ai-calls",
    requirePermission("ai_calls.manage"),
    handler(async (_req, res) => {
      res.json({ aiCalls: await s.settings.aiCalls() });
    }),
  );
  r.put(
    "/settings/ai-calls",
    requirePermission("recording_policy.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      res.json({
        aiCalls: await s.settings.setAiCalls(aiCallsSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );

  return r;
}
