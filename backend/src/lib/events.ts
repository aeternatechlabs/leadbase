import type { PrismaClient } from "@leadbase/db";
import pg from "pg";
import type { Logger } from "./logger.js";

/**
 * Live updates for the CRM (MASTER-PLAN §4, /api/events). The API and the worker are separate
 * processes, so events travel through PostgreSQL LISTEN/NOTIFY: anyone may publish, and each API
 * process listens and forwards events to the browsers of the users they are addressed to.
 * Payloads stay small (ids and titles); the CRM fetches the details.
 */
const CHANNEL = "leadbase_events";

export type LiveEvent = {
  userId: string;
  type: "notification" | "lead.changed" | "task.changed" | "conversation.changed";
  data?: Record<string, string | number | boolean | null>;
};

type Db = Pick<PrismaClient, "$executeRaw">;

export async function publish(db: Db, event: LiveEvent): Promise<void> {
  await db.$executeRaw`SELECT pg_notify(${CHANNEL}, ${JSON.stringify(event)})`;
}

export type EventHub = {
  subscribe(userId: string, listener: (event: LiveEvent) => void): () => void;
  close(): Promise<void>;
};

/** Listens on one dedicated connection and reconnects after a dropped connection. */
export function createEventHub(connectionString: string, logger: Logger): EventHub {
  const listeners = new Map<string, Set<(event: LiveEvent) => void>>();
  let client: pg.Client | null = null;
  let closed = false;
  let retry: NodeJS.Timeout | undefined;

  function dispatch(payload: string | undefined) {
    if (!payload) return;
    try {
      const event = JSON.parse(payload) as LiveEvent;
      for (const fn of listeners.get(event.userId) ?? []) fn(event);
    } catch (err) {
      logger.warn({ err }, "ignored a malformed live event");
    }
  }

  async function connect(delayMs = 1000): Promise<void> {
    if (closed) return;
    const next = new pg.Client({ connectionString });
    next.on("notification", (msg) => {
      dispatch(msg.payload);
    });
    next.on("error", (err) => {
      logger.warn({ err }, "live events connection lost; reconnecting");
      void next.end().catch(() => undefined);
      if (client === next) client = null;
      retry = setTimeout(() => void connect(Math.min(delayMs * 2, 30_000)), delayMs);
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${CHANNEL}`);
      client = next;
    } catch (err) {
      logger.warn({ err }, "live events could not connect; retrying");
      await next.end().catch(() => undefined);
      retry = setTimeout(() => void connect(Math.min(delayMs * 2, 30_000)), delayMs);
    }
  }

  void connect();

  return {
    subscribe(userId, listener) {
      let set = listeners.get(userId);
      if (!set) {
        set = new Set();
        listeners.set(userId, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(userId);
      };
    },
    async close() {
      closed = true;
      clearTimeout(retry);
      await client?.end().catch(() => undefined);
      client = null;
    },
  };
}
