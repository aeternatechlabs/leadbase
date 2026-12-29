import { can, leaderboardQuerySchema } from "@leadbase/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { handler } from "../../../http/handler.js";
import { AppError } from "../../../lib/errors.js";
import type { Services } from "../../../services.js";
import { requirePermission } from "../../auth/middleware.js";
import type { AuthContext } from "../../auth/types.js";
import { TransitionError } from "./transitions.js";
import { campaignInputSchema } from "./campaigns.js";
import { dailyQuerySchema, unifiedRangeSchema } from "./reporting.js";
import { outreachRangeSchema } from "./outreach.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
function anyReporting(req: Request) {
  const a = authOf(req);
  if (
    !can(a.permissions, "sourcing.work") &&
    !can(a.permissions, "sourcing.manage") &&
    !can(a.permissions, "reports.read")
  ) {
    throw new AppError("forbidden", "You do not have permission to do this.");
  }
}

const dayQuerySchema = z.object({
  day: z.iso.date().optional(),
  userId: z.string().max(64).optional(),
  member: z.string().max(64).optional(),
});
const transitionSchema = z.object({
  action: z.enum(["assign", "transfer", "remove", "recycle"]),
  toOwnerId: z.string().min(1).max(64).nullable().optional(),
  reason: z.string().max(300).optional(),
  requestKey: z.string().min(8).max(120).optional(),
  method: z.enum(["distribution", "get_more", "manual", "transfer"]).optional(),
  cancelOpenTasksReason: z.string().max(300).optional(),
  occurredAt: z.coerce.date().optional(),
  workDay: z.union([z.iso.date(), z.literal("next")]).optional(),
});
const adjustSchema = z.object({
  weekStart: z.iso.date(),
  category: z.enum([
    "prospects_called",
    "follow_ups_kept",
    "opportunities_qualified",
    "leads_converted",
  ]),
  userId: z.string().max(64),
  delta: z.number().int().min(-100).max(100),
  reason: z.string().min(3).max(300),
  evidence: z.string().max(1000).optional(),
});

