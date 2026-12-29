import type { PrismaClient } from "@leadbase/db";
import type { JobQueue } from "../../lib/queue.js";
import { jobNames } from "../../lib/queue.js";
import { escapeHtml, type Mailer } from "../../lib/mailer.js";
import type { ObjectStore } from "../../integrations/r2.js";
import { istDate } from "@leadbase/shared";

function slotFor(job: string, now: Date) {
  const day = istDate(now);
  if (
    job === jobNames.dailySummary ||
    job === jobNames.backupsVerify ||
    job === "tasks.overdue-digest"
  )
    return day;
  if (job === jobNames.integrationsHealth)
    return `${day}:${Math.floor(now.getTime() / (15 * 60_000))}`;
  if (job === jobNames.budgetsCheck || job === jobNames.templatesSync)
    return `${day}:${Math.floor(now.getTime() / 3_600_000)}`;
  if (job === jobNames.coldRead) return `${day}:${Math.floor(now.getTime() / 120_000)}`;
  return `${day}:${Math.floor(now.getTime() / 60_000)}`;
}

export function createOperationsService(
  prisma: PrismaClient,
  deps: {
    mailer: Mailer;
    queue: () => JobQueue;
    store: ObjectStore;
    backupStore: ObjectStore | null;
    backupRequired: boolean;
    syncTemplates: () => Promise<unknown>;
    budgetToday: () => Promise<unknown>;
    budgetCheck: (now: Date) => Promise<unknown>;
    healthChecks: {
      provider: string;
      configured: boolean;
      check: () => Promise<unknown>;
    }[];
  },
) {
  async function runOnce(job: string, work: (slot: string) => Promise<void>, now = new Date()) {
    const slot = slotFor(job, now);
    const slotKey = `${job}:${slot}`;
    let claimed = await prisma.scheduledJobRun.createMany({
      data: [{ slotKey, job, slot }],
      skipDuplicates: true,
    });
    if (!claimed.count) {
      const staleBefore = new Date(now.getTime() - 30 * 60_000);
      claimed = await prisma.scheduledJobRun.updateMany({
        where: {
          slotKey,
          OR: [{ status: "failed" }, { status: "running", startedAt: { lt: staleBefore } }],
        },
        data: {
          status: "running",
          attempts: { increment: 1 },
          startedAt: now,
          completedAt: null,
          error: null,
        },
      });
      if (!claimed.count) return false;
    }
    try {
      await work(slot);
      await prisma.scheduledJobRun.update({
        where: { slotKey },
        data: { status: "completed", completedAt: new Date(), error: null },
      });
      return true;
    } catch (error) {
      await prisma.scheduledJobRun.update({
        where: { slotKey },
        data: {
          status: "failed",
          error: error instanceof Error ? error.message.slice(0, 500) : "unknown",
        },
      });
      throw error;
    }
  }

  async function alertAdmins(key: string, title: string, detail: string, notifyInApp = true) {
    const admins = await prisma.user.findMany({
      where: { status: "active", roleRef: { name: "Admin" } },
      select: { id: true, email: true },
    });
    await prisma.$transaction(async (tx) => {
      const created = await tx.systemAlert.createMany({
        data: [{ incidentKey: key, kind: "operations", title, detail }],
        skipDuplicates: true,
      });
      if (created.count && notifyInApp && admins.length)
        await tx.notification.createMany({
          data: admins.map((admin) => ({
            userId: admin.id,
            kind: "system",
            title,
            body: detail,
            link: "/settings/integrations/",
          })),
        });
    });
    if (admins.length) {
      const recipients = admins.map((admin) => admin.email).sort();
      const deliveryKey = `admin-alert:${key}:${recipients.join(",")}`;
      const delivery = await prisma.systemMailDelivery.upsert({
        where: { key: deliveryKey },
        create: {
          key: deliveryKey,
          kind: "admin-alert",
          slot: key,
          recipients,
        },
        update: {},
      });
      if (!delivery.sentAt) {
        await deps.mailer.send({
          to: recipients,
          subject: title,
          text: detail,
          html: `<p>${escapeHtml(detail)}</p>`,
        });
        await prisma.systemMailDelivery.update({
          where: { id: delivery.id },
          data: { status: "sent", sentAt: new Date(), attempts: { increment: 1 } },
        });
      }
    }
  }

  return {
    runOnce,
    alertAdmins,
    dailySummary(now = new Date()) {
      return runOnce(
        jobNames.dailySummary,
        async (slot) => {
          const [admins, newEnquiries, repeatEnquiries, unassigned, overdue, handoffs, meta] =
            await Promise.all([
              prisma.user.findMany({
                where: { status: "active", roleRef: { name: "Admin" } },
                select: { email: true },
              }),
              prisma.auditLog.count({
                where: {
                  action: "lead.created",
                  createdAt: { gte: new Date(`${slot}T00:00:00+05:30`) },
                },
              }),
              prisma.auditLog.count({
                where: {
                  action: "lead.repeat_enquiry",
                  createdAt: { gte: new Date(`${slot}T00:00:00+05:30`) },
                },
              }),
              prisma.lead.count({ where: { ownerId: null, stage: { notIn: ["won", "lost"] } } }),
              prisma.task.count({
                where: { status: "open", source: "website_enquiry", dueAt: { lt: now } },
              }),
              prisma.handoff.count({ where: { status: "open" } }),
              prisma.integrationState.findUnique({ where: { provider: "meta" } }),
            ]);
          const recipients = admins.map((admin) => admin.email).sort();
          if (!recipients.length) return;
          const key = `daily-summary:${slot}:${recipients.join(",")}`;
          const delivery = await prisma.systemMailDelivery.upsert({
            where: { key },
            create: { key, kind: "daily-summary", slot, recipients },
            update: {},
          });
          if (delivery.sentAt) return;
          const text = [
            `New website enquiries: ${newEnquiries}`,
            `Repeat website enquiries: ${repeatEnquiries}`,
            `Unassigned open leads: ${unassigned}`,
            `Overdue enquiry tasks: ${overdue}`,
            `Open WhatsApp handoffs: ${handoffs}`,
            `Meta: ${meta?.status ?? "not configured"}${meta?.automaticPaused ? " (automatic sends paused)" : ""}`,
          ].join("\n");
          await deps.mailer.send({
            to: recipients,
            subject: `Leadbase daily summary — ${slot}`,
            text,
            html: `<pre>${escapeHtml(text)}</pre>`,
          });
          await prisma.systemMailDelivery.update({
            where: { id: delivery.id },
            data: { status: "sent", sentAt: new Date(), attempts: { increment: 1 } },
          });
        },
        now,
      );
    },

    redrive(now = new Date()) {
      return runOnce(
        jobNames.webhookRedrive,
        async () => {
          const events = await prisma.webhookEvent.findMany({
            where: {
              OR: [
                { provider: "meta", status: { in: ["received", "processing", "failed"] } },
                { provider: "website-form", status: { in: ["received", "failed"] } },
              ],
              attempts: { lt: 10 },
            },
            orderBy: { createdAt: "asc" },
            take: 100,
          });
          for (const event of events) {
            const claimed = await prisma.webhookEvent.updateMany({
              where: { id: event.id, attempts: event.attempts },
              data: { attempts: { increment: 1 }, lastQueuedAt: now },
            });
            if (claimed.count)
              await deps
                .queue()
                .send(event.provider === "meta" ? jobNames.metaWebhook : jobNames.websiteForm, {
                  eventId: event.id,
                });
          }
        },
        now,
      );
    },

    templates(now = new Date()) {
      return runOnce(
        jobNames.templatesSync,
        async () => {
          await deps.syncTemplates();
        },
        now,
      );
    },

    budgets(now = new Date()) {
      return runOnce(
        jobNames.budgetsCheck,
        async () => {
          await deps.budgetCheck(now);
        },
        now,
      );
    },

    backups(now = new Date()) {
      return runOnce(
        jobNames.backupsVerify,
        async () => {
          if (!deps.backupStore) {
            const status = deps.backupRequired ? "failed" : "not_configured";
            await prisma.integrationState.upsert({
              where: { provider: "backups" },
              create: {
                provider: "backups",
                status,
                detail: "Backup credentials are not configured",
                checkedAt: now,
                ...(deps.backupRequired ? { failedAt: now } : {}),
              },
              update: {
                status,
                detail: "Backup credentials are not configured",
                checkedAt: now,
                ...(deps.backupRequired ? { failedAt: now } : {}),
              },
            });
            if (deps.backupRequired)
              await alertAdmins(
                `backups:not-configured:${istDate(now)}`,
                "Backup verification failed",
                "Backup credentials are not configured.",
              );
            return;
          }
          const latest = await deps.backupStore.latest("daily/");
          const stale =
            !latest ||
            latest.size <= 0 ||
            now.getTime() - latest.modifiedAt.getTime() > 30 * 60 * 60 * 1000;
          await prisma.integrationState.upsert({
            where: { provider: "backups" },
            create: {
              provider: "backups",
              status: stale ? "failed" : "healthy",
              detail: stale
                ? "The latest daily backup is missing, empty, or older than 30 hours"
                : `Latest backup checked ${latest.modifiedAt.toISOString()}`,
              checkedAt: now,
              ...(stale ? { failedAt: now } : {}),
            },
            update: {
              status: stale ? "failed" : "healthy",
              detail: stale
                ? "The latest daily backup is missing, empty, or older than 30 hours"
                : `Latest backup checked ${latest.modifiedAt.toISOString()}`,
              checkedAt: now,
              failedAt: stale ? now : null,
            },
          });
          if (stale)
            await alertAdmins(
              `backups:stale:${istDate(now)}`,
              "Backup verification failed",
              "The latest daily backup is missing, empty, or older than 30 hours.",
            );
        },
        now,
      );
    },

    health(now = new Date()) {
      return runOnce(
        jobNames.integrationsHealth,
        async () => {
          for (const check of deps.healthChecks) {
            if (!check.configured) {
              await prisma.integrationState.upsert({
                where: { provider: check.provider },
                create: { provider: check.provider, status: "not_configured", checkedAt: now },
                update: { status: "not_configured", checkedAt: now },
              });
              continue;
            }
            try {
              const result = await check.check();
              if (typeof result !== "object" || result === null)
                throw new Error(`${check.provider} returned an invalid health response`);
              const values = result as Record<string, unknown>;
              if (
                check.provider === "meta" &&
                (typeof values.phone !== "string" || typeof values.name !== "string")
              )
                throw new Error("Meta returned an invalid health response");
              if (check.provider === "sarvam" && typeof values.campaigns !== "number")
                throw new Error("Sarvam returned an invalid health response");
              if (
                check.provider === "apify" &&
                (typeof values.username !== "string" || typeof values.plan !== "string")
              )
                throw new Error("Apify returned an invalid health response");
              const qualityRating =
                typeof values.qualityRating === "string" ? values.qualityRating : null;
              const messagingLimit =
                typeof values.messagingLimit === "string" ? values.messagingLimit : null;
              const degraded = qualityRating === "RED" || qualityRating === "FLAGGED";
              const detail = JSON.stringify(result).slice(0, 500);
              await prisma.integrationState.upsert({
                where: { provider: check.provider },
                create: {
                  provider: check.provider,
                  status: degraded ? "degraded" : "healthy",
                  detail,
                  qualityRating,
                  messagingLimit,
                  checkedAt: now,
                },
                update: {
                  status: degraded ? "degraded" : "healthy",
                  detail,
                  qualityRating,
                  messagingLimit,
                  checkedAt: now,
                  failedAt: null,
                },
              });
            } catch (error) {
              const detail =
                error instanceof Error ? error.message.slice(0, 500) : "Health check failed";
              const before = await prisma.integrationState.findUnique({
                where: { provider: check.provider },
              });
              await prisma.integrationState.upsert({
                where: { provider: check.provider },
                create: {
                  provider: check.provider,
                  status: "failed",
                  detail,
                  checkedAt: now,
                  failedAt: now,
                },
                update: {
                  status: "failed",
                  detail,
                  checkedAt: now,
                  failedAt: before?.failedAt ?? now,
                },
              });
              if (before?.status !== "failed")
                await alertAdmins(
                  `health:${check.provider}:${istDate(now)}`,
                  `${check.provider} health check failed`,
                  detail,
                );
            }
          }
        },
        now,
      );
    },

    async overdueDigest(now = new Date()) {
      return runOnce(
        "tasks.overdue-digest",
        async (slot) => {
          const users = await prisma.user.findMany({
            where: { status: "active", tasks: { some: { status: "open", dueAt: { lt: now } } } },
            select: { id: true, email: true },
          });
          for (const user of users) {
            const tasks = await prisma.task.findMany({
              where: { assigneeId: user.id, status: "open", dueAt: { lt: now } },
              orderBy: [
                { source: { sort: "desc", nulls: "last" } },
                { priority: "asc" },
                { dueAt: "asc" },
                { id: "asc" },
              ],
              select: { id: true, title: true, dueAt: true },
            });
            if (!tasks.length) continue;
            const key = `overdue-digest:${slot}:${user.id}`;
            const delivery = await prisma.systemMailDelivery.upsert({
              where: { key },
              create: {
                key,
                kind: "overdue-digest",
                slot,
                recipient: user.email,
                recipients: [user.email],
                subjectIds: tasks.map((task) => task.id),
              },
              update: {},
            });
            if (delivery.sentAt) continue;
            const snapshotTasks = await prisma.task.findMany({
              where: { id: { in: delivery.subjectIds } },
              orderBy: [
                { source: { sort: "desc", nulls: "last" } },
                { priority: "asc" },
                { dueAt: "asc" },
                { id: "asc" },
              ],
              select: { title: true, dueAt: true },
            });
            const text = snapshotTasks
              .map((task) => `${task.title} — ${task.dueAt.toISOString()}`)
              .join("\n");
            try {
              await deps.mailer.send({
                to: [user.email],
                subject: `Overdue tasks — ${slot}`,
                text,
                html: `<pre>${escapeHtml(text)}</pre>`,
              });
              await prisma.systemMailDelivery.update({
                where: { id: delivery.id },
                data: {
                  status: "sent",
                  sentAt: new Date(),
                  attempts: { increment: 1 },
                  error: null,
                },
              });
            } catch (error) {
              await prisma.systemMailDelivery.update({
                where: { id: delivery.id },
                data: {
                  status: "failed",
                  attemptedAt: new Date(),
                  attempts: { increment: 1 },
                  error: error instanceof Error ? error.message.slice(0, 500) : "unknown",
                },
              });
              throw error;
            }
          }
        },
        now,
      );
    },

    async retainWhatsappMedia(now = new Date(), retentionDays = 90) {
      const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
      const files = await prisma.file.findMany({
        where: { purpose: "whatsapp_media", createdAt: { lt: cutoff } },
        orderBy: { createdAt: "asc" },
        take: 100,
      });
      for (const file of files) {
        await deps.store.remove(file.key);
        await prisma.$transaction(async (tx) => {
          await tx.message.updateMany({
            where: { mediaFileId: file.id },
            data: { mediaFileId: null },
          });
          await tx.file.delete({ where: { id: file.id } });
        });
      }
      return files.length;
    },
  };
}
