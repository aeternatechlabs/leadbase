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
import { pickAssignee } from "../modules/assignment/service.js";
import type { ConsentService } from "../modules/consent/service.js";
import { findOrCreateContact } from "../modules/contacts/service.js";
import { leadLink } from "../modules/leads/service.js";
import type { NotificationService } from "../modules/notifications/service.js";

// POST /webhooks/website-form (MASTER-PLAN §4.3, §11.1). The website's Server Action signs
// `${timestamp}.${rawBody}` with HMAC-SHA256 and WEBSITE_FORM_SECRET. We verify, store the raw
// payload in webhook_events under a unique key, reply 200 and process it in a job (§4.1).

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

/** What the website sends. `wording` is the exact text shown, versioned, kept as evidence (§3.1). */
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
    // the customer, so the lead is kept without the phone and its owner gets a task (§11.1).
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
      // A retried submission is acknowledged but never processed twice (§4.1).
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
 * Processes one stored submission (§11.1): match or create the contact, create the lead, store the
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
  deps: { consent: ConsentService; notifications: NotificationService; queue: () => JobQueue },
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
        // Checked before the consents are stored: a form never lifts a suppression (§11.1 step 10).
        const key = emailKey(form.email);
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
        const ownerId = contact.ownerId ?? (await pickAssignee(tx));
        if (contact.created && ownerId) {
          await tx.contact.update({ where: { id: contact.id }, data: { ownerId } });
        }
        const lead = await tx.lead.create({
          data: {
            contactId: contact.id,
            source: "website",
            ownerId,
            serviceInterest: form.services,
            preferredChannel: form.reply,
            message: form.message ?? null,
            stageHistory: { create: { toStage: "new" } },
          },
        });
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
        if (!contact.created) {
          await tx.note.create({
            data: {
              contactId: contact.id,
              leadId: lead.id,
              body: "Repeat enquiry from the website form. Matched an existing contact by phone or email.",
            },
          });
        }
        await writeAudit(tx, {
          action: "lead.created",
          entity: "lead",
          entityId: lead.id,
          after: {
            source: "website",
            submissionId: form.submissionId,
            contactId: contact.id,
            matchedExisting: !contact.created,
            ownerId,
            consentsCreated: consents.created,
            consentsRenewed: consents.renewed,
          },
        });
        // The reply flow (§11.1 steps 6–10). Only a WhatsApp choice starts automatic messages.
        if (suppressed.length)
          await ensureOwnerTask(tx, { leadId: lead.id, title: SUPPRESSED_FORM_TASK });
        if (form.phone && !e164 && form.reply !== "email")
          await ensureOwnerTask(tx, { leadId: lead.id, title: BAD_PHONE_TASK });
        // Any existing suppression blocks automatic action from a new form. A person confirms the
        // customer's intent through an allowed channel before lifting it by hand (§11.1 step 10).
        if (form.reply === "whatsapp" && e164 && suppressed.length === 0)
          await tx.whatsappAutoSend.create({
            data: {
              leadId: lead.id,
              contactId: contact.id,
              kind: "first_reply",
              e164,
              sourceRef: form.submissionId,
            },
          });
        if (ownerId) {
          await deps.notifications.notify(tx, {
            userId: ownerId,
            kind: "lead_assigned",
            title: `New website enquiry: ${form.name}`,
            body: `Prefers ${form.reply === "phone" ? "a phone call" : form.reply === "whatsapp" ? "WhatsApp" : "email"}.`,
            link: leadLink(lead.id),
          });
        }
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
