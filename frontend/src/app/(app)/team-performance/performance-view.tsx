"use client";

import { can, prospectClosedReasonLabels, type ProspectClosedReason } from "@leadbase/shared";
import {
  Avatar,
  Button,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  EmptyState,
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
} from "@leadbase/ui";
import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/app-shell";
import { useMediaQuery } from "@/lib/use-media";
import { DateRange, rangeLabel } from "@/components/date-range";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useMe } from "@/lib/auth";
import { API_URL } from "@/lib/api";
import {
  useBusinessLines,
  usePerformance,
  useSourcingTeams,
  type PerformanceRow,
} from "@/lib/sourcing-api";
import { useUrlState } from "@/lib/url-state";
import { useUnifiedDaily, type DailyMetric } from "@/lib/unified-api";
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

const metricLabels: Record<DailyMetric, string> = {
  worked: "Worked",
  assigned: "Assigned",
  qualified: "Interested",
  converted: "Converted",
  calls: "Calls",
};

/** Daily trend for the selected metric over the chosen dates and filters (§7.1). */
function MetricTrendChart({
  metric,
  line,
  team,
  member,
  from,
  to,
}: {
  metric: DailyMetric;
  line?: string;
  team?: string;
  member?: string;
  from: string;
  to: string;
}) {
  const trend = useUnifiedDaily(
    { from: from || undefined, to: to || undefined, metric, line, team, member },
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
  const me = useMe().data;
  const params = new URLSearchParams(url.query);
  const defaultTeam = me?.user.role.name === "Lead gen team lead" ? me.user.teamId : null;
  if (!params.has("team") && defaultTeam) params.set("team", defaultTeam);
  if (params.get("team") === "any") params.delete("team");
  const report = usePerformance(params.toString(), Boolean(me));
  // Anyone who sees everyone can pick a team, including a manager with no team (11 Dec 2026).
  const teams = useSourcingTeams(
    report.data?.scope === "all" && (me ? can(me.permissions, "sourcing.manage") : false),
  );
  // Ranked by who found interest (owner decision, 4 Dec 2026).
  const sort = "interested";
  const from = report.data?.from ?? "";
  const to = report.data?.to ?? "";
  const line = url.get("line");
  const team = params.get("team");
  const member = params.get("member");
  const rawView = url.get("view");
  const tab = rawView === "workload" || rawView === "leaderboard" ? rawView : "activity";
  const setTab = (next: typeof tab) => url.set({ view: next });
  const lineQ = line ? `&line=${line}` : "";
  const range = from && to ? rangeLabel(from, to) : "";

  const prospects = (q: string) => `/sourcing/prospects/?${q}${lineQ}`;
  const acted = (r: PerformanceRow, act: string, extra = "") =>
    prospects(`act=${act}&actBy=${r.agent.id}&actFrom=${from}&actTo=${to}${extra}`);
  const pending = (r: PerformanceRow, group: string) =>
    prospects(`pending=${group}&pendingBy=${r.agent.id}`);
  // Outbound calls to prospects, as they are counted here.
  const calls = (r: PerformanceRow, q = "") =>
    `/calls/?agent=${r.agent.id}&channel=human&direction=outbound&prospects=yes&metric=attempts&from=${from}&to=${to}${lineQ}${q ? `&${q}` : ""}`;
  const pendingCols: Col[] = [
    {
      id: "untouched",
      label: "First calls pending",
      meaning: "Assigned and not called yet, with no next step booked.",
      value: (r) => r.pending.untouched,
      link: (r) => pending(r, "untouched"),
    },
    {
      id: "retry",
      label: "Retries pending",
      meaning: "Not answered last time and waiting for another try.",
      value: (r) => r.pending.retry,
      link: (r) => pending(r, "retry"),
    },
    {
      id: "overdue",
      label: "Overdue follow-ups",
      meaning: "Prospects whose next open commitment is past due.",
      value: (r) => r.pending.overdue,
      link: (r) => pending(r, "overdue"),
    },
    {
      id: "today",
      label: "Later today",
      meaning: "Prospects with a follow-up remaining today.",
      value: (r) => r.pending.today,
      link: (r) => pending(r, "today"),
    },
    {
      id: "later",
      label: "Future follow-ups",
      meaning: "Prospects whose next follow-up is tomorrow or later.",
      value: (r) => r.pending.later,
      link: (r) => pending(r, "later"),
    },
    {
      id: "pendingTotal",
      label: "Total open",
      meaning: "All of the above. Each prospect is counted once.",
      value: (r) => r.pending.total,
      link: (r) => pending(r, "total"),
    },
  ];

  const resultCols: Col[] = [
    {
      id: "assigned",
      label: "New assignments",
      meaning: "Distinct fresh prospects issued in the selected dates.",
      value: (r) => r.assigned,
      link: (r) => acted(r, "assigned"),
    },
    {
      id: "worked",
      label: "Prospects worked",
      meaning: "Distinct prospects with a saved outcome.",
      value: (r) => r.worked,
      link: (r) => acted(r, "worked"),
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
      label: "Prospects converted",
      meaning: "Distinct prospects transferred or linked to a CRM lead in these dates.",
      value: (r) => r.converted,
      link: (r) => acted(r, "converted"),
    },
  ];

  const callCols: Col[] = [
    {
      id: "callsMade",
      label: "Outbound calls",
      meaning: "Each outbound prospect call attempt is counted.",
      value: (r) => r.callsMade,
      link: (r) => calls(r),
    },
    {
      id: "connected",
      label: "Connected",
      meaning: "Answered calls, excluding voicemail.",
      value: (r) => r.connected,
      link: (r) => calls(r, "connected=yes"),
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
    link: (r) => acted(r, "closed", `&actReason=${k}`),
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
  return (
    <>
      <PageHeader
        title="Team performance"
        description={
          report.data?.scope === "own"
            ? "Your lead sourcing and calling figures."
            : team || report.data?.scope === "team"
              ? "Your team's lead sourcing and calling figures."
              : "Everyone's lead sourcing and calling figures."
        }
      />
      <div
        role="group"
        aria-label="Dashboard filters"
        className="mb-4 flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        <Button variant="secondary" size="sm" onClick={() => void report.refetch()}>
          Refresh
        </Button>
        {tab === "activity" ? (
          <DateRange label="Dates" from={from} to={to} onChange={(r) => url.set(r)} />
        ) : null}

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
            onValueChange={(v) =>
              url.set({ team: v === "any" && !defaultTeam ? null : v, member: null })
            }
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
        {report.data?.scope !== "own" && report.data?.rows.length ? (
          <label className="flex items-center gap-2 text-sm">
            Employee
            <select
              value={member ?? ""}
              onChange={(e) => url.set({ member: e.target.value || null })}
              className="rounded-input border border-border bg-surface px-2 py-1"
            >
              <option value="">Everyone in scope</option>
              {report.data.rows.map(({ agent }) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {report.data && tab === "activity" ? (
        <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <span>
            <strong>{report.data.totals.assigned}</strong> new assignments
          </span>
          <span>
            <strong>{report.data.totals.worked}</strong> prospects worked
          </span>
          <span>
            <strong>{report.data.totals.callsMade}</strong> outbound calls
          </span>
          <span>
            <strong>{report.data.totals.interested}</strong> interested prospects
          </span>
          <span>
            <strong>{report.data.totals.converted}</strong> prospects converted
          </span>
          {me && can(me.permissions, "data.export") ? (
            <a
              className="text-primary hover:underline"
              href={`${API_URL}/api/team-performance/export?${params}`}
            >
              Export CSV
            </a>
          ) : null}
        </div>
      ) : null}
      {report.isPending ? (
        <ListSkeleton label="Loading team performance" rows={5} />
      ) : report.isError ? (
        <ListError error={report.error} onRetry={() => void report.refetch()} />
      ) : rows.length === 0 && tab !== "leaderboard" ? (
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
                ["workload", "Current workload"],
                ["activity", "Performance"],
                ["leaderboard", "Recognition"],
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
          {tab === "leaderboard" ? (
            <LeaderboardPanel
              line={line || undefined}
              team={team ?? undefined}
              week={url.get("week") || undefined}
              onWeekChange={(week) => url.set({ week })}
            />
          ) : null}
          {tab === "workload" ? (
            <div id="tp-panel-workload" role="tabpanel" aria-labelledby="tp-tab-workload">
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
              <details className="rounded-card border border-border bg-surface p-4">
                <summary className="cursor-pointer font-medium">Daily trend</summary>{" "}
                <MetricTrendChart
                  metric={trendFor(sort)}
                  line={line ?? undefined}
                  team={team ?? undefined}
                  member={member ?? undefined}
                  from={from}
                  to={to}
                />
              </details>
              <Group
                id="results"
                title="Results"
                intro={`Prospects, ${range}. Each prospect is counted once per column.`}
                caption={`Prospect results per agent, ${range}`}
                cols={[...resultCols, ...callCols]}
                rows={rows}
              />

              <details className="rounded-card border border-border bg-surface p-4">
                <summary className="cursor-pointer font-medium">Closure reasons</summary>{" "}
                <Group
                  id="closed-why"
                  title="Why closed"
                  intro={`The Closed number split by reason, ${range}. DND blocked calls are under Calls.`}
                  caption={`Closed prospects by reason, ${range}`}
                  cols={closedCols}
                  rows={rows}
                />
              </details>
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
