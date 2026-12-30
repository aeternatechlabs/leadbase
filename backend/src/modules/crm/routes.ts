import type { PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import type { EventHub } from "../../lib/events.js";
import { handler } from "../../http/handler.js";
import type { Services } from "../../services.js";
import { assertInScope, contactOwnerWhere, scopeFor } from "../access/scope.js";
import {
  createTaskSchema,
  guestTaskWhere,
  istToday,
  noteSchema,
  taskBulkSchema,
  taskQuerySchema,
  updateTaskSchema,
} from "../activity/service.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import type { AuthContext } from "../auth/types.js";
import {
  addPhoneSchema,
  contactBulkSchema,
  contactQuerySchema,
  mergeSchema,
  recordConsentSchema,
  stopSchema,
  updateContactSchema,
} from "../contacts/schema.js";
import {
  companyBulkSchema,
  companyQuerySchema,
  updateCompanySchema,
} from "../companies/service.js";
import { importSchema } from "../import/service.js";
import {
  bulkSchema,
  createLeadSchema,
  leadQuerySchema,
  updateLeadSchema,
} from "../leads/schema.js";
import { DEFAULT_LINE_ID } from "../leads/service.js";
import { complianceSchema, hoursSchema } from "../settings/schema.js";
import { idParamSchema } from "../users/schema.js";
import { createViewSchema, tagSchema, viewModules } from "../views/service.js";

function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}

const id = (req: Request) => idParamSchema.parse(req.params).id;

const complianceUpdateSchema = complianceSchema.extend({
  sarvamOrdinaryUntil140: z.boolean().optional(),
});

/** A CSV download (§12). The BOM makes Excel read it as UTF-8, so Indian names keep their script. */
function sendCsv(res: Response, what: string, csv: string) {
  const day = new Date().toISOString().slice(0, 10);
  res
    .set("content-type", "text/csv; charset=utf-8")
    .set("content-disposition", `attachment; filename="leadbase-${what}-${day}.csv"`)
    .set("cache-control", "no-store")
    .send(`\uFEFF${csv}`);
}