/** Unified lead generation API (§4–§8). Read-mostly; the legacy endpoints stay compatible. */
export function unifiedRoutes({
  services: s,
  requireAuth,
}: {
  services: Services;
  requireAuth: RequestHandler;
}): Router {
  const r = Router();
  r.use("/unified", requireAuth);
  r.get(
    "/unified/outreach",
    handler(async (req, res) => {
      res.json(await s.unified.outreach(authOf(req), outreachRangeSchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/clock",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.sourcing.workShift());
    }),
  );

  r.get(
    "/unified/inventory",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.inventory(authOf(req), unifiedRangeSchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/overview",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.overview(authOf(req), unifiedRangeSchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/workload",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.workload(authOf(req), dayQuerySchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/day-plan",
    handler(async (req, res) => {
      const a = authOf(req);
      const q = dayQuerySchema.parse(req.query);
      anyReporting(req);
      if (a.user.isGuest && !can(a.permissions, "sourcing.work"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      const userId = q.userId ?? q.member ?? a.user.id;
      const day = q.day ?? istToday();
      res.json(await s.unified.dayPlan(userId, day, a));
    }),
  );

  r.get(
    "/unified/daily",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.daily(authOf(req), dailyQuerySchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/activity",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.activity(authOf(req), unifiedRangeSchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/reconciliation",
    handler(async (req, res) => {
      anyReporting(req);
      const q = dayQuerySchema.parse(req.query);
      if (!q.day) {
        throw new AppError("validation_failed", "Choose a date.");
      }
      res.json(await s.unified.reconciliation(authOf(req), { day: q.day, member: q.member }));
    }),
  );

  r.get(
    "/unified/leaderboard",
    handler(async (req, res) => {
      anyReporting(req);
      res.json(await s.unified.leaderboard(authOf(req), leaderboardQuerySchema.parse(req.query)));
    }),
  );

  r.get(
    "/unified/recognition/settings",
    requirePermission("recognition.view"),
    handler(async (_req, res) => {
      res.json(await s.unified.getRecognitionSettings());
    }),
  );

  r.put(
    "/unified/recognition/settings",
    requirePermission("sourcing.settings"),
    handler(async (req, res) => {
      const input = z.object({ teamRecognitionEnabled: z.boolean() }).parse(req.body);
      res.json(await s.unified.setRecognitionSettings(authOf(req), input));
    }),
  );

  r.get(
    "/unified/recognition/review",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const q = z
        .object({
          week: z.iso.date().optional(),
          category: z
            .enum([
              "prospects_called",
              "follow_ups_kept",
              "opportunities_qualified",
              "leads_converted",
            ])
            .optional(),
        })
        .parse(req.query);
      res.json(await s.unified.recognitionReview(authOf(req), q));
    }),
  );

  r.post(
    "/unified/recognition/adjust",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res
        .status(201)
        .json(await s.unified.adjustRecognition(authOf(req), adjustSchema.parse(req.body)));
    }),
  );

  // ---------- Campaign plans and automatic supply (§6) ----------
  r.get(
    "/unified/campaigns",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res.json(await s.unifiedCampaigns.list(authOf(req)));
    }),
  );

  r.post(
    "/unified/campaigns/preview",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res.json(await s.unifiedCampaigns.preview(authOf(req), req.body));
    }),
  );

  r.post(
    "/unified/campaigns",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const plan = await s.unifiedCampaigns.save(authOf(req), campaignInputSchema.parse(req.body), {
        actorId: req.auth?.user.id ?? null,
        ip: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
      });
      res.status(201).json(plan);
    }),
  );

  r.post(
    "/unified/campaigns/cutover",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = z
        .object({ lineId: z.string().min(1).max(64), acknowledge: z.boolean().default(false) })
        .parse(req.body);
      res.json(
        await s.unifiedCampaigns.cutover(authOf(req), input.lineId, input.acknowledge, {
          actorId: req.auth?.user.id ?? null,
          ip: req.ip ?? null,
          userAgent: req.get("user-agent") ?? null,
        }),
      );
    }),
  );

  r.post(
    "/unified/campaigns/tick",
    requirePermission("sourcing.settings"),
    handler(async (req, res) => {
      res.json(await s.unifiedCampaigns.tick(new Date()));
    }),
  );

  r.post(
    "/unified/campaigns/leases/:id/reconcile",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = z
        .object({
          state: z.enum(["settled", "partial", "rejected", "dispatched"]),
          providerRunId: z.string().max(120).optional(),
          deliveredBusinessRows: z.number().int().min(0).optional(),
          diagnosticRows: z.number().int().min(0).optional(),
          newUsableFirms: z.number().int().min(0).optional(),
          duplicateBusinessRows: z.number().int().min(0).optional(),
          reason: z.string().max(300).optional(),
        })
        .parse(req.body);
      res.json(await s.unifiedCampaigns.reconcile(String(req.params.id), input, authOf(req)));
    }),
  );

  r.post(
    "/unified/campaigns/segments/:id/reset-hold",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = z.object({ reason: z.string().min(3).max(300) }).parse(req.body);
      res.json(
        await s.unifiedCampaigns.resetHold(authOf(req), String(req.params.id), input.reason),
      );
    }),
  );

  for (const [action, status] of [
    ["pause", 200],
    ["resume", 200],
    ["stop", 200],
    ["archive", 200],
  ] as const) {
    r.post(
      `/unified/campaigns/:id/${action}`,
      requirePermission("sourcing.manage"),
      handler(async (req, res) => {
        const a = authOf(req);
        const meta = {
          actorId: a.user.id,
          ip: req.ip ?? null,
          userAgent: req.get("user-agent") ?? null,
        };
        const id = String(req.params.id);
        const result =
          action === "pause"
            ? await s.unifiedCampaigns.pause(a, id, meta)
            : action === "resume"
              ? await s.unifiedCampaigns.resume(a, id, meta)
              : action === "stop"
                ? await s.unifiedCampaigns.stop(a, id, meta)
                : await s.unifiedCampaigns.archive(a, id, meta);
        res.status(status).json(result);
      }),
    );
  }

  r.post(
    "/unified/campaigns/:id/activate",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = z.object({ revision: z.number().int().min(1) }).parse(req.body);
      const a = authOf(req);
      res.json(
        await s.unifiedCampaigns.activate(a, String(req.params.id), input.revision, {
          actorId: a.user.id,
          ip: req.ip ?? null,
          userAgent: req.get("user-agent") ?? null,
        }),
      );
    }),
  );

  r.post(
    "/unified/campaigns/:id/dispatch",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = z
        .object({ now: z.coerce.date().optional(), force: z.boolean().optional() })
        .parse(req.body ?? {});
      const auth = authOf(req);
      if ((input.now || input.force) && !can(auth.permissions, "sourcing.settings"))
        throw new AppError(
          "forbidden",
          "Sourcing settings permission is required to override the schedule.",
        );
      res.json(await s.unifiedCampaigns.dispatchBatch(String(req.params.id), { ...input, auth }));
    }),
  );

  r.post(
    "/unified/prospects/:id/transition",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const input = transitionSchema.parse(req.body);
      const a = authOf(req);
      try {
        const prospectId = String(req.params.id);
        const target = ["assign", "transfer"].includes(input.action) ? input.toOwnerId : null;
        const workDay = await s.sourcing.checkManagerTransition(
          a,
          prospectId,
          target,
          input.workDay,
        );
        res.json(
          await s.unified.transitions.transition({
            ...input,
            workDay,
            prospectId,
            actorId: a.user.id,
          }),
        );
      } catch (error) {
        if (error instanceof TransitionError)
          throw new AppError(error.code === "not_found" ? "not_found" : "conflict", error.message);
        throw error;
      }
    }),
  );

  return r;
}

function istToday() {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}
