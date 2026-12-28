import type { Prisma, PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import { emailKey, toE164 } from "../../lib/phone.js";
import {
  assertInScope,
  contactOwnerWhere,
  inScope,
  ownerWhere,
  requireScope,
  scopeFor,
} from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import type { ConsentService } from "../consent/service.js";
import type { ContactBulkInput, ContactQuery, UpdateContactInput } from "./schema.js";

type Tx = Prisma.TransactionClient;

export function invalid(field: string, message: string): AppError {
  return new AppError("validation_failed", "Some fields are invalid.", { [field]: [message] });
}

/** Normalises a phone or throws a field error (MASTER-PLAN §7: E.164 via libphonenumber). */
export function requireE164(input: string, field = "phone"): string {
  const e164 = toE164(input);
  if (!e164) throw invalid(field, "Enter a valid phone number, like +91 98765 43210.");
  return e164;
}

const listInclude = {
  owner: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
  phones: { where: { primary: true }, select: { e164: true }, take: 1 },
  tags: { select: { tag: { select: { id: true, name: true } } } },
} as const;

/**
 * Finds a contact by normalised phone or email (duplicate rule, §10), or creates one. Used by the
 * website form, manual entry and import, so all three match contacts the same way. Merged
 * contacts are skipped.
 */
export async function findOrCreateContact(
  tx: Tx,
  input: {
    name: string;
    email: string | null;
    e164: string | null;
    source: string;
    ownerId: string | null;
    updateExisting?: boolean;
  },
): Promise<{ id: string; created: boolean; ownerId: string | null }> {
  const key = emailKey(input.email);
  const or: Prisma.ContactWhereInput[] = [];
  if (input.e164) or.push({ phones: { some: { e164: input.e164 } } });
  if (key) or.push({ emailKey: key });
  const match = or.length
    ? await tx.contact.findFirst({
        where: { mergedIntoId: null, OR: or },
        orderBy: { createdAt: "asc" },
        select: { id: true, ownerId: true, email: true },
      })
    : null;
  if (match) {
    if (input.updateExisting === false)
      return { id: match.id, created: false, ownerId: match.ownerId };
    if (input.e164) {
      await tx.contactPhone.upsert({
        where: { contactId_e164: { contactId: match.id, e164: input.e164 } },
        create: { contactId: match.id, e164: input.e164, primary: false },
        update: {},
      });
    }
    if (key && !match.email) {
      await tx.contact.update({
        where: { id: match.id },
        data: { email: input.email, emailKey: key },
      });
    }
    return { id: match.id, created: false, ownerId: match.ownerId };
  }
  const created = await tx.contact.create({
    data: {
      name: input.name,
      email: input.email,
      emailKey: key,
      source: input.source,
      ownerId: input.ownerId,
      ...(input.e164 ? { phones: { create: { e164: input.e164, primary: true } } } : {}),
    },
  });
  return { id: created.id, created: true, ownerId: created.ownerId };
}

export function createContactService(prisma: PrismaClient, consent: ConsentService) {
  async function load(id: string) {
    const row = await prisma.contact.findFirst({
      where: { id, mergedIntoId: null },
      include: { owner: { select: { id: true, name: true, teamId: true } } },
    });
    if (!row) throw notFound("Contact");
    return row;
  }

  function where(auth: AuthContext, q: Partial<ContactQuery>): Prisma.ContactWhereInput {
    const scope = requireScope(auth, "contacts.read");
    const and: Prisma.ContactWhereInput[] = [
      { mergedIntoId: null },
      contactOwnerWhere(auth, scope),
    ];
    if (q.q) {
      const digits = q.q.replace(/\D/g, "");
      and.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { email: { contains: q.q, mode: "insensitive" } },
          { company: { name: { contains: q.q, mode: "insensitive" } } },
          ...(digits.length >= 4 ? [{ phones: { some: { e164: { contains: digits } } } }] : []),
        ],
      });
    }
    if (q.tag) and.push({ tags: { some: { tagId: q.tag } } });
    if (q.owner === "none") and.push({ ownerId: null });
    else if (q.owner) and.push({ ownerId: q.owner });
    if (q.client) and.push({ existingClient: q.client === "yes" });
    if (q.company) and.push({ companyId: q.company });
    return { AND: and };
  }

  function orderBy(sort: ContactQuery["sort"]): Prisma.ContactOrderByWithRelationInput[] {
    const desc = sort.startsWith("-");
    const field = sort.replace("-", "") as "name" | "createdAt";
    return [{ [field]: desc ? "desc" : "asc" }, { id: "asc" }];
  }

  return {
    where,

    async list(auth: AuthContext, q: ContactQuery) {
      const filter = where(auth, q);
      const [rows, total] = await Promise.all([
        prisma.contact.findMany({
          where: filter,
          include: listInclude,
          orderBy: orderBy(q.sort),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.contact.count({ where: filter }),
      ]);
      return {
        contacts: rows.map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phones[0]?.e164 ?? null,
          company: c.company,
          owner: c.owner,
          existingClient: c.existingClient,
          source: c.source,
          tags: c.tags.map((t) => t.tag),
          createdAt: c.createdAt,
        })),
        total,
      };
    },

    async get(auth: AuthContext, id: string) {
      const row = await load(id);
      assertInScope(auth, "contacts.read", row);
      const leadScope = scopeFor(auth, "leads.read");
      const full = await prisma.contact.findFirst({
        where: auth.user.isGuest ? { id, ...where(auth, {}) } : { id },
        include: {
          owner: { select: { id: true, name: true } },
          company: { select: { id: true, name: true } },
          phones: { orderBy: [{ primary: "desc" }, { createdAt: "asc" }] },
          tags: { select: { tag: { select: { id: true, name: true } } } },
          leads: {
            ...(auth.user.isGuest
              ? { where: leadScope ? ownerWhere(auth, leadScope) : { id: { in: [] } } }
              : {}),
            select: {
              id: true,
              stage: true,
              serviceInterest: true,
              createdAt: true,
              ownerId: true,
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });
      if (!full) throw notFound("Contact");
      const phones = full.phones.map((p) => p.e164);
      const suppressed = phones.length
        ? (await prisma.suppression.count({ where: { e164: { in: phones } } })) > 0
        : false;
      return {
        id: full.id,
        name: full.name,
        email: full.email,
        language: full.language,
        doNotRecord: full.doNotRecord,
        existingClient: full.existingClient,
        source: full.source,
        owner: full.owner,
        company: full.company,
        phones: full.phones.map((p) => ({
          id: p.id,
          e164: p.e164,
          label: p.label,
          primary: p.primary,
        })),
        tags: full.tags.map((t) => t.tag),
        leads: full.leads,
        consent: await consent.badges(
          prisma,
          id,
          auth.user.isGuest ? full.leads.map((lead) => lead.id) : undefined,
        ),
        suppressed:
          suppressed ||
          (full.emailKey
            ? (await prisma.suppression.count({ where: { emailKey: full.emailKey } })) > 0
            : false),
        createdAt: full.createdAt,
      };
    },

    async update(auth: AuthContext, id: string, input: UpdateContactInput, meta: AuditMeta) {
      const row = await load(id);
      assertInScope(auth, "contacts.write", row);
      // Existing client controls TRAI call rules (§3.1), so only people who can assign may change it.
      if (input.existingClient !== undefined) assertInScope(auth, "contacts.assign", row);
      return prisma.$transaction(async (tx) => {
        const data: Prisma.ContactUpdateInput = {};
        if (input.name !== undefined) data.name = input.name;
        if (input.email !== undefined) {
          data.email = input.email;
          data.emailKey = emailKey(input.email);
        }
        if (input.language !== undefined) data.language = input.language;
        if (input.doNotRecord !== undefined) data.doNotRecord = input.doNotRecord;
        if (input.existingClient !== undefined) data.existingClient = input.existingClient;
        if (input.companyName !== undefined) {
          if (input.companyName) {
            const existing = await tx.company.findFirst({
              where: { name: { equals: input.companyName, mode: "insensitive" } },
            });
            const company =
              existing ?? (await tx.company.create({ data: { name: input.companyName } }));
            data.company = { connect: { id: company.id } };
          } else {
            data.company = { disconnect: true };
          }
        }
        if (input.tagIds) {
          await tx.contactTag.deleteMany({ where: { contactId: id } });
          if (input.tagIds.length) {
            const tags = await tx.tag.findMany({
              where: { id: { in: input.tagIds } },
              select: { id: true },
            });
            await tx.contactTag.createMany({
              data: tags.map((t) => ({ contactId: id, tagId: t.id })),
            });
          }
        }
        const after = await tx.contact.update({ where: { id }, data });
        const changed = Object.keys(input);
        const pick = (c: Record<string, unknown>) =>
          Object.fromEntries(changed.filter((k) => k in c).map((k) => [k, c[k]]));
        await writeAudit(tx, {
          ...meta,
          action: "contact.updated",
          entity: "contact",
          entityId: id,
          before: pick(row),
          after: {
            ...pick(after),
            ...(input.tagIds ? { tagIds: input.tagIds } : {}),
            ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
          },
        });
        return { id };
      });
    },

    async addPhone(auth: AuthContext, id: string, phone: string, label: string, meta: AuditMeta) {
      const row = await load(id);
      assertInScope(auth, "contacts.write", row);
      const e164 = requireE164(phone);
      return prisma.$transaction(async (tx) => {
        const count = await tx.contactPhone.count({ where: { contactId: id } });
        const created = await tx.contactPhone.upsert({
          where: { contactId_e164: { contactId: id, e164 } },
          create: { contactId: id, e164, label, primary: count === 0 },
          update: { label },
        });
        await writeAudit(tx, {
          ...meta,
          action: "contact.phone_added",
          entity: "contact",
          entityId: id,
          after: { e164, label },
        });
        return created;
      });
    },

    /** Other contacts sharing a normalised phone or email (§10: the CRM suggests a merge). */
    async duplicates(auth: AuthContext, id: string) {
      const row = await load(id);
      assertInScope(auth, "contacts.read", row);
      const phones = (await prisma.contactPhone.findMany({ where: { contactId: id } })).map(
        (p) => p.e164,
      );
      const or: Prisma.ContactWhereInput[] = [];
      if (phones.length) or.push({ phones: { some: { e164: { in: phones } } } });
      if (row.emailKey) or.push({ emailKey: row.emailKey });
      if (!or.length) return [];
      const scope = requireScope(auth, "contacts.read");
      const rows = await prisma.contact.findMany({
        where: {
          AND: [{ id: { not: id }, mergedIntoId: null, OR: or }, contactOwnerWhere(auth, scope)],
        },
        include: listInclude,
        take: 10,
      });
      return rows.map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phones[0]?.e164 ?? null,
        owner: c.owner,
        createdAt: c.createdAt,
      }));
    },

    /**
     * Merges a duplicate into this contact: phones, tags, leads, notes, tasks and consents move
     * over; the duplicate is kept but hidden (mergedIntoId), so nothing is lost and audit stays whole.
     * Consents keep their own wording and evidence. Flags that protect the customer win: if either
     * record is "Do not record", the merged contact is too.
     */
    async merge(auth: AuthContext, keepId: string, duplicateId: string, meta: AuditMeta) {
      if (keepId === duplicateId) throw invalid("duplicateId", "Choose a different contact.");
      const keep = await load(keepId);
      const dup = await load(duplicateId);
      assertInScope(auth, "contacts.write", keep);
      assertInScope(auth, "contacts.write", dup);
      return prisma.$transaction(async (tx) => {
        const dupPhones = await tx.contactPhone.findMany({ where: { contactId: duplicateId } });
        for (const p of dupPhones) {
          await tx.contactPhone.upsert({
            where: { contactId_e164: { contactId: keepId, e164: p.e164 } },
            create: { contactId: keepId, e164: p.e164, label: p.label, primary: false },
            update: {},
          });
        }
        await tx.contactPhone.deleteMany({ where: { contactId: duplicateId } });
        const dupTags = await tx.contactTag.findMany({ where: { contactId: duplicateId } });
        await tx.contactTag.createMany({
          data: dupTags.map((t) => ({ contactId: keepId, tagId: t.tagId })),
          skipDuplicates: true,
        });
        await tx.contactTag.deleteMany({ where: { contactId: duplicateId } });
        const moved = { contactId: keepId };
        const leads = await tx.lead.updateMany({ where: { contactId: duplicateId }, data: moved });
        await tx.note.updateMany({ where: { contactId: duplicateId }, data: moved });
        await tx.task.updateMany({ where: { contactId: duplicateId }, data: moved });
        await tx.consent.updateMany({ where: { contactId: duplicateId }, data: moved });
        await tx.suppression.updateMany({ where: { contactId: duplicateId }, data: moved });
        await tx.contact.update({
          where: { id: keepId },
          data: {
            doNotRecord: keep.doNotRecord || dup.doNotRecord,
            existingClient: keep.existingClient || dup.existingClient,
            ...(keep.email ? {} : dup.email ? { email: dup.email, emailKey: dup.emailKey } : {}),
            ...(keep.companyId ? {} : dup.companyId ? { companyId: dup.companyId } : {}),
          },
        });
        await tx.contact.update({ where: { id: duplicateId }, data: { mergedIntoId: keepId } });
        await writeAudit(tx, {
          ...meta,
          action: "contact.merged",
          entity: "contact",
          entityId: keepId,
          before: { duplicateId, duplicateName: dup.name },
          after: { leadsMoved: leads.count, phonesMoved: dupPhones.length },
        });
        return { id: keepId };
      });
    },

    /** The full timeline (§10): notes, tasks, lead stage changes, consent changes and audit events. */
    async timeline(auth: AuthContext, id: string) {
      const row = await load(id);
      assertInScope(auth, "contacts.read", row);
      const [notes, tasks, stages, consents] = await Promise.all([
        prisma.note.findMany({
          where: { contactId: id },
          include: { author: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.task.findMany({
          where: { contactId: id },
          include: { assignee: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.leadStageHistory.findMany({
          where: { lead: { contactId: id } },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.consent.findMany({
          where: { contactId: id },
          orderBy: { grantedAt: "desc" },
          take: 200,
        }),
      ]);
      type Item = {
        id: string;
        kind: string;
        at: Date;
        title: string;
        detail?: string | null;
        by?: string | null;
      };
      const items: Item[] = [
        ...notes.map((n) => ({
          id: `note:${n.id}`,
          kind: "note",
          at: n.createdAt,
          title: "Note",
          detail: n.body,
          by: n.author?.name ?? "Leadbase",
        })),
        ...tasks.map((t) => ({
          id: `task:${t.id}`,
          kind: "task",
          at: t.createdAt,
          title: `${t.status === "done" ? "Done" : "Task"}: ${t.title}`,
          detail: `Due ${t.dueAt.toISOString()}`,
          by: t.assignee.name,
        })),
        ...stages.map((s) => ({
          id: `stage:${s.id}`,
          kind: "stage",
          at: s.createdAt,
          title: s.fromStage ? `Stage changed` : "Lead created",
          detail: `${s.fromStage ?? "—"} → ${s.toStage}`,
        })),
        ...consents.flatMap((c) => {
          const out: Item[] = [
            {
              id: `consent:${c.id}`,
              kind: "consent",
              at: c.grantedAt,
              title: `Consent given: ${c.channel} (${c.purpose})`,
              detail: `${c.source}${c.sourceRef ? ` · ${c.sourceRef}` : ""} · wording ${c.wordingVersion}`,
            },
          ];
          if (c.renewedAt)
            out.push({
              id: `consent-renew:${c.id}`,
              kind: "consent",
              at: c.renewedAt,
              title: `Consent renewed: ${c.channel}`,
              detail: c.renewedBy,
            });
          if (c.withdrawnAt)
            out.push({
              id: `consent-stop:${c.id}`,
              kind: "consent",
              at: c.withdrawnAt,
              title: `Consent withdrawn: ${c.channel}`,
            });
          return out;
        }),
      ];
      items.sort((a, b) => b.at.getTime() - a.at.getTime());
      return items;
    },

    /**
     * Bulk actions (§12). The permission is checked per contact in the caller's scope: a contact
     * outside it is reported as skipped, never changed. One audit row per changed contact.
     */
    async bulk(auth: AuthContext, input: ContactBulkInput, meta: AuditMeta) {
      const key = input.action === "assign" ? "contacts.assign" : "contacts.write";
      const scope = requireScope(auth, key);
      const rows = await prisma.contact.findMany({
        where: { id: { in: input.ids }, mergedIntoId: null },
        include: { owner: { select: { teamId: true } } },
      });
      const allowed = rows.filter((c) => inScope(auth, scope, c));
      const skipped = input.ids.length - allowed.length;

      if (input.action === "stop") {
        // stopAll runs its own transaction and audit per contact (§3.2).
        for (const c of allowed) await consent.stopAll(c.id, input.reason, meta);
        return { updated: allowed.length, skipped };
      }

      await prisma.$transaction(async (tx) => {
        if (input.action === "assign" && input.ownerId) {
          const ok = await tx.user.count({
            where: {
              id: input.ownerId,
              status: "active",
              roleRef: { permissions: { some: { permission: "contacts.write" } } },
            },
          });
          if (!ok) throw invalid("ownerId", "Choose an active colleague who can work contacts.");
        }
        if (input.action === "tag" && !(await tx.tag.findUnique({ where: { id: input.tagId } }))) {
          throw invalid("tagId", "Tag not found.");
        }
        for (const c of allowed) {
          if (input.action === "assign") {
            if (c.ownerId === input.ownerId) continue;
            await tx.contact.update({ where: { id: c.id }, data: { ownerId: input.ownerId } });
            await writeAudit(tx, {
              ...meta,
              action: "contact.assigned",
              entity: "contact",
              entityId: c.id,
              before: { ownerId: c.ownerId },
              after: { ownerId: input.ownerId, bulk: true },
            });
          } else {
            await tx.contactTag.upsert({
              where: { contactId_tagId: { contactId: c.id, tagId: input.tagId } },
              create: { contactId: c.id, tagId: input.tagId },
              update: {},
            });
            await writeAudit(tx, {
              ...meta,
              action: "contact.tagged",
              entity: "contact",
              entityId: c.id,
              after: { tagId: input.tagId, bulk: true },
            });
          }
        }
      });
      return { updated: allowed.length, skipped };
    },

    /**
     * CSV export (§12): needs data.export, covers only contacts in the caller's read scope, and is
     * audited as a sensitive read with the filters and row count.
     */
    async exportCsv(auth: AuthContext, q: ContactQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.contact.findMany({
        where: where(auth, q),
        include: {
          ...listInclude,
          phones: { orderBy: [{ primary: "desc" }, { createdAt: "asc" }], select: { e164: true } },
        },
        orderBy: orderBy(q.sort),
        take: 10_000,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "contact.exported",
        entity: "contact",
        after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } },
      });
      const header = [
        "Name",
        "Email",
        "Phones",
        "Company",
        "Owner",
        "Existing client",
        "Source",
        "Tags",
        "Created",
      ];
      return toCsv([
        header,
        ...rows.map((c) => [
          c.name,
          c.email ?? "",
          c.phones.map((p) => p.e164).join("; "),
          c.company?.name ?? "",
          c.owner?.name ?? "",
          c.existingClient ? "Yes" : "No",
          c.source,
          c.tags.map((t) => t.tag.name).join("; "),
          c.createdAt.toISOString(),
        ]),
      ]);
    },
  };
}

export type ContactService = ReturnType<typeof createContactService>;
