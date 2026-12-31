import type { Prisma, PrismaClient } from "@leadbase/db";
import { can, taskTypeLabels, taskTypeSchema, type TaskType } from "@leadbase/shared";
import { z } from "zod";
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
import type { AuthContext } from "../auth/types.js";
import type { NotificationService } from "../notifications/service.js";
import type { SalesRoutingService } from "../sales-routing/service.js";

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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A fallback task for a lead's owner (§11.1 step 9): the reply flow could not reach the customer
 * by itself, so a person acts. One task per lead and title, so a retried job or webhook never
 * adds a second. The owner is the lead's, else the contact's, else an active admin. The task is
 * due at once, so the due-task sweep notifies the owner. Must run inside a transaction.
 */
export async function ensureOwnerTask(
  tx: Prisma.TransactionClient,
  input: {
    leadId: string;
    title: string;
    type?: TaskType;
    assigneeId?: string;
    dueAt?: Date;
    priority?: string;
    source?: string;
    sourceRef?: string;
    escalateAt?: Date;
  },
): Promise<{ id: string; created: boolean } | null> {
  const title = input.title.slice(0, 200);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`owner-task:${input.leadId}:${title}`}))`;
  const existing = await tx.task.findFirst({
    where: { leadId: input.leadId, title },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };
  const lead = await tx.lead.findUnique({
    where: { id: input.leadId },
    select: { ownerId: true, contactId: true, contact: { select: { ownerId: true } } },
  });
  if (!lead) return null;
  const assigneeId =
    input.assigneeId ??
    lead.ownerId ??
    lead.contact.ownerId ??
    (
      await tx.user.findFirst({
        where: {
          status: "active",
          isBreakGlass: false,
          roleRef: { permissions: { some: { permission: "users.manage" } } },
        },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      })
    )?.id;
  if (!assigneeId) return null;
  const task = await tx.task.create({
    data: {
      type: input.type ?? "follow_up",
      title,
      dueAt: input.dueAt ?? new Date(),
      priority: input.priority ?? "normal",
      source: input.source,
      sourceRef: input.sourceRef,
      escalateAt: input.escalateAt,
      assigneeId,
      contactId: lead.contactId,
      leadId: input.leadId,
    },
  });
  return { id: task.id, created: true };
}

/**
 * A prospect's call back or meeting is finished by saving the call's outcome on the prospect, so
 * the prospect always moves on with it (owner decision, 4 Dec 2026). Only "Send info" is ticked
 * done here, once the agent has sent it from their own WhatsApp or email.
 */
function assertCompletable(task: { prospectId: string | null; type: string }) {
  if (task.prospectId && task.type !== "send_info")
    throw new AppError(
      "conflict",
      "Open the prospect and save the call's outcome. That finishes this task and sets the next step.",
    );
}

/**
 * Info sent: the prospect keeps its owner and gets the natural next step, a call back in 2 days
 * to hear what they think, so it is never left with no next step and recycled.
 */
async function afterInfoSent(
  tx: Prisma.TransactionClient,
  task: { prospectId: string | null; type: string; assigneeId: string },
) {
  if (!task.prospectId || task.type !== "send_info") return;
  const p = await tx.prospect.findUnique({
    where: { id: task.prospectId },
    select: { id: true, name: true, status: true, ownerId: true },
  });
  if (!p || p.status !== "follow_up" || !p.ownerId) return;
  const now = new Date();
  await tx.prospect.update({ where: { id: p.id }, data: { lastActivityAt: now } });
  await tx.prospectEvent.create({
    data: {
      prospectId: p.id,
      userId: p.ownerId,
      actorId: task.assigneeId,
      kind: "info_sent",
    },
  });
  await tx.task.create({
    data: {
      type: "callback",
      title: `Call back ${p.name} about the info sent`.slice(0, 200),
      dueAt: new Date(now.getTime() + 2 * DAY_MS),
      assigneeId: p.ownerId,
      prospectId: p.id,
      createdById: task.assigneeId,
    },
  });
}

/** A comma-separated query value, such as ?type=callback,meeting, read as a list of known values. */
const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.slice(0, 500).split(",").filter(Boolean) : v),
    z.array(item).max(20),
  );

/**
 * Task list filters (§12). They mirror the CRM's URL query, so a saved view is the same as a
 * shared link. The five built-in views (All open, Overdue, Today, Upcoming, Done) are presets of
 * `status` and `due`.
 */
export const taskQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: csv(taskTypeSchema).optional(),
  status: z.enum(["open", "done", "all"]).default("open"),
  due: z.enum(["overdue", "today", "remaining_today", "upcoming"]).optional(),
  dueFrom: z.iso.date().optional(),
  dueTo: z.iso.date().optional(),
  /** "me" (the default), "any" (every task you may see) or a colleague's id. */
  assignee: z.string().min(1).max(64).default("me"),
  contactId: z.string().max(64).optional(),
  leadId: z.string().max(64).optional(),
  sort: z
    .enum(["dueAt", "-dueAt", "createdAt", "-createdAt", "title", "-title", "-completedAt"])
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type TaskQuery = z.infer<typeof taskQuerySchema>;

const taskIds = z.array(z.string().min(1).max(64)).min(1).max(500);

/** Bulk actions on tasks (§12). Each is permission-checked per task and audited. */
export const taskBulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("complete"), ids: taskIds }),
  z.object({
    action: z.literal("reassign"),
    ids: taskIds,
    assigneeId: z.string().min(1).max(64),
  }),
]);

const istDayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istDayEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

const DAY = 24 * 60 * 60 * 1000;

/** Start of today in IST, as a UTC instant. */
export function istToday(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const midnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  return new Date(midnight - 5.5 * 60 * 60 * 1000);
}

const taskInclude = {
  contact: { select: { id: true, name: true } },
  lead: { select: { id: true } },
  /** Phase 8A: a prospect's callback (§11.5) */
  prospect: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
} as const;

/**
 * The tasks a user may see (§8.2): their own, plus tasks on contacts inside their contact read
 * scope. Then the list filters (§12) narrow that set.
 */
export function guestTaskWhere(auth: AuthContext): Prisma.TaskWhereInput {
  const leadScope = scopeFor(auth, "leads.read");
  const contactScope = scopeFor(auth, "contacts.read");
  if (!leadScope || !contactScope) return { id: { in: [] } };
  return {
    assigneeId: auth.user.id,
    prospectId: null,
    lead: ownerWhere(auth, leadScope),
    contact: { mergedIntoId: null, AND: [contactOwnerWhere(auth, contactScope)] },
  };
}

export function taskWhere(auth: AuthContext, q: Partial<TaskQuery>): Prisma.TaskWhereInput {
  const readScope = scopeFor(auth, "contacts.read");
  const visible: Prisma.TaskWhereInput = readScope
    ? {
        OR: [
          { assigneeId: auth.user.id },
          { contact: { AND: [{ mergedIntoId: null }, contactOwnerWhere(auth, readScope)] } },
        ],
      }
    : { assigneeId: auth.user.id };
  const and: Prisma.TaskWhereInput[] = [auth.user.isGuest ? guestTaskWhere(auth) : visible];

  const assignee = q.assignee ?? "me";
  if (assignee === "me") and.push({ assigneeId: auth.user.id });
  else if (assignee !== "any") and.push({ assigneeId: assignee });

  const status = q.status ?? "open";
  if (status !== "all") and.push({ status });
  if (q.type?.length) and.push({ type: { in: q.type } });
  if (q.contactId) and.push({ contactId: q.contactId });
  if (q.leadId) and.push({ leadId: q.leadId });
  if (q.q) {
    and.push({
      OR: [
        { title: { contains: q.q, mode: "insensitive" } },
        { contact: { name: { contains: q.q, mode: "insensitive" } } },
      ],
    });
  }

  const now = new Date();
  const today = istToday(now);
  const tomorrow = new Date(today.getTime() + DAY);
  if (q.due === "overdue") and.push({ dueAt: { lt: now } });
  else if (q.due === "today") and.push({ dueAt: { gte: today, lt: tomorrow } });
  else if (q.due === "remaining_today") and.push({ dueAt: { gte: now, lt: tomorrow } });
  else if (q.due === "upcoming") and.push({ dueAt: { gte: tomorrow } });
  if (q.dueFrom) and.push({ dueAt: { gte: istDayStart(q.dueFrom) } });
  if (q.dueTo) and.push({ dueAt: { lte: istDayEnd(q.dueTo) } });
  return { AND: and };
}

/** Open tasks sort by due date; done tasks by when they were finished, newest first. */
function taskOrder(q: Partial<TaskQuery>): Prisma.TaskOrderByWithRelationInput[] {
  const explicit = q.sort;
  if (!explicit && q.status !== "done")
    return [
      { source: { sort: "desc", nulls: "last" } },
      { priority: "asc" },
      { dueAt: "asc" },
      { id: "asc" },
    ];
  const sort = explicit ?? "-completedAt";
  const field = sort.replace("-", "") as "dueAt" | "createdAt" | "title" | "completedAt";
  const dir = sort.startsWith("-") ? "desc" : "asc";
  if (field === "completedAt")
    return [{ completedAt: { sort: dir, nulls: "last" } }, { id: "asc" }];
  return [{ [field]: dir }, { id: "asc" }];
}

export function createActivityService(
  prisma: PrismaClient,
  notifications: NotificationService,
  salesRouting?: SalesRoutingService,
) {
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
      const assigneeId = input.assigneeId ?? auth.user.id;
      if (auth.user.isGuest) {
        if (assigneeId !== auth.user.id)
          throw new AppError("forbidden", "Guests can create tasks for themselves.");
        const scope = requireScope(auth, "leads.write");
        const contactScope = requireScope(auth, "contacts.read");
        if (
          !input.leadId ||
          !(await prisma.lead.count({
            where: {
              id: input.leadId,
              contactId: input.contactId,
              ...ownerWhere(auth, scope),
              contact: { mergedIntoId: null, AND: [contactOwnerWhere(auth, contactScope)] },
            },
          }))
        )
          throw notFound("Lead");
      }
      if (assigneeId !== auth.user.id) {
        const contact = await contactFor(auth, input.contactId, input.leadId);
        // Giving work to someone else is an assignment (§8.2).
        assertInScope(auth, "contacts.assign", contact);
        const active = await prisma.user.count({ where: { id: assigneeId, status: "active" } });
        if (!active)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            assigneeId: ["Choose an active colleague."],
          });
      }
      if (!auth.user.isGuest && assigneeId === auth.user.id)
        await contactFor(auth, input.contactId, input.leadId);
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
      const scope = auth.user.isGuest ? guestTaskWhere(auth) : {};
      const task = await prisma.task.findFirst({
        where: { id, AND: [scope] },
        include: { contact: { include: { owner: { select: { teamId: true } } } } },
      });
      if (!task) throw notFound("Task");
      const own = task.assigneeId === auth.user.id;
      if (
        !own &&
        !(task.contact && inScope(auth, requireScope(auth, "contacts.write"), task.contact))
      )
        throw new AppError("forbidden", "You do not have permission to do this.");
      if (input.status === "done" && task.status === "open") assertCompletable(task);
      return prisma.$transaction(async (tx) => {
        if (input.status === "done" && task.status === "open") await afterInfoSent(tx, task);
        const after = await tx.task.update({
          where: { id, AND: [scope] },
          data: {
            ...(input.title ? { title: input.title } : {}),
            ...(input.dueAt ? { dueAt: new Date(input.dueAt), dueNotifiedAt: null } : {}),
            ...(input.status
              ? { status: input.status, completedAt: input.status === "done" ? new Date() : null }
              : {}),
          },
        });
        if (input.status === "open" && task.prospectId) {
          await tx.prospect.updateMany({
            where: {
              id: task.prospectId,
              ownerId: { not: null },
              status: { in: ["assigned", "retry"] },
            },
            data: { status: "follow_up" },
          });
        }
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

    where: taskWhere,

    async listTasks(auth: AuthContext, q: TaskQuery) {
      if (q.contactId) {
        const c = await prisma.contact.findFirst({
          where: {
            id: q.contactId,
            ...(auth.user.isGuest
              ? contactOwnerWhere(auth, requireScope(auth, "contacts.read"))
              : {}),
          },
          include: { owner: { select: { teamId: true } } },
        });
        if (!c) throw notFound("Contact");
        assertInScope(auth, "contacts.read", c);
      }
      const filter = taskWhere(auth, q);
      const [tasks, total] = await Promise.all([
        prisma.task.findMany({
          where: filter,
          include: taskInclude,
          orderBy: taskOrder(q),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.task.count({ where: filter }),
      ]);
      return { tasks, total };
    },

    /**
     * Bulk actions (§12). Completing needs the same right as completing one task: it is yours, or
     * you may write its contact. Reassigning gives work to someone else, so it needs
     * contacts.assign over the task's contact. Tasks outside that are skipped, never changed, and
     * every changed task gets its own audit row.
     */
    async bulkTasks(auth: AuthContext, input: z.infer<typeof taskBulkSchema>, meta: AuditMeta) {
      const tasks = await prisma.task.findMany({
        where: { id: { in: input.ids } },
        include: { contact: { include: { owner: { select: { teamId: true } } } } },
      });
      const writeScope = scopeFor(auth, "contacts.write");
      const assignScope = scopeFor(auth, "contacts.assign");
      const allowed = tasks.filter((t) => {
        if (input.action === "complete") {
          if (t.assigneeId === auth.user.id) return true;
          return !!t.contact && !!writeScope && inScope(auth, writeScope, t.contact);
        }
        return !!t.contact && !!assignScope && inScope(auth, assignScope, t.contact);
      });
      if (input.action === "reassign") {
        if (!assignScope) throw new AppError("forbidden", "You can't reassign tasks.");
        const active = await prisma.user.count({
          where: { id: input.assigneeId, status: "active" },
        });
        if (!active)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            assigneeId: ["Choose an active colleague."],
          });
      }
      const now = new Date();
      let updated = 0;
      await prisma.$transaction(async (tx) => {
        for (const t of allowed) {
          if (input.action === "complete") {
            if (t.status === "done") continue;
            // A prospect's call or meeting is finished by saving the call's outcome instead.
            if (t.prospectId && t.type !== "send_info") continue;
            await afterInfoSent(tx, t);
            await tx.task.update({
              where: { id: t.id },
              data: { status: "done", completedAt: now },
            });
            await writeAudit(tx, {
              ...meta,
              action: "task.completed",
              entity: "task",
              entityId: t.id,
              before: { status: t.status },
              after: { status: "done", bulk: true },
            });
            await publish(tx, { userId: t.assigneeId, type: "task.changed", data: { id: t.id } });
          } else {
            if (t.assigneeId === input.assigneeId) continue;
            // A new owner gets a fresh "due soon" notice.
            await tx.task.update({
              where: { id: t.id },
              data: { assigneeId: input.assigneeId, dueNotifiedAt: null },
            });
            await writeAudit(tx, {
              ...meta,
              action: "task.reassigned",
              entity: "task",
              entityId: t.id,
              before: { assigneeId: t.assigneeId },
              after: { assigneeId: input.assigneeId, bulk: true },
            });
            for (const userId of [t.assigneeId, input.assigneeId])
              await publish(tx, { userId, type: "task.changed", data: { id: t.id } });
          }
          updated += 1;
        }
      });
      return { updated, skipped: input.ids.length - allowed.length };
    },

    /**
     * CSV export (§12): needs data.export, covers only tasks the caller may see, and is audited as
     * a sensitive read with the filters and row count.
     */
    async exportTasks(auth: AuthContext, q: TaskQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.task.findMany({
        where: taskWhere(auth, q),
        include: taskInclude,
        orderBy: taskOrder(q),
        take: 10_000,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "task.exported",
        entity: "task",
        after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } },
      });
      return toCsv([
        ["Title", "Type", "Status", "Due", "Contact", "Assignee", "Completed", "Created"],
        ...rows.map((t) => [
          t.title,
          t.type in taskTypeLabels ? taskTypeLabels[t.type as TaskType] : t.type,
          t.status === "done" ? "Done" : "Open",
          t.dueAt.toISOString(),
          t.contact?.name ?? "",
          t.assignee.name,
          t.completedAt?.toISOString() ?? "",
          t.createdAt.toISOString(),
        ]),
      ]);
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
        include: {
          contact: { select: { name: true, id: true } },
          prospect: { select: { name: true, id: true } },
        },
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
            body: t.contact?.name ?? t.prospect?.name ?? null,
            link: t.contact
              ? `/contacts/detail/?id=${t.contact.id}`
              : t.prospect
                ? `/sourcing/prospects/detail/?id=${t.prospect.id}`
                : "/tasks/",
          });
        });
      }
      const overdue = await prisma.task.findMany({
        where: {
          status: "open",
          source: "website_enquiry",
          dueAt: { lte: now },
          escalationAlertedAt: null,
        },
        include: { assignee: { select: { teamId: true } } },
        take: 200,
      });
      for (const task of overdue) {
        await prisma.$transaction(async (tx) => {
          const claimed = await tx.task.updateMany({
            where: { id: task.id, escalationAlertedAt: null, status: "open" },
            data: { escalationAlertedAt: now },
          });
          if (!claimed.count) return;
          let recipients = task.assignee.teamId
            ? await tx.teamManager.findMany({
                where: { teamId: task.assignee.teamId, user: { status: "active" } },
                select: { userId: true },
              })
            : [];
          if (!recipients.length)
            recipients = await tx.user
              .findMany({
                where: { status: "active", roleRef: { name: "Admin" } },
                select: { id: true },
              })
              .then((users) => users.map((user) => ({ userId: user.id })));
          for (const recipient of recipients)
            await notifications.notify(tx, {
              userId: recipient.userId,
              kind: "system",
              title: `Overdue enquiry: ${task.title}`,
              link: task.leadId ? `/leads/detail/?id=${task.leadId}` : "/tasks/",
            });
        });
      }

      if (salesRouting) {
        const escalations = await prisma.task.findMany({
          where: {
            status: "open",
            source: "website_enquiry",
            escalateAt: { lte: now },
            escalationHandledAt: null,
            leadId: { not: null },
          },
          include: {
            lead: { select: { id: true, ownerId: true, contactId: true, businessLineId: true } },
          },
          take: 200,
        });
        for (const task of escalations) {
          const lead = task.lead;
          if (!lead?.businessLineId) continue;
          const businessLineId = lead.businessLineId;
          await prisma.$transaction(async (tx) => {
            const locked = await tx.task.findFirst({
              where: { id: task.id, status: "open", escalationHandledAt: null },
            });
            if (!locked) return;
            const rule = await tx.salesRoutingRule.findUnique({ where: { businessLineId } });
            if (rule?.mode !== "round_robin") {
              await tx.task.update({ where: { id: task.id }, data: { escalationHandledAt: now } });
              return;
            }
            const routed = await salesRouting.route(tx, businessLineId, {
              idempotencyKey: `enquiry-escalation:${task.id}`,
              excludeUserId: locked.assigneeId,
            });
            if (!routed.ownerId || routed.ownerId === locked.assigneeId) {
              await tx.task.update({ where: { id: task.id }, data: { escalationHandledAt: now } });
              return;
            }
            const oldOwnerId = lead.ownerId;
            await tx.task.update({
              where: { id: task.id },
              data: {
                assigneeId: routed.ownerId,
                dueNotifiedAt: null,
                escalationHandledAt: now,
                reassignedAt: now,
              },
            });
            await tx.lead.update({
              where: { id: lead.id },
              data: { ownerId: routed.ownerId },
            });
            if (oldOwnerId)
              await tx.contact.updateMany({
                where: { id: lead.contactId, ownerId: oldOwnerId },
                data: { ownerId: routed.ownerId },
              });
            await notifications.notify(tx, {
              userId: routed.ownerId,
              kind: "lead_assigned",
              title: `Reassigned overdue enquiry: ${task.title}`,
              link: `/leads/detail/?id=${lead.id}`,
            });
            await writeAudit(tx, {
              action: "enquiry.reassigned",
              entity: "task",
              entityId: task.id,
              before: { ownerId: oldOwnerId, assigneeId: locked.assigneeId },
              after: { ownerId: routed.ownerId, businessLineId },
            });
          });
        }
      }
      return due.length + overdue.length;
    },
  };
}

export type ActivityService = ReturnType<typeof createActivityService>;
