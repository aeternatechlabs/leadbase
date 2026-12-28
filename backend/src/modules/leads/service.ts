import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  can,
  leadStageLabels,
  leadStages,
  serviceName,
  type LeadStage,
  type LineStage,
} from "@leadbase/shared";

/** The default business line, seeded by the Phase 8A migration. */
export const DEFAULT_LINE_ID = "bl_tech_services";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { publish } from "../../lib/events.js";
import { AppError, notFound } from "../../lib/errors.js";
import {
  assertInScope,
  contactOwnerWhere,
  inScope,
  ownerWhere,
  requireScope,
  scopeFor,
} from "../access/scope.js";
import { pickAssignee } from "../assignment/service.js";
import type { AuthContext } from "../auth/types.js";
import type { ConsentService } from "../consent/service.js";
import { findOrCreateContact, invalid, requireE164 } from "../contacts/service.js";
import type { NotificationService } from "../notifications/service.js";
import type { BulkInput, CreateLeadInput, LeadQuery, UpdateLeadInput } from "./schema.js";

type Tx = Prisma.TransactionClient;

const include = {
  owner: { select: { id: true, name: true, teamId: true } },
  businessLine: { select: { id: true, name: true } },
  contact: {
    select: {
      id: true,
      name: true,
      email: true,
      existingClient: true,
      company: { select: { id: true, name: true } },
      phones: { where: { primary: true }, select: { e164: true }, take: 1 },
      tags: { select: { tag: { select: { id: true, name: true } } } },
    },
  },
} as const;

type LeadRow = Prisma.LeadGetPayload<{ include: typeof include }>;

