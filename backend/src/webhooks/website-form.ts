import { createHmac } from "node:crypto";
import type { PrismaClient } from "@leadbase/db";
import { replyChoiceSchema, serviceSlugSchema } from "@leadbase/shared";
import express, { Router } from "express";
import { z } from "zod";
import { writeAudit } from "../lib/audit.js";
import { safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import { toE164 } from "../lib/phone.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { handler } from "../http/handler.js";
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
    if (v.phone && !toE164(v.phone)) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: "Not a valid phone number." });
    }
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
export function createWebsiteFormProcessor(
  prisma: PrismaClient,
  deps: { consent: ConsentService; notifications: NotificationService },
) {
  return async function process({ eventId }: { eventId: string }): Promise<void> {
    const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
    if (!event || event.status === "processed") return;
    const form = websiteFormSchema.parse(event.payload);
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
  };
}
