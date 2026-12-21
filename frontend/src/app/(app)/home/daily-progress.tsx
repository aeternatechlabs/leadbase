"use client";

import { istDate } from "@leadbase/shared";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@leadbase/ui";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { useUnifiedDaily, useUnifiedDayPlan } from "@/lib/unified-api";

// Home daily progress and seven-day worked trend (§5.3, §7.1). Both come from the canonical
// unified endpoints; the chart has an exact screen-reader table with the same values.

function shortDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function DailyProgress() {
  const today = istDate(new Date());
  const plan = useUnifiedDayPlan(today);
  const daily = useUnifiedDaily({ to: today, days: 7 });
  const p = plan.data;

  if (plan.isPending) {
    return (
      <section
        aria-labelledby="home-plan-title"
        className="rounded-card border border-border bg-surface p-5 sm:p-6"
      >
        <h2 id="home-plan-title" className="text-base font-semibold text-text">
          Today&apos;s plan
        </h2>
        <p className="mt-1 text-13 text-text-muted">Loading today&apos;s plan…</p>
      </section>
    );
  }
  if (plan.isError || !p) {
    return (
      <section
        aria-labelledby="home-plan-title"
        className="rounded-card border border-border bg-surface p-5 sm:p-6"
      >
        <h2 id="home-plan-title" className="text-base font-semibold text-text">
          Today&apos;s plan
        </h2>
        <p className="mt-1 text-13 text-text-muted">
          Today&apos;s plan could not be loaded.{" "}
          <button
            type="button"
            onClick={() => void plan.refetch()}
            className="font-medium text-primary hover:underline"
          >
            Try again
          </button>
        </p>
      </section>
    );
  }

  const completed = Math.min(p.completed, p.plan.planned);
  const pct = p.plan.planned > 0 ? Math.round((completed / p.plan.planned) * 100) : 0;
  const rows = daily.data?.rows ?? [];
  const chartRows = rows.map((r) => ({
    day: shortDay(r.day),
    worked: r.worked,
    fullDay: r.day,
  }));
  const weekTotal = rows.reduce((n, r) => n + r.worked, 0);

  return (
    <section
      aria-labelledby="home-plan-title"
      className="rounded-card border border-border bg-surface p-5 sm:p-6"
    >
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="home-plan-title" className="text-base font-semibold text-text">
                Today&apos;s plan
              </h2>
              <p className="mt-1.5 text-sm text-text-muted">
                <span className="tabular-nums">{p.plan.reserved}</span> carried into today +{" "}
                <span className="tabular-nums">{p.plan.fresh}</span> fresh ={" "}
                <span className="font-semibold tabular-nums text-text">{p.plan.planned}</span>{" "}
                planned
              </p>
            </div>
            <Link
              href="/sourcing/prospects/?view=mine"
              className="inline-flex shrink-0 items-center gap-1 text-13 font-medium text-primary hover:underline"
            >
              Start working
              <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          </div>

          {p.plan.planned > 0 ? (
            <div className="mt-3">
              <div
                role="progressbar"
                aria-labelledby="home-plan-title"
                aria-valuemin={0}
                aria-valuemax={p.plan.planned}
                aria-valuenow={completed}
                aria-valuetext={`${completed} of ${p.plan.planned} planned items completed`}
                className="h-2.5 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="mt-3 text-13 text-text-muted">
              No planned items today. Unfilled slots stay unfilled; no work is added after the plan.
            </p>
          )}

          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Completed", value: p.completed },
              { label: "Remaining", value: p.remaining },
              { label: "Removed", value: p.removed },
              { label: "Scheduled later", value: p.futureDayDue },
            ].map((item) => (
              <div key={item.label}>
                <dt className="text-13 text-text-muted">{item.label}</dt>
                <dd className="text-lg font-semibold tabular-nums text-text">{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-13 text-text-muted">
            Owned now: <span className="tabular-nums">{p.openOwnership}</span>. Completed work does
            not trigger new additions.
          </p>
          {p.plan.overflow > 0 ? (
            <p className="mt-2 text-13 text-danger">
              {p.plan.overflow} due item{p.plan.overflow === 1 ? "" : "s"} above today&apos;s limit.
              Promised work is kept; fresh work waits.
            </p>
          ) : null}
        </div>
        <div className="relative min-w-0 border-t border-border pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          <h3 className="text-base font-semibold text-text">Worked in the last 7 days</h3>
          <p className="mt-1.5 text-sm text-text-muted">
            Distinct prospects with a saved outcome each IST day. Daily values do not sum to a
            weekly unique total. Week shown: <span className="tabular-nums">{weekTotal}</span>{" "}
            person-prospect days.
          </p>
          {daily.isPending ? (
            <p className="mt-2 text-13 text-text-muted">Loading trend…</p>
          ) : daily.isError ? (
            <p className="mt-2 text-13 text-text-muted">
              The seven-day trend could not be loaded.{" "}
              <button
                type="button"
                onClick={() => void daily.refetch()}
                className="font-medium text-primary hover:underline"
              >
                Try again
              </button>
            </p>
          ) : (
            <>
              <ChartContainer
                role="group"
                aria-label="Personal prospect activity"
                config={{ worked: { label: "Prospects worked", color: "var(--lb-chart-1)" } }}
                className="mt-4 h-40 w-full"
              >
                <BarChart data={chartRows} margin={{ left: 0, right: 4, top: 6, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} />
                  <YAxis
                    allowDecimals={false}
                    width={20}
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                  />
                  <ChartTooltip
                    cursor={{ fill: "var(--lb-subtle)" }}
                    content={<ChartTooltipContent labelFormatter={(v) => String(v)} />}
                  />
                  <Bar
                    dataKey="worked"
                    name="worked"
                    fill="var(--lb-chart-1)"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={26}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
              <div className="sr-only left-0 top-0">
                <table>
                  <caption>Prospects worked per IST day in the last seven days</caption>
                  <thead>
                    <tr>
                      <th scope="col">Day</th>
                      <th scope="col">Worked</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.day}>
                        <th scope="row">{r.day}</th>
                        <td>{r.worked}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