/** The CRM API for Phase 2 (MASTER-PLAN §10, §12, §13, §14). Business rules live in the services. */
export function crmRoutes({
  prisma,
  services: s,
  requireAuth,
  events,
}: {
  prisma: PrismaClient;
  services: Services;
  requireAuth: RequestHandler;
  events?: EventHub;
}): Router {
  const r = Router();
  r.use(
    [
      "/contacts",
      "/companies",
      "/leads",
      "/notes",
      "/tasks",
      "/suppressions",
      "/settings",
      "/notifications",
      "/events",
      "/views",
      "/tags",
      "/import",
      "/home",
      "/directory",
      "/me/duty",
    ],
    requireAuth,
  );

  // ---------- Contacts ----------
  r.get(
    "/contacts",
    handler(async (req, res) => {
      res.json(await s.contacts.list(authOf(req), contactQuerySchema.parse(req.query)));
    }),
  );
  // Before /contacts/:id, so "export" is never read as an id.
  r.get(
    "/contacts/export",
    handler(async (req, res) => {
      sendCsv(
        res,
        "contacts",
        await s.contacts.exportCsv(
          authOf(req),
          contactQuerySchema.parse(req.query),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/contacts/bulk",
    handler(async (req, res) => {
      res.json(
        await s.contacts.bulk(authOf(req), contactBulkSchema.parse(req.body), requestMeta(req)),
      );
    }),
  );
  r.get(
    "/contacts/:id",
    handler(async (req, res) => {
      res.json({ contact: await s.contacts.get(authOf(req), id(req)) });
    }),
  );
  r.patch(
    "/contacts/:id",
    handler(async (req, res) => {
      res.json(
        await s.contacts.update(
          authOf(req),
          id(req),
          updateContactSchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/contacts/:id/phones",
    handler(async (req, res) => {
      const { phone, label } = addPhoneSchema.parse(req.body);
      res.status(201).json({
        phone: await s.contacts.addPhone(authOf(req), id(req), phone, label, requestMeta(req)),
      });
    }),
  );
  r.get(
    "/contacts/:id/duplicates",
    handler(async (req, res) => {
      res.json({ duplicates: await s.contacts.duplicates(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/contacts/:id/merge",
    handler(async (req, res) => {
      const { duplicateId } = mergeSchema.parse(req.body);
      res.json(await s.contacts.merge(authOf(req), id(req), duplicateId, requestMeta(req)));
    }),
  );
  r.get(
    "/contacts/:id/timeline",
    handler(async (req, res) => {
      res.json({ items: await s.contacts.timeline(authOf(req), id(req)) });
    }),
  );
  r.get(
    "/contacts/:id/consents",
    handler(async (req, res) => {
      await s.contacts.get(authOf(req), id(req));
      res.json({ consents: await s.consent.listForContact(id(req)) });
    }),
  );
  r.post(
    "/contacts/:id/consents",
    handler(async (req, res) => {
      const auth = authOf(req);
      const input = recordConsentSchema.parse(req.body);
      const contact = await prisma.contact.findFirst({
        where: { id: id(req), mergedIntoId: null },
        include: { owner: { select: { teamId: true } } },
      });
      if (!contact) throw new AppError("not_found", "Contact not found");
      assertInScope(auth, "contacts.write", contact);
      await prisma.$transaction(async (tx) => {
        await s.consent.record(tx, {
          contactId: contact.id,
          channels: input.channels,
          purpose: input.purpose,
          at: new Date(),
          evidence: {
            source: "manual",
            sourceRef: `user:${auth.user.id}`,
            wordingVersion: "manual-v1",
            wordingText: input.evidence,
          },
        });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "consent.recorded",
          entity: "contact",
          entityId: contact.id,
          after: { channels: input.channels, purpose: input.purpose, evidence: input.evidence },
        });
      });
      res.status(201).json({ consent: await s.consent.badges(prisma, contact.id) });
    }),
  );
  /** Stop on every channel at once (§3.2): withdraws consents and suppresses phones and email. */
  r.post(
    "/contacts/:id/stop",
    handler(async (req, res) => {
      const auth = authOf(req);
      const { reason } = stopSchema.parse(req.body);
      const contact = await prisma.contact.findFirst({
        where: { id: id(req), mergedIntoId: null },
        include: { owner: { select: { teamId: true } } },
      });
      if (!contact) throw new AppError("not_found", "Contact not found");
      assertInScope(auth, "contacts.write", contact);
      res.json(await s.consent.stopAll(contact.id, reason, requestMeta(req)));
    }),
  );

  // ---------- Companies (§10) ----------
  r.get(
    "/companies",
    handler(async (req, res) => {
      res.json(await s.companies.list(authOf(req), companyQuerySchema.parse(req.query)));
    }),
  );
  r.get(
    "/companies/export",
    handler(async (req, res) => {
      sendCsv(
        res,
        "companies",
        await s.companies.exportCsv(
          authOf(req),
          companyQuerySchema.parse(req.query),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/companies/bulk",
    handler(async (req, res) => {
      res.json(
        await s.companies.bulk(authOf(req), companyBulkSchema.parse(req.body), requestMeta(req)),
      );
    }),
  );
  r.get(
    "/companies/:id",
    handler(async (req, res) => {
      res.json({ company: await s.companies.get(authOf(req), id(req)) });
    }),
  );
  r.patch(
    "/companies/:id",
    handler(async (req, res) => {
      res.json(
        await s.companies.update(
          authOf(req),
          id(req),
          updateCompanySchema.parse(req.body),
          requestMeta(req),
        ),
      );
    }),
  );

  // ---------- Leads ----------
  r.get(
    "/leads",
    handler(async (req, res) => {
      res.json(await s.leads.list(authOf(req), leadQuerySchema.parse(req.query)));
    }),
  );
  r.get(
    "/leads/counts",
    handler(async (req, res) => {
      res.json({
        counts: await s.leads.stageCounts(authOf(req), leadQuerySchema.parse(req.query)),
      });
    }),
  );
  r.get(
    "/leads/export",
    handler(async (req, res) => {
      sendCsv(
        res,
        "leads",
        await s.leads.exportCsv(authOf(req), leadQuerySchema.parse(req.query), requestMeta(req)),
      );
    }),
  );
  r.get(
    "/leads/:id",
    handler(async (req, res) => {
      res.json({ lead: await s.leads.get(authOf(req), id(req)) });
    }),
  );
  r.post(
    "/leads",
    handler(async (req, res) => {
      res
        .status(201)
        .json(
          await s.leads.create(authOf(req), createLeadSchema.parse(req.body), requestMeta(req)),
        );
    }),
  );
  r.patch(
    "/leads/:id",
    handler(async (req, res) => {
      res.json({
        lead: await s.leads.update(
          authOf(req),
          id(req),
          updateLeadSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.post(
    "/leads/bulk",
    handler(async (req, res) => {
      res.json(await s.leads.bulk(authOf(req), bulkSchema.parse(req.body), requestMeta(req)));
    }),
  );

  // ---------- Notes and tasks ----------
  r.post(
    "/notes",
    handler(async (req, res) => {
      res.status(201).json({
        note: await s.activity.addNote(authOf(req), noteSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );
  r.get(
    "/tasks",
    handler(async (req, res) => {
      res.json(await s.activity.listTasks(authOf(req), taskQuerySchema.parse(req.query)));
    }),
  );
  // Before /tasks/:id, so "export" and "bulk" are never read as ids.
  r.get(
    "/tasks/export",
    handler(async (req, res) => {
      sendCsv(
        res,
        "tasks",
        await s.activity.exportTasks(
          authOf(req),
          taskQuerySchema.parse(req.query),
          requestMeta(req),
        ),
      );
    }),
  );
  r.post(
    "/tasks/bulk",
    handler(async (req, res) => {
      res.json(
        await s.activity.bulkTasks(authOf(req), taskBulkSchema.parse(req.body), requestMeta(req)),
      );
    }),
  );
  r.post(
    "/tasks",
    handler(async (req, res) => {
      res.status(201).json({
        task: await s.activity.createTask(
          authOf(req),
          createTaskSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  r.patch(
    "/tasks/:id",
    handler(async (req, res) => {
      res.json({
        task: await s.activity.updateTask(
          authOf(req),
          id(req),
          updateTaskSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );

  // ---------- Compliance ----------
  r.get(
    "/suppressions",
    requirePermission("compliance.manage"),
    handler(async (_req, res) => {
      res.json({ suppressions: await s.consent.listSuppressions() });
    }),
  );
  r.delete(
    "/suppressions/:id",
    requirePermission("compliance.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      await s.consent.removeSuppression(id(req), requestMeta(req));
      res.status(204).end();
    }),
  );

  // ---------- Settings (§13) ----------
  r.get(
    "/settings/hours",
    handler(async (_req, res) => {
      res.json({ hours: await s.settings.hours() });
    }),
  );
  r.put(
    "/settings/hours",
    requirePermission("users.manage"),
    handler(async (req, res) => {
      res.json({ hours: await s.settings.setHours(hoursSchema.parse(req.body), requestMeta(req)) });
    }),
  );
  r.get(
    "/settings/compliance",
    requirePermission("compliance.manage"),
    handler(async (_req, res) => {
      res.json({ compliance: await s.settings.compliance() });
    }),
  );
  /** A sensitive setting: it decides who may be called (§3.1), so it needs a recent sign-in (§8.1). */
  r.put(
    "/settings/compliance",
    requirePermission("compliance.manage"),
    requireFreshSession,
    handler(async (req, res) => {
      const input = complianceUpdateSchema.parse(req.body);
      // "Prospect calls" can be turned on when a 140 number is set, or when the ordinary number
      // is allowed until one is ready (OUTREACH-BLUEPRINT §2.2).
      const numbers = await s.settings.numbers();
      const provider = await s.dialer.selectedProvider();
      const number140 = provider === "plivo" ? numbers.plivo140 : numbers.vobiz140;
      const before = await s.settings.compliance();
      if (input.prospectCalls && !before.prospectCalls && !number140 && !input.ordinaryUntil140)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          prospectCalls: [
            "Set a 140-series number in Settings → Calls → Numbers, or turn on “Use ordinary number until 140 is ready”, before turning on prospect calls.",
          ],
        });
      // "Use ordinary number until 140 is ready" is admin only (§2.2).
      if (
        input.ordinaryUntil140 !== before.ordinaryUntil140 &&
        authOf(req).user.roleName !== "Admin"
      )
        throw new AppError(
          "forbidden",
          "Only an admin can change “Use ordinary number until 140 is ready”.",
        );
      // "Manual prospect calls" is admin only (§3.1); compliance.manage can be granted to edited
      // roles, so the role is checked too.
      if (
        input.manualProspectCalls !== before.manualProspectCalls &&
        authOf(req).user.roleName !== "Admin"
      )
        throw new AppError("forbidden", "Only an admin can change Manual prospect calls.");
      const compliance = await s.settings.setCompliance(
        input,
        requestMeta(req),
        authOf(req).user.roleName === "Admin",
      );
      // Every change is recorded as management's decision (management decision, 2 Dec 2026).
      if (input.manualProspectCalls !== before.manualProspectCalls)
        await writeAudit(prisma, {
          ...requestMeta(req),
          action: "compliance.manual_prospect_calls",
          entity: "setting",
          entityId: "compliance",
          before: { manualProspectCalls: before.manualProspectCalls },
          after: {
            manualProspectCalls: input.manualProspectCalls,
            decision:
              "Management decision, 2 Dec 2026: lead generation calls prospects from their own phones",
          },
        });
      if (input.ordinaryUntil140 !== before.ordinaryUntil140)
        await writeAudit(prisma, {
          ...requestMeta(req),
          action: "compliance.ordinary_until_140",
          entity: "setting",
          entityId: "compliance",
          before: { ordinaryUntil140: before.ordinaryUntil140 },
          after: { ordinaryUntil140: input.ordinaryUntil140 },
        });
      // Turning on "Prospect calls" or "Manual prospect calls" fills the pool at once, not at the
      // next 07:00 run (owner decision, 2 Dec 2026).
      if (
        (input.prospectCalls && !before.prospectCalls) ||
        (input.manualProspectCalls && !before.manualProspectCalls)
      )
        await s.sourcing.planHumanDay().catch(() => undefined);
      res.json({ compliance });
    }),
  );
  /** Anyone can set their own on-duty status (§13); round-robin reads it (§10). */
  r.put(
    "/me/duty",
    handler(async (req, res) => {
      const auth = authOf(req);
      const { onDuty } = z.object({ onDuty: z.boolean() }).parse(req.body);
      if (auth.user.isGuest && !can(auth.permissions, "leads.write"))
        throw new AppError("forbidden", "Only users who can work leads can go on duty.");
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: auth.user.id }, data: { onDuty } });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "user.duty_changed",
          entity: "user",
          entityId: auth.user.id,
          after: { onDuty },
        });
      });
      res.json({ onDuty });
    }),
  );
  /** Colleagues for owner and assignee pickers: id, name and on-duty only. */
  r.get(
    "/directory/agents",
    handler(async (req, res) => {
      const auth = authOf(req);
      const users = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          ...(auth.user.isGuest ? { teamId: auth.user.teamId ?? "" } : {}),
          roleRef: { permissions: { some: { permission: "leads.write" } } },
        },
        select: { id: true, name: true, onDuty: true },
        orderBy: { name: "asc" },
      });
      res.json({ agents: users });
    }),
  );

  // ---------- Notifications and live events (§14) ----------
  r.get(
    "/notifications",
    handler(async (req, res) => {
      res.json(await s.notifications.list(authOf(req).user.id));
    }),
  );
  r.post(
    "/notifications/read",
    handler(async (req, res) => {
      const { id: one } = z.object({ id: z.string().min(1).max(64).optional() }).parse(req.body);
      await s.notifications.markRead(authOf(req).user.id, one);
      res.status(204).end();
    }),
  );
  r.get("/events", (req, res) => {
    const auth = authOf(req);
    if (!events) {
      res
        .status(503)
        .json({ error: { code: "service_unavailable", message: "Live updates are off." } });
      return;
    }
    res.set({
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders();
    res.write("retry: 5000\n\n");
    const off = events.subscribe(auth.user.id, (event) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data ?? {})}\n\n`);
    });
    // Keeps proxies (Caddy, Cloudflare) from closing an idle stream.
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      off();
    });
  });

  // ---------- Saved views and tags (§12) ----------
  r.get(
    "/views",
    handler(async (req, res) => {
      const { module } = z.object({ module: z.enum(viewModules) }).parse(req.query);
      res.json({ views: await s.views.list(authOf(req), module) });
    }),
  );
  r.post(
    "/views",
    handler(async (req, res) => {
      res.status(201).json({
        view: await s.views.create(authOf(req), createViewSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );
  r.delete(
    "/views/:id",
    handler(async (req, res) => {
      await s.views.remove(authOf(req), id(req), requestMeta(req));
      res.status(204).end();
    }),
  );
  r.get(
    "/tags",
    handler(async (req, res) => {
      const auth = authOf(req);
      if (auth.user.isGuest) {
        const scope = scopeFor(auth, "contacts.read");
        const tags = scope
          ? await prisma.tag.findMany({
              where: { contacts: { some: { contact: contactOwnerWhere(auth, scope) } } },
              select: { id: true, name: true },
              orderBy: { name: "asc" },
            })
          : [];
        res.json({ tags });
        return;
      }
      res.json({ tags: await s.views.tags() });
    }),
  );
  r.post(
    "/tags",
    requirePermission("users.manage"),
    handler(async (req, res) => {
      const { name } = tagSchema.parse(req.body);
      res.status(201).json({ tag: await s.views.createTag(name, requestMeta(req)) });
    }),
  );
  r.delete(
    "/tags/:id",
    requirePermission("users.manage"),
    handler(async (req, res) => {
      await s.views.removeTag(id(req), requestMeta(req));
      res.status(204).end();
    }),
  );

  // ---------- Import (§10) ----------
  r.post(
    "/import",
    handler(async (req, res) => {
      res.json(await s.imports.run(authOf(req), importSchema.parse(req.body), requestMeta(req)));
    }),
  );

  // ---------- Home (§10) ----------
  r.get(
    "/home",
    handler(async (req, res) => {
      const auth = authOf(req);
      const today = istToday();
      const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
      const now = new Date();
      const canLeads = can(auth.permissions, "leads.read");
      const lines = await prisma.businessLine.findMany({
        ...(auth.user.isGuest
          ? { where: { active: true, id: { in: auth.user.businessLineIds ?? [] } } }
          : {}),
        orderBy: { sortOrder: "asc" },
        select: { id: true, name: true, stages: true },
      });
      const stagesOf = (l: { stages: unknown }) =>
        l.stages as { key: string; label: string; kind: string }[];
      // A lead with no line belongs to the default line, as everywhere else.
      const lineOf = (id: string | null) => id ?? DEFAULT_LINE_ID;
      // Unassigned: no owner and in an open stage of its own line (owner decision, 11 Dec 2026).
      const openWhere = lines.map((l) => {
        const open = stagesOf(l)
          .filter((st) => st.kind === "open")
          .map((st) => st.key);
        return l.id === DEFAULT_LINE_ID
          ? {
              OR: [{ businessLineId: l.id }, { businessLineId: null }],
              stage: { in: open },
            }
          : { businessLineId: l.id, stage: { in: open } };
      });
      const todayWhere = {
        ...(auth.user.isGuest ? { AND: [guestTaskWhere(auth)] } : {}),
        assigneeId: auth.user.id,
        status: "open" as const,
        dueAt: { gte: today, lt: tomorrow },
      };
      const [dueTodayCount, dueToday, overdue, byLine, newToday, unassigned, activeUsers] =
        await Promise.all([
          prisma.task.count({ where: todayWhere }),
          prisma.task.findMany({
            where: todayWhere,
            include: {
              contact: { select: { id: true, name: true } },
              prospect: { select: { id: true, name: true } },
            },
            orderBy: { dueAt: "asc" },
            take: 20,
          }),
          prisma.task.count({
            where: { ...todayWhere, dueAt: { lt: now } },
          }),
          canLeads
            ? prisma.lead.groupBy({
                by: ["businessLineId", "stage"],
                where: s.leads.where(auth, {}),
                _count: true,
              })
            : Promise.resolve([]),
          canLeads
            ? prisma.lead.count({
                where: { AND: [s.leads.where(auth, {}), { createdAt: { gte: today } }] },
              })
            : 0,
          can(auth.permissions, "leads.assign")
            ? prisma.lead.count({ where: { ownerId: null, OR: openWhere } })
            : null,
          // The admin's "Set up your team" card goes once there is a team (11 Dec 2026).
          can(auth.permissions, "users.manage")
            ? prisma.user.count({ where: { status: "active", isBreakGlass: false } })
            : null,
        ]);
      res.json({
        dueToday,
        dueTodayCount,
        overdue,
        // One pipeline per line, each with only its own stages (owner decision, 11 Dec 2026).
        pipelines: canLeads
          ? lines.map((l) => ({
              lineId: l.id,
              name: l.name,
              stages: stagesOf(l).map((st) => ({
                key: st.key,
                label: st.label,
                kind: st.kind,
                count: byLine
                  .filter((g) => lineOf(g.businessLineId) === l.id && g.stage === st.key)
                  .reduce((n, g) => n + g._count, 0),
              })),
            }))
          : [],
        newToday,
        unassigned,
        activeUsers,
      });
    }),
  );

  /** Home's lead-gen figures for people who work prospects (owner decision, 11 Dec 2026). */
  r.get(
    "/home/sourcing",
    requirePermission("sourcing.work"),
    handler(async (req, res) => {
      res.json(await s.sourcing.home(authOf(req)));
    }),
  );

  return r;
}
