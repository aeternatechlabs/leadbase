import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  consentChannels,
  type ConsentChannel,
  type LeadStage,
  type ReplyChoice,
} from "@leadbase/shared";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { SettingsService } from "../settings/service.js";
import { closeSamePhone } from "../sourcing/outcomes.js";
import {
  channelStatus,
  enquiryRenewals,
  planEnquiry,
  stageUpgrades,
  type ChannelStatus,
} from "./rules.js";

type Tx = Prisma.TransactionClient;

/** The evidence stored with every consent, so it can go to TRAI's Consent Register later (§3.1). */
export type ConsentEvidence = {
  source: string;
  sourceRef: string | null;
  wordingVersion: string;
  wordingText: string;
};

export function createConsentService(prisma: PrismaClient, settings: SettingsService) {
  async function existing(tx: Tx, contactId: string, leadId?: string) {
    return tx.consent.findMany({
      where: { contactId, leadId },
      select: {
        id: true,
        channel: true,
        purpose: true,
        basis: true,
        expiresAt: true,
        withdrawnAt: true,
      },
    });
  }

  return {
    /**
     * Applies a website enquiry (§3.1, §3.5): new consents for the chosen channel, the updates box,
     * and renewal of the contact's existing enquiry consents. Returns how many were created and renewed.
     */
    async applyEnquiry(
      tx: Tx,
      input: {
        contactId: string;
        leadId: string;
        choice: ReplyChoice;
        updates: boolean;
        at: Date;
        evidence: ConsentEvidence;
      },
    ) {
      const rules = await settings.compliance(tx);
      const plan = planEnquiry(
        { choice: input.choice, updates: input.updates, at: input.at },
        await existing(tx, input.contactId),
        rules,
      );
      for (const c of plan.create) {
        await tx.consent.create({
          data: {
            contactId: input.contactId,
            leadId: input.leadId,
            ...c,
            ...input.evidence,
            grantedAt: input.at,
          },
        });
      }
      for (const r of plan.renew) {
        await tx.consent.update({
          where: { id: r.id },
          data: {
            expiresAt: r.expiresAt,
            renewedAt: input.at,
            renewedBy: `${input.evidence.source}:${input.evidence.sourceRef ?? ""}`,
          },
        });
      }
      return { created: plan.create.length, renewed: plan.renew.length };
    },

    /**
     * An inbound WhatsApp message or an email from the customer (§3.1): extends existing enquiry
     * consents only. Used from Phase 4; kept here so the rule has one home.
     */
    async renewFromMessage(tx: Tx, contactId: string, at: Date, event: string) {
      const rules = await settings.compliance(tx);
      const renewals = enquiryRenewals(await existing(tx, contactId), at, rules);
      for (const r of renewals) {
        await tx.consent.update({
          where: { id: r.id },
          data: { expiresAt: r.expiresAt, renewedAt: at, renewedBy: event },
        });
      }
      return renewals.length;
    },

    async recordPromotionalWhatsapp(messageId: string, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const message = await tx.message.findUnique({
          where: { id: messageId },
          include: { conversation: { include: { contact: true } } },
        });
        if (
          !message ||
          message.direction !== "in" ||
          message.sentBy !== "customer" ||
          !message.body?.trim()
        )
          throw new AppError("validation_failed", "Choose a written inbound customer message.");
        const contact = message.conversation.contact;
        if (
          await this.isSuppressed(
            tx,
            {
              e164: message.conversation.e164,
              whatsappUserId: message.conversation.whatsappUserId,
            },
            "whatsapp",
          )
        )
          throw new AppError("conflict", "This contact is suppressed from WhatsApp.");
        const sourceRef = message.id;
        const existing = await tx.consent.findFirst({
          where: { contactId: contact.id, channel: "whatsapp", purpose: "promotional", sourceRef },
        });
        if (existing) return existing;
        const consent = await tx.consent.create({
          data: {
            contactId: contact.id,
            channel: "whatsapp",
            purpose: "promotional",
            basis: null,
            expiresAt: null,
            wordingVersion: "inbound-message",
            wordingText: message.body,
            source: "whatsapp",
            sourceRef,
            grantedAt: message.createdAt,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "consent.promotional_whatsapp_recorded",
          entity: "consent",
          entityId: consent.id,
          after: { contactId: contact.id, sourceRef },
        });
        return consent;
      });
    },

    /** A lead stage change that starts a longer basis (§3.1). */
    async applyStage(
      tx: Tx,
      contactId: string,
      stage: LeadStage,
      at: Date,
      leadId: string,
      leadOnly = false,
    ) {
      const rules = await settings.compliance(tx);
      const upgrades = stageUpgrades(
        stage,
        await existing(tx, contactId, leadOnly ? leadId : undefined),
        at,
        rules,
      );
      for (const u of upgrades) {
        await tx.consent.update({
          where: { id: u.id },
          data: {
            basis: u.basis,
            basisStartedAt: at,
            expiresAt: u.expiresAt,
            renewedAt: at,
            renewedBy: `lead-stage:${leadId}:${stage}`,
          },
        });
      }
      return upgrades.length;
    },

    /** A consent recorded by a person (manual entry or CSV import), with its source (§10). */
    async record(
      tx: Tx,
      input: {
        contactId: string;
        leadId?: string | null;
        channels: ConsentChannel[];
        purpose?: "enquiry" | "promotional";
        at: Date;
        evidence: ConsentEvidence;
        replyExpiry?: Date;
      },
    ) {
      const rules = await settings.compliance(tx);
      const plan = planEnquiry({ choice: "email", updates: false, at: input.at }, [], rules);
      const purpose = input.purpose ?? "enquiry";
      const expiresAt =
        purpose === "enquiry" ? (input.replyExpiry ?? plan.create[0]?.expiresAt ?? null) : null;
      for (const channel of input.channels) {
        await tx.consent.create({
          data: {
            contactId: input.contactId,
            leadId: input.leadId ?? null,
            channel,
            purpose,
            basis: purpose === "enquiry" ? "enquiry" : null,
            basisStartedAt: purpose === "enquiry" ? input.at : null,
            expiresAt,
            ...input.evidence,
            grantedAt: input.at,
          },
        });
      }
    },

    /**
     * Withdrawal is as easy as giving consent (§3.2): one action stops every channel, withdraws
     * every consent and adds the contact's phones and email to the suppression list.
     */
    async stopAll(contactId: string, reason: string, meta: AuditMeta, db?: Tx) {
      const stop = async (tx: Tx) => {
        const contact = await tx.contact.findUnique({
          where: { id: contactId },
          include: { phones: true },
        });
        if (!contact) throw notFound("Contact");
        const now = new Date();
        const { count } = await tx.consent.updateMany({
          where: { contactId, withdrawnAt: null },
          data: { withdrawnAt: now, withdrawnBy: meta.actorId ?? "system" },
        });
        const channels = [...consentChannels];
        const rows: Prisma.SuppressionCreateManyInput[] = [
          ...contact.phones.map((p) => ({
            e164: p.e164,
            channels,
            reason,
            contactId,
            createdById: meta.actorId ?? null,
          })),
          ...(contact.whatsappUserId
            ? [
                {
                  whatsappUserId: contact.whatsappUserId,
                  channels,
                  reason,
                  contactId,
                  createdById: meta.actorId ?? null,
                },
              ]
            : []),
          ...(contact.emailKey
            ? [
                {
                  emailKey: contact.emailKey,
                  channels,
                  reason,
                  contactId,
                  createdById: meta.actorId ?? null,
                },
              ]
            : []),
        ];
        if (rows.length) await tx.suppression.createMany({ data: rows });
        const leads = await tx.lead.findMany({
          where: { contactId, stage: { not: "do_not_contact" } },
          select: { id: true, stage: true, businessLine: { select: { stages: true } } },
        });
        for (const lead of leads) {
          const stages = lead.businessLine?.stages as { key: string; kind: string }[] | undefined;
          const stageKind = stages?.find((stage) => stage.key === lead.stage)?.kind;
          if (stageKind ? stageKind !== "open" : ["won", "lost"].includes(lead.stage)) continue;
          await tx.lead.update({
            where: { id: lead.id },
            data: {
              stage: "do_not_contact",
              stageHistory: {
                create: {
                  fromStage: lead.stage,
                  toStage: "do_not_contact",
                  changedById: meta.actorId,
                },
              },
            },
          });
        }
        for (const { e164 } of contact.phones)
          await closeSamePhone(tx, {
            e164,
            exceptId: null,
            reason: "do_not_contact",
            actorId: meta.actorId ?? null,
            now,
          });
        await writeAudit(tx, {
          ...meta,
          action: "contact.suppressed",
          entity: "contact",
          entityId: contactId,
          after: { reason, consentsWithdrawn: count, suppressions: rows.length },
        });
        return { consentsWithdrawn: count, suppressions: rows.length };
      };
      return db ? stop(db) : prisma.$transaction(stop);
    },

    /** True when a phone or email is on the suppression list for the channel (§4.1). */
    async isSuppressed(
      db: PrismaClient | Tx,
      target: {
        e164?: string | null;
        emailKey?: string | null;
        whatsappUserId?: string | null;
      },
      channel: ConsentChannel,
    ): Promise<boolean> {
      const or: Prisma.SuppressionWhereInput[] = [];
      if (target.e164) or.push({ e164: target.e164 });
      if (target.emailKey) or.push({ emailKey: target.emailKey });
      if (target.whatsappUserId) or.push({ whatsappUserId: target.whatsappUserId });
      if (!or.length) return false;
      const hit = await db.suppression.findFirst({
        where: { OR: or, channels: { has: channel } },
        select: { id: true },
      });
      return hit !== null;
    },

    /** Per-channel badge state for a contact (§10). */
    async badges(
      db: PrismaClient | Tx,
      contactId: string,
      leadIds?: string[],
    ): Promise<Record<ConsentChannel, ChannelStatus>> {
      const list = await db.consent.findMany({
        where: { contactId, ...(leadIds ? { leadId: { in: leadIds } } : {}) },
        select: {
          id: true,
          channel: true,
          purpose: true,
          basis: true,
          expiresAt: true,
          withdrawnAt: true,
        },
      });
      const now = new Date();
      return Object.fromEntries(
        consentChannels.map((ch) => [ch, channelStatus(list, ch, now)]),
      ) as Record<ConsentChannel, ChannelStatus>;
    },

    async listForContact(contactId: string) {
      return prisma.consent.findMany({
        where: { contactId },
        orderBy: [{ grantedAt: "desc" }],
      });
    },

    async listSuppressions(limit = 200) {
      return prisma.suppression.findMany({ orderBy: { createdAt: "desc" }, take: limit });
    },

    async removeSuppression(id: string, meta: AuditMeta) {
      await prisma.$transaction(async (tx) => {
        const row = await tx.suppression.findUnique({ where: { id } });
        if (!row) throw notFound("Suppression");
        if (row.e164 && row.channels.includes("ai_call"))
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sarvam.dnd'))`;
        await tx.suppression.delete({ where: { id } });
        if (
          row.e164 &&
          row.channels.includes("ai_call") &&
          !(await this.isSuppressed(tx, { e164: row.e164 }, "ai_call"))
        ) {
          const now = new Date();
          await tx.sarvamDndSync.updateMany({
            where: { e164: row.e164 },
            data: { releaseRequestedAt: now, checkAfter: now },
          });
        }
        await writeAudit(tx, {
          ...meta,
          action: "suppression.removed",
          entity: "suppression",
          entityId: id,
          before: { e164: row.e164, emailKey: row.emailKey, reason: row.reason },
        });
      });
    },

    assertNotSuppressedReason(suppressed: boolean) {
      if (suppressed) throw new AppError("conflict", "This contact has asked us to stop.");
    },
  };
}

export type ConsentService = ReturnType<typeof createConsentService>;
