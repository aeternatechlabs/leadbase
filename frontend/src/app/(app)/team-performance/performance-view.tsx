"use client";

import { can, prospectClosedReasonLabels, type ProspectClosedReason } from "@leadbase/shared";
import {
  Avatar,
  Badge,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@leadbase/ui";
import { ChartColumn, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/app-shell";
import { useMediaQuery } from "@/lib/use-media";
import { formatDuration } from "@/components/calls";
import { DateRange, rangeLabel } from "@/components/date-range";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useMe } from "@/lib/auth";
import {
  useBusinessLines,
  usePerformance,
  useSourcingTeams,
  type PerformanceRow,
} from "@/lib/sourcing-api";
import { useUrlState } from "@/lib/url-state";
import { useUnifiedDaily, useUnifiedReconciliation, type DailyMetric } from "@/lib/unified-api";
import { LeaderboardPanel } from "./leaderboard-panel";

// Team performance (MASTER-PLAN §11.5 steps 8, 12 and 13). Admin sees everyone, a manager their
// team, an agent only their own row. Three groups (owner decision, 5 Dec 2026): Pending now is
// live, Results and Calls cover the chosen dates. Every number opens exactly the prospects or
// calls it counts, and each group says what its columns mean.

type Col = {
  id: string;
  label: string;
  /** What the number counts, shown under the group */
  meaning: string;
  value: (r: PerformanceRow) => number | string;
  /** The list behind the number; null when it has none */
  link?: (r: PerformanceRow) => string | null;
  /** Numeric value used to rank, when the shown value is text */
  rank?: (r: PerformanceRow) => number;
};

const closedReasons: ProspectClosedReason[] = [
  "not_interested",
  "wrong_number",
  "do_not_contact",
  "unreachable",
];

function Group({
  id,
  title,
  intro,
  caption,
  cols,
  rows,
}: {
  id: string;
  title: string;
  intro: string;
  caption: string;
  cols: Col[];
  rows: PerformanceRow[];
}) {
  // Below 640 px each agent becomes a row with every measure shown as a label and value.
  const wideList = useMediaQuery("(min-width: 640px)");
  return (
    <TableCard title={title} description={intro} labelledBy={id}>
      {wideList ? (
        <Table framed={false}>
          <TableCaption>{caption}</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead pin="lead">Agent</TableHead>
              {cols.map((c) => (
                <TableHead key={c.id} className="text-right">
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.agent.id}>
                <TableCell pin="lead" className="font-medium">
                  <span className="flex items-center gap-2.5">
                    <Avatar name={r.agent.name} size="sm" />
                    {r.agent.name}
                  </span>
                </TableCell>
                {cols.map((c) => {
                  const href = c.link?.(r);
                  const v = c.value(r);
                  return (
                    <TableCell key={c.id} className="text-right tabular-nums">
                      {href && v !== 0 ? (
                        <Link
                          href={href}
                          className="text-primary hover:underline"
                          aria-label={`${r.agent.name}, ${c.label}: ${String(v)}`}
                        >
                          {v}
                        </Link>
                      ) : (
                        v
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <ul aria-label={title} className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.agent.id} className="px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Avatar name={r.agent.name} size="sm" />
                <span className="break-words text-sm font-medium text-text">{r.agent.name}</span>
              </div>
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-13">
                {cols.map((c) => {
                  const href = c.link?.(r);
                  const v = c.value(r);
                  return (
                    <div key={c.id} className="contents">
                      <dt className="text-text-muted">{c.label}</dt>
                      <dd className="text-right tabular-nums text-text">
                        {href && v !== 0 ? (
                          <Link
                            href={href}
                            className="text-primary hover:underline"
                            aria-label={`${r.agent.name}, ${c.label}: ${String(v)}`}
                          >
                            {v}
                          </Link>
                        ) : (
                          v
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </li>
          ))}
        </ul>
      )}
      <details className="border-t border-border px-5 py-3 text-13 text-text-muted">
        <summary className="cursor-pointer text-text">What these numbers mean</summary>
        <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {cols.map((c) => (
            <div key={c.id} className="contents">
              <dt className="font-medium text-text">{c.label}</dt>
              <dd>{c.meaning}</dd>
            </div>
          ))}
        </dl>
      </details>
    </TableCard>
  );
}

export function WorkloadChart({ rows }: { rows: PerformanceRow[] }) {
  const data = rows.map((r) => ({
    name: r.agent.name,
    untouched: r.pending.untouched,
    retry: r.pending.retry,
    due: r.pending.due,
    later: r.pending.later,
  }));
  const height = Math.max(180, data.length * 44 + 60);
  return (
    <section
      aria-labelledby="tp-workload-chart"
      className="mb-6 rounded-card border border-border bg-surface p-5 shadow-xs"
    >
      <h3 id="tp-workload-chart" className="text-[15px] font-semibold text-text">
        Pending workload by teammate
      </h3>
      <p className="mb-3 mt-0.5 text-13 text-text-muted">
        Live now, not tied to the dates. Each bar stacks untouched, retry, due by today and later.
        The table below gives the exact values.
      </p>
      <ChartContainer
        config={{
          untouched: { label: "Untouched", color: "var(--lb-chart-1)" },
          retry: { label: "Retry", color: "var(--lb-chart-2)" },
          due: { label: "Due by today", color: "var(--lb-chart-3)" },
          later: { label: "Due later", color: "var(--lb-chart-4)" },
        }}
        className="w-full"
        style={{ height }}
      >
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} />
          <ChartTooltip
            cursor={{ fill: "var(--lb-subtle)" }}
            content={<ChartTooltipContent hideLabel />}
          />
          <Bar
            dataKey="untouched"
            name="untouched"
            stackId="a"
            fill="var(--lb-chart-1)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="retry"
            name="retry"
            stackId="a"
            fill="var(--lb-chart-2)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="due"
            name="due"
            stackId="a"
            fill="var(--lb-chart-3)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="later"
            name="later"
            stackId="a"
            fill="var(--lb-chart-4)"
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ChartContainer>
    </section>
  );
}

function MetricChart({ rows, col }: { rows: PerformanceRow[]; col: Col | undefined }) {
  if (!col) return null;
  const data = rows.map((r) => {
    const v = col.value(r);
    return { name: r.agent.name, value: typeof v === "number" ? v : 0, display: String(v) };
  });
  const height = Math.max(180, data.length * 44 + 60);
  return (
    <section
      aria-labelledby="tp-metric-chart"
      className="mb-6 rounded-card border border-border bg-surface p-5 shadow-xs"
    >
      <h3 id="tp-metric-chart" className="text-[15px] font-semibold text-text">
        {col.label} by teammate
      </h3>
      <p className="mb-3 mt-0.5 text-13 text-text-muted">
        {col.meaning} Only people you may see are shown. The tables below give the exact values.
      </p>
      <ChartContainer
        config={{ value: { label: col.label, color: "var(--lb-chart-1)" } }}
        className="w-full"
        style={{ height }}
      >
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} />
          <ChartTooltip
            cursor={{ fill: "var(--lb-subtle)" }}
            content={<ChartTooltipContent hideLabel />}
          />
          <Bar
            dataKey="value"
            name="value"
            fill="var(--lb-chart-1)"
            radius={[0, 4, 4, 0]}
            maxBarSize={24}
            isAnimationActive={false}
          />
        </BarChart>
      </ChartContainer>
    </section>
  );
}

const metricLabels: Record<DailyMetric, string> = {
  worked: "Worked",
  assigned: "New assigned",
  qualified: "Interested",
  converted: "Converted",
  calls: "Calls",
};

/** Daily trend for the selected metric over the chosen dates and filters (§7.1). */
function MetricTrendChart({
  metric,
  line,
  team,
  from,
  to,
}: {
  metric: DailyMetric;
  line?: string;
  team?: string;
  from: string;
  to: string;
}) {
  const trend = useUnifiedDaily(
    { from: from || undefined, to: to || undefined, metric, line, team },
    Boolean(from && to),
  );
  const rows = trend.data?.rows ?? [];
  const data = rows.map((r) => ({ day: r.day.slice(5), full: r.day, value: r.value }));
  const height = 220;
  const label = metricLabels[metric];
  return (
    <section
      aria-labelledby="tp-trend-chart"
      className="mb-6 rounded-card border border-border bg-surface p-5 shadow-xs"
    >
      <h3 id="tp-trend-chart" className="text-[15px] font-semibold text-text">
        {label} each day
      </h3>
      <p className="mb-3 mt-0.5 text-13 text-text-muted">
        {trend.data?.note ??
          "Distinct prospects per IST day for the selected metric. Daily values do not sum to a weekly unique total."}{" "}
        The table below gives the exact values.
      </p>
      {trend.isPending ? (
        <ListSkeleton label="Loading daily trend" rows={2} />
      ) : trend.isError ? (
        <ListError error={trend.error} onRetry={() => void trend.refetch()} />
      ) : (
        <>
          <ChartContainer
            config={{ value: { label, color: "var(--lb-chart-2)" } }}
            className="w-full"
            style={{ height }}
          >
            <BarChart data={data} margin={{ left: 0, right: 8, top: 4, bottom: 4 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
              <ChartTooltip
                cursor={{ fill: "var(--lb-subtle)" }}
                content={<ChartTooltipContent hideLabel />}
              />
              <Bar
                dataKey="value"
                name="value"
                fill="var(--lb-chart-2)"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
                isAnimationActive={false}
              />
            </BarChart>
          </ChartContainer>
          <details className="mt-2 text-13 text-text-muted">
            <summary className="cursor-pointer text-text">Show daily values</summary>
            <Table framed={false} className="mt-2">
              <TableCaption>{label} per IST day</TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Day</TableHead>
                  <TableHead className="text-right">{label}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.day}>
                    <TableCell>{r.day}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.value}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        </>
      )}
    </section>
  );
}

/** Frozen shift reconciliation: opening active + entries − exits = closing active (§7). */
function ReconciliationPanel({
  day,
  onDayChange,
}: {
  day: string;
  onDayChange: (day: string) => void;
}) {
  const rec = useUnifiedReconciliation({ day });
  return (
    <div
      id="tp-panel-reconciliation"
      role="tabpanel"
      aria-labelledby="tp-tab-reconciliation"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="tp-rec-day" className="mb-1 block text-13 font-medium text-text">
            Day (IST)
          </label>
          <Input
            id="tp-rec-day"
            type="date"
            value={day}
            onChange={(e) => onDayChange(e.target.value)}
            className="w-44"
          />
        </div>
      </div>
      {!day ? (
        <p className="text-13 text-text-muted">Choose a day to see its ownership balance.</p>
      ) : rec.isPending ? (
        <ListSkeleton label="Loading reconciliation" rows={3} />
      ) : rec.isError ? (
        <ListError error={rec.error} onRetry={() => void rec.refetch()} />
      ) : (
        <TableCard
          title="Day reconciliation"
          description="Opening active ownership plus entries minus exits equals closing active ownership. Built from recorded movements, not recomputed from current owners."
          labelledBy="tp-rec-heading"
        >
          <Table framed={false}>
            <TableCaption>Ownership balance for {day}</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead pin="lead">Teammate</TableHead>
                <TableHead className="text-right">Opening active</TableHead>
                <TableHead className="text-right">Entries</TableHead>
                <TableHead className="text-right">Exits</TableHead>
                <TableHead className="text-right">Closing active</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(rec.data?.rows ?? []).map((r) => (
                <TableRow key={r.userId}>
                  <TableCell pin="lead" className="font-medium">
                    {r.name}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.openingActive}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.entries}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.exits}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.closingActive}</TableCell>
                  <TableCell>
                    <Badge tone={r.balanced ? "success" : "warning"}>
                      {r.balanced ? "Balanced" : "Check"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="border-t border-border px-4 py-2 text-13 text-text-muted">
            {rec.data?.rows[0]?.note ??
              "Opening uses prior ownership; unified movements cover transitions logged from 20 Dec 2026."}
          </p>
        </TableCard>
      )}
    </div>
  );
}

function trendFor(sort: string): DailyMetric {
  if (sort === "assigned") return "assigned";
  if (sort === "interested") return "qualified";
  if (sort === "converted") return "converted";
  if (sort === "callsMade") return "calls";
  return "worked";
}

export function PerformanceView() {
  const url = useUrlState();
  const lines = useBusinessLines();
  const report = usePerformance(url.query);
  const me = useMe().data;
  // Anyone who sees everyone can pick a team, including a manager with no team (11 Dec 2026).
  const teams = useSourcingTeams(
    report.data?.scope === "all" && (me ? can(me.permissions, "sourcing.manage") : false),
  );
  // Ranked by who found interest (owner decision, 4 Dec 2026).
  const [sort, setSort] = useState<string>("interested");
  const from = report.data?.from ?? "";
  const to = report.data?.to ?? "";
  const line = url.get("line");
  const team = url.get("team");
  // One view shows at a time: Overview (attention and today), Workload (live), Calls, Outcomes.
  const rawView = url.get("view");
  // Old links: overview is now Today; calls and outcomes are part of Activity & results.
  const viewParam =
    rawView === "overview"
      ? "today"
      : rawView === "calls" || rawView === "outcomes"
        ? "activity"
        : rawView;
  const tab: "today" | "workload" | "activity" | "reconciliation" | "leaderboard" =
    viewParam === "workload" ||
    viewParam === "activity" ||
    viewParam === "reconciliation" ||
    viewParam === "leaderboard"
      ? viewParam
      : "today";
  const setTab = (next: typeof tab) => url.set({ view: next === "today" ? null : next });
  const recDay = url.get("day") || to;
  const lineQ = line ? `&line=${line}` : "";
  const range = from && to ? rangeLabel(from, to) : "";

  const prospects = (q: string) => `/sourcing/prospects/?${q}${lineQ}`;
  const acted = (r: PerformanceRow, act: string, extra = "") =>
    prospects(`act=${act}&actBy=${r.agent.id}&actFrom=${from}&actTo=${to}${extra}`);
  const pending = (r: PerformanceRow, group: string) =>
    prospects(`pending=${group}&pendingBy=${r.agent.id}`);
  // Outbound calls to prospects, as they are counted here.
  const calls = (r: PerformanceRow, q = "") =>
    `/calls/?agent=${r.agent.id}&channel=human&direction=outbound&prospects=yes&from=${from}&to=${to}${lineQ}${q ? `&${q}` : ""}`;
  // The same team the counts cover: the viewer's team, or the team picked by an admin.
  const attentionTeam =
    report.data?.scope === "team"
      ? (me?.user.teamId ?? "")
      : report.data?.scope === "all"
        ? team
        : "";
  const attention = (kind: string) =>
    prospects(`attention=${kind}${attentionTeam ? `&attentionTeam=${attentionTeam}` : ""}`);
  const untimed = (r: PerformanceRow) => r.callsMade > 0 && r.manualCalls === r.callsMade;

  const pendingCols: Col[] = [
    {
      id: "untouched",
      label: "Untouched",
      meaning: "Assigned and not called yet, with no next step booked.",
      value: (r) => r.pending.untouched,
      link: (r) => pending(r, "untouched"),
    },
    {
      id: "retry",
      label: "Retry",
      meaning: "Not answered last time and waiting for another try.",
      value: (r) => r.pending.retry,
      link: (r) => pending(r, "retry"),
    },
    {
      id: "due",
      label: "Next step due",
      meaning: "A callback, meeting or send-info due today or overdue.",
      value: (r) => r.pending.due,
      link: (r) => pending(r, "due"),
    },
    {
      id: "later",
      label: "Next step later",
      meaning: "A next step booked for a later day.",
      value: (r) => r.pending.later,
      link: (r) => pending(r, "later"),
    },
    {
      id: "pendingTotal",
      label: "Total",
      meaning: "All of the above. Each prospect is counted once.",
      value: (r) => r.pending.total,
      link: (r) => pending(r, "total"),
    },
  ];

  const resultCols: Col[] = [
    {
      id: "assigned",
      label: "New assigned",
      meaning: "Prospects given to the agent in these dates, each counted once.",
      value: (r) => r.assigned,
      link: (r) => acted(r, "assigned"),
    },
    {
      id: "worked",
      label: "Worked",
      meaning:
        "Prospects with at least one saved outcome in these dates, each counted once. It includes follow-ups and retries from earlier days, so it can be higher than New assigned.",
      value: (r) => r.worked,
      link: (r) => acted(r, "worked"),
    },
    {
      id: "carriedOver",
      label: "Carried over",
      meaning: "Open prospects the agent holds now that were assigned before these dates.",
      value: (r) => r.carriedOver,
      link: (r) =>
        prospects(`owner=${r.agent.id}&status=assigned,follow_up,retry&assignedBefore=${from}`),
    },
    {
      id: "interested",
      label: "Interested",
      meaning: "Prospects marked Interested or Booked in these dates.",
      value: (r) => r.interested,
      link: (r) => acted(r, "interested"),
    },
    {
      id: "callbacks",
      label: "Callbacks",
      meaning: "Prospects given a callback in these dates.",
      value: (r) => r.callbacks,
      link: (r) => acted(r, "callback"),
    },
    {
      id: "closed",
      label: "Closed",
      meaning: "Prospects closed in these dates, for any reason. Why closed below splits them.",
      value: (r) => r.closed,
      link: (r) => acted(r, "closed"),
    },
    {
      id: "converted",
      label: "Converted",
      meaning: "Prospects converted to a lead in these dates.",
      value: (r) => r.converted,
      link: (r) => acted(r, "converted"),
    },
    {
      id: "lostToRecycling",
      label: "Lost to recycling",
      meaning: "Prospects taken back to the pool in these dates after days with no activity.",
      value: (r) => r.lostToRecycling,
      link: (r) => acted(r, "recycled"),
    },
  ];

  const callCols: Col[] = [
    {
      id: "callsMade",
      label: "Calls",
      meaning: "Every call attempt, so one prospect called three times counts three.",
      value: (r) => r.callsMade,
      link: (r) => calls(r),
    },
    {
      id: "connected",
      label: "Connected",
      meaning:
        "Someone answered. A Manual call counts unless saved as No answer, Busy or Declined.",
      value: (r) => r.connected,
      link: (r) => calls(r, "connected=yes"),
    },
    {
      id: "noAnswer",
      label: "No answer",
      meaning: "Rang out with no answer.",
      value: (r) => r.noAnswer,
      link: (r) => calls(r, "status=no_answer"),
    },
    {
      id: "busy",
      label: "Busy",
      meaning: "The line was busy.",
      value: (r) => r.busy,
      link: (r) => calls(r, "status=busy"),
    },
    {
      id: "declined",
      label: "Declined",
      meaning: "The person rejected the call.",
      value: (r) => r.declined,
      link: (r) => calls(r, "status=declined"),
    },
    {
      id: "dndBlocked",
      label: "DND blocked",
      meaning: "The operator refused the call because the number is on DND.",
      value: (r) => r.dndBlocked,
      link: (r) => calls(r, "status=dnd_blocked"),
    },
    {
      id: "manualCalls",
      label: "Manual",
      meaning: "Calls made from the agent's own phone and saved in Leadbase. They are not timed.",
      value: (r) => r.manualCalls,
      link: (r) => calls(r, "manual=yes"),
    },
    {
      id: "recordedCalls",
      label: "Recorded",
      meaning: "Dialer calls with a stored recording.",
      value: (r) => r.recordedCalls,
      link: (r) => calls(r, "recorded=yes"),
    },
    {
      id: "talkTimeSec",
      label: "Talk time",
      meaning: "Total time connected on dialer calls. Manual calls are not timed.",
      value: (r) => (untimed(r) ? "Not tracked" : formatDuration(r.talkTimeSec)),
      rank: (r) => r.talkTimeSec,
    },
    {
      id: "avgTalkSec",
      label: "Average talk",
      meaning: "Talk time divided by connected dialer calls.",
      value: (r) => (untimed(r) ? "Not tracked" : formatDuration(r.avgTalkSec)),
      rank: (r) => r.avgTalkSec,
    },
    {
      id: "avgFirstCallMin",
      label: "Minutes to first call",
      meaning:
        "Average time from assignment to the first call, for prospects first called in these dates.",
      value: (r) => r.avgFirstCallMin ?? "—",
      rank: (r) => -(r.avgFirstCallMin ?? Infinity),
    },
  ];

  const closedCols: Col[] = closedReasons.map((k) => ({
    id: `closed_${k}`,
    label: prospectClosedReasonLabels[k],
    meaning:
      k === "unreachable"
        ? "Closed after the set number of unanswered calls."
        : `Closed as ${prospectClosedReasonLabels[k]}.`,
    value: (r) => r.closedBy[k] ?? 0,
    link: (r) => acted(r, "closed", `&reason=${k}`),
  }));

  const rankable = [...resultCols, ...callCols];
  const rows = [...(report.data?.rows ?? [])].sort((a, b) => {
    const col = rankable.find((c) => c.id === sort);
    const n = (r: PerformanceRow) => {
      if (!col) return 0;
      if (col.rank) return col.rank(r);
      const v = col.value(r);
      return typeof v === "number" ? v : 0;
    };
    return n(b) - n(a) || a.agent.name.localeCompare(b.agent.name);
  });
  const att = report.data?.attention;
  const anyAttention = att && (att.noActivity.length || att.oldUntouched || att.overdueFollowUps);

  return (
    <>
      <PageHeader
        title="Team performance"
        description={
          report.data?.scope === "own"
            ? "Your lead sourcing and calling figures."
            : report.data?.scope === "team"
              ? "Your team's lead sourcing and calling figures."
              : "Everyone's lead sourcing and calling figures."
        }
      />
      <div
        role="group"
        aria-label="Dashboard filters"
        className="mb-4 flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        {/* Shows the dates the report used, so a defaulted end or start is visible. */}
        <DateRange label="Dates" from={from} to={to} onChange={(r) => url.set(r)} />

        <Select
          value={line || "any"}
          onValueChange={(v) => url.set({ line: v === "any" ? null : v })}
        >
          <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label="Business line">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Every business line</SelectItem>
            {lines.data?.lines.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {report.data?.scope === "all" && teams.data?.teams.length ? (
          <Select
            value={team || "any"}
            onValueChange={(v) => url.set({ team: v === "any" ? null : v })}
          >
            <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label="Team">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Every team</SelectItem>
              {teams.data.teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {report.data && report.data.scope !== "own" ? (
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label="Rank by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {rankable.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  Rank by {c.label.toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      {report.isPending ? (
        <ListSkeleton label="Loading team performance" rows={5} />
      ) : report.isError ? (
        <ListError error={report.error} onRetry={() => void report.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ChartColumn}
          title="Nobody works prospects yet"
          description="Agents with the Receive and work prospects permission appear here."
        />
      ) : (
        <div className="flex flex-col gap-8">
          {/* One view at a time; the chosen view is kept in the URL. */}
          <div
            role="tablist"
            aria-label="Team performance views"
            className="flex flex-wrap gap-1 border-b border-border"
          >
            {(
              [
                ["today", "Today"],
                ["workload", "Workload"],
                ["activity", "Activity & results"],
                ["reconciliation", "Reconciliation"],
                ["leaderboard", "Leaderboard"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                id={`tp-tab-${key}`}
                type="button"
                role="tab"
                aria-selected={tab === key}
                aria-controls={`tp-panel-${key}`}
                onClick={() => setTab(key)}
                className={
                  tab === key
                    ? "-mb-px inline-flex min-h-11 items-center border-b-2 border-primary px-3 text-sm font-medium text-primary"
                    : "-mb-px inline-flex min-h-11 items-center border-b-2 border-transparent px-3 text-sm font-medium text-text-muted hover:text-text"
                }
              >
                {label}
              </button>
            ))}
          </div>
          {tab === "today" ? (
            <div
              id="tp-panel-today"
              role="tabpanel"
              aria-labelledby="tp-tab-today"
              className="flex flex-col gap-8"
            >
              {/* Shown only when something needs attention (owner decision, 4 Dec 2026). */}
              {att && anyAttention ? (
                <section
                  aria-labelledby="attention"
                  className="rounded-card border border-warning-border bg-warning-tint p-5"
                >
                  <h2
                    id="attention"
                    className="mb-2 flex items-center gap-2 text-base font-semibold text-text"
                  >
                    <TriangleAlert aria-hidden className="size-4 text-warning" />
                    Needs attention
                  </h2>
                  <ul className="flex flex-col gap-1 text-sm">
                    {att.overdueFollowUps ? (
                      <li>
                        <Link href={attention("overdue")} className="text-primary hover:underline">
                          {att.overdueFollowUps} prospects
                        </Link>{" "}
                        with a next step overdue since before today.
                      </li>
                    ) : null}
                    {att.noActivity.length ? (
                      <li>
                        No outcome saved today by:{" "}
                        {att.noActivity.map((a, i) => (
                          <span key={a.id}>
                            {i ? ", " : ""}
                            <Link
                              href={`/sourcing/prospects/?owner=${a.id}&status=assigned,retry,follow_up`}
                              className="text-primary hover:underline"
                            >
                              {a.name}
                            </Link>
                          </span>
                        ))}{" "}
                        (checked after {att.attentionTime} IST on working days)
                      </li>
                    ) : null}
                    {att.oldUntouched ? (
                      <li>
                        <Link
                          href={attention("old_untouched")}
                          className="text-primary hover:underline"
                        >
                          {att.oldUntouched} prospects
                        </Link>{" "}
                        assigned more than {att.oldUntouchedDays} working days ago and not called
                        yet.
                      </li>
                    ) : null}
                  </ul>
                </section>
              ) : null}

              {att?.recycledThisWeek ? (
                <p className="rounded-input border border-border bg-surface px-4 py-3 text-sm text-text-muted">
                  <span className="font-medium text-text">Recently returned to the pool</span>
                  <span aria-hidden> · </span>
                  <Link
                    href={attention("recycled")}
                    className="font-medium text-primary hover:underline"
                  >
                    {att.recycledThisWeek} prospects
                  </Link>{" "}
                  in the last 7 days
                </p>
              ) : null}

              <section aria-labelledby="today">
                <h2 id="today" className="mb-3 text-[15px] font-semibold text-text">
                  Today
                </h2>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {rows.map((r) => {
                    // Worked today and the hold limit are different numbers, so no progress bar
                    // (owner decision, 11 Dec 2026).
                    const worked = `${String(r.today.worked)} worked today`;
                    const held = `${String(r.pending.untouched)} of ${String(r.today.limit)} held`;
                    // Managers may assign above the limit; distribution then gives this person nothing.
                    const over = r.pending.untouched > r.today.limit;
                    return (
                      <li
                        key={r.agent.id}
                        aria-label={`${r.agent.name}: ${worked}, ${held}`}
                        className="rounded-card border border-border bg-surface p-4 shadow-xs"
                      >
                        <div className="mb-3 flex items-center gap-2">
                          <Avatar name={r.agent.name} size="sm" />
                          <span className="truncate font-medium text-text">{r.agent.name}</span>
                          {r.agent.inactive ? (
                            <Badge>Inactive</Badge>
                          ) : r.agent.paused ? (
                            <Badge tone="warning">Paused</Badge>
                          ) : !r.agent.onDuty ? (
                            <Badge>Off duty</Badge>
                          ) : null}
                          {over ? <Badge tone="warning">Over limit</Badge> : null}
                        </div>
                        <p className="text-lg font-semibold tabular-nums text-text">{worked}</p>
                        <Tooltip
                          content={
                            over
                              ? `${String(r.pending.untouched - r.today.limit)} above the limit of ${String(r.today.limit)}, from manual assigning. Distribution gives this person no new prospects until they are below it.`
                              : `Topped up to ${String(r.today.limit)} untouched each working day; ${String(r.pending.untouched)} untouched now`
                          }
                        >
                          <p tabIndex={0} className="w-fit text-13 tabular-nums text-text-muted">
                            {held}
                          </p>
                        </Tooltip>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          ) : null}

          {tab === "workload" ? (
            <div id="tp-panel-workload" role="tabpanel" aria-labelledby="tp-tab-workload">
              <WorkloadChart rows={rows} />
              <Group
                id="pending"
                title="Pending now"
                intro="What each person holds right now. Live: the dates do not change it; the business line does."
                caption="Prospects held now, per agent"
                cols={pendingCols}
                rows={rows}
              />
            </div>
          ) : null}
          {tab === "activity" ? (
            <div
              id="tp-panel-activity"
              role="tabpanel"
              aria-labelledby="tp-tab-activity"
              className="flex flex-col gap-8"
            >
              <MetricChart rows={rows} col={rankable.find((c) => c.id === sort)} />
              <MetricTrendChart
                metric={trendFor(sort)}
                line={line ?? undefined}
                team={report.data?.scope === "all" && team ? team : undefined}
                from={from}
                to={to}
              />
              <Group
                id="results"
                title="Results"
                intro={`Prospects, ${range}. Each prospect is counted once per column.`}
                caption={`Prospect results per agent, ${range}`}
                cols={resultCols}
                rows={rows}
              />
              <Group
                id="calls"
                title="Calls"
                intro={`Outbound calls to prospects, ${range}. Each call is counted, so these can be higher than the prospect numbers.`}
                caption={`Calls per agent, ${range}`}
                cols={callCols}
                rows={rows}
              />
              <Group
                id="closed-why"
                title="Why closed"
                intro={`The Closed number split by reason, ${range}. DND blocked calls are under Calls.`}
                caption={`Closed prospects by reason, ${range}`}
                cols={closedCols}
                rows={rows}
              />
            </div>
          ) : null}
          {tab === "reconciliation" ? (
            <ReconciliationPanel
              day={recDay}
              onDayChange={(day) => url.set({ day: day || null })}
            />
          ) : null}
          {tab === "leaderboard" ? (
            <LeaderboardPanel
              line={line}
              team={team}
              week={url.get("week") ?? undefined}
              onWeekChange={(week) => url.set({ week })}
            />
          ) : null}
        </div>
      )}
    </>
  );
}
