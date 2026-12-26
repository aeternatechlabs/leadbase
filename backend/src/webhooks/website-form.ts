import { createHmac } from "node:crypto";
import type { PrismaClient } from "@leadbase/db";
import { replyChoiceSchema, serviceSlugSchema } from "@leadbase/shared";
import express, { Router } from "express";
import { z } from "zod";
import { writeAudit } from "../lib/audit.js";
import { safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import { emailKey, toE164 } from "../lib/phone.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { handler } from "../http/handler.js";
import { ensureOwnerTask } from "../modules/activity/service.js";
import { DEFAULT_LINE_ID, leadLink } from "../modules/leads/service.js";
import { addWorkingHours } from "../modules/sales-routing/rules.js";
import type { SalesRoutingService } from "../modules/sales-routing/service.js";
import type { SettingsService } from "../modules/settings/service.js";
import type { ConsentService } from "../modules/consent/service.js";
import { findOrCreateContact } from "../modules/contacts/service.js";
import type { NotificationService } from "../modules/notifications/service.js";

// POST /webhooks/website-form (MASTER-PLAN Ã‚Â§4.3, Ã‚Â§11.1). The website's Server Action signs
// `${timestamp}.${rawBody}` with HMAC-SHA256 and WEBSITE_FORM_SECRET. We verify, store the raw
// payload in webhook_events under a unique key, reply 200 and process it in a job (Ã‚Â§4.1).

export const SIGNATURE_HEADER = "x-leadbase-signature";
export const TIMESTAMP_HEADER = "x-leadbase-timestamp";
const MAX_AGE_SECONDS = 5 * 60;
const PROVIDER = "website-form";

export function signWebsiteForm(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** Throws unauthenticated unless the signature matches and the timestamp is within 5 minutes. */
export function verifyWebsiteForm(
  secret: string,
  headers: { signature: string | undefined; timestamp: string | undefined },
  rawBody: string,
  now = Date.now(),
): void {
  const { signature, timestamp } = headers;
  const reject = () => new AppError("unauthenticated", "Invalid signature.");
  if (!signature || !timestamp || !/^\d{9,11}$/.test(timestamp)) throw reject();
  const age = Math.abs(now / 1000 - Number(timestamp));
  if (age > MAX_AGE_SECONDS) throw reject();
  const expected = signWebsiteForm(secret, timestamp, rawBody);
  if (!safeEqual(expected, signature.toLowerCase())) throw reject();
}

/** What the website sends. `wording` is the exact text shown, versioned, kept as evidence (Ã‚Â§3.1). */
export const websiteFormSchema = z
  .object({
    submissionId: z.uuid(),
    submittedAt: z.iso.datetime({ offset: true }),
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().max(254).pipe(z.email()),
    phone: z.string().trim().max(30).nullable().optional(),
    services: z.array(serviceSlugSchema).min(1).max(9),
    message: z.string().trim().max(5000).nullable().optional(),
    reply: replyChoiceSchema,
    updates: z.boolean(),
    wording: z.object({
      version: z.string().trim().min(1).max(40),
      notice: z.string().trim().min(20).max(1000),
      replyLabel: z.string().trim().min(1).max(200),
      updatesLabel: z.string().trim().min(1).max(300),
    }),
  })
  .superRefine((v, ctx) => {
    if ((v.reply === "phone" || v.reply === "whatsapp") && !v.phone) {
      ctx.addIssue({
        code: "custom",
        path: ["phone"],
        message: "A phone number is required for this reply choice.",
      });
    }
    // A number Leadbase cannot read is not rejected: the website has already emailed the team and
    // the customer, so the lead is kept without the phone and its owner gets a task (Ã‚Â§11.1).
  });
export type WebsiteForm = z.infer<typeof websiteFormSchema>;

export function websiteFormRoutes({
  prisma,
  secret,
  queue,
  limiter,
}: {
  prisma: PrismaClient;
  secret: string;
  queue: JobQueue;
  limiter: express.RequestHandler;
}): Router {
  const router = Router();
  router.post(
    "/webhooks/website-form",
    limiter,
    express.raw({ type: "application/json", limit: "32kb" }),
    handler(async (req, res) => {
      const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
      verifyWebsiteForm(
        secret,
        { signature: req.get(SIGNATURE_HEADER), timestamp: req.get(TIMESTAMP_HEADER) },
        raw,
      );
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new AppError("bad_request", "Malformed request.");
      }
      const form = websiteFormSchema.parse(json);
      const eventKey = `${PROVIDER}:${form.submissionId}`;
      const stored = await prisma.webhookEvent.createManyAndReturn({
        data: [{ provider: PROVIDER, eventKey, payload: form }],
        skipDuplicates: true,
      });
      const event = stored[0];
      // A retried submission is acknowledged but never processed twice (Ã‚Â§4.1).
      if (!event) {
        res.json({ status: "duplicate" });
        return;
      }
      await queue.send(jobNames.websiteForm, { eventId: event.id });
      res.json({ status: "accepted" });
    }),
  );
  return router;
}

/** The consent wording kept with each consent: the notice and the labels the person saw and chose. */
export function evidenceText(form: WebsiteForm): string {
  return [
    `Notice: ${form.wording.notice}`,
    `Reply choice: ${form.wording.replyLabel}`,
    form.updates
      ? `Ticked: ${form.wording.updatesLabel}`
      : `Not ticked: ${form.wording.updatesLabel}`,
  ].join("\n");
}

/**
 * Processes one stored submission (Ã‚Â§11.1): match or create the contact, create the lead, store the
 * consents with their evidence, assign round-robin and notify the assignee. Runs once per event.
 */
export const SUPPRESSED_FORM_TASK =
  "Confirm by email before lifting the suppression. This contact asked us to stop earlier and sent a new website form; Leadbase did not lift it and sent nothing automatically";
export const BAD_PHONE_TASK =
  "Reply by email: the phone number on the website form could not be read, so no call or WhatsApp was started";

/**
 * Queues the automatic first WhatsApp reply for every row still pending from this submission.
 * Called after the transaction commits, and again on a retry, so a crash between the commit and
 * the enqueue never loses the reply. The job itself is idempotent.
 */
async function enqueueFirstReplies(prisma: PrismaClient, queue: JobQueue, submissionId: string) {
  const flow = await prisma.whatsappEnquiryFlow.findUnique({
    where: { sourceRef: submissionId },
    include: { attempts: { where: { kind: "first_reply", status: "pending" }, take: 1 } },
  });
  const attempt = flow?.attempts[0];
  if (flow && attempt) {
    await queue.send(
      jobNames.whatsappFlowFirstReply,
      { flowId: flow.id, attemptId: attempt.id, kind: "first_reply" },
      { deadLetter: jobNames.whatsappFlowFailed },
    );
    return;
  }
  const rows = await prisma.whatsappAutoSend.findMany({
    where: { sourceRef: submissionId, kind: "first_reply", status: "pending" },
    select: { leadId: true },
  });
  for (const r of rows)
    await queue.send(
      jobNames.whatsappFirstReply,
      { leadId: r.leadId, kind: "first_reply" },
      { deadLetter: jobNames.whatsappAutoFailed },
    );
}

export function createWebsiteFormProcessor(
  prisma: PrismaClient,
  deps: {
    consent: ConsentService;
    notifications: NotificationService;
    queue: () => JobQueue;
    salesRouting: SalesRoutingService;
    settings: SettingsService;
  },
) {
  return async function process({ eventId }: { eventId: string }): Promise<void> {
    const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
    if (!event) return;
    const form = websiteFormSchema.parse(event.payload);
    if (event.status === "processed") {
      await enqueueFirstReplies(prisma, deps.queue(), form.submissionId);
      return;
    }
    const e164 = form.phone ? toE164(form.phone) : null;
    const at = new Date(form.submittedAt);
    try {
      await prisma.$transaction(async (tx) => {
        // Claim the event inside the transaction, so a retry after a crash never doubles the lead.
        const claim = await tx.webhookEvent.updateMany({
          where: { id: eventId, status: { not: "processed" } },
          data: { status: "processed", processedAt: new Date(), error: null },
        });
        if (!claim.count) return;
        // Lock every supplied identity in stable order before matching either identifier.
        const key = emailKey(form.email);
        const identityKeys = [
          ...(key ? [`email:${key}`] : []),
          ...(e164 ? [`phone:${e164}`] : []),
        ].sort();
        for (const identityKey of identityKeys)
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`website-identity:${identityKey}`}))`;

        const [emailMatch, phoneMatch] = await Promise.all([
          key
            ? tx.contact.findFirst({
                where: { emailKey: key, mergedIntoId: null },
                orderBy: { createdAt: "asc" },
                select: { id: true },
              })
            : null,
          e164
            ? tx.contact.findFirst({
                where: { mergedIntoId: null, phones: { some: { e164 } } },
                orderBy: { createdAt: "asc" },
                select: { id: true },
              })
            : null,
        ]);
        if (emailMatch && phoneMatch && emailMatch.id !== phoneMatch.id) {
          const triage = await tx.user.findFirst({
            where: {
              status: "active",
              isBreakGlass: false,
              roleRef: { permissions: { some: { permission: "users.manage" } } },
            },
            orderBy: { id: "asc" },
            select: { id: true },
          });
          if (!triage)
            throw new AppError("conflict", "No identity-conflict reviewer is available.");
          const conflict = await tx.intakeIdentityConflict.upsert({
            where: { provider_sourceRef: { provider: PROVIDER, sourceRef: form.submissionId } },
            create: {
              provider: PROVIDER,
              sourceRef: form.submissionId,
              emailContactId: emailMatch.id,
              phoneContactId: phoneMatch.id,
            },
            update: {},
          });
          if (!conflict.reviewTaskId) {
            const task = await tx.task.create({
              data: {
                type: "follow_up",
                title: `Review website identity conflict ${form.submissionId}`.slice(0, 200),
                dueAt: new Date(),
                priority: "high",
                source: "website_enquiry",
                sourceRef: form.submissionId,
                assigneeId: triage.id,
              },
            });
            const notification = await deps.notifications.notify(tx, {
              userId: triage.id,
              kind: "system",
              title: "Website identity conflict",
              body: `Review submission ${form.submissionId}.`,
            });
            await tx.intakeIdentityConflict.update({
              where: { id: conflict.id },
              data: { reviewTaskId: task.id, notificationId: notification.id },
            });
            await writeAudit(tx, {
              action: "website.identity_conflict",
              entity: "intake_identity_conflict",
              entityId: conflict.id,
              after: { submissionId: form.submissionId },
            });
          }
          return;
        }

        // Checked before consents are stored: a form never lifts an earlier suppression.
        const suppressed = await tx.suppression.findMany({
          where: { OR: [...(e164 ? [{ e164 }] : []), ...(key ? [{ emailKey: key }] : [])] },
          select: { channels: true },
        });
        const contact = await findOrCreateContact(tx, {
          name: form.name,
          email: form.email,
          e164,
          source: "website",
          ownerId: null,
        });
        const line = await tx.businessLine.findUnique({
          where: { id: DEFAULT_LINE_ID },
          select: { stages: true },
        });
        if (!line) throw new AppError("conflict", "The default business line is not configured.");
        const openStages = Array.isArray(line.stages)
          ? line.stages.flatMap((stage) => {
              if (!stage || typeof stage !== "object" || !("key" in stage) || !("kind" in stage))
                return [];
              return stage.kind === "open" && typeof stage.key === "string" ? [stage.key] : [];
            })
          : [];
        const existingLead = await tx.lead.findFirst({
          where: {
            contactId: contact.id,
            stage: { in: openStages },
            OR: [{ businessLineId: DEFAULT_LINE_ID }, { businessLineId: null }],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        const routing = existingLead
          ? null
          : await deps.salesRouting.route(tx, DEFAULT_LINE_ID, {
              idempotencyKey: `website-form:${form.submissionId}`,
            });
        const ownerId = existingLead?.ownerId ?? routing?.ownerId ?? null;
        if (contact.created && ownerId)
          await tx.contact.update({ where: { id: contact.id }, data: { ownerId } });

        const mergedServices = existingLead
          ? [...new Set([...existingLead.serviceInterest, ...form.services])]
          : form.services;
        const lead = existingLead
          ? await tx.lead.update({
              where: { id: existingLead.id },
              data: { serviceInterest: mergedServices, preferredChannel: form.reply },
            })
          : await tx.lead.create({
              data: {
                contactId: contact.id,
                source: "website",
                ownerId,
                businessLineId: DEFAULT_LINE_ID,
                serviceInterest: form.services,
                preferredChannel: form.reply,
                message: form.message ?? null,
                stageHistory: { create: { toStage: openStages[0] ?? "new" } },
              },
            });
        if (existingLead) {
          await tx.note.create({
            data: {
              contactId: contact.id,
              leadId: lead.id,
              body: [
                "Repeat enquiry",
                `Services: ${form.services.join(", ")}`,
                `Preferred channel: ${form.reply}`,
                ...(form.message ? [`Message: ${form.message}`] : []),
              ].join("\n"),
            },
          });
        }

        const text = evidenceText(form);
        await tx.consentWording.upsert({
          where: { key_version: { key: PROVIDER, version: form.wording.version } },
          create: { key: PROVIDER, version: form.wording.version, text },
          update: {},
        });
        const consents = await deps.consent.applyEnquiry(tx, {
          contactId: contact.id,
          leadId: lead.id,
          choice: form.reply,
          updates: form.updates,
          at,
          evidence: {
            source: PROVIDER,
            sourceRef: form.submissionId,
            wordingVersion: form.wording.version,
            wordingText: text,
          },
        });
        await writeAudit(tx, {
          action: existingLead ? "lead.repeat_enquiry" : "lead.created",
          entity: "lead",
          entityId: lead.id,
          after: {
            source: "website",
            submissionId: form.submissionId,
            contactId: contact.id,
            ownerId,
            serviceInterest: mergedServices,
            preferredChannel: form.reply,
            consentsCreated: consents.created,
            consentsRenewed: consents.renewed,
          },
        });

        const hours = await deps.settings.hours(tx);
        const savedRule = routing
          ? null
          : await tx.salesRoutingRule.findUnique({ where: { businessLineId: DEFAULT_LINE_ID } });
        const firstResponseHours =
          routing?.firstResponseHours ?? savedRule?.firstResponseHours ?? 2;
        const ownerProfile = ownerId
          ? await tx.user.findUnique({
              where: { id: ownerId },
              select: {
                shiftStart: true,
                shiftEnd: true,
                workingDays: true,
                team: { select: { shiftStart: true, shiftEnd: true, workingDays: true } },
              },
            })
          : null;
        const effectiveProfile = ownerProfile
          ? {
              shiftStart:
                ownerProfile.shiftStart ?? ownerProfile.team?.shiftStart ?? hours.staffShift.start,
              shiftEnd:
                ownerProfile.shiftEnd ?? ownerProfile.team?.shiftEnd ?? hours.staffShift.end,
              workingDays: ownerProfile.workingDays.length
                ? ownerProfile.workingDays
                : (ownerProfile.team?.workingDays ?? hours.staffShift.days),
            }
          : undefined;
        const dueAt = addWorkingHours(at, firstResponseHours, hours, effectiveProfile);
        const escalateAt = addWorkingHours(dueAt, 2, hours, effectiveProfile);
        const taskAssigneeId = ownerId ?? routing?.triageAssigneeId;
        const existingTask = await tx.task.findFirst({
          where: { leadId: lead.id, status: "open", source: "website_enquiry" },
          orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        });
        if (
          (form.reply === "phone" || form.reply === "email") &&
          suppressed.length === 0 &&
          taskAssigneeId
        ) {
          const taskData = {
            type: form.reply === "phone" ? "callback" : "follow_up",
            title: form.reply === "phone" ? "Call back" : "Reply by email",
            assigneeId: taskAssigneeId,
            contactId: contact.id,
            leadId: lead.id,
            priority: "high",
            source: "website_enquiry",
            sourceRef: form.submissionId,
          } as const;
          if (existingTask) {
            await tx.task.update({
              where: { id: existingTask.id },
              data: {
                ...taskData,
                dueAt: existingTask.dueAt < dueAt ? existingTask.dueAt : dueAt,
                escalateAt:
                  existingTask.escalateAt && existingTask.escalateAt < escalateAt
                    ? existingTask.escalateAt
                    : escalateAt,
              },
            });
          } else await tx.task.create({ data: { ...taskData, dueAt, escalateAt } });
        } else if (
          form.reply === "whatsapp" &&
          existingTask &&
          existingTask.dueAt > new Date() &&
          !existingTask.escalationAlertedAt
        ) {
          await tx.task.update({
            where: { id: existingTask.id },
            data: { status: "done", completedAt: new Date() },
          });
          await writeAudit(tx, {
            action: "task.superseded",
            entity: "task",
            entityId: existingTask.id,
            after: { submissionId: form.submissionId, channel: "whatsapp" },
          });
        }

        if (suppressed.length)
          await ensureOwnerTask(tx, {
            leadId: lead.id,
            title: SUPPRESSED_FORM_TASK,
            assigneeId: taskAssigneeId,
            dueAt,
            escalateAt,
            priority: "high",
            source: "website_enquiry",
            sourceRef: form.submissionId,
          });
        if (form.phone && !e164 && form.reply !== "email")
          await ensureOwnerTask(tx, {
            leadId: lead.id,
            title: BAD_PHONE_TASK,
            assigneeId: taskAssigneeId,
            dueAt,
            escalateAt,
            priority: "high",
            source: "website_enquiry",
            sourceRef: form.submissionId,
          });
        if (form.reply === "whatsapp" && e164 && suppressed.length === 0) {
          const flow = await tx.whatsappEnquiryFlow.create({
            data: {
              sourceRef: form.submissionId,
              leadId: lead.id,
              contactId: contact.id,
              address: e164,
            },
          });
          await tx.whatsappEnquiryAttempt.create({
            data: { flowId: flow.id, kind: "first_reply" },
          });
          await tx.whatsappAutoSend.createMany({
            data: [
              {
                leadId: lead.id,
                contactId: contact.id,
                kind: "first_reply",
                e164,
                sourceRef: form.submissionId,
              },
            ],
            skipDuplicates: true,
          });
        }
        const recipients = existingLead
          ? ownerId
            ? [ownerId]
            : []
          : (routing?.notificationUserIds ?? []);
        for (const userId of [...new Set(recipients)])
          await deps.notifications.notify(tx, {
            userId,
            kind: "lead_assigned",
            title: `${existingLead ? "Repeat" : "New"} website enquiry: ${form.name}`,
            body: `Prefers ${form.reply === "phone" ? "a phone call" : form.reply === "whatsapp" ? "WhatsApp" : "email"}.`,
            link: leadLink(lead.id),
          });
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
    // Never inside the transaction: Meta is called only by the job, after the commit. If this
    // throws, pg-boss retries the job, which then re-enqueues the pending reply above.
    await enqueueFirstReplies(prisma, deps.queue(), form.submissionId);
  };
}
