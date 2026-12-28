import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { consentChannels, districtsByState } from "@leadbase/shared";
import type { PrismaClient } from "@leadbase/db";
import { requestMeta, writeAudit } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import type { Services } from "../../services.js";
import { requirePermission, requireFreshSession } from "../auth/middleware.js";
import { campaignSchema, plain } from "./rules.js";
import { configured } from "./transport.js";

const path = "/settings/cold-email";
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/);
const host = z
  .hostname()
  .refine(
    (v) => v.includes(".") && !/(^|\.)(localhost|local|internal|localhost\.localdomain)$/i.test(v),
  );
const usd = z.number().nonnegative().max(1000000);
const setup = z
  .object({
    postalAddress: z
      .string()
      .trim()
      .min(5)
      .max(500)
      .refine(plain, "Enter a postal address without links."),
    startMinute: z.int().min(0).max(1439),
    endMinute: z.int().min(1).max(1440),
    weekdays: z.array(z.int().min(0).max(6)).min(1).max(7),
    monthlyBudgetUsd: usd,
    namedAllowed: z.boolean(),
  })
  .refine((s) => s.startMinute < s.endMinute, "Choose an end later than the start.");
const mailbox = z.object({
  address: z.email().toLowerCase(),
  senderName: name.refine(plain),
  smtpHost: host,
  smtpPort: z.union([z.literal(465), z.literal(587)]),
  imapHost: host,
  imapPort: z.union([z.literal(993), z.literal(143)]),
  passwordVariable: z.string().regex(/^COLD_EMAIL_PASSWORD_[1-9]\d*$/),
  dailyCap: z.int().min(5).max(50),
  monthlyCostUsd: usd,
  pausedReason: name.nullable(),
});
export function coldEmailRoutes(db: PrismaClient, s: Services, requireAuth: RequestHandler) {
  const r = Router();
  r.use([path, "/cold-email"], requireAuth);
  const manage = requirePermission("campaigns.manage");
  const admin = requirePermission("users.manage");
  r.get(
    path,
    manage,
    handler(async (req, res) => {
      const [config, boxes, campaigns, lines, usage] = await Promise.all([
        db.coldEmailSettings.findUnique({ where: { id: "email" } }),
        db.coldMailbox.findMany({ orderBy: { address: "asc" } }),
        db.coldCampaign.findMany({ orderBy: { createdAt: "desc" } }),
        db.businessLine.findMany({
          where: { active: true },
          select: { name: true, id: true, industries: true },
        }),
        s.sourcing.emailBudget(),
      ]);
      res.json({
        config,
        admin: req.auth?.user.roleName === "Admin",
        boxes: boxes.map((b) => ({ ...b, configured: configured(b) })),
        campaigns,
        lines,
        usage,
      });
    }),
  );
  r.put(
    path,
    admin,
    requireFreshSession,
    handler(async (req, res) => {
      const data = setup.parse(req.body);
      if (req.auth?.user.roleName !== "Admin")
        throw new AppError("forbidden", "Administrator access required.");
      const result = await db.$transaction(async (tx) => {
        const before = await tx.coldEmailSettings.findUnique({ where: { id: "email" } });
        const saved = await tx.coldEmailSettings.upsert({
          where: { id: "email" },
          create: data,
          update: data,
        });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "cold_email.settings",
          entity: "cold_settings",
          entityId: saved.id,
          before,
          after: saved,
        });
        return saved;
      });
      res.json(result);
    }),
  );
  r.put(
    path + "/mailboxes",
    admin,
    requireFreshSession,
    handler(async (req, res) => {
      if (req.auth?.user.roleName !== "Admin")
        throw new AppError("forbidden", "Administrator access required.");
      const { id, ...data } = mailbox.extend({ id: z.string().optional() }).parse(req.body);
      const result = await db.$transaction(async (tx) => {
        const before = id ? await tx.coldMailbox.findUniqueOrThrow({ where: { id } }) : null;
        if (before && before.address !== data.address)
          throw new AppError("conflict", "Add a new mailbox to use another address.");
        if (
          before &&
          (before.smtpHost !== data.smtpHost ||
            before.imapHost !== data.imapHost ||
            before.passwordVariable !== data.passwordVariable)
        )
          throw new AppError(
            "conflict",
            "Mailbox hosts and credential references are fixed after creation.",
          );
        const saved = before
          ? await tx.coldMailbox.update({ where: { id }, data })
          : await tx.coldMailbox.create({ data });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "cold_email.mailbox",
          entity: "cold_mailbox",
          entityId: saved.id,
          before,
          after: saved,
        });
        return saved;
      });
      res.json(result);
    }),
  );
  r.put(
    path + "/campaigns",
    manage,
    handler(async (req, res) => {
      const { id, ...data } = campaignSchema.extend({ id: z.string().optional() }).parse(req.body);
      const saved = await db.$transaction(async (tx) => {
        const line = await tx.businessLine.findFirstOrThrow({
          where: { id: data.businessLineId, active: true },
        });
        const industries = z.array(z.object({ id: z.string() })).parse(line.industries);
        if (
          data.industryIds.some((key) => !industries.some((i) => i.id === key)) ||
          data.targets.some((t) => t.districts.some((d) => !districtsByState[t.code]?.includes(d)))
        )
          throw new AppError("conflict", "Check the industries and districts.");
        const before = id ? await tx.coldCampaign.findUniqueOrThrow({ where: { id } }) : null;
        if (!before && data.status !== "draft")
          throw new AppError("conflict", "Save a draft first.");
        if (
          before &&
          before.status !== "draft" &&
          (data.businessLineId !== before.businessLineId || data.status === "draft")
        )
          throw new AppError(
            "conflict",
            "Keep the original business line and pause to stop sending.",
          );
        if (
          data.status === "active" &&
          (!industries.length ||
            !(await tx.coldEmailSettings.findFirst({ where: { postalAddress: { not: "" } } })) ||
            !(await tx.coldMailbox.findMany({ where: { pausedReason: null } })).some(configured))
        )
          throw new AppError(
            "conflict",
            "Activation needs a line catalogue, postal address and configured active mailbox.",
          );
        const campaign = id
          ? await tx.coldCampaign.update({ where: { id }, data })
          : await tx.coldCampaign.create({ data });
        await writeAudit(tx, {
          ...requestMeta(req),
          action: "cold_email.campaign",
          entity: "cold_campaign",
          entityId: campaign.id,
          before,
          after: campaign,
        });
        return campaign;
      });
      res.json(saved);
    }),
  );
  r.get(
    "/cold-email/replies",
    requirePermission("leads.write"),
    handler(async (req, res) => {
      const id = z.string().max(512).optional().parse(req.query.id);
      const replies = await db.coldReply.findMany({
        where: { assigneeId: userOf(req).user.id, id },
        orderBy: { receivedAt: "desc" },
        take: 100,
        select: {
          id: true,
          text: true,
          senderMatchesAddress: true,
          receivedAt: true,
          action: true,
          channels: true,
          sequence: {
            select: {
              address: true,
              prospect: { select: { name: true, convertedLeadId: true, status: true } },
            },
          },
        },
      });
      res.json({ replies });
    }),
  );
  r.post(
    "/cold-email/replies",
    requirePermission("leads.write"),
    handler(async (req, res) => {
      const { id, action, channels } = z
        .object({
          id: z.string().max(512),
          action: z.enum(["interested", "consent", "stop"]),
          channels: z.array(z.enum(consentChannels)).max(4).default([]),
        })
        .parse(req.body);
      if (action !== "consent" && channels.length)
        throw new AppError("conflict", "Record channel requests separately.");
      await s.coldEmail.act(userOf(req), id, action, [...new Set(channels)], requestMeta(req));
      res.json({ ok: true });
    }),
  );
  return r;
}

function userOf(req: Request) {
  if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
  return req.auth;
}
