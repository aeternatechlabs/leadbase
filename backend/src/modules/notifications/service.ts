import type { Prisma, PrismaClient } from "@leadbase/db";
import type { NotificationKind } from "@leadbase/shared";
import { publish } from "../../lib/events.js";

type Db = PrismaClient | Prisma.TransactionClient;

export type NewNotification = {
  userId: string;
  kind: NotificationKind;
  title: string;
  body?: string | null;
  link?: string | null;
};

/** In-app notifications, delivered live over SSE (MASTER-PLAN §14). */
export function createNotificationService(prisma: PrismaClient) {
  return {
    /**
     * Stores the notification and announces it. Inside a transaction the NOTIFY is only delivered
     * on commit, so a browser never fetches a notification that was rolled back.
     */
    async notify(db: Db, n: NewNotification) {
      const row = await db.notification.create({
        data: {
          userId: n.userId,
          kind: n.kind,
          title: n.title,
          body: n.body ?? null,
          link: n.link ?? null,
        },
      });
      await publish(db, {
        userId: n.userId,
        type: "notification",
        data: { id: row.id, title: row.title },
      });
      return row;
    },

    async list(userId: string, limit = 30) {
      // Retired scheduled sourcing alerts may still be stored from before the flow was simplified.
      const where = { userId, title: { not: "Lead sourcing needs attention" } };
      const [items, unread] = await Promise.all([
        prisma.notification.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true,
            kind: true,
            title: true,
            body: true,
            link: true,
            readAt: true,
            createdAt: true,
          },
        }),
        prisma.notification.count({ where: { ...where, readAt: null } }),
      ]);
      return { notifications: items, unread };
    },

    async markRead(userId: string, id?: string) {
      await prisma.notification.updateMany({
        where: { userId, readAt: null, ...(id ? { id } : {}) },
        data: { readAt: new Date() },
      });
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