function serialize(l: LeadRow) {
  return {
    id: l.id,
    stage: l.stage,
    source: l.source,
    serviceInterest: l.serviceInterest,
    preferredChannel: l.preferredChannel,
    valueEstimatePaise: l.valueEstimatePaise,
    nextActionAt: l.nextActionAt,
    lostReason: l.lostReason,
    message: l.message,
    businessLine: l.businessLine,
    owner: l.owner ? { id: l.owner.id, name: l.owner.name } : null,
    contact: {
      id: l.contact.id,
      name: l.contact.name,
      email: l.contact.email,
      phone: l.contact.phones[0]?.e164 ?? null,
      company: l.contact.company,
      existingClient: l.contact.existingClient,
      tags: l.contact.tags.map((t) => t.tag),
    },
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}
export type LeadView = ReturnType<typeof serialize>;

const istDayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istDayEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

export function leadLink(id: string) {
  return `/leads/detail/?id=${id}`;
}

export function createLeadService(
  prisma: PrismaClient,
  deps: { consent: ConsentService; notifications: NotificationService },
) {
  async function load(id: string) {
    const row = await prisma.lead.findUnique({ where: { id }, include });
    if (!row) throw notFound("Lead");
    return row;
  }

  /** The owner must be an active user who can work leads (§10). */
  async function assertOwner(tx: Tx | PrismaClient, ownerId: string, lineId: string | null) {
    const ok = await tx.user.count({
      where: {
        id: ownerId,
        status: "active",
        OR: [
          { entraGuestOid: null },
          ...(lineId ? [{ businessLineIds: { has: lineId }, team: { active: true } }] : []),
        ],
        roleRef: { permissions: { some: { permission: "leads.write" } } },
      },
    });
    if (!ok)
      throw invalid(
        "ownerId",
        "Choose an active colleague who can work leads in this business line.",
      );
  }

  async function notifyAssigned(
    tx: Tx,
    leadId: string,
    ownerId: string,
    contactName: string,
    actorId: string | null,
  ) {
    if (ownerId === actorId) return;
    await deps.notifications.notify(tx, {
      userId: ownerId,
      kind: "lead_assigned",
      title: `New lead: ${contactName}`,
      body: "Assigned to you.",
      link: leadLink(leadId),
    });
  }

  /** The stages of a lead's business line (§10, Phase 8A); the default line when unset. */
  async function lineStages(tx: Tx | PrismaClient, businessLineId: string | null) {
    const line = await tx.businessLine.findUnique({
      where: { id: businessLineId ?? DEFAULT_LINE_ID },
      select: { stages: true },
    });
    return (line?.stages ?? []) as LineStage[];
  }

  /** Stage history, the lost reason rule, existing client and consent basis (§3.1, §10). */
  async function changeStage(
    tx: Tx,
    lead: { id: string; stage: string; contactId: string; businessLineId: string | null },
    to: string,
    lostReason: string | null | undefined,
    actorId: string | null,
    leadOnly = false,
  ) {
    const stages = await lineStages(tx, lead.businessLineId);
    const target = stages.find((s) => s.key === to);
    if (!target) throw invalid("stage", "This stage is not in the lead's business line.");
    if (target.kind === "lost" && to !== "do_not_contact" && !lostReason)
      throw invalid("lostReason", "Give a reason the lead was lost.");
    await tx.leadStageHistory.create({
      data: { leadId: lead.id, fromStage: lead.stage, toStage: to, changedById: actorId },
    });
    // Any line's "won" stage (Won, Enrolled) makes the contact an existing client (§3.1).
    if (target.kind === "won" && !leadOnly) {
      await tx.contact.update({ where: { id: lead.contactId }, data: { existingClient: true } });
    }
    const basisStage = target.kind === "won" ? "won" : to;
    if ((leadStages as readonly string[]).includes(basisStage))
      await deps.consent.applyStage(
        tx,
        lead.contactId,
        basisStage as LeadStage,
        new Date(),
        lead.id,
        leadOnly,
      );
  }

  function where(auth: AuthContext, q: Partial<LeadQuery>): Prisma.LeadWhereInput {
    const scope = requireScope(auth, "leads.read");
    const and: Prisma.LeadWhereInput[] = [
      ownerWhere(auth, scope),
      { contact: { mergedIntoId: null } },
    ];
    if (q.q) {
      const digits = q.q.replace(/\D/g, "");
      and.push({
        OR: [
          { contact: { name: { contains: q.q, mode: "insensitive" } } },
          { contact: { email: { contains: q.q, mode: "insensitive" } } },
          { contact: { company: { name: { contains: q.q, mode: "insensitive" } } } },
          { message: { contains: q.q, mode: "insensitive" } },
          ...(digits.length >= 4
            ? [{ contact: { phones: { some: { e164: { contains: digits } } } } }]
            : []),
        ],
      });
    }
    if (q.stage?.length) and.push({ stage: { in: q.stage } });
    if (q.line) and.push({ businessLineId: q.line });
    if (q.source?.length) and.push({ source: { in: q.source } });
    if (q.service?.length) and.push({ serviceInterest: { hasSome: q.service } });
    if (q.owner === "me") and.push({ ownerId: auth.user.id });
    else if (q.owner === "none") and.push({ ownerId: null });
    else if (q.owner) and.push({ ownerId: q.owner });
    if (q.tag) and.push({ contact: { tags: { some: { tagId: q.tag } } } });
    if (q.nextBefore) and.push({ nextActionAt: { lte: istDayEnd(q.nextBefore) } });
    if (q.createdFrom) and.push({ createdAt: { gte: istDayStart(q.createdFrom) } });
    if (q.createdTo) and.push({ createdAt: { lte: istDayEnd(q.createdTo) } });
    return { AND: and };
  }

  function orderBy(sort: LeadQuery["sort"]): Prisma.LeadOrderByWithRelationInput[] {
    const desc = sort.startsWith("-");
    const dir = desc ? "desc" : "asc";
    const field = sort.replace("-", "");
    if (field === "name") return [{ contact: { name: dir } }, { id: "asc" }];
    if (field === "nextActionAt")
      return [{ nextActionAt: { sort: dir, nulls: "last" } }, { id: "asc" }];
    if (field === "stage") return [{ stage: "asc" }, { createdAt: "desc" }];
    return [{ createdAt: dir }, { id: "asc" }];
  }

  return {
    where,

    async list(auth: AuthContext, q: LeadQuery) {
      const filter = where(auth, q);
      const [rows, total] = await Promise.all([
        prisma.lead.findMany({
          where: filter,
          include,
          orderBy: orderBy(q.sort),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.lead.count({ where: filter }),
      ]);
      return { leads: rows.map(serialize), total };
    },

    /** Count per stage for the same filters, for the board columns and the home funnel. */
    async stageCounts(auth: AuthContext, q: Partial<LeadQuery>) {
      const groups = await prisma.lead.groupBy({
        by: ["stage"],
        where: where(auth, { ...q, stage: undefined }),
        _count: true,
      });
      return Object.fromEntries(groups.map((g) => [g.stage, g._count]));
    },

    async get(auth: AuthContext, id: string) {
      const row = auth.user.isGuest
        ? await prisma.lead.findFirst({
            where: { id, ...where(auth, {}) },
            include,
          })
        : await load(id);
      if (!row) throw notFound("Lead");
      assertInScope(auth, "leads.read", row);
      const history = auth.user.isGuest
        ? []
        : await prisma.leadStageHistory.findMany({
            where: { leadId: id },
            orderBy: { createdAt: "asc" },
          });
      // A lead converted onto a contact someone else owns (owner decision, 5 Dec 2026) is the
      // agent's, but its contact is not: the page names the owner instead of loading what it
      // cannot read.
      const contact = await prisma.contact.findUniqueOrThrow({
        where: { id: row.contactId },
        select: { ownerId: true, owner: { select: { name: true, teamId: true } } },
      });
      const scope = scopeFor(auth, "contacts.read");
      const canReadContact =
        scope &&
        (auth.user.isGuest
          ? (await prisma.contact.count({
              where: { id: row.contactId, ...contactOwnerWhere(auth, scope) },
            })) > 0
          : inScope(auth, scope, contact));
      return {
        ...serialize(row),
        stageHistory: history,
        contactAccess: {
          canRead: Boolean(canReadContact),
          owner:
            contact.owner && (!auth.user.isGuest || canReadContact)
              ? { name: contact.owner.name }
              : null,
        },
      };
    },

    /** Manual entry (§10): the entering user must give the consent source. */
    async create(auth: AuthContext, input: CreateLeadInput, meta: AuditMeta) {
      requireScope(auth, "leads.write");
      if (
        auth.user.isGuest &&
        (!input.businessLineId || !auth.user.businessLineIds?.includes(input.businessLineId))
      )
        throw invalid("businessLineId", "Choose an assigned business line.");
      if (
        input.businessLineId &&
        !(await prisma.businessLine.count({ where: { id: input.businessLineId } }))
      )
        throw invalid("businessLineId", "Business line not found.");
      const e164 = input.phone ? requireE164(input.phone) : null;
      if (!e164 && !input.email)
        throw invalid("phone", "Enter a phone number or an email address.");
      const canAssign = can(auth.permissions, "leads.assign");
      if (input.ownerId && !canAssign && input.ownerId !== auth.user.id)
        throw new AppError("forbidden", "You can't assign leads to others.");
      return prisma.$transaction(async (tx) => {
        if (input.ownerId)
          await assertOwner(tx, input.ownerId, input.businessLineId ?? DEFAULT_LINE_ID);
        // Without assign permission, a lead you enter is yours (§8.2: own, no assign).
        const ownerId = input.ownerId ?? (canAssign ? await pickAssignee(tx) : auth.user.id);
        const contact = await findOrCreateContact(tx, {
          name: input.name,
          email: input.email ?? null,
          e164,
          source: "manual",
          ownerId,
          updateExisting: !auth.user.isGuest,
        });
        if (auth.user.isGuest && !contact.created) {
          const readable = await tx.contact.count({
            where: { id: contact.id, ...contactOwnerWhere(auth, "own") },
          });
          if (!readable)
            throw new AppError(
              "conflict",
              "This contact could not be added. Ask your Leadbase administrator.",
            );
        }
        if (!contact.created && contact.ownerId && contact.ownerId !== auth.user.id && !canAssign) {
          // The contact belongs to someone else; don't leak it, and don't attach a lead to it.
          throw new AppError(
            "conflict",
            "This person is already in Leadbase. Ask a manager to add the lead.",
          );
        }
        if (input.companyName && (!auth.user.isGuest || contact.created)) {
          const company =
            (await tx.company.findFirst({
              where: { name: { equals: input.companyName, mode: "insensitive" } },
            })) ?? (await tx.company.create({ data: { name: input.companyName } }));
          await tx.contact.update({ where: { id: contact.id }, data: { companyId: company.id } });
        }
        const lead = await tx.lead.create({
          data: {
            contactId: contact.id,
            source: "manual",
            ownerId,
            businessLineId: input.businessLineId ?? DEFAULT_LINE_ID,
            serviceInterest: input.serviceInterest,
            preferredChannel: input.preferredChannel ?? null,
            message: input.message ?? null,
            stageHistory: { create: { toStage: "new", changedById: auth.user.id } },
          },
        });
        const now = new Date();
        await deps.consent.record(tx, {
          contactId: contact.id,
          leadId: lead.id,
          channels: input.consent.channels,
          at: now,
          evidence: {
            source: "manual",
            sourceRef: `user:${auth.user.id}`,
            wordingVersion: "manual-v1",
            wordingText: input.consent.evidence,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "lead.created",
          entity: "lead",
          entityId: lead.id,
          after: {
            contactId: contact.id,
            ownerId,
            source: "manual",
            consentChannels: input.consent.channels,
          },
        });
        if (ownerId) await notifyAssigned(tx, lead.id, ownerId, input.name, auth.user.id);
        return { id: lead.id, contactId: contact.id, matchedExisting: !contact.created };
      });
    },

    async update(auth: AuthContext, id: string, input: UpdateLeadInput, meta: AuditMeta) {
      const guestWhere = auth.user.isGuest
        ? ownerWhere(auth, requireScope(auth, "leads.write"))
        : {};
      const before = auth.user.isGuest
        ? await prisma.lead.findFirst({
            where: { id, ...guestWhere, contact: { mergedIntoId: null } },
            include,
          })
        : await load(id);
      if (!before) throw notFound("Lead");
      assertInScope(auth, "leads.write", before);
      if (
        auth.user.isGuest &&
        input.businessLineId !== undefined &&
        input.businessLineId !== before.businessLineId
      )
        throw new AppError(
          "forbidden",
          "Only an administrator can move a guest's lead to another business line.",
        );
      if (input.ownerId !== undefined && input.ownerId !== before.ownerId) {
        assertInScope(auth, "leads.assign", before);
      }
      return prisma.$transaction(async (tx) => {
        const lineId = input.businessLineId ?? before.businessLineId;
        if (input.ownerId) await assertOwner(tx, input.ownerId, lineId);
        if (input.ownerId === undefined && before.ownerId && lineId !== before.businessLineId) {
          const guest = await tx.user.findUnique({
            where: { id: before.ownerId },
            select: { entraGuestOid: true },
          });
          if (guest?.entraGuestOid) await assertOwner(tx, before.ownerId, lineId);
        }
        if (input.businessLineId && input.businessLineId !== before.businessLineId) {
          // A new line must hold the lead's stage (or the stage set in the same change).
          const stages = await lineStages(tx, input.businessLineId);
          if (!stages.length) throw invalid("businessLineId", "Business line not found.");
          if (!stages.some((s) => s.key === (input.stage ?? before.stage)))
            throw invalid("stage", "Choose a stage from the new business line.");
        }
        if (input.stage && input.stage !== before.stage) {
          await changeStage(
            tx,
            { ...before, businessLineId: lineId },
            input.stage,
            input.lostReason ?? before.lostReason,
            auth.user.id,
            auth.user.isGuest === true,
          );
        }
        const data: Prisma.LeadUncheckedUpdateInput = {};
        if (input.businessLineId !== undefined) data.businessLineId = input.businessLineId;
        if (input.stage !== undefined) data.stage = input.stage;
        if (input.stage !== undefined && input.stage !== "lost") data.lostReason = null;
        if (input.lostReason !== undefined && (input.stage ?? before.stage) === "lost")
          data.lostReason = input.lostReason;
        if (input.ownerId !== undefined) data.ownerId = input.ownerId;
        if (input.serviceInterest !== undefined) data.serviceInterest = input.serviceInterest;
        if (input.valueEstimatePaise !== undefined)
          data.valueEstimatePaise = input.valueEstimatePaise;
        if (input.nextActionAt !== undefined)
          data.nextActionAt = input.nextActionAt ? new Date(input.nextActionAt) : null;
        const after = await tx.lead.update({ where: { id, AND: [guestWhere] }, data, include });
        const keys = Object.keys(input) as (keyof UpdateLeadInput)[];
        const pick = (l: LeadRow) =>
          Object.fromEntries(keys.map((k) => [k, (l as Record<string, unknown>)[k]]));
        await writeAudit(tx, {
          ...meta,
          action:
            input.ownerId !== undefined && input.ownerId !== before.ownerId
              ? "lead.assigned"
              : input.stage && input.stage !== before.stage
                ? "lead.stage_changed"
                : "lead.updated",
          entity: "lead",
          entityId: id,
          before: pick(before),
          after: pick(after),
        });
        if (input.ownerId && input.ownerId !== before.ownerId) {
          await notifyAssigned(tx, id, input.ownerId, before.contact.name, auth.user.id);
        }
        await publish(tx, {
          userId: after.ownerId ?? auth.user.id,
          type: "lead.changed",
          data: { id },
        });
        return serialize(after);
      });
    },

    /**
     * Bulk actions (§12). The permission is checked per lead in the caller's scope: a lead outside
     * it is reported as skipped, never changed. One audit row is written per changed lead.
     */
    async bulk(auth: AuthContext, input: BulkInput, meta: AuditMeta) {
      const key = input.action === "assign" ? "leads.assign" : "leads.write";
      const scope = requireScope(auth, key);
      if (input.action === "tag") requireScope(auth, "contacts.write");
      const leads = await prisma.lead.findMany({ where: { id: { in: input.ids } }, include });
      const allowed = leads.filter((l) => inScope(auth, scope, l));
      const skipped = input.ids.length - allowed.length;
      await prisma.$transaction(async (tx) => {
        if (input.action === "assign" && input.ownerId) {
          for (const lineId of new Set(allowed.map((lead) => lead.businessLineId)))
            await assertOwner(tx, input.ownerId, lineId);
        }
        if (input.action === "tag" && !(await tx.tag.findUnique({ where: { id: input.tagId } }))) {
          throw invalid("tagId", "Tag not found.");
        }
        for (const lead of allowed) {
          if (input.action === "assign") {
            if (lead.ownerId === input.ownerId) continue;
            await tx.lead.update({ where: { id: lead.id }, data: { ownerId: input.ownerId } });
            await writeAudit(tx, {
              ...meta,
              action: "lead.assigned",
              entity: "lead",
              entityId: lead.id,
              before: { ownerId: lead.ownerId },
              after: { ownerId: input.ownerId, bulk: true },
            });
            if (input.ownerId)
              await notifyAssigned(tx, lead.id, input.ownerId, lead.contact.name, auth.user.id);
          } else if (input.action === "stage") {
            if (lead.stage === input.stage) continue;
            // A lead whose business line has no such stage is left as it is.
            if (!(await lineStages(tx, lead.businessLineId)).some((s) => s.key === input.stage))
              continue;
            await changeStage(tx, lead, input.stage, null, auth.user.id);
            await tx.lead.update({
              where: { id: lead.id },
              data: { stage: input.stage, lostReason: null },
            });
            await writeAudit(tx, {
              ...meta,
              action: "lead.stage_changed",
              entity: "lead",
              entityId: lead.id,
              before: { stage: lead.stage },
              after: { stage: input.stage, bulk: true },
            });
          } else {
            await tx.contactTag.upsert({
              where: { contactId_tagId: { contactId: lead.contactId, tagId: input.tagId } },
              create: { contactId: lead.contactId, tagId: input.tagId },
              update: {},
            });
            await writeAudit(tx, {
              ...meta,
              action: "contact.tagged",
              entity: "contact",
              entityId: lead.contactId,
              after: { tagId: input.tagId, bulk: true },
            });
          }
        }
      });
      return { updated: allowed.length, skipped };
    },

    /**
     * CSV export (§12): needs data.export, covers only leads in the caller's read scope, and is
     * audited as a sensitive read with the filters and row count.
     */
    async exportCsv(auth: AuthContext, q: LeadQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.lead.findMany({
        where: where(auth, q),
        include,
        orderBy: orderBy(q.sort),
        take: 10_000,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "lead.exported",
        entity: "lead",
        after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } },
      });
      const header = [
        "Name",
        "Email",
        "Phone",
        "Company",
        "Stage",
        "Owner",
        "Source",
        "Services",
        "Next action",
        "Created",
      ];
      const lines = rows.map((l) => {
        const v = serialize(l);
        return [
          v.contact.name,
          v.contact.email ?? "",
          v.contact.phone ?? "",
          v.contact.company?.name ?? "",
          v.stage in leadStageLabels ? leadStageLabels[v.stage as LeadStage] : v.stage,
          v.owner?.name ?? "",
          v.source,
          v.serviceInterest.map(serviceName).join("; "),
          v.nextActionAt?.toISOString() ?? "",
          v.createdAt.toISOString(),
        ];
      });
      return toCsv([header, ...lines]);
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
