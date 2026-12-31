import { toCsv } from "../../lib/csv.js";
import {
  can,
  catalogueInputSchema,
  changeRequestSchema,
  profileInputSchema,
} from "@leadbase/shared";
import { z } from "zod";
import { Router, type Request, type RequestHandler } from "express";
import { requestMeta } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import { scopeTeamIds } from "../access/scope.js";
import type { Services } from "../../services.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import { sourcingSchema } from "../settings/schema.js";
import { idParamSchema } from "../users/schema.js";
import { performanceQuerySchema } from "./performance.js";
import { callOutcomeSchema } from "./outcomes.js";
import {
  agentInputSchema,
  assignInputSchema,
  changeLineInputSchema,
  companyReleaseSchema,
  companyRunQuerySchema,
  companySearchStartSchema,
  enrichmentInputSchema,
  enrichmentStartSchema,
  evidenceCorrectionSchema,
  lineInputSchema,
  prospectQuerySchema,
  rebalanceInputSchema,
  referInputSchema,
  reviewInputSchema,
  searchInputSchema,
} from "./service.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
const id = (req: Request) => idParamSchema.parse(req.params).id;

/** Settings that only an admin may turn on (§3.1): the enrichment switch stays off until Phase 9. */
function anyWork(req: Request) {
  const a = authOf(req);
  if (!can(a.permissions, "sourcing.work") && !can(a.permissions, "sourcing.manage"))
    throw new AppError("forbidden", "You do not have permission to do this.");
}

/**
 * Lead sourcing (MASTER-PLAN §11.5, §13). Saved searches and assignment need sourcing.manage;
 * working prospects sourcing.work; Settings → Lead sourcing sourcing.settings (audited).
 */
