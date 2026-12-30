import type { createSalesRoutingService } from "../sales-routing/service.js";
import type { createSettingsService } from "../settings/service.js";
import type { createConsentService } from "../consent/service.js";
import type { createNotificationService } from "../notifications/service.js";
import type { createSourcingService } from "../sourcing/service.js";
import type { createOperationsService } from "../operations/service.js";
import { createHash, randomInt } from "node:crypto";
import type { PrismaClient, Prisma, ColdMailbox, ColdEmailSettings, Prospect } from "@leadbase/db";
import { consentChannels, istDate, can, type ConsentChannel } from "@leadbase/shared";
import { AppError } from "../../lib/errors.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import type { AuthContext } from "../auth/types.js";

import { addWorkingHours } from "../sales-routing/rules.js";
import {
  allowance,
  shouldPause,
  dayMs,
  eligible,
  inWindow,
  matches,
  stepsSchema,
  render,
  plain,
} from "./rules.js";
import { messageId, transport, type Transport, type Inbound } from "./transport.js";

type Tx = Prisma.TransactionClient;
type Deps = {
  salesRouting: ReturnType<typeof createSalesRoutingService>;
  settings: ReturnType<typeof createSettingsService>;
  consent: ReturnType<typeof createConsentService>;
  notifications: ReturnType<typeof createNotificationService>;
  sourcing: ReturnType<typeof createSourcingService>;
  operations: ReturnType<typeof createOperationsService>;
};
const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('cold-email.send'))`;
const startOfDay = (now: Date) => new Date(istDate(now) + "T00:00:00+05:30");
const bounceReason = "Hard bounces above 3% over the last seven days";
const companyName = "Aeterna Tech Labs";
export function createColdEmailService(db: PrismaClient, deps: Deps, mail: Transport = transport) {
  async function checkPause(box: ColdMailbox, now: Date) {
    const where = {
      mailboxId: box.id,
      sentAt: { gte: new Date(+now - 7 * dayMs) },
      status: { in: ["sent", "bounce"] },
    };
    const count = await db.coldMessage.count({ where });
    if (count < 20) return false;
    const bounced = await db.coldMessage.count({ where: { ...where, bouncedAt: { not: null } } });
    if (!shouldPause(count, bounced)) return false;
    const paused = await db.coldMailbox.updateMany({
      where: { id: box.id, pausedReason: null },
      data: { pausedReason: bounceReason },
    });
    if (paused.count)
      await deps.operations.alertAdmins(
        "cold-pause:" + box.id + ":" + istDate(now),
        "Cold mailbox paused",
        bounceReason,
      );
    return true;
  }
  async function allowed(
    tx: Tx,
    p: Prospect,
    address: string,
    config: ColdEmailSettings,
    now: Date,
  ) {
    return (
      p.operation === "email" &&
      p.status === "pool" &&
      p.emailKey === address &&
      eligible(address, p.domain, config.namedAllowed, now) &&
      !(await deps.consent.isSuppressed(tx, p, "email"))
    );
  }
  async function reserve(id: string, now: Date) {
    return db.$transaction(
      async (tx) => {
        await lock(tx);
        const config = await tx.coldEmailSettings.findUnique({ where: { id: "email" } });
        const box = await tx.coldMailbox.findUniqueOrThrow({ where: { id } });
        if (
          !config?.postalAddress ||
          box.pausedReason ||
          (box.nextSendAt && box.nextSendAt > now) ||
          !inWindow(config, (await deps.settings.hours(tx)).holidays, now)
        )
          return;
        const today = startOfDay(now);
        const tomorrow = new Date(+today + dayMs);
        const count = await tx.coldMessage.count({
          where: { mailboxId: id, sentAt: { gte: today, lt: tomorrow }, status: { not: "retry" } },
        });
        if (count >= allowance(box.startedAt, box.dailyCap, now)) return;
        const lines = await tx.businessLine.findMany({
          where: { active: true },
          select: { id: true },
        });
        const businessLineId = { in: lines.map((line) => line.id) };
        let seq = await tx.coldSequence.findFirst({
          where: {
            mailboxId: id,
            status: "active",
            dueAt: { lte: now },
            campaign: { status: "active", businessLineId },
            nextStep: { gt: 0 },
          },
          include: { prospect: true, messages: { orderBy: { step: "asc" } } },
          orderBy: { dueAt: "asc" },
        });
        if (!seq) {
          const campaigns = await tx.coldCampaign.findMany({
            where: { status: "active", dailyNew: { gt: 0 }, businessLineId },
            orderBy: { createdAt: "asc" },
          });
          for (const campaign of campaigns) {
            if (
              (await tx.coldSequence.count({
                where: { campaignId: campaign.id, startedAt: { gte: today, lt: tomorrow } },
              })) >= campaign.dailyNew
            )
              continue;
            const prospects = await tx.prospect.findMany({
              where: {
                businessLineId: campaign.businessLineId,
                status: "pool",
                operation: "email",
                emailKey: { not: null },
                coldSequence: null,
              },
              orderBy: { createdAt: "asc" },
            });
            const used = new Set(
              (
                await tx.coldSequence.findMany({
                  where: {
                    address: { in: prospects.flatMap((p) => (p.emailKey ? [p.emailKey] : [])) },
                  },
                  select: { address: true },
                })
              ).map((s) => s.address),
            );
            for (const prospect of prospects) {
              const address = prospect.emailKey;
              if (!address) continue;
              if (
                used.has(address) ||
                !matches(prospect, campaign) ||
                !(await allowed(tx, prospect, address, config, now))
              )
                continue;
              seq = await tx.coldSequence.create({
                data: {
                  campaignId: campaign.id,
                  mailboxId: id,
                  prospectId: prospect.id,
                  address,
                  startedAt: now,
                  dueAt: now,
                  subject: render(campaign.subject, prospect, box.senderName),
                  steps: campaign.steps as Prisma.InputJsonValue,
                },
                include: { prospect: true, messages: true },
              });
              break;
            }
            if (seq) break;
          }
        }
        if (!seq) return;
        if (!(await allowed(tx, seq.prospect, seq.address, config, now))) {
          await tx.coldSequence.update({ where: { id: seq.id }, data: { status: "stopped" } });
          return;
        }
        const steps = stepsSchema.parse(seq.steps);
        const step = steps[seq.nextStep];
        if (!step) throw new AppError("conflict", "Missing email step.");
        const subject = seq.nextStep ? "Re: " + seq.subject : seq.subject;
        const addressPrefix = companyName + ", ";
        const postalAddress = config.postalAddress.startsWith(addressPrefix)
          ? config.postalAddress.slice(addressPrefix.length)
          : config.postalAddress;
        const text = [
          render(step.body, seq.prospect, box.senderName, seq.address),
          "",
          ...(box.senderName === companyName ? [] : [box.senderName]),
          companyName,
          postalAddress,
          "Reply 'unsubscribe' and we won't email you again.",
        ].join("\n");
        if (!plain(text) || !plain(subject) || /[\r\n]/.test(subject) || !subject.trim()) {
          await tx.coldSequence.update({
            where: { id: seq.id },
            data: { status: "invalid_content" },
          });
          return;
        }
        const letter = {
          id: messageId(box),
          subject,
          text,
          to: seq.address,
          references: seq.messages.filter((m) => m.status === "sent").map((m) => m.id),
        };
        // Commit a unique reservation before touching SMTP. An ambiguous disconnect cannot duplicate delivery.
        await tx.coldMessage.create({
          data: {
            id: letter.id,
            mailboxId: id,
            sequenceId: seq.id,
            step: seq.nextStep,
            status: "sending",
            sentAt: now,
          },
        });
        await tx.coldSequence.update({ where: { id: seq.id }, data: { status: "sending" } });
        await tx.coldMailbox.update({
          where: { id },
          data: { nextSendAt: new Date(+now + randomInt(4, 13) * 60000) },
        });
        return { box, seq, letter, steps, step };
      },
      { timeout: 20000 },
    );
  }
  async function suppress(tx: Tx, address: string, reason: string) {
    if (
      !(await tx.suppression.findFirst({
        where: { emailKey: address, channels: { has: "email" } },
      }))
    )
      await tx.suppression.create({ data: { emailKey: address, channels: ["email"], reason } });
    await tx.coldSequence.update({ where: { address }, data: { status: reason } });
    await tx.prospect.updateMany({
      where: { operation: "email", emailKey: address, status: "pool" },
      data: { status: "closed", closedReason: reason },
    });
  }
  async function sendOne(box: ColdMailbox, now: Date) {
    if (await checkPause(box, now)) return;
    const claim = await reserve(box.id, now);
    if (!claim) return;
    const { seq, letter, steps, step } = claim;
    // A queued reply or suppression may have committed while this worker was reserving the slot.
    const current = await db.coldSequence.findUniqueOrThrow({
      where: { id: seq.id },
      include: {
        prospect: true,
        campaign: true,
        mailbox: true,
      },
    });
    const config = await db.coldEmailSettings.findUniqueOrThrow({ where: { id: "email" } });
    const canDeliver =
      current.status === "sending" &&
      current.campaign.status === "active" &&
      !current.mailbox.pausedReason &&
      Boolean(
        await db.businessLine.count({
          where: { id: current.campaign.businessLineId, active: true },
        }),
      ) &&
      (await allowed(db, current.prospect, current.address, config, now));
    const status = canDeliver
      ? await mail.send(claim.box, letter).catch(() => "unknown" as const)
      : "retry";
    await db.$transaction(async (tx) => {
      await lock(tx);
      await tx.coldMessage.update({
        where: { id: letter.id },
        data: { status, ...(status === "bounce" ? { bouncedAt: now } : {}) },
      });
      if (status === "bounce") return suppress(tx, seq.address, "bounce");
      if (status === "retry") {
        await tx.coldMessage.delete({ where: { id: letter.id } });
        if (!seq.nextStep) {
          await tx.coldSequence.deleteMany({ where: { id: seq.id, status: "sending" } });
          return;
        }
      }
      const nextStep = seq.nextStep + (status === "sent" ? 1 : 0);
      const next = steps[nextStep];
      const dueAt = next ? new Date(+now + (next.day - step.day) * dayMs) : now;
      await tx.coldSequence.updateMany({
        where: { id: seq.id, status: "sending" },
        data: {
          status: status === "unknown" ? "uncertain" : next ? "active" : "finished",
          nextStep,
          dueAt,
        },
      });
    });
    if (status === "bounce") await checkPause(box, now);
    if (status === "unknown")
      await deps.operations.alertAdmins(
        "cold-uncertain:" + letter.id,
        "Confirm the mailbox delivery result",
        "The SMTP server disconnected before confirmation. Sending is stopped for this address to prevent duplicates.",
      );
  }

  async function recoverInterruptedSends(now: Date) {
    const recovered = await db.$transaction(async (tx) => {
      await lock(tx);
      const stale = await tx.coldMessage.findMany({
        where: { status: "sending", sentAt: { lt: new Date(+now - 10 * 60_000) } },
        select: { id: true, sequenceId: true },
        take: 100,
      });
      if (!stale.length) return [];
      await tx.coldMessage.updateMany({
        where: { id: { in: stale.map((message) => message.id) } },
        data: { status: "unknown" },
      });
      await tx.coldSequence.updateMany({
        where: { id: { in: stale.map((message) => message.sequenceId) }, status: "sending" },
        data: { status: "uncertain" },
      });
      return stale;
    });
    for (const message of recovered)
      await deps.operations.alertAdmins(
        "cold-uncertain:" + message.id,
        "Confirm the mailbox delivery result",
        "The sending worker stopped before recording the delivery result. Automatic sending is stopped for this address.",
      );
  }

  async function receive(
    box: ColdMailbox,
    validity: string,
    uid: number,
    input: Inbound,
    now: Date,
  ) {
    const hours = await deps.settings.hours();
    const bounced = await db.$transaction(async (tx) => {
      await lock(tx);
      const cursor = await tx.coldMailbox.findUniqueOrThrow({ where: { id: box.id } });
      if (cursor.uidValidity === validity && cursor.lastUid >= uid) return;
      await tx.coldMailbox.update({
        where: { id: box.id },
        data: { uidValidity: validity, lastUid: uid },
      });
      if (input.type === "automatic" || input.type === "dmarc") return;
      const matched = await tx.coldMessage.findFirst({
        where: { mailboxId: box.id, id: { in: input.refs } },
        orderBy: { step: "desc" },
      });
      const seq = await tx.coldSequence.findFirst({
        where: {
          mailboxId: box.id,
          ...(matched ? { id: matched.sequenceId } : { address: input.sender ?? "" }),
        },
        include: { prospect: true },
      });
      if (!seq || seq.status === "do_not_contact") return;
      const p = seq.prospect;
      const senderMatchesAddress = input.sender === seq.address;
      if (input.type === "stop") {
        if (senderMatchesAddress) await stop(tx, p, seq.address, { actorId: null });
        return;
      }
      if (input.type === "unsubscribe") {
        if (senderMatchesAddress) await suppress(tx, seq.address, "unsubscribe");
        return;
      }
      if (seq.status === "stopped") return;
      if (input.type === "bounce") {
        if (input.sender && input.sender !== seq.address) return;
        const message =
          matched ??
          (await tx.coldMessage.findFirst({
            where: { sequenceId: seq.id },
            orderBy: { step: "desc" },
          }));
        if (message)
          await tx.coldMessage.updateMany({
            where: { id: message.id, bouncedAt: null },
            data: { status: "bounce", bouncedAt: now },
          });
        await suppress(tx, seq.address, "bounce");
        return true;
      }
      const id = createHash("sha256")
        .update(box.id + ":" + (input.id ?? [validity, uid].join(":")))
        .digest("hex");
      if (await tx.coldReply.findUnique({ where: { id } })) return;
      await tx.coldSequence.update({ where: { id: seq.id }, data: { status: "replied" } });
      const route = await deps.salesRouting.route(tx, p.businessLineId, {
        idempotencyKey: "cold:" + id,
      });
      const assigneeId = route.triageAssigneeId;
      const receivedAt =
        input.received && input.received >= seq.startedAt && input.received <= now
          ? input.received
          : now;
      await tx.coldReply.create({
        data: {
          id,
          sequenceId: seq.id,
          text: input.text,
          senderMatchesAddress,
          receivedAt,
          assigneeId,
        },
      });
      await tx.prospect.updateMany({
        where: { id: p.id, status: "pool" },
        data: { ownerId: assigneeId, lastActivityAt: now },
      });
      const title = ("Reply to " + p.name).slice(0, 199);
      await tx.task.create({
        data: {
          title,
          assigneeId,
          type: "follow_up",
          dueAt: addWorkingHours(now, route.firstResponseHours, hours),
          priority: "high",
          source: "cold_email",
          sourceRef: id,
          contactId: p.convertedContactId,
          leadId: p.convertedLeadId,
        },
      });
      for (const userId of route.notificationUserIds)
        await deps.notifications.notify(tx, {
          userId,
          kind: "system",
          title,
          body: seq.address,
          link: "/cold-email/?reply=" + encodeURIComponent(id),
        });
    });
    if (bounced) await checkPause(box, now);
  }
  async function stop(tx: Tx, p: Prospect, address: string, meta: AuditMeta) {
    const reason = "Stop contacting us";
    const contact = await tx.contact.findFirst({
      where: {
        OR: [{ emailKey: address }, ...(p.e164 ? [{ phones: { some: { e164: p.e164 } } }] : [])],
        mergedIntoId: null,
      },
    });
    if (contact) await deps.consent.stopAll(contact.id, reason, meta, tx);
    await tx.suppression.create({
      data: {
        emailKey: address,
        e164: p.e164,
        channels: [...consentChannels],
        reason,
        createdById: meta.actorId,
      },
    });
    await tx.prospect.updateMany({
      where: {
        OR: [{ emailKey: address }, ...(p.e164 ? [{ e164: p.e164 }] : [])],
        status: { notIn: ["closed", "converted"] },
      },
      data: { status: "closed", closedReason: "do_not_contact" },
    });
    await tx.coldSequence.update({ where: { address }, data: { status: "do_not_contact" } });
    await tx.coldReply.updateMany({ where: { sequence: { address } }, data: { action: "stop" } });
  }
  return {
    async send(now = new Date()) {
      return deps.operations.runOnce(
        "cold-email.send",
        async () => {
          await recoverInterruptedSends(now);
          const boxes = await db.coldMailbox.findMany({ where: { pausedReason: null } });
          for (const box of boxes) await sendOne(box, now);
        },
        now,
      );
    },
    async read(now = new Date()) {
      return deps.operations.runOnce(
        "cold-email.read",
        async () => {
          let failed = false;
          for (const box of await db.coldMailbox.findMany()) {
            try {
              await mail.read(box, (validity, uid, msg) => receive(box, validity, uid, msg, now));
            } catch {
              failed = true;
            }
          }
          if (failed) throw new Error("Cold mailbox read failed.");
        },
        now,
      );
    },
    async act(
      auth: AuthContext,
      id: string,
      action: "interested" | "consent" | "stop",
      channels: ConsentChannel[],
      meta: AuditMeta,
      now = new Date(),
    ) {
      return db.$transaction(async (tx) => {
        await lock(tx);
        const reply = await tx.coldReply.findUniqueOrThrow({
          where: { id },
          include: { sequence: { include: { prospect: true } } },
        });
        if (reply.assigneeId !== auth.user.id || !can(auth.permissions, "leads.write"))
          throw new AppError("forbidden", "Only the assigned salesperson can process this reply.");
        const { prospect: p, address } = reply.sequence;
        if (action === "stop") {
          if (reply.action !== "stop") await stop(tx, p, address, meta);
        } else {
          if (p.status === "closed" || reply.action === "stop")
            throw new AppError("conflict", "This prospect is closed.");
          if (action === "interested" && !p.convertedLeadId) {
            if (
              p.operation !== "email" ||
              p.status !== "pool" ||
              (await deps.consent.isSuppressed(tx, p, "email"))
            )
              throw new AppError("conflict", "This prospect is no longer eligible.");
            const route = await deps.salesRouting.route(tx, p.businessLineId, {
              idempotencyKey: "cold:" + reply.id,
            });
            await tx.prospect.update({ where: { id: p.id }, data: { qualifiedAt: now } });
            const converted = await deps.sourcing.convertProspect(
              tx,
              p,
              route.ownerId,
              auth.user.id,
              meta,
            );
            await tx.task.updateMany({
              where: { source: "cold_email", sourceRef: id },
              data: { contactId: converted.contactId, leadId: converted.leadId },
            });
          }
          if (action === "consent") {
            if (!reply.senderMatchesAddress)
              throw new AppError(
                "conflict",
                "Consent requires a reply from the original recipient address.",
              );
            if (reply.receivedAt.getTime() + 7 * dayMs <= now.getTime())
              throw new AppError("conflict", "The seven-day enquiry consent window has expired.");
            if (channels.some((channel) => channel !== "email") && !p.e164)
              throw new AppError(
                "conflict",
                "The reply needs a known phone number for the selected channels.",
              );
            if (!channels.length)
              throw new AppError("conflict", "Select the channels explicitly requested.");
            let contactId = p.convertedContactId;
            if (!contactId) {
              const contact = await tx.contact.findFirst({
                where: {
                  mergedIntoId: null,
                  OR: [
                    { emailKey: address },
                    ...(p.e164 ? [{ phones: { some: { e164: p.e164 } } }] : []),
                  ],
                },
              });
              contactId =
                contact?.id ??
                (
                  await tx.contact.create({
                    data: {
                      name: p.name,
                      isOrganization: true,
                      email: address,
                      emailKey: address,
                      ownerId: auth.user.id,
                      source: "cold_email",
                      phones: p.e164
                        ? { create: { e164: p.e164, primary: true, label: "work" } }
                        : undefined,
                    },
                  })
                ).id;
            }
            for (const channel of channels)
              if (await deps.consent.isSuppressed(tx, p, channel))
                throw new AppError("conflict", "Channel suppressed.");
            const requested = channels.filter((channel) => !reply.channels.includes(channel));
            await deps.consent.record(tx, {
              contactId,
              leadId: p.convertedLeadId,
              at: reply.receivedAt,
              replyExpiry: new Date(+reply.receivedAt + 7 * dayMs),
              channels: requested,
              evidence: {
                source: "cold_email_reply",
                sourceRef: id,
                wordingVersion: "reply-v1",
                wordingText: reply.text,
              },
            });
          }
        }
        await tx.coldReply.update({
          where: { id },
          data: { action, channels: { push: channels.filter((c) => !reply.channels.includes(c)) } },
        });
        await writeAudit(tx, {
          ...meta,
          action: "cold_email." + action,
          entity: "cold_reply",
          entityId: id,
          after: { channels },
        });
      });
    },
  };
}
