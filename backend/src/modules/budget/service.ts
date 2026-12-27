import type { Prisma, PrismaClient } from "@leadbase/db";
import { AppError } from "../../lib/errors.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import { budgetState, istDay } from "../whatsapp/rules.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** Providers with a daily cap in this phase. Amounts are micro-units of the provider's currency. */
export type BudgetProvider = "gemini" | "meta" | "sarvam";

const providers: { id: BudgetProvider; label: string; currency: string; link: string }[] = [
  { id: "gemini", label: "Gemini (AI replies)", currency: "USD", link: "/settings/ai/" },
  { id: "meta", label: "WhatsApp messages", currency: "INR", link: "/settings/ai/" },
  { id: "sarvam", label: "Sarvam (AI calls)", currency: "INR", link: "/ai-calls/" },
];
const info = (p: BudgetProvider) =>
  providers.find((x) => x.id === p) ?? { id: p, label: p, currency: "INR", link: "/settings/ai/" };

const MICRO = 1_000_000;

/**
 * Daily caps per paid provider (MASTER-PLAN §4.1). At 80% admins get an alert, at 100% that
 * provider's automated actions stop and the alert repeats once; human-initiated actions continue.
 */
export function createBudgetService(
  prisma: PrismaClient,
  deps: { settings: SettingsService; notifications: NotificationService },
) {
  async function capMicro(db: Db, provider: BudgetProvider): Promise<number> {
    const b = await deps.settings.budgets(db);
    const perDay =
      provider === "gemini"
        ? b.geminiUsdPerDay
        : provider === "meta"
          ? b.metaInrPerDay
          : b.sarvamInrPerDay;
    return Math.round(perDay * MICRO);
  }

  async function spentMicro(db: Db, provider: BudgetProvider, now: Date): Promise<number> {
    const row = await db.budgetLedger.findUnique({
      where: { provider_day: { provider, day: istDay(now) } },
    });
    return Number(row?.amount ?? 0n);
  }

  async function alertAdmins(db: Db, title: string, body: string, link: string) {
    const admins = await db.user.findMany({
      where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
      select: { id: true },
    });
    for (const a of admins) {
      await deps.notifications.notify(db, {
        userId: a.id,
        kind: "budget_alert",
        title,
        body,
        link,
      });
    }
  }

  return {
    async holdSarvam(tx: Prisma.TransactionClient, memberId: string, now: Date) {
      const day = istDay(now);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"budget:sarvam:" + day}))`;
      const ledger = await tx.budgetLedger.upsert({
        where: { provider_day: { provider: "sarvam", day } },
        create: { provider: "sarvam", day },
        update: {},
      });
      const cap = await capMicro(tx, "sarvam");
      if (Number(ledger.amount + ledger.heldAmount) + SARVAM_MAX_CALL_MICRO_INR > cap) return false;
      const claimed = await tx.campaignMember.updateMany({
        where: { id: memberId, budgetHeldDay: null, status: { in: ["accepted", "retry_wait"] } },
        data: { budgetHeldDay: day, status: "queued" },
      });
      if (!claimed.count) return false;
      await tx.budgetLedger.update({
        where: { id: ledger.id },
        data: { heldAmount: { increment: BigInt(SARVAM_MAX_CALL_MICRO_INR) } },
      });
      return true;
    },

    async releaseSarvam(tx: Prisma.TransactionClient, memberId: string, day: string | null) {
      if (!day) return;
      const released = await tx.campaignMember.updateMany({
        where: { id: memberId, budgetHeldDay: day },
        data: { budgetHeldDay: null },
      });
      if (released.count)
        await tx.budgetLedger.update({
          where: { provider_day: { provider: "sarvam", day } },
          data: { heldAmount: { decrement: BigInt(SARVAM_MAX_CALL_MICRO_INR) } },
        });
    },

    /** True while automated use of the provider is allowed today. */
    async canSpend(provider: BudgetProvider, now = new Date(), db: Db = prisma) {
      const [spent, cap] = await Promise.all([
        spentMicro(db, provider, now),
        capMicro(db, provider),
      ]);
      return budgetState(spent, cap) !== "exhausted";
    },

    async holdMeta(messageId: string, amountMicro: number, automatic: boolean, now = new Date()) {
      if (amountMicro <= 0) return;
      const day = istDay(now);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"budget:meta:" + day}))`;
        const ledger = await tx.budgetLedger.upsert({
          where: { provider_day: { provider: "meta", day } },
          create: { provider: "meta", day },
          update: {},
        });
        const cap = await capMicro(tx, "meta");
        if (automatic && Number(ledger.amount + ledger.heldAmount) + amountMicro > cap)
          throw new AppError("service_unavailable", "The WhatsApp daily budget is used up.");
        const claimed = await tx.message.updateMany({
          where: {
            id: messageId,
            budgetHeldAt: null,
            budgetSettledAt: null,
            budgetReleasedAt: null,
          },
          data: { budgetAmountMicro: amountMicro, budgetHeldDay: day, budgetHeldAt: now },
        });
        if (claimed.count)
          await tx.budgetLedger.update({
            where: { id: ledger.id },
            data: { heldAmount: { increment: BigInt(amountMicro) } },
          });
      });
    },

    async releaseMeta(messageId: string, now = new Date()) {
      await prisma.$transaction(async (tx) => {
        const message = await tx.message.findUnique({ where: { id: messageId } });
        if (
          !message?.budgetHeldAt ||
          !message.budgetHeldDay ||
          !message.budgetAmountMicro ||
          message.budgetReleasedAt ||
          message.budgetSettledAt
        )
          return;
        const claimed = await tx.message.updateMany({
          where: { id: messageId, budgetReleasedAt: null, budgetSettledAt: null },
          data: { budgetReleasedAt: now },
        });
        if (claimed.count)
          await tx.budgetLedger.update({
            where: { provider_day: { provider: "meta", day: message.budgetHeldDay } },
            data: { heldAmount: { decrement: BigInt(message.budgetAmountMicro) } },
          });
      });
    },

    async settleMeta(messageId: string, deliveredAt = new Date()) {
      await prisma.$transaction(async (tx) => {
        const message = await tx.message.findUnique({ where: { id: messageId } });
        if (
          !message?.budgetHeldAt ||
          !message.budgetHeldDay ||
          !message.budgetAmountMicro ||
          message.budgetSettledAt ||
          message.budgetReleasedAt
        )
          return;
        const claimed = await tx.message.updateMany({
          where: { id: messageId, budgetSettledAt: null, budgetReleasedAt: null },
          data: { budgetSettledAt: deliveredAt },
        });
        if (!claimed.count) return;
        await tx.budgetLedger.update({
          where: { provider_day: { provider: "meta", day: message.budgetHeldDay } },
          data: { heldAmount: { decrement: BigInt(message.budgetAmountMicro) } },
        });
        await tx.budgetLedger.upsert({
          where: { provider_day: { provider: "meta", day: istDay(deliveredAt) } },
          create: {
            provider: "meta",
            day: istDay(deliveredAt),
            amount: BigInt(message.budgetAmountMicro),
          },
          update: { amount: { increment: BigInt(message.budgetAmountMicro) } },
        });
      });
    },

    /** Adds spend and sends the 80% and 100% alerts, each once per day. */
    async record(provider: BudgetProvider, amountMicro: number, now = new Date(), db: Db = prisma) {
      if (amountMicro <= 0) return;
      const day = istDay(now);
      const row = await db.budgetLedger.upsert({
        where: { provider_day: { provider, day } },
        create: { provider, day, amount: BigInt(amountMicro) },
        update: { amount: { increment: BigInt(amountMicro) } },
      });
      const cap = await capMicro(db, provider);
      const state = budgetState(Number(row.amount), cap);
      const { label, link } = info(provider);
      if (state === "exhausted" && !row.alert100At) {
        const claimed = await db.budgetLedger.updateMany({
          where: { id: row.id, alert100At: null },
          data: { alert100At: now },
        });
        if (claimed.count)
          await alertAdmins(
            db,
            `${label}: daily budget used up`,
            "Automated use has stopped for today. People can still act by hand.",
            link,
          );
      } else if (state === "warn" && !row.alert80At) {
        const claimed = await db.budgetLedger.updateMany({
          where: { id: row.id, alert80At: null },
          data: { alert80At: now },
        });
        if (claimed.count)
          await alertAdmins(
            db,
            `${label}: 80% of today's budget used`,
            "Check usage in Settings.",
            link,
          );
      }
    },

    async check(now = new Date()) {
      const alerts: { provider: BudgetProvider; level: 80 | 100; title: string }[] = [];
      for (const provider of providers.map((item) => item.id)) {
        const day = istDay(now);
        const row = await prisma.budgetLedger.upsert({
          where: { provider_day: { provider, day } },
          create: { provider, day },
          update: {},
        });
        const cap = await capMicro(prisma, provider);
        const state = budgetState(Number(row.amount + row.heldAmount), cap);
        const { label, link } = info(provider);
        const level = state === "exhausted" ? 100 : state === "warn" ? 80 : null;
        if (!level) continue;
        const claimed = await prisma.budgetLedger.updateMany({
          where: {
            id: row.id,
            ...(level === 100 ? { alert100At: null } : { alert80At: null }),
          },
          data: level === 100 ? { alert100At: now } : { alert80At: now },
        });
        if (!claimed.count) continue;
        const title =
          level === 100 ? `${label}: daily budget used up` : `${label}: 80% of today's budget used`;
        await alertAdmins(
          prisma,
          title,
          level === 100
            ? "Automated use has stopped for today. People can still act by hand."
            : "Check usage in Settings.",
          link,
        );
        alerts.push({ provider, level, title });
      }
      return alerts;
    },

    async alertedDaily(now = new Date()) {
      const day = istDay(now);
      const rows = await prisma.budgetLedger.findMany({
        where: { day, provider: { in: providers.map((item) => item.id) } },
      });
      return rows.flatMap((row) =>
        [row.alert80At ? 80 : null, row.alert100At ? 100 : null].flatMap((level) =>
          level === null
            ? []
            : [
                {
                  day,
                  level,
                  provider: row.provider,
                  label: info(row.provider as BudgetProvider).label,
                },
              ],
        ),
      );
    },

    /** Today's spend and cap per provider, in whole currency units, for the settings screen. */
    async today(now = new Date()) {
      const out = {} as Record<BudgetProvider, { spent: number; cap: number; currency: string }>;
      for (const p of providers) {
        out[p.id] = {
          spent: (await spentMicro(prisma, p.id, now)) / MICRO,
          cap: (await capMicro(prisma, p.id)) / MICRO,
          currency: p.currency,
        };
      }
      return out;
    },
  };
}

export type BudgetService = ReturnType<typeof createBudgetService>;

/** Meta's India price per template message in micro-INR (§19). Service replies are free. */
export function templateCostMicroInr(category: string): number {
  if (category === "MARKETING") return 863_100;
  return 115_000;
}

/**
 * Sarvam's cost for one call in micro-INR (§19): ₹3.50 per agent minute plus ₹0.20 per 30-second
 * telephony pulse. Unanswered calls are free. Sarvam bills by the minute and pulse, so both round up.
 */
export function sarvamCallCostMicroInr(durationSec: number | null): number {
  if (!durationSec || durationSec <= 0) return 0;
  const minutes = Math.ceil(durationSec / 60);
  const pulses = Math.ceil(durationSec / 30);
  return minutes * 3_500_000 + pulses * 200_000;
}

/** A campaign reserves this much per accepted row before launch, so the cap holds (§4.1). */
export const SARVAM_MAX_CALL_MICRO_INR = sarvamCallCostMicroInr(5 * 60);
