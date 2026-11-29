import type { PrismaClient } from "@leadbase/db";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";

// Knowledge versioning (MASTER-PLAN §11.2, §10): draft → approved → live. Exactly one version is
// live; making a version live retires the previous one. Live versions are never edited, so every
// AI run records exactly which text it answered from.

export const knowledgeDraftSchema = z.object({
  content: z.string().trim().min(50).max(60_000),
  note: z.string().trim().max(300).optional(),
});

export function createKnowledgeService(prisma: PrismaClient) {
  let cache: { id: string; version: number; content: string } | null = null;

  return {
    /** The live version, cached in memory until a new version goes live. */
    async live() {
      if (cache) return cache;
      const row = await prisma.knowledgeVersion.findFirst({
        where: { status: "live" },
        select: { id: true, version: true, content: true },
      });
      cache = row;
      return row;
    },

    list() {
      return prisma.knowledgeVersion.findMany({
        orderBy: { version: "desc" },
        select: {
          id: true,
          version: true,
          status: true,
          note: true,
          createdAt: true,
          approvedAt: true,
          liveAt: true,
          createdBy: { select: { id: true, name: true } },
          approvedBy: { select: { id: true, name: true } },
        },
      });
    },

    async get(id: string) {
      const row = await prisma.knowledgeVersion.findUnique({ where: { id } });
      if (!row) throw notFound("Knowledge version");
      return row;
    },

    async createDraft(input: z.infer<typeof knowledgeDraftSchema>, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const last = await tx.knowledgeVersion.findFirst({ orderBy: { version: "desc" } });
        const row = await tx.knowledgeVersion.create({
          data: {
            version: (last?.version ?? 0) + 1,
            content: input.content,
            note: input.note ?? null,
            createdById: meta.actorId ?? null,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "knowledge.drafted",
          entity: "knowledge_version",
          entityId: row.id,
          after: { version: row.version },
        });
        return row;
      });
    },

    async updateDraft(id: string, input: z.infer<typeof knowledgeDraftSchema>, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.knowledgeVersion.findUnique({ where: { id } });
        if (!row) throw notFound("Knowledge version");
        if (row.status !== "draft")
          throw new AppError("conflict", "Only drafts can be edited. Create a new draft instead.");
        const updated = await tx.knowledgeVersion.update({
          where: { id },
          data: { content: input.content, note: input.note ?? row.note },
        });
        await writeAudit(tx, {
          ...meta,
          action: "knowledge.edited",
          entity: "knowledge_version",
          entityId: id,
          after: { version: row.version },
        });
        return updated;
      });
    },

    async approve(id: string, meta: AuditMeta) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.knowledgeVersion.findUnique({ where: { id } });
        if (!row) throw notFound("Knowledge version");
        if (row.status !== "draft") throw new AppError("conflict", "Only drafts can be approved.");
        const updated = await tx.knowledgeVersion.update({
          where: { id },
          data: { status: "approved", approvedById: meta.actorId ?? null, approvedAt: new Date() },
        });
        await writeAudit(tx, {
          ...meta,
          action: "knowledge.approved",
          entity: "knowledge_version",
          entityId: id,
          after: { version: row.version },
        });
        return updated;
      });
    },

    async publish(id: string, meta: AuditMeta) {
      const result = await prisma.$transaction(async (tx) => {
        const row = await tx.knowledgeVersion.findUnique({ where: { id } });
        if (!row) throw notFound("Knowledge version");
        if (row.status !== "approved")
          throw new AppError("conflict", "Approve this version before making it live.");
        const previous = await tx.knowledgeVersion.findFirst({ where: { status: "live" } });
        await tx.knowledgeVersion.updateMany({
          where: { status: "live" },
          data: { status: "retired" },
        });
        const updated = await tx.knowledgeVersion.update({
          where: { id },
          data: { status: "live", liveAt: new Date() },
        });
        await writeAudit(tx, {
          ...meta,
          action: "knowledge.published",
          entity: "knowledge_version",
          entityId: id,
          before: previous ? { version: previous.version } : undefined,
          after: { version: row.version },
        });
        return updated;
      });
      cache = null;
      return result;
    },

    /** Seeds version 1 as live when no knowledge exists yet (first start after Phase 3). */
    async seedIfEmpty(content: string) {
      const count = await prisma.knowledgeVersion.count();
      if (count > 0) return false;
      await prisma.knowledgeVersion.create({
        data: {
          version: 1,
          content,
          status: "live",
          note: "Approved by the owner on 29 Nov 2026 (docs/whatsapp/knowledge-base.md).",
          approvedAt: new Date(),
          liveAt: new Date(),
        },
      });
      cache = null;
      return true;
    },

    /** Drops the in-memory copy. Tests call this after editing rows directly. */
    clearCache() {
      cache = null;
    },
  };
}

export type KnowledgeService = ReturnType<typeof createKnowledgeService>;