export function sourcingRoutes({
  services: s,
  requireAuth,
}: {
  services: Services;
  requireAuth: RequestHandler;
}): Router {
  const r = Router();
  r.use(["/sourcing", "/business-lines", "/team-performance", "/settings/sourcing"], requireAuth);

  // ---------- Business lines (§10) ----------
  r.get(
    "/business-lines",
    handler(async (req, res) => {
      const user = authOf(req).user;
      const lines = await s.sourcing.lines();
      res.json({
        lines: user.isGuest
          ? lines.filter((line) => user.businessLineIds?.includes(line.id))
          : lines,
      });
    }),
  );
  r.post(
    "/business-lines",
    requirePermission("sourcing.settings"),
    handler(async (req, res) => {
      const line = await s.sourcing.createLine(lineInputSchema.parse(req.body), requestMeta(req));
      res.status(201).json({ line });
    }),
  );
  r.put(
    "/business-lines/:id",
    requirePermission("sourcing.settings"),
    handler(async (req, res) => {
      res.json({
        line: await s.sourcing.updateLine(
          id(req),
          lineInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );

  // ---------- Settings → Lead sourcing ----------
  r.get(
    "/settings/sourcing",
    handler(async (req, res) => {
      const a = authOf(req);
      if (a.user.isGuest && !can(a.permissions, "sourcing.manage"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      anyWork(req);
      const sourcing = await s.settings.sourcing();
      const capabilities = await s.sourcing.capabilities(a);
      res.json({
        sourcing: a.user.isGuest
          ? {
              defaultMaxPlaces: sourcing.defaultMaxPlaces,
              defaultLineId: a.user.businessLineIds?.[0] ?? "",
            }
          : sourcing,
        apify: Boolean(s.integrations.apify),
        automaticCalling: await s.sourcing.automaticAvailable(),
        capabilities: a.user.isGuest
          ? {
              sources: capabilities.sources,
              networkCheck: capabilities.networkCheck,
              addToProspects: capabilities.addToProspects,
            }
          : capabilities,
      });
    }),
  );
  r.put(
    "/settings/sourcing",
    requirePermission("sourcing.settings"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = sourcingSchema.parse(req.body);
      // Company-size enrichment is an admin switch, off until the Phase 9 lawyer review.
      if (input.companySizeEnrichment && authOf(req).user.roleName !== "Admin")
        throw new AppError("forbidden", "Only an admin can turn on company-size enrichment.");
      if (!(await s.sourcing.lines()).some((l) => l.id === input.defaultLineId))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          defaultLineId: ["Business line not found."],
        });
      res.json({ sourcing: await s.settings.setSourcing(input, requestMeta(req)) });
    }),
  );
  r.get(
    "/sourcing/agents",
    handler(async (req, res) => {
      const a = authOf(req);
      if (!can(a.permissions, "sourcing.settings") && !can(a.permissions, "sourcing.manage"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      res.json({ agents: await s.sourcing.agents(a) });
    }),
  );
  r.patch(
    "/sourcing/agents/:id",
    handler(async (req, res) => {
      await s.sourcing.updateAgent(
        authOf(req),
        id(req),
        agentInputSchema.parse(req.body),
        requestMeta(req),
      );
      res.json({ ok: true });
    }),
  );

  // ---------- Employee profiles and catalogues (OUTREACH-BLUEPRINT §3.3, §3.4) ----------
  r.put(
    "/sourcing/employees/:id/profile",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res.json({
        profile: await s.sourcing.updateProfile(
          authOf(req),
          id(req),
          profileInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.get(
    "/sourcing/my-profile",
    handler(async (req, res) => {
      res.json({ profile: await s.sourcing.myProfile(authOf(req)) });
    }),
  );
  r.post(
    "/sourcing/my-profile/change-request",
    handler(async (req, res) => {
      const { message } = changeRequestSchema.parse(req.body);
      res.status(201).json(await s.sourcing.requestChange(authOf(req), message, requestMeta(req)));
    }),
  );
  r.put(
    "/business-lines/:id/catalogue",
    requirePermission("sourcing.settings"),
    handler(async (req, res) => {
      res.json({
        line: await s.sourcing.updateCatalogue(
          id(req),
          catalogueInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );

  // ---------- Daily plan (OUTREACH-BLUEPRINT §9.3) ----------
  r.get(
    "/sourcing/daily-plan",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      const day = z.object({ day: z.iso.date().optional() }).parse(req.query).day;
      res.json(await s.sourcing.dailyPlan(authOf(req), day));
    }),
  );
  r.post(
    "/sourcing/daily-plan/runs/:id/retry",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res
        .status(201)
        .json(await s.sourcing.retryPlanRun(id(req), authOf(req).user.id, new Date(), authOf(req)));
    }),
  );

  // ---------- Saved searches and runs ----------
  const manage = requirePermission("sourcing.manage");
  r.get(
    "/sourcing/b2b/providers/:provider/industries",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.providerIndustries(String(req.params.provider)));
    }),
  );
  r.post(
    "/sourcing/prospects/:id/evidence",
    handler(async (req, res) => {
      anyWork(req);
      await s.sourcing.reportEvidence(authOf(req), id(req), req.body, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.post(
    "/sourcing/runs/:id/reconcile",
    requirePermission("sourcing.settings"),
    requireFreshSession,
    handler(async (req, res) => {
      await s.sourcing.reconcile(id(req), req.body, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.get(
    "/sourcing/b2b/comparison",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.compare(authOf(req)));
    }),
  );
  r.get(
    "/sourcing/b2b",
    handler(async (req, res) => {
      res.json(await s.sourcing.policy(authOf(req)));
    }),
  );
  r.put(
    "/sourcing/b2b",
    requirePermission("sourcing.settings"),
    requireFreshSession,
    handler(async (req, res) => {
      if (authOf(req).user.roleName !== "Admin")
        throw new AppError("forbidden", "Administrator approval required.");
      await s.sourcing.configure(req.body, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.post(
    "/sourcing/candidates/:id",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.decide(authOf(req), id(req), req.body));
    }),
  );
  r.post(
    "/sourcing/searches/:id/control",
    manage,
    handler(async (req, res) => {
      await s.sourcing.control(authOf(req), id(req), req.body, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.get(
    "/sourcing/searches",
    manage,
    handler(async (req, res) => {
      res.json({ searches: await s.sourcing.searches(authOf(req)) });
    }),
  );
  r.get(
    "/sourcing/searches/:id",
    manage,
    handler(async (req, res) => {
      await s.sourcing.assertSearch(authOf(req), id(req));
      res.json({ search: await s.sourcing.search(id(req)) });
    }),
  );
  r.post(
    "/sourcing/searches",
    manage,
    handler(async (req, res) => {
      const search = await s.sourcing.saveSearch(
        authOf(req),
        null,
        searchInputSchema.parse(req.body),
        requestMeta(req),
      );
      res.status(201).json({ search });
    }),
  );
  r.put(
    "/sourcing/searches/:id",
    manage,
    handler(async (req, res) => {
      await s.sourcing.assertSearch(authOf(req), id(req));
      res.json({
        search: await s.sourcing.saveSearch(
          authOf(req),
          id(req),
          searchInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.get(
    "/sourcing/searches/:id/archive",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.archiveCompany(authOf(req), id(req), requestMeta(req), false));
    }),
  );
  r.post(
    "/sourcing/searches/:id/archive",
    manage,
    requireFreshSession,
    handler(async (req, res) => {
      res.json(await s.sourcing.archiveCompany(authOf(req), id(req), requestMeta(req), true));
    }),
  );
  r.get(
    "/sourcing/runs/:id/results.csv",
    manage,
    handler(async (req, res) => {
      res
        .set("content-type", "text/csv; charset=utf-8")
        .set("content-disposition", "attachment; filename=businesses.csv")
        .send(await s.sourcing.exportCompanies(authOf(req), id(req), requestMeta(req), req.query));
    }),
  );
  r.delete(
    "/sourcing/searches/:id",
    manage,
    handler(async (req, res) => {
      await s.sourcing.assertSearch(authOf(req), id(req));
      await s.sourcing.deleteSearch(id(req), requestMeta(req));
      res.status(204).end();
    }),
  );
  r.get(
    "/sourcing/searches/:id/estimate",
    manage,
    handler(async (req, res) => {
      await s.sourcing.assertSearch(authOf(req), id(req));
      res.json(await s.sourcing.estimate(id(req)));
    }),
  );
  r.post(
    "/sourcing/searches/:id/run",
    manage,
    handler(async (req, res) => {
      const a = authOf(req);
      await s.sourcing.assertSearch(a, id(req));
      res
        .status(201)
        .json({ run: await s.sourcing.startRun(id(req), "manual", a.user.id, requestMeta(req)) });
    }),
  );

  // ---------- Company search v2 (blueprint 17 Dec 2026) ----------
  r.post(
    "/sourcing/runs/:id/review-time",
    manage,
    handler(async (req, res) => {
      await s.sourcing.recordReview(authOf(req), id(req), req.body, requestMeta(req));
      res.json({ ok: true });
    }),
  );
  r.post(
    "/sourcing/company-directory",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.directoryImport(authOf(req), req.body, requestMeta(req)));
    }),
  );
  r.post(
    "/sourcing/runs/:id/network",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.networkCheck(authOf(req), id(req), req.body));
    }),
  );
  r.post(
    "/sourcing/company-searches/preview",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.companyPreview(authOf(req), req.body));
    }),
  );
  r.post(
    "/sourcing/company-searches",
    manage,
    handler(async (req, res) => {
      const result = await s.sourcing.createCompanySearch(
        authOf(req),
        companySearchStartSchema.parse(req.body),
        requestMeta(req),
      );
      res.status(202).json(result);
    }),
  );
  r.get(
    "/sourcing/runs/:id/companies",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.companyRun(authOf(req), id(req), companyRunQuerySchema.parse(req.query)),
      );
    }),
  );
  r.post(
    "/sourcing/runs/:id/release-companies",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.releaseCompanies(
          authOf(req),
          id(req),
          companyReleaseSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/sourcing/runs/:id/enrichment/preview",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.enrichmentPreview(
          authOf(req),
          id(req),
          enrichmentInputSchema.parse(req.body),
        ),
      );
    }),
  );
  r.post(
    "/sourcing/runs/:id/enrichment",
    manage,
    handler(async (req, res) => {
      const run = await s.sourcing.startCompanyEnrichment(
        authOf(req),
        id(req),
        enrichmentStartSchema.parse(req.body),
        requestMeta(req),
      );
      res.status(202).json(run);
    }),
  );
  r.post(
    "/sourcing/runs/:id/companies/:companyId/evidence",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.correctCompanyEvidence(
          authOf(req),
          id(req),
          String(req.params.companyId),
          evidenceCorrectionSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );
  r.put(
    "/sourcing/v2/rollout",
    requirePermission("sourcing.settings"),
    requireFreshSession,
    handler(async (req, res) => {
      if (authOf(req).user.roleName !== "Admin")
        throw new AppError("forbidden", "Administrator approval required.");
      res.json({ rollout: await s.sourcing.setCompanyRollout(req.body, requestMeta(req)) });
    }),
  );
  r.put(
    "/sourcing/v2/source-approval",
    requirePermission("sourcing.settings"),
    requireFreshSession,
    handler(async (req, res) => {
      if (authOf(req).user.roleName !== "Admin")
        throw new AppError("forbidden", "Administrator approval required.");
      res.json(await s.sourcing.setSourceApproval(req.body, requestMeta(req)));
    }),
  );

  // Campaign history: one page of runs the caller may manage, newest first.
  r.get(
    "/sourcing/runs",
    manage,
    handler(async (req, res) => {
      const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
      const num = (v: unknown) => {
        const n = Number(str(v));
        return Number.isFinite(n) && n > 0 ? n : undefined;
      };
      res.json(
        await s.sourcing.runHistory(authOf(req), {
          search: str(req.query.search),
          status: str(req.query.status),
          line: str(req.query.line),
          from: str(req.query.from),
          to: str(req.query.to),
          page: num(req.query.page),
          pageSize: num(req.query.pageSize),
          mapsOnly: req.query.mapsOnly === "true",
        }),
      );
    }),
  );

  // A run's results and its review (owner decision, 4 Dec 2026).
  r.get(
    "/sourcing/runs/:id",
    manage,
    handler(async (req, res) => {
      res.json(await s.sourcing.runDetail(authOf(req), id(req)));
    }),
  );
  r.post(
    "/sourcing/runs/:id/review",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.reviewRun(
          authOf(req),
          id(req),
          reviewInputSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/sourcing/rebalance",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.rebalance(
          authOf(req),
          rebalanceInputSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );

  // ---------- Prospects ----------
  r.get(
    "/sourcing/prospects",
    handler(async (req, res) => {
      res.json(await s.sourcing.list(authOf(req), prospectQuerySchema.parse(req.query)));
    }),
  );
  r.get(
    "/sourcing/prospects/export",
    handler(async (req, res) => {
      const csv = await s.sourcing.exportCsv(
        authOf(req),
        prospectQuerySchema.parse(req.query),
        requestMeta(req),
      );
      res
        .set("content-type", "text/csv; charset=utf-8")
        .set(
          "content-disposition",
          `attachment; filename="leadbase-prospects-${new Date().toISOString().slice(0, 10)}.csv"`,
        )
        .set("cache-control", "no-store")
        .send(String.fromCharCode(0xfeff) + csv);
    }),
  );
  r.get(
    "/sourcing/agents/:id/assignment-capacity",
    manage,
    handler(async (req, res) => {
      const day = assignInputSchema.shape.workDay.parse(req.query.day);
      res.json(await s.sourcing.assignmentCapacity(authOf(req), id(req), day));
    }),
  );
  r.post(
    "/sourcing/prospects/assign",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.assign(authOf(req), assignInputSchema.parse(req.body), requestMeta(req)),
      );
    }),
  );
  // What deactivating or moving someone does to their prospects, for the confirm dialog.
  r.get(
    "/sourcing/hand-over-preview/:id",
    requirePermission("users.manage"),
    handler(async (req, res) => {
      const to = typeof req.query.to === "string" && req.query.to ? req.query.to : null;
      res.json(await s.sourcing.handOverPreview(id(req), to));
    }),
  );
  // Change business line and the people a split can go to (owner decision, 5 Dec 2026).
  r.get(
    "/sourcing/lines/:id/members",
    manage,
    handler(async (req, res) => {
      res.json({ members: await s.sourcing.lineMembers(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/sourcing/prospects/change-line",
    manage,
    handler(async (req, res) => {
      res.json(
        await s.sourcing.changeLine(
          authOf(req),
          changeLineInputSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/sourcing/prospects/:id/refer",
    handler(async (req, res) => {
      anyWork(req);
      res
        .status(201)
        .json(
          await s.sourcing.refer(
            authOf(req),
            id(req),
            referInputSchema.parse(req.body),
            requestMeta(req),
          ),
        );
    }),
  );
  r.post(
    "/sourcing/get-more",
    requirePermission("sourcing.work"),
    handler(async (req, res) => {
      res.json(await s.sourcing.getMore(authOf(req), requestMeta(req)));
    }),
  );
  r.post(
    "/sourcing/distribute",
    requirePermission("sourcing.manage", "team"),
    handler(async (_req, res) => {
      // A manager's own choice runs on any day (owner decision, 11 Dec 2026).
      const auth = authOf(_req);
      const teamScoped = auth.permissions["sourcing.manage"] === "team";
      const teams = teamScoped ? scopeTeamIds(auth) : [];
      if (teamScoped && !teams.length)
        throw new AppError("forbidden", "Join or manage a team before distributing prospects.");
      if (!teamScoped) {
        res.json(await s.sourcing.distribute(new Date(), { force: true }));
        return;
      }
      let assigned = 0;
      for (const teamId of teams)
        assigned += (await s.sourcing.distribute(new Date(), { force: true, teamId })).assigned;
      res.json({ assigned });
    }),
  );
  r.get(
    "/sourcing/prospects/:id",
    handler(async (req, res) => {
      res.json({ prospect: await s.sourcing.get(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/sourcing/prospects/:id/convert",
    handler(async (req, res) => {
      res.status(201).json(await s.sourcing.convert(authOf(req), id(req), requestMeta(req)));
    }),
  );
  r.get(
    "/sourcing/prospects/:id/call-check",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json(await s.dialer.checkProspect(authOf(req), id(req)));
    }),
  );
  // Manual mode (§11.5 step 11): tapping Call records the attempt; the agent calls from their own
  // phone, then saves the outcome on it. This is the only way to save a prospect outcome outside
  // a dialer call.
  r.post(
    "/sourcing/prospects/:id/manual-start",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.status(201).json(await s.dialer.startManualProspect(authOf(req), id(req)));
    }),
  );
  r.post(
    "/sourcing/prospects/:id/manual-call",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const input = callOutcomeSchema.parse(req.body);
      res
        .status(201)
        .json(await s.dialer.saveManualProspect(authOf(req), id(req), input, requestMeta(req)));
    }),
  );
  r.get(
    "/sourcing/manual-attempt",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      res.json({ attempt: await s.dialer.manualAttempt(authOf(req)) });
    }),
  );
  r.delete(
    "/sourcing/manual-attempt/:id",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      await s.dialer.cancelManualProspect(authOf(req), id(req));
      res.status(204).end();
    }),
  );
  r.post(
    "/sourcing/prospects/:id/call",
    requirePermission("dialer.use"),
    handler(async (req, res) => {
      const { callTypeId, recordingPreference = "default" } = (req.body ?? {}) as {
        callTypeId?: unknown;
        recordingPreference?: unknown;
      };
      if (typeof callTypeId !== "string" || !callTypeId)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          callTypeId: ["Choose a call type."],
        });
      const input = z
        .object({ recordingPreference: z.enum(["default", "record", "skip"]) })
        .parse({ recordingPreference });
      res.status(201).json({
        call: await s.dialer.placeProspect(
          authOf(req),
          { prospectId: id(req), callTypeId, ...input },
          requestMeta(req),
        ),
      });
    }),
  );

  // ---------- Team performance (§11.5 step 8) ----------
  r.get(
    "/team-performance",
    handler(async (req, res) => {
      const a = authOf(req);
      const q = performanceQuerySchema.parse(req.query);
      const report = await s.performance.report(a, q);
      const attention =
        report.scope === "own"
          ? null
          : await s.sourcing.needsAttention(
              report.scope === "team" ? a.user.teamId : (q.team ?? null),
              new Date(),
              q.line ?? null,
            );
      res.json({ ...report, attention });
    }),
  );

  r.get(
    "/team-performance/export",
    requirePermission("data.export"),
    handler(async (req, res) => {
      const auth = authOf(req);
      const query = performanceQuerySchema.parse(req.query);
      const { rows, scope, from, to } = await s.performance.report(auth, query);
      const csv = toCsv([
        [
          "Employee",
          "Scope",
          "From (IST)",
          "To (IST)",
          "Business line",
          "Team",
          "New assignments",
          "Prospects worked",
          "Outbound calls",
          "Connected",
          "Interested",
          "Callbacks",
          "Closed",
          "Converted",
        ],
        ...rows.map((row) =>
          [
            row.agent.name,
            scope,
            from,
            to,
            query.line ?? "",
            query.team ?? "",
            row.assigned,
            row.worked,
            row.callsMade,
            row.connected,
            row.interested,
            row.callbacks,
            row.closed,
            row.converted,
          ].map(String),
        ),
      ]);
      res
        .set("content-type", "text/csv; charset=utf-8")
        .set("content-disposition", 'attachment; filename="leadbase-team-performance.csv"')
        .send(csv);
    }),
  );

  // Teams for the Team performance picker, for managers who may not list users (11 Dec 2026).
  r.get(
    "/sourcing/teams",
    requirePermission("sourcing.manage"),
    handler(async (req, res) => {
      res.json({ teams: await s.sourcing.teams(authOf(req)) });
    }),
  );

  return r;
}
