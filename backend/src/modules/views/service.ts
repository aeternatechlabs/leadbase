import type { PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { AuthContext } from "../auth/types.js";

// Saved views (MASTER-PLAN §12): a named URL query for a list. Personal by default; admins can
// share one with everyone. The stored query is re-validated by the list endpoint on every use,
// so a view can never widen what its user is allowed to see.

export const viewModules = ["leads", "contacts"] as const;

export const createViewSchema = z.object({
  module: z.enum(viewModules),
  name: z.string().trim().min(1, "Name the view.").max(60),
  /** The list's query string without the leading "?", for example "stage=new&owner=me". */
  query: z
    .string()
    .max(2000)
    .refine((q) => !q.startsWith("?"), "Leave out the leading question mark."),
  shared: z.boolean().default(false),
});

export const tagSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9][a-z0-9-]{0,39}$/,
      "Use lowercase letters, numbers and hyphens, like priority.",
    ),
});

/** Starting tags, agreed with the owner (§10). */
export const defaultTags = ["priority", "referral", "partner"];

export function createViewService(prisma: PrismaClient) {
  return {
    async list(auth: AuthContext, module: (typeof viewModules)[number]) {
      const rows = await prisma.savedView.findMany({
        where: { module, OR: [{ userId: auth.user.id }, { shared: true }] },
        orderBy: [{ shared: "desc" }, { name: "asc" }],
      });
      return rows.map((v) => ({
        id: v.id,
        name: v.name,
        query:
          typeof v.filters === "object" &&
          v.filters &&
          "query" in v.filters &&
          typeof v.filters.query === "string"
            ? v.filters.query
            : "",
        shared: v.shared,
        mine: v.userId === auth.user.id,
      }));
    },

    async create(auth: AuthContext, input: z.infer<typeof createViewSchema>, meta: AuditMeta) {
      if (input.shared && !can(auth.permissions, "users.manage"))
        throw new AppError("forbidden", "Only admins can share a view with everyone.");
      return prisma.$transaction(async (tx) => {
        const view = await tx.savedView.create({
          data: {
            userId: auth.user.id,
            module: input.module,
            name: input.name,
            filters: { query: input.query },
            shared: input.shared,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "view.created",
          entity: "saved_view",
          entityId: view.id,
          after: { name: view.name, module: view.module, shared: view.shared },
        });
        return { id: view.id };
      });
    },

    async remove(auth: AuthContext, id: string, meta: AuditMeta) {
      const view = await prisma.savedView.findUnique({ where: { id } });
      if (!view) throw notFound("View");
      const isAdmin = can(auth.permissions, "users.manage");
      if (view.userId !== auth.user.id && !(view.shared && isAdmin))
        throw new AppError("forbidden", "You can only delete your own views.");
      await prisma.$transaction(async (tx) => {
        await tx.savedView.delete({ where: { id } });
        await writeAudit(tx, {
          ...meta,
          action: "view.deleted",
          entity: "saved_view",
          entityId: id,
          before: { name: view.name, shared: view.shared },
        });
      });
    },

    async tags() {
      return prisma.tag.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
    },

    async createTag(name: string, meta: AuditMeta) {
      if (await prisma.tag.findUnique({ where: { name } }))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["This tag already exists."],
        });
      return prisma.$transaction(async (tx) => {
        const tag = await tx.tag.create({ data: { name } });
        await writeAudit(tx, {
          ...meta,
          action: "tag.created",
          entity: "tag",
          entityId: tag.id,
          after: { name },
        });
        return { id: tag.id, name: tag.name };
      });
    },

    async removeTag(id: string, meta: AuditMeta) {
      const tag = await prisma.tag.findUnique({ where: { id } });
      if (!tag) throw notFound("Tag");
      await prisma.$transaction(async (tx) => {
        await tx.tag.delete({ where: { id } });
        await writeAudit(tx, {
          ...meta,
          action: "tag.deleted",
          entity: "tag",
          entityId: id,
          before: { name: tag.name },
        });
      });
    },
  };
}

/** Creates the starting tags if they are missing. Idempotent; run by the seed. */
export async function seedDefaultTags(prisma: PrismaClient): Promise<void> {
  await prisma.tag.createMany({
    data: defaultTags.map((name) => ({ name })),
    skipDuplicates: true,
  });
}

export type ViewService = ReturnType<typeof createViewService>;
