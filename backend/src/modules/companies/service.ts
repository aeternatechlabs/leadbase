import type { Prisma, PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import { contactOwnerWhere, ownerWhere, requireScope, scopeFor } from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import { stopSchema } from "../contacts/schema.js";
import { invalid, type ContactService } from "../contacts/service.js";

// Companies (MASTER-PLAN §10). A company has no owner of its own: what you may see follows its
// contacts. With less than "all" contact scope you see only companies where you can see a
// contact, and counts only include the contacts and leads in your scope.

export const companyQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  client: z.enum(["yes", "no"]).optional(),
  owner: z.string().max(64).optional(),
  tag: z.string().max(64).optional(),
  sort: z.enum(["name", "-name", "createdAt", "-createdAt"]).default("name"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type CompanyQuery = z.infer<typeof companyQuerySchema>;

export const updateCompanySchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(160).optional(),
    website: z
      .string()
      .trim()
      .max(300)
      .refine(
        (v) => v === "" || /^https?:\/\/\S+\.\S+/.test(v),
        "Use a full address, like https://example.com.",
      )
      .transform((v) => v || null)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");

const ids = z.array(z.string().min(1).max(64)).min(1).max(200);

/** Bulk actions on companies act on their contacts in the caller's scope (§12). */
export const companyBulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), ids, ownerId: z.string().min(1).max(64).nullable() }),
  z.object({ action: z.literal("tag"), ids, tagId: z.string().min(1).max(64) }),
  z.object({ action: z.literal("stop"), ids, reason: stopSchema.shape.reason }),
]);

