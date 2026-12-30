import type { PrismaClient } from "@leadbase/db";
import { callPurposes, recordingRuleSchema } from "@leadbase/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import type { Services } from "../../services.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import { callQuerySchema } from "../recordings/service.js";
import { dialerSchema, numbersSchema, recordingSchema } from "../settings/schema.js";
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
  purpose: z.enum(callPurposes).default("service"),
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
      const q = z
        .object({
          contactId: cuid,
          phoneId: cuid.optional(),
          leadId: cuid.optional(),
          callTypeId: cuid.optional(),
        })
        .parse(req.query);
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
          recordingPreference: z.enum(["default", "record", "skip"]).default("default"),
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
    handler(async (req, res) => {
      const a = authOf(req);
      if (a.user.isGuest && !a.permissions["dialer.use"])
        throw new AppError("forbidden", "You do not have permission to do this.");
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
          purpose: before.purpose,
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
    handler(async (req, res) => {
      const a = authOf(req);
      if (a.user.isGuest && !a.permissions["dialer.use"])
        throw new AppError("forbidden", "You do not have permission to do this.");
      const recording = await s.settings.recording();
      res.json({
        recording: a.user.isGuest ? { recordAll: recording.recordAll } : recording,
      });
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
  /** Settings → Calls → Numbers (OUTREACH-BLUEPRINT §2.1): ordinary numbers read-only from env. */
  r.get(
    "/settings/numbers",
    requirePermission("integrations.manage"),
    handler(async (_req, res) => {
      const dialer = await s.settings.dialer();
      res.json({
        numbers: await s.settings.numbers(),
        ordinary: {
          vobiz: dialer.vobizCallerId ?? s.integrations.vobiz?.callerId ?? null,
          plivo: dialer.plivoCallerId ?? s.integrations.plivo?.callerId ?? null,
          sarvam: s.integrations.sarvam?.agentNumber ?? null,
          sarvamConnectionId: s.integrations.sarvam?.connectionId ?? null,
        },
      });
    }),
  );
  r.put(
    "/settings/numbers",
    requirePermission("integrations.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = numbersSchema.parse(req.body);
      const before = await s.settings.numbers();
      // A new 140 number must be on the provider's account, as the Vobiz check does today.
      if (input.vobiz140 && input.vobiz140 !== before.vobiz140)
        await s.dialer.assertOwns140(input.vobiz140, "vobiz");
      if (input.plivo140 && input.plivo140 !== before.plivo140)
        await s.dialer.assertOwns140(input.plivo140, "plivo");
      if (Boolean(input.sarvam140) !== Boolean(input.sarvam140ConnectionId))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          sarvam140ConnectionId: ["Enter both the Sarvam 140 number and its connection ID."],
        });
      const numbers = await s.settings.setNumbers(input, requestMeta(req));
      // Without a 140 number or the ordinary-number switch, prospect calls cannot run (§2.2).
      const compliance = await s.settings.compliance();
      const provider = await s.dialer.selectedProvider();
      const number140 = provider === "plivo" ? numbers.plivo140 : numbers.vobiz140;
      if (compliance.prospectCalls && !number140 && !compliance.ordinaryUntil140)
        await s.settings.setCompliance(
          { ...compliance, prospectCalls: false, sarvamOrdinaryUntil140: undefined },
          requestMeta(req),
        );
      res.json({ numbers });
    }),
  );
  r.get(
    "/settings/dialer",
    requirePermission("integrations.manage"),
    handler(async (_req, res) => {
      const dialer = await s.settings.dialer();
      const numbers = await s.settings.numbers();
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
        has140: Boolean(numbers.vobiz140),
        provider,
        inboundConfigured: provider === "plivo" ? Boolean(plivoBinding) : false,
        plivo: {
          configured: s.integrations.configured.plivo ?? false,
          mode: effectivePlivoMode,
          callerId: dialer.plivoCallerId ?? s.integrations.plivo?.callerId ?? null,
          has140: Boolean(numbers.plivo140),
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
      const current = await s.settings.dialer();
      const next = {
        ...current,
        ...input,
        provider,
        // Older clients did not send the new field. Preserve an administrator's saved value.
        emailFollowUpAfterUnanswered: Object.hasOwn(
          req.body as object,
          "emailFollowUpAfterUnanswered",
        )
          ? input.emailFollowUpAfterUnanswered
          : current.emailFollowUpAfterUnanswered,
      };
      const vobizDefault = s.integrations.vobiz?.callerId ?? null;
      const plivoDefault = s.integrations.plivo?.callerId ?? null;
      const plivoModeDefault = s.integrations.plivoMode ?? "test";
      // GET includes effective server defaults. Saving another field must not treat them as
      // newly selected numbers or require the provider's number-ownership endpoint.
      const changedVobiz =
        (next.vobizCallerId ?? vobizDefault) !== (current.vobizCallerId ?? vobizDefault);
      const changedPlivo =
        (next.plivoCallerId ?? plivoDefault) !== (current.plivoCallerId ?? plivoDefault);
      const changedProvider = provider !== currentProvider;
      const changedMode =
        (next.plivoMode ?? plivoModeDefault) !== (current.plivoMode ?? plivoModeDefault);
      if (changedVobiz && input.vobizCallerId)
        await s.dialer.assertOwnsNumber(input.vobizCallerId, "vobiz", "vobizCallerId");
      if (changedPlivo && input.plivoCallerId)
        await s.dialer.assertOwnsNumber(input.plivoCallerId, "plivo", "plivoCallerId");
      const chosenCallerId =
        provider === "plivo"
          ? (next.plivoCallerId ?? plivoDefault)
          : (next.vobizCallerId ?? vobizDefault);
      if (
        (changedProvider || changedMode || (provider === "vobiz" ? changedVobiz : changedPlivo)) &&
        (!s.dialer.providerReady(provider) || !chosenCallerId)
      )
        throw new AppError(
          "service_unavailable",
          `${provider === "plivo" ? "Plivo" : "Vobiz"} is missing its caller ID, credentials, or webhook URL.`,
        );
      if (
        changedProvider ||
        (provider === "plivo" && changedPlivo && input.plivoCallerId) ||
        (provider === "vobiz" && changedVobiz && input.vobizCallerId)
      ) {
        if (!chosenCallerId)
          throw new AppError(
            "service_unavailable",
            "The selected provider is missing its caller ID.",
          );
        await s.dialer.assertOwnsNumber(
          chosenCallerId,
          provider,
          provider === "plivo" ? "plivoCallerId" : "vobizCallerId",
        );
      }
      res.json({
        dialer: await s.settings.setDialer(next, requestMeta(req)),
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
