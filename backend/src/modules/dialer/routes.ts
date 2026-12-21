import type { PrismaClient } from "@leadbase/db";
import { recordingRuleSchema } from "@leadbase/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import type { Services } from "../../services.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import { callQuerySchema } from "../recordings/service.js";
import { dialerSchema, recordingSchema } from "../settings/schema.js";
import { callOutcomeSchema } from "../sourcing/outcomes.js";
import { idParamSchema } from "../users/schema.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
const id = (req: Request) => idParamSchema.parse(req.params).id;
const cuid = z.string().min(1).max(64);

const callTypeSchema = z.object({
  name: z.string().trim().min(1, "Name the call type.").max(60),
  recordingRule: recordingRuleSchema,
  defaultOn: z.boolean().default(false),
});

/**
 * The team dialer, Calls and recordings, and call settings (MASTER-PLAN §10, §11.4, §12, §13).
 * Placing calls needs dialer.use; lists need calls.read; playback recordings.listen (scoped),
 * download recordings.download, delete recordings.delete, and rules recording_policy.manage.
 */
export function dialerRoutes({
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
      "/dialer",
      "/call-log",
      "/recordings",
      "/call-types",
      "/settings/recording",
      "/settings/dialer",
    ],
    requireAuth,
  );

  // ---------- Dialer ----------
  r.get(
    "/dialer/queue",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json({ leads: await s.dialer.queue(authOf(req)) });
    }),
  );
  r.get(
    "/dialer/prospect-queue",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const auth = authOf(req);
      const [prospects, mode] = await Promise.all([
        s.dialer.prospectQueue(auth),
        s.dialer.callMode(auth),
      ]);
      res.json({ prospects, mode });
    }),
  );
  r.get(
    "/dialer/check",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const q = z.object({ contactId: cuid, phoneId: cuid.optional() }).parse(req.query);
      res.json(await s.dialer.check(authOf(req), q));
    }),
  );
  r.get(
    "/dialer/current",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json({ call: await s.dialer.current(authOf(req)) });
    }),
  );
  r.post(
    "/dialer/calls",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const input = z
        .object({
          contactId: cuid,
          phoneId: cuid.optional(),
          leadId: cuid.optional(),
          callTypeId: cuid,
        })
        .parse(req.body);
      res.status(201).json({ call: await s.dialer.place(authOf(req), input, requestMeta(req)) });
    }),
  );
  r.get(
    "/dialer/calls/:id",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json({ call: await s.dialer.get(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/dialer/calls/:id/recording",
    requirePermission("recordings.control"),
    handler(async (req, res) => {
      const { on } = z.object({ on: z.boolean() }).parse(req.body);
      res.json({ call: await s.dialer.setRecording(authOf(req), id(req), on, requestMeta(req)) });
    }),
  );
  r.post(
    "/dialer/calls/:id/hangup",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json({ call: await s.dialer.hangup(authOf(req), id(req), requestMeta(req)) });
    }),
  );
  r.patch(
    "/dialer/calls/:id/notes",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const { notes } = z.object({ notes: z.string().max(4000) }).parse(req.body);
      res.json({ call: await s.dialer.saveNotes(authOf(req), id(req), notes) });
    }),
  );
  r.post(
    "/dialer/calls/:id/outcome",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const input = callOutcomeSchema.parse(req.body);
      res.json({ call: await s.dialer.setOutcome(authOf(req), id(req), input, requestMeta(req)) });
    }),
  );

  // ---------- Calls and recordings (§12) ----------
  r.get(
    "/call-log",
    handler(async (req, res) => {
      res.json(await s.recordings.list(authOf(req), callQuerySchema.parse(req.query)));
    }),
  );
  r.get(
    "/call-log/export",
    handler(async (req, res) => {
      const csv = await s.recordings.exportCsv(
        authOf(req),
        callQuerySchema.parse(req.query),
        requestMeta(req),
      );
      res
        .set("content-type", "text/csv; charset=utf-8")
        .set(
          "content-disposition",
          `attachment; filename="leadbase-calls-${new Date().toISOString().slice(0, 10)}.csv"`,
        )
        .set("cache-control", "no-store")
        .send(`\uFEFF${csv}`);
    }),
  );
  r.get(
    "/call-log/:id",
    handler(async (req, res) => {
      res.json({ call: await s.recordings.get(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/call-log/:id/review",
    handler(async (req, res) => {
      await s.recordings.markReviewed(authOf(req), id(req), requestMeta(req));
      res.json({ ok: true });
    }),
  );
  /** A 5-minute presigned link, after the permission check; audited (§3.4, §20 Phase 5). */
  r.post(
    "/recordings/:id/link",
    handler(async (req, res) => {
      const { kind } = z.object({ kind: z.enum(["play", "download"]) }).parse(req.body);
      res.json(await s.recordings.link(authOf(req), id(req), kind, requestMeta(req)));
    }),
  );
  /** Streams a segment where there is no presigned URL (no R2 keys); the link call audited it. */
  r.get(
    "/recordings/:id/stream",
    handler(async (req, res) => {
      const kind = req.query.kind === "download" ? "download" : "play";
      const auth = authOf(req);
      if (kind === "download" && !auth.permissions["recordings.download"])
        throw new AppError("forbidden", "You do not have permission to download recordings.");
      const { bytes, mime, callId } = await s.recordings.bytes(auth, id(req));
      res
        .set("content-type", mime)
        .set("cache-control", "private, no-store")
        .set("x-content-type-options", "nosniff")
        .set(
          "content-disposition",
          `${kind === "download" ? "attachment" : "inline"}; filename="call-${callId}.${mime === "audio/wav" ? "wav" : "mp3"}"`,
        )
        .send(bytes);
    }),
  );
  r.post(
    "/recordings/:id/keep",
    handler(async (req, res) => {
      const { keep } = z.object({ keep: z.boolean() }).parse(req.body);
      await s.recordings.setKeep(authOf(req), id(req), keep, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.delete(
    "/recordings/:id",
    requirePermission("recordings.delete"),
    handler(async (req, res) => {
      await s.recordings.remove(authOf(req), id(req), requestMeta(req));
      res.status(204).end();
    }),
  );

  // ---------- Call types and settings (§13) ----------
  r.get(
    "/call-types",
    handler(async (_req, res) => {
      res.json({
        callTypes: await prisma.callType.findMany({
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        }),
      });
    }),
  );
  r.post(
    "/call-types",
    requirePermission("recording_policy.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = callTypeSchema.parse(req.body);
      if (await prisma.callType.findUnique({ where: { name: input.name } }))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["A call type with this name exists."],
        });
      const max = await prisma.callType.aggregate({ _max: { sortOrder: true } });
      const row = await prisma.callType.create({
        data: { ...input, sortOrder: (max._max.sortOrder ?? 0) + 1 },
      });
      await writeAudit(prisma, {
        ...requestMeta(req),
        action: "call_type.created",
        entity: "call_type",
        entityId: row.id,
        after: input,
      });
      res.status(201).json({ callType: row });
    }),
  );
  r.patch(
    "/call-types/:id",
    requirePermission("recording_policy.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = callTypeSchema.parse(req.body);
      const before = await prisma.callType.findUnique({ where: { id: id(req) } });
      if (!before) throw notFound("Call type");
      const clash = await prisma.callType.findUnique({ where: { name: input.name } });
      if (clash && clash.id !== before.id)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["A call type with this name exists."],
        });
      const row = await prisma.callType.update({ where: { id: before.id }, data: input });
      await writeAudit(prisma, {
        ...requestMeta(req),
        action: "call_type.updated",
        entity: "call_type",
        entityId: row.id,
        before: {
          name: before.name,
          recordingRule: before.recordingRule,
          defaultOn: before.defaultOn,
        },
        after: input,
      });
      res.json({ callType: row });
    }),
  );
  r.delete(
    "/call-types/:id",
    requirePermission("recording_policy.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const row = await prisma.callType.findUnique({ where: { id: id(req) } });
      if (!row) throw notFound("Call type");
      if (row.key === "inbound")
        throw new AppError(
          "conflict",
          "The Inbound call type sets the rule for inbound calls; rename it instead.",
        );
      await prisma.callType.delete({ where: { id: row.id } });
      await writeAudit(prisma, {
        ...requestMeta(req),
        action: "call_type.deleted",
        entity: "call_type",
        entityId: row.id,
        before: { name: row.name, recordingRule: row.recordingRule },
      });
      res.status(204).end();
    }),
  );

  r.get(
    "/settings/recording",
    handler(async (_req, res) => {
      res.json({ recording: await s.settings.recording() });
    }),
  );
  r.put(
    "/settings/recording",
    requirePermission("recording_policy.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const recording = await s.settings.setRecording(
        recordingSchema.parse(req.body),
        requestMeta(req),
      );
      // New wording means new clips; build them now so the first recorded call has them.
      const clips = await s.notice.prepareAll();
      res.json({ recording, clips });
    }),
  );
  r.get(
    "/settings/dialer",
    requirePermission("integrations.manage"),
    handler(async (_req, res) => {
      const dialer = await s.settings.dialer();
      const sourcing = await s.settings.sourcing();
      const provider = dialer.provider ?? s.integrations.humanCallProvider ?? "vobiz";
      const effectivePlivoMode = dialer.plivoMode ?? s.integrations.plivoMode ?? "test";
      const plivoCallerId = s.integrations.plivo?.callerId ?? null;
      const plivoBinding = plivoCallerId
        ? await prisma.setting.findUnique({
            where: { key: `telephony.plivo.inbound:${plivoCallerId}` },
            select: { key: true },
          })
        : null;
      res.json({
        dialer: {
          ...dialer,
          provider,
          vobizCallerId: dialer.vobizCallerId ?? s.integrations.vobiz?.callerId ?? null,
          plivoCallerId: dialer.plivoCallerId ?? plivoCallerId,
          plivoMode: dialer.plivoMode ?? s.integrations.plivoMode ?? "test",
        },
        vobiz: s.dialer.providerReady("vobiz"),
        callerId: dialer.vobizCallerId ?? s.integrations.vobiz?.callerId ?? null,
        has140: Boolean(sourcing.callerId140),
        provider,
        inboundConfigured: provider === "plivo" ? Boolean(plivoBinding) : false,
        plivo: {
          configured: s.integrations.configured.plivo ?? false,
          mode: effectivePlivoMode,
          callerId: dialer.plivoCallerId ?? s.integrations.plivo?.callerId ?? null,
          has140: Boolean(sourcing.plivoCallerId140),
          missingKeys: s.integrations.plivoMissingKeys ?? [],
          automaticCallingReady: s.dialer.providerReady("plivo"),
        },
      });
    }),
  );
  r.put(
    "/settings/dialer",
    requirePermission("integrations.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = dialerSchema.parse(req.body);
      const currentProvider = await s.dialer.selectedProvider();
      const provider = input.provider ?? currentProvider;
      if (input.vobizCallerId)
        await s.dialer.assertOwnsNumber(input.vobizCallerId, "vobiz", "vobizCallerId");
      if (input.plivoCallerId)
        await s.dialer.assertOwnsNumber(input.plivoCallerId, "plivo", "plivoCallerId");
      const current = await s.settings.dialer();
      const chosenCallerId =
        provider === "plivo"
          ? (input.plivoCallerId ?? current.plivoCallerId ?? s.integrations.plivo?.callerId)
          : (input.vobizCallerId ?? current.vobizCallerId ?? s.integrations.vobiz?.callerId);
      if (!s.dialer.providerReady(provider) || !chosenCallerId)
        throw new AppError(
          "service_unavailable",
          `${provider === "plivo" ? "Plivo" : "Vobiz"} is missing its caller ID, credentials, or webhook URL.`,
        );
      if (
        provider !== currentProvider ||
        (provider === "plivo" && input.plivoCallerId) ||
        (provider === "vobiz" && input.vobizCallerId)
      ) {
        await s.dialer.assertOwnsNumber(
          chosenCallerId,
          provider,
          provider === "plivo" ? "plivoCallerId" : "vobizCallerId",
        );
      }
      res.json({
        dialer: await s.settings.setDialer({ ...input, provider }, requestMeta(req)),
      });
    }),
  );
  /** Points the Vobiz number's inbound calls at Leadbase (§11.4 step 8). */
  r.post(
    "/settings/dialer/inbound",
    requirePermission("integrations.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      res.json(await s.dialer.configureInbound(requestMeta(req)));
    }),
  );

  return r;
}