export function createCompanyService(prisma: PrismaClient, contacts: ContactService) {
  /** The contacts this user may see, optionally narrowed by the list's contact filters. */
  function contactScope(
    auth: AuthContext,
    q: Partial<CompanyQuery> = {},
  ): Prisma.ContactWhereInput {
    const scope = requireScope(auth, "contacts.read");
    const and: Prisma.ContactWhereInput[] = [
      { mergedIntoId: null },
      contactOwnerWhere(auth, scope),
    ];
    if (q.client) and.push({ existingClient: q.client === "yes" });
    if (q.owner === "none") and.push({ ownerId: null });
    else if (q.owner) and.push({ ownerId: q.owner });
    if (q.tag) and.push({ tags: { some: { tagId: q.tag } } });
    return { AND: and };
  }

  function where(auth: AuthContext, q: Partial<CompanyQuery>): Prisma.CompanyWhereInput {
    const scope = requireScope(auth, "contacts.read");
    const and: Prisma.CompanyWhereInput[] = [];
    if (scope !== "all" || q.client || q.owner || q.tag) {
      and.push({ contacts: { some: contactScope(auth, q) } });
    }
    if (q.q) {
      and.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { website: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    return { AND: and };
  }

  function orderBy(sort: CompanyQuery["sort"]): Prisma.CompanyOrderByWithRelationInput[] {
    const field = sort.replace("-", "") as "name" | "createdAt";
    return [{ [field]: sort.startsWith("-") ? "desc" : "asc" }, { id: "asc" }];
  }

  /** Contacts, existing clients and leads per company, counted within the caller's scope. */
  async function counts(auth: AuthContext, companyIds: string[]) {
    const inScope = contactScope(auth);
    const people = await prisma.contact.findMany({
      where: { AND: [inScope, { companyId: { in: companyIds } }] },
      select: { companyId: true, existingClient: true },
    });
    const leadScope = scopeFor(auth, "leads.read");
    const leads = leadScope
      ? await prisma.lead.findMany({
          where: {
            AND: [
              ownerWhere(auth, leadScope),
              { contact: { companyId: { in: companyIds }, mergedIntoId: null } },
            ],
          },
          select: { contact: { select: { companyId: true } } },
        })
      : [];
    const out = new Map<string, { contacts: number; clients: number; leads: number }>();
    for (const id of companyIds) out.set(id, { contacts: 0, clients: 0, leads: 0 });
    for (const p of people) {
      const c = p.companyId ? out.get(p.companyId) : undefined;
      if (!c) continue;
      c.contacts += 1;
      if (p.existingClient) c.clients += 1;
    }
    for (const l of leads) {
      const c = l.contact.companyId ? out.get(l.contact.companyId) : undefined;
      if (c) c.leads += 1;
    }
    return out;
  }

  return {
    async list(auth: AuthContext, q: CompanyQuery) {
      const filter = where(auth, q);
      const [rows, total] = await Promise.all([
        prisma.company.findMany({
          where: filter,
          orderBy: orderBy(q.sort),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.company.count({ where: filter }),
      ]);
      const c = await counts(
        auth,
        rows.map((r) => r.id),
      );
      return {
        companies: rows.map((r) => ({
          id: r.id,
          name: r.name,
          website: r.website,
          createdAt: r.createdAt,
          ...(c.get(r.id) ?? { contacts: 0, clients: 0, leads: 0 }),
        })),
        total,
      };
    },

    /** The company page (§10): its contacts and leads, both limited to the caller's scope. */
    async get(auth: AuthContext, id: string) {
      const scope = requireScope(auth, "contacts.read");
      const company = await prisma.company.findUnique({ where: { id } });
      if (!company) throw notFound("Company");
      const people = await prisma.contact.findMany({
        where: { AND: [contactScope(auth), { companyId: id }] },
        include: {
          owner: { select: { id: true, name: true } },
          phones: { where: { primary: true }, select: { e164: true }, take: 1 },
        },
        orderBy: { name: "asc" },
      });
      // Without "all" scope, a company with none of your contacts doesn't exist for you.
      if (scope !== "all" && people.length === 0) throw notFound("Company");
      const leadScope = scopeFor(auth, "leads.read");
      const leads = leadScope
        ? await prisma.lead.findMany({
            where: {
              AND: [
                ownerWhere(auth, leadScope),
                { contact: { companyId: id, mergedIntoId: null } },
              ],
            },
            include: {
              owner: { select: { id: true, name: true } },
              contact: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 200,
          })
        : [];
      return {
        id: company.id,
        name: company.name,
        website: company.website,
        createdAt: company.createdAt,
        contacts: people.map((p) => ({
          id: p.id,
          name: p.name,
          email: p.email,
          phone: p.phones[0]?.e164 ?? null,
          owner: p.owner,
          existingClient: p.existingClient,
        })),
        leads: leads.map((l) => ({
          id: l.id,
          stage: l.stage,
          serviceInterest: l.serviceInterest,
          owner: l.owner,
          contact: l.contact,
          createdAt: l.createdAt,
        })),
      };
    },

    /** Renaming a company changes it for everyone's contacts, so it needs contacts.write on "all". */
    async update(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof updateCompanySchema>,
      meta: AuditMeta,
    ) {
      if (!can(auth.permissions, "contacts.write", "all"))
        throw new AppError("forbidden", "Only managers and admins can edit a company.");
      const before = await prisma.company.findUnique({ where: { id } });
      if (!before) throw notFound("Company");
      if (input.name) {
        const clash = await prisma.company.findFirst({
          where: { name: { equals: input.name, mode: "insensitive" }, NOT: { id } },
        });
        if (clash) throw invalid("name", "A company with this name already exists.");
      }
      return prisma.$transaction(async (tx) => {
        const after = await tx.company.update({ where: { id }, data: input });
        await writeAudit(tx, {
          ...meta,
          action: "company.updated",
          entity: "company",
          entityId: id,
          before: { name: before.name, website: before.website },
          after: { name: after.name, website: after.website },
        });
        return { id };
      });
    },

    /** Bulk actions apply to the selected companies' contacts that the caller may change. */
    async bulk(auth: AuthContext, input: z.infer<typeof companyBulkSchema>, meta: AuditMeta) {
      const people = await prisma.contact.findMany({
        where: { AND: [contactScope(auth), { companyId: { in: input.ids } }] },
        select: { id: true },
      });
      const contactIds = people.map((p) => p.id);
      if (!contactIds.length) return { updated: 0, skipped: 0 };
      return contacts.bulk(auth, { ...input, ids: contactIds }, meta);
    },

    /** CSV export (§12): needs data.export, covers the caller's scope and is audited. */
    async exportCsv(auth: AuthContext, q: CompanyQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.company.findMany({
        where: where(auth, q),
        orderBy: orderBy(q.sort),
        take: 10_000,
      });
      const c = await counts(
        auth,
        rows.map((r) => r.id),
      );
      await writeAudit(prisma, {
        ...meta,
        action: "company.exported",
        entity: "company",
        after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } },
      });
      return toCsv([
        ["Name", "Website", "Contacts", "Existing clients", "Leads", "Created"],
        ...rows.map((r) => {
          const n = c.get(r.id) ?? { contacts: 0, clients: 0, leads: 0 };
          return [
            r.name,
            r.website ?? "",
            String(n.contacts),
            String(n.clients),
            String(n.leads),
            r.createdAt.toISOString(),
          ];
        }),
      ]);
    },
  };
}

export type CompanyService = ReturnType<typeof createCompanyService>;
