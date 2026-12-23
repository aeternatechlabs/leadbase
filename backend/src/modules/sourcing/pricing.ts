import type { Prisma } from "@leadbase/db";
import type { ApifyLimits } from "../../integrations/apify.js";
import { policy, block } from "./coverage.js";
import { rights, fresh } from "./research.js";
import { cost } from "./strict.js";
import { istDay } from "../whatsapp/rules.js";
import { stableStringify, V2_QUOTE_TTL_MS } from "./company.js";
import { digest } from "./research.js";

export function issued(now: Date, key?: string) {
  if (!key) return +now;
  const t = Number(key.split(".")[0]);
  if (!Number.isSafeInteger(t) || t > +now || +now - t >= V2_QUOTE_TTL_MS)
    block("Quote expired. Preview again.");
  return t;
}
export function quote(time: number, data: unknown) {
  return String(time) + "." + digest(stableStringify({ time, data }));
}
export async function allowance(
  tx: Prisma.TransactionClient,
  now: Date,
  real: ApifyLimits | null,
  spent: number,
  monthly: number,
  hold: number,
  external = false,
  providerHeld = 0,
) {
  const p = await policy(tx),
    a = await rights(tx);
  const blockers: string[] = [];
  if (!a || !fresh(a.rateDate, now))
    blockers.push(
      "Update the source approval and prices-checked date in Lead Generation settings.",
    );
  if (
    !real?.maxUsd ||
    !Number.isFinite(real.usedUsd) ||
    real.usedUsd < 0 ||
    !(Date.parse(real.cycleStart) <= +now && Date.parse(real.cycleEnd) > +now)
  )
    blockers.push(
      "The Apify usage or monthly limit could not be confirmed. Check the connected account.",
    );
  const limit = Math.min(monthly, real?.maxUsd ?? 0);
  const network = Number(
    (
      await tx.budgetLedger.aggregate({
        where: { provider: "sourcing_network", day: { startsWith: istDay(now).slice(0, 7) } },
        _sum: { amount: true },
      })
    )._sum.amount ?? 0,
  );
  const workspaceAvailable = Math.max(0, Math.floor(monthly * 1e6) - spent);
  const apifyAvailable = Math.max(
    0,
    Math.floor((real?.maxUsd ?? 0) * 1e6) - Math.round((real?.usedUsd ?? 0) * 1e6) - providerHeld,
  );
  const available = external
    ? Math.max(0, (a?.networkBudgetMicro ?? 0) - network)
    : Math.min(workspaceAvailable, apifyAvailable);
  if (hold > available && real?.maxUsd) {
    if (external) blockers.push("The mobile-check budget has insufficient funds.");
    else if (hold > apifyAvailable)
      blockers.push(
        "The search exceeds the remaining Apify monthly allowance. Check Apify usage and pending searches.",
      );
    else if (hold > workspaceAvailable)
      blockers.push(
        "The search exceeds the remaining Leadbase monthly budget. Check Sources & spending.",
      );
  }
  const factor = p.fx * (1 + p.tax / 100) * (1 + p.buffer / 100);
  const measuredSpend = Math.max(spent, Math.round((real?.usedUsd ?? 0) * 1e6) + providerHeld);
  const total =
    cost(p, (measuredSpend + (external ? 0 : hold)) / 1e6) +
    ((network + (external ? hold : 0)) / 1e6) * factor +
    (a?.directoryMonthlyInr ?? 0);
  const maximumInr = Math.ceil(total * 100) / 100;
  if (maximumInr > p.inr)
    blockers.push("The search exceeds the overall INR budget. Check Lead Generation settings.");
  return {
    available,
    maximumInr,
    blockers,
    card: digest(
      stableStringify({ p, a, monthly, limit, spent, providerHeld, realUsed: real?.usedUsd, hold }),
    ),
  };
}
