import type { Prisma, PrismaClient } from "@leadbase/db";
import { handoffReasonLabels, type HandoffReason } from "@leadbase/shared";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { publish } from "../../lib/events.js";
import { AppError, notFound } from "../../lib/errors.js";
import { escapeHtml, type Mailer } from "../../lib/mailer.js";
import { pickAssignee } from "../assignment/service.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import { isWithinHours } from "../whatsapp/rules.js";

type Tx = Prisma.TransactionClient;

export const inboxLink = (conversationId: string) => `/inbox/?c=${conversationId}`;

/**
 * Handoffs from the AI to a person (MASTER-PLAN §11.2 step 6): round-robin among on-duty users who
 * can reply in the inbox, an in-app alert, and escalation to admins if nobody accepts within the
 * configured minutes (default 30) during business hours.
 */
export function createHandoffService(
  prisma: PrismaClient,
  deps: { settings: SettingsService; notifications: NotificationService; mailer: Mailer },
) {
  return {
    /**
     * Opens a handoff and switches the conversation to human mode. If the conversation already has
     * an open handoff, that one stays and no new alert is sent.
     */
    async open(
      tx: Tx,
      input: { conversationId: string; reason: HandoffReason; detail?: string | null },
    ) {
      const existing = await tx.handoff.findFirst({
        where: { conversationId: input.conversationId, status: { in: ["open", "accepted"] } },
      });
      if (existing) return { handoff: existing, created: false };

      const conversation = await tx.conversation.findUniqueOrThrow({
        where: { id: input.conversationId },
        include: { contact: { select: { name: true, ownerId: true } } },
      });
      const assigneeId =
        conversation.assigneeId ??
        (await pickAssignee(tx, { permission: "inbox.reply", pool: "handoff" }));
      const handoff = await tx.handoff.create({
        data: {
          conversationId: input.conversationId,
          reason: input.reason,
          detail: input.detail?.slice(0, 500) ?? null,
          assigneeId,
        },
      });
      await tx.conversation.update({
        where: { id: input.conversationId },
        data: { status: "human", assigneeId },
      });
      await writeAudit(tx, {
        action: "handoff.opened",
        entity: "conversation",
        entityId: input.conversationId,
        after: { handoffId: handoff.id, reason: input.reason, assigneeId },
      });
      if (assigneeId) {
        await deps.notifications.notify(tx, {
          userId: assigneeId,
          kind: "handoff_assigned",
          title: `WhatsApp handoff: ${conversation.contact.name}`,
          body: handoffReasonLabels[input.reason],
          link: inboxLink(input.conversationId),
        });
      }
      return { handoff, created: true };
    },

    /** The assignee (or anyone who can reply) takes the conversation; stops the escalation clock. */
    async accept(handoffId: string, userId: string, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const h = await tx.handoff.findUnique({ where: { id: handoffId } });
        if (!h) throw notFound("Handoff");
        if (h.status !== "open") throw new AppError("conflict", "This handoff was already taken.");
        const updated = await tx.handoff.update({
          where: { id: handoffId },
          data: { status: "accepted", acceptedAt: new Date(), assigneeId: userId },
        });
        await tx.conversation.update({
          where: { id: h.conversationId },
          data: { assigneeId: userId, status: "human" },
        });
        await writeAudit(tx, {
          ...meta,
          action: "handoff.accepted",
          entity: "conversation",
          entityId: h.conversationId,
          after: { handoffId },
        });
        await publish(tx, {
          userId,
          type: "conversation.changed",
          data: { id: h.conversationId },
        });
        return updated;
      });
    },

    /** Ends any open handoff when a person hands the conversation back to the AI or closes it. */
    async resolveFor(tx: Tx, conversationId: string) {
      await tx.handoff.updateMany({
        where: { conversationId, status: { in: ["open", "accepted"] } },
        data: { status: "resolved", resolvedAt: new Date() },
      });
    },

    /**
     * The escalation sweep (§11.2, §14): open handoffs older than the limit, during business
     * hours, are escalated once to every admin, in the app and by email. Runs every minute in the
     * worker, so it keeps working if n8n is down (§4.1).
     */
    async escalateOverdue(now = new Date()) {
      const [ai, hours] = await Promise.all([deps.settings.ai(), deps.settings.hours()]);
      if (!isWithinHours(hours.support, now)) return 0;
      const cutoff = new Date(now.getTime() - ai.escalateAfterMinutes * 60_000);
      const overdue = await prisma.handoff.findMany({
        where: { status: "open", escalatedAt: null, createdAt: { lte: cutoff } },
        include: {
          conversation: { select: { id: true, contact: { select: { name: true } } } },
          assignee: { select: { name: true } },
        },
      });
      if (!overdue.length) return 0;
      const admins = await prisma.user.findMany({
        where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
        select: { id: true, email: true },
      });
      let count = 0;
      for (const h of overdue) {
        const labels: Partial<Record<string, string>> = handoffReasonLabels;
        const reason = labels[h.reason] ?? h.reason;
        const who = h.assignee?.name ?? "nobody";
        const name = h.conversation.contact.name;
        const claimed = await prisma.$transaction(async (tx) => {
          const c = await tx.handoff.updateMany({
            where: { id: h.id, status: "open", escalatedAt: null },
            data: { escalatedAt: now },
          });
          if (!c.count) return false;
          for (const a of admins) {
            await deps.notifications.notify(tx, {
              userId: a.id,
              kind: "handoff_escalated",
              title: `Waiting over ${ai.escalateAfterMinutes} min: ${name}`,
              body: `${reason}. Assigned to ${who}.`,
              link: inboxLink(h.conversationId),
            });
          }
          await writeAudit(tx, {
            action: "handoff.escalated",
            entity: "conversation",
            entityId: h.conversationId,
            after: { handoffId: h.id },
          });
          return true;
        });
        if (!claimed) continue;
        count++;
        if (admins.length) {
          // Email after commit; a mail failure must not undo the in-app escalation.
          await deps.mailer
            .send({
              to: admins.map((a) => a.email),
              subject: `WhatsApp handoff waiting: ${name}`,
              text: `A WhatsApp conversation with ${name} handed to the team has not been picked up in ${ai.escalateAfterMinutes} minutes.

Reason: ${reason}
Assigned to: ${who}

Open the inbox in Leadbase to reply.`,
              html: `<p>A WhatsApp conversation with ${escapeHtml(name)} handed to the team has not been picked up in ${ai.escalateAfterMinutes} minutes.</p><p>Reason: ${escapeHtml(reason)}<br>Assigned to: ${escapeHtml(who)}</p><p>Open the inbox in Leadbase to reply.</p>`,
            })
            .catch(() => undefined);
        }
      }
      return count;
    },
  };
}

export type HandoffService = ReturnType<typeof createHandoffService>;
