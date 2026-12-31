import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  Card,
  CardHeader,
  CardTitle,
  SegmentedControl,
  SegmentedItem,
} from "@leadbase/ui";
import { ArrowUpRight, ChartNoAxesCombined, Layers3 } from "lucide-react";
import { BarChart, Bar, CartesianGrid, XAxis, YAxis } from "recharts";
import { useState } from "react";
import Link from "next/link";
import { useUnifiedDaily } from "@/lib/unified-api";
import type { HomeSummary } from "@/lib/crm-api";
import { ListError, ListSkeleton } from "@/components/list-states";

const series = [
  { key: "worked", label: "Worked" },
  { key: "assigned", label: "Assigned" },
  { key: "converted", label: "Converted" },
] as const;

export function TeamTrend({
  team,
  teamId,
  member,
}: {
  team: boolean;
  teamId?: string;
  member?: string;
}) {
  const [metric, setMetric] = useState<(typeof series)[number]["key"]>("worked");
  // Supplying a metric selects the scoped reporting path. Unfiltered daily is personal.
  const daily = useUnifiedDaily({ days: 7, metric, team: teamId, member });
  const rows =
    daily.data?.rows.map((r) => ({
      ...r,
      label: new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" }).format(
        new Date(r.day + "T00:00:00Z"),
      ),
    })) ?? [];
  const label = series.find((s) => s.key === metric)?.label;
  return (
    <Card aria-labelledby="activity-heading">
      <CardHeader className="justify-between">
        <div>
          <CardTitle id="activity-heading" className="flex items-center gap-2">
            <ChartNoAxesCombined aria-hidden className="size-5 text-primary" />
            {team ? "Team activity" : "Sourcing activity"}
          </CardTitle>
          <p className="mt-1 text-13 text-text-muted">Daily prospects over the last 7 days, IST</p>
        </div>
        <SegmentedControl label="Activity metric" className="w-fit max-w-full flex-wrap">
          {series.map((s) => (
            <SegmentedItem
              key={s.key}
              active={metric === s.key}
              onClick={() => setMetric(s.key)}
              className="px-2.5"
            >
              {s.label}
            </SegmentedItem>
          ))}
        </SegmentedControl>
      </CardHeader>
      <div className="relative px-5 pb-5">
        {daily.isPending ? (
          <ListSkeleton label="Loading activity" rows={2} />
        ) : daily.isError ? (
          <ListError error={daily.error} onRetry={() => void daily.refetch()} />
        ) : rows.some((r) => r.value > 0) ? (
          <>
            <ChartContainer
              role="group"
              aria-label="Daily prospect activity"
              className="h-44 w-full"
              config={{ value: { label, color: "var(--lb-chart-1)" } }}
            >
              <BarChart data={rows} margin={{ top: 8, left: 0, right: 4, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} />
                <ChartTooltip
                  cursor={{ fill: "var(--lb-subtle)" }}
                  content={<ChartTooltipContent labelFormatter={(v) => String(v)} />}
                />
                <Bar
                  name="value"
                  dataKey="value"
                  radius={[5, 5, 0, 0]}
                  fill="var(--lb-chart-1)"
                  maxBarSize={36}
                  isAnimationActive={false}
                />
              </BarChart>
            </ChartContainer>
            <details className="mt-3 text-13">
              <summary className="min-h-11 cursor-pointer py-3 font-medium text-primary underline underline-offset-4">
                View daily figures
              </summary>
              <table className="w-full text-left [&_th]:font-medium [&_tr]:border-b [&_td]:py-2 [&_td]:text-right [&_th:last-child]:text-right">
                <caption className="sr-only">Daily prospects {metric}</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">{label}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.day}>
                      <th scope="row">{r.day}</th>
                      <td>{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="rounded-input bg-subtle px-4 py-5 text-sm text-text-muted">
            No prospects {metric} in the last 7 days.
          </p>
        )}
        <Link
          href="/team-performance/"
          className="mt-4 inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
        >
          View team performance <ArrowUpRight aria-hidden className="size-4" />
        </Link>
      </div>
    </Card>
  );
}

const outcomes = [
  { kind: "open", label: "Open", color: "var(--lb-primary)" },
  { kind: "won", label: "Won", color: "var(--lb-chart-2)" },
  { kind: "lost", label: "Lost", color: "var(--lb-border-control)" },
] as const;

export function LeadMix({ pipelines }: { pipelines: HomeSummary["pipelines"] }) {
  const stages = pipelines.flatMap((p) => p.stages);
  const total = stages.reduce((n, s) => n + s.count, 0);
  const shares = outcomes.map((item) => {
    const count = stages.reduce((n, s) => n + (s.kind === item.kind ? s.count : 0), 0);
    const share = total ? (100 * count) / total : 0;
    return { ...item, count, share };
  });
  const data = shares.map((item, index) => ({
    ...item,
    start: shares.slice(0, index).reduce((n, d) => n + d.share, 0),
  }));
  return (
    <Card aria-labelledby="mix-heading">
      <CardHeader className="justify-between">
        <CardTitle id="mix-heading" className="flex items-center gap-2">
          <Layers3 aria-hidden className="size-5 text-primary" />
          Lead status
        </CardTitle>
        <span className="text-13 text-text-muted">All visible business lines</span>
      </CardHeader>
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4 px-5 pb-6 pt-1">
        <div className="relative grid size-36 shrink-0 place-items-center">
          <svg
            viewBox="0 0 120 120"
            className="absolute inset-0 size-full -rotate-90"
            aria-hidden="true"
            fill="none"
            strokeWidth="12"
          >
            <circle cx="60" cy="60" r="52" stroke="var(--lb-muted)" />
            {data.map((d) =>
              d.count > 0 ? (
                <circle
                  key={d.kind}
                  cx="60"
                  cy="60"
                  r="52"
                  pathLength="100"
                  stroke={d.color}
                  strokeDasharray={d.share + " 100"}
                  strokeDashoffset={-d.start}
                />
              ) : null,
            )}
          </svg>
          <div className="text-center">
            <div className="text-2xl font-semibold tabular-nums">
              {total.toLocaleString("en-IN")}
            </div>
            <div className="text-13 text-text-muted">Leads</div>
          </div>
        </div>
        <dl className="min-w-0 flex-[1_1_11rem] divide-y divide-border">
          {data.map((d) => (
            <div key={d.kind} className="flex items-center justify-between gap-4 py-3">
              <dt className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: d.color }}
                />
                {d.label}
              </dt>
              <dd className="flex gap-3 font-semibold tabular-nums">
                {d.count.toLocaleString("en-IN")}
                <span className="w-12 text-right font-normal text-text-muted">
                  {total ? Math.round(d.share) + "%" : "-"}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
