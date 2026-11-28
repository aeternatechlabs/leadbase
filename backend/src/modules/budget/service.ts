import type { Prisma, PrismaClient } from "@leadbase/db";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import { budgetState, istDay } from "../whatsapp/rules.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** Providers with a daily cap in this phase. Amounts are micro-units of the provider's currency. */
export type BudgetProvider = "gemini" | "meta";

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
    return Math.round((provider === "gemini" ? b.geminiUsdPerDay : b.metaInrPerDay) * MICRO);
  }

  async function spentMicro(db: Db, provider: BudgetProvider, now: Date): Promise<number> {
    const row = await db.budgetLedger.findUnique({
      where: { provider_day: { provider, day: istDay(now) } },
    });
    return Number(row?.amount ?? 0n);
  }

  async function alertAdmins(db: Db, title: string, body: string) {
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
        link: "/settings/ai/",
      });
    }
  }

  return {
    /** True while automated use of the provider is allowed today. */
    async canSpend(provider: BudgetProvider, now = new Date(), db: Db = prisma) {
      const [spent, cap] = await Promise.all([
        spentMicro(db, provider, now),
        capMicro(db, provider),
      ]);
      return budgetState(spent, cap) !== "exhausted";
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
      const label = provider === "gemini" ? "Gemini (AI replies)" : "WhatsApp messages";
      if (state === "exhausted" && !row.alert100At) {
        const claimed = await db.budgetLedger.updateMany({
          where: { id: row.id, alert100At: null },
          data: { alert100At: now },
        });
        if (claimed.count)
          await alertAdmins(
            db,
            `${label}: daily budget used up`,
            "Automated use has stopped for today. People can still reply by hand.",
          );
      } else if (state === "warn" && !row.alert80At) {
        const claimed = await db.budgetLedger.updateMany({
          where: { id: row.id, alert80At: null },
          data: { alert80At: now },
        });
        if (claimed.count)
          await alertAdmins(db, `${label}: 80% of today's budget used`, "Check usage in Settings.");
      }
    },

    /** Today's spend and cap per provider, in whole currency units, for the settings screen. */
    async today(now = new Date()) {
      const out: Record<BudgetProvider, { spent: number; cap: number; currency: string }> = {
        gemini: { spent: 0, cap: 0, currency: "USD" },
        meta: { spent: 0, cap: 0, currency: "INR" },
      };
      for (const p of ["gemini", "meta"] as const) {
        out[p].spent = (await spentMicro(prisma, p, now)) / MICRO;
        out[p].cap = (await capMicro(prisma, p)) / MICRO;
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
