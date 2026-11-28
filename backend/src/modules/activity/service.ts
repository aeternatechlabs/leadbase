import type { PrismaClient } from "@leadbase/db";
import { taskTypeSchema } from "@leadbase/shared";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { publish } from "../../lib/events.js";
import { AppError, notFound } from "../../lib/errors.js";
import { assertInScope, inScope, requireScope } from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import type { NotificationService } from "../notifications/service.js";

// Notes and tasks (MASTER-PLAN §10). Both hang off a contact and optionally a lead. Access follows
// the contact: you may add a note or task where you may write the contact.

export const noteSchema = z.object({
  contactId: z.string().min(1).max(64),
  leadId: z.string().min(1).max(64).nullable().optional(),
  body: z.string().trim().min(1, "Write the note.").max(5000),
});

export const createTaskSchema = z.object({
  contactId: z.string().min(1).max(64),
  leadId: z.string().min(1).max(64).nullable().optional(),
  type: taskTypeSchema,
  title: z.string().trim().min(2, "Give the task a title.").max(200),
  dueAt: z.iso.datetime({ offset: true }),
  assigneeId: z.string().min(1).max(64).optional(),
});

export const updateTaskSchema = z
  .object({
    status: z.enum(["open", "done"]).optional(),
    title: z.string().trim().min(2).max(200).optional(),
    dueAt: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");

export const taskQuerySchema = z.object({
  view: z.enum(["mine", "overdue", "today", "upcoming", "done"]).default("mine"),
  contactId: z.string().max(64).optional(),
  leadId: z.string().max(64).optional(),
});

const DAY = 24 * 60 * 60 * 1000;

/** Start of today in IST, as a UTC instant. */
export function istToday(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const midnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  return new Date(midnight - 5.5 * 60 * 60 * 1000);
}

export function createActivityService(prisma: PrismaClient, notifications: NotificationService) {
  async function contactFor(auth: AuthContext, contactId: string, leadId?: string | null) {
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, mergedIntoId: null },
      include: { owner: { select: { teamId: true } } },
    });
    if (!contact) throw notFound("Contact");
    assertInScope(auth, "contacts.write", contact);
    if (leadId) {
      const lead = await prisma.lead.findUnique({ where: { id: leadId } });
      if (lead?.contactId !== contactId) throw notFound("Lead");
    }
    return contact;
  }

  return {
    async addNote(auth: AuthContext, input: z.infer<typeof noteSchema>, meta: AuditMeta) {
      await contactFor(auth, input.contactId, input.leadId);
      return prisma.$transaction(async (tx) => {
        const note = await tx.note.create({
          data: {
            contactId: input.contactId,
            leadId: input.leadId ?? null,
            body: input.body,
            authorId: auth.user.id,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "note.created",
          entity: "note",
          entityId: note.id,
          after: { contactId: input.contactId, leadId: input.leadId ?? null },
        });
        return note;
      });
    },

    async createTask(auth: AuthContext, input: z.infer<typeof createTaskSchema>, meta: AuditMeta) {
      const contact = await contactFor(auth, input.contactId, input.leadId);
      const assigneeId = input.assigneeId ?? auth.user.id;
      if (assigneeId !== auth.user.id) {
        // Giving work to someone else is an assignment (§8.2).
        assertInScope(auth, "contacts.assign", contact);
        const active = await prisma.user.count({ where: { id: assigneeId, status: "active" } });
        if (!active)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            assigneeId: ["Choose an active colleague."],
          });
      }
      return prisma.$transaction(async (tx) => {
        const task = await tx.task.create({
          data: {
            type: input.type,
            title: input.title,
            dueAt: new Date(input.dueAt),
            assigneeId,
            contactId: input.contactId,
            leadId: input.leadId ?? null,
            createdById: auth.user.id,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "task.created",
          entity: "task",
          entityId: task.id,
          after: { title: task.title, assigneeId, dueAt: task.dueAt },
        });
        await publish(tx, { userId: assigneeId, type: "task.changed", data: { id: task.id } });
        return task;
      });
    },

    async updateTask(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof updateTaskSchema>,
      meta: AuditMeta,
    ) {
      const task = await prisma.task.findUnique({
        where: { id },
        include: { contact: { include: { owner: { select: { teamId: true } } } } },
      });
      if (!task) throw notFound("Task");
      const own = task.assigneeId === auth.user.id;
      if (
        !own &&
        !(task.contact && inScope(auth, requireScope(auth, "contacts.write"), task.contact))
      )
        throw new AppError("forbidden", "You do not have permission to do this.");
      return prisma.$transaction(async (tx) => {
        const after = await tx.task.update({
          where: { id },
          data: {
            ...(input.title ? { title: input.title } : {}),
            ...(input.dueAt ? { dueAt: new Date(input.dueAt), dueNotifiedAt: null } : {}),
            ...(input.status
              ? { status: input.status, completedAt: input.status === "done" ? new Date() : null }
              : {}),
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: input.status === "done" ? "task.completed" : "task.updated",
          entity: "task",
          entityId: id,
          before: { status: task.status, title: task.title, dueAt: task.dueAt },
          after: { status: after.status, title: after.title, dueAt: after.dueAt },
        });
        await publish(tx, { userId: task.assigneeId, type: "task.changed", data: { id } });
        return after;
      });
    },

    async listTasks(auth: AuthContext, q: z.infer<typeof taskQuerySchema>) {
      const today = istToday();
      const tomorrow = new Date(today.getTime() + DAY);
      const now = new Date();
      const base =
        q.contactId || q.leadId
          ? {
              ...(q.contactId ? { contactId: q.contactId } : {}),
              ...(q.leadId ? { leadId: q.leadId } : {}),
            }
          : { assigneeId: auth.user.id };
      if (q.contactId) {
        const c = await prisma.contact.findUnique({
          where: { id: q.contactId },
          include: { owner: { select: { teamId: true } } },
        });
        if (!c) throw notFound("Contact");
        assertInScope(auth, "contacts.read", c);
      }
      const byView = {
        mine: { status: "open" as const },
        overdue: { status: "open" as const, dueAt: { lt: now } },
        today: { status: "open" as const, dueAt: { gte: today, lt: tomorrow } },
        upcoming: { status: "open" as const, dueAt: { gte: tomorrow } },
        done: { status: "done" as const },
      }[q.view];
      return prisma.task.findMany({
        where: { ...base, ...byView },
        include: {
          contact: { select: { id: true, name: true } },
          assignee: { select: { id: true, name: true } },
        },
        orderBy: q.view === "done" ? { completedAt: "desc" } : { dueAt: "asc" },
        take: 200,
      });
    },

    /**
     * "Callback due in 15 minutes" (§14). Run by the worker every minute; each task is notified once.
     */
    async notifyDueTasks(now = new Date()) {
      const soon = new Date(now.getTime() + 15 * 60 * 1000);
      const due = await prisma.task.findMany({
        where: {
          status: "open",
          dueNotifiedAt: null,
          dueAt: { lte: soon, gte: new Date(now.getTime() - DAY) },
        },
        include: { contact: { select: { name: true, id: true } } },
        take: 200,
      });
      for (const t of due) {
        await prisma.$transaction(async (tx) => {
          const claimed = await tx.task.updateMany({
            where: { id: t.id, dueNotifiedAt: null },
            data: { dueNotifiedAt: now },
          });
          if (!claimed.count) return;
          await notifications.notify(tx, {
            userId: t.assigneeId,
            kind: "task_due",
            title: `${t.type === "callback" ? "Callback" : "Task"} due: ${t.title}`,
            body: t.contact?.name ?? null,
            link: t.contact ? `/contacts/detail/?id=${t.contact.id}` : "/tasks/",
          });
        });
      }
      return due.length;
    },
  };
}

export type ActivityService = ReturnType<typeof createActivityService>;
