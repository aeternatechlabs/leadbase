"use client";

import {
  can,
  prospectClosedReasonLabels,
  teamCallOutcomeLabels,
  type TeamCallOutcome,
} from "@leadbase/shared";
import {
  Badge,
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
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { ChartColumn, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { formatDuration } from "@/components/calls";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useTeams } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { useBusinessLines, usePerformance, type PerformanceRow } from "@/lib/sourcing-api";
import { useUrlState } from "@/lib/url-state";

// Team performance (MASTER-PLAN §11.5 step 8). Admin sees everyone, a manager their team, an
// agent only their own row. Every number links to its list.

type Col = {
  id: keyof PerformanceRow | "progress";
  label: string;
  /** What the number counts, shown on the column heading */
  hint?: string;
  /** Prospect list filters behind the number, for the agent; null when it has no list */
  link?: (r: PerformanceRow) => string | null;
  value: (r: PerformanceRow) => number | string;
};

const prospects = (owner: string, q: string) =>
  `/sourcing/prospects/?owner=${owner}&phone=any${q ? `&${q}` : ""}`;
/** The IST date `days` ago, for "assigned more than N days ago". */
const olderThan = (days: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
const calls = (agent: string, from: string, to: string, q = "") =>
  `/calls/?agent=${agent}&channel=human&from=${from}&to=${to}${q ? `&${q}` : ""}`;

export function PerformanceView() {
  const url = useUrlState();
  const lines = useBusinessLines();
  const report = usePerformance(url.query);
  const me = useMe().data;
  // Teams are listed for admins (users.manage); others see their own scope only.
  const teams = useTeams(me ? can(me.permissions, "users.manage") : false);
  // Ranked by who found interest, then by who got through (owner decision, 4 Dec 2026).
  const [sort, setSort] = useState<string>("interested");
  const from = report.data?.from ?? "";
  const to = report.data?.to ?? "";

  // Every number opens exactly what it counts (owner decision, 4 Dec 2026): the same agent,
  // dates and business line.
  const line = url.get("line");
  const lineQ = line ? `&line=${line}` : "";
  const acted = (r: PerformanceRow, act: string) =>
    `/sourcing/prospects/?phone=any&act=${act}&actBy=${r.agent.id}&actFrom=${from}&actTo=${to}${lineQ}`;
  // Calls counted here are outbound calls to prospects.
  const prospectCalls = (r: PerformanceRow, q = "") =>
    calls(r.agent.id, from, to, `direction=outbound&prospects=yes${lineQ}${q ? `&${q}` : ""}`);
  const cols: Col[] = [
    {
      id: "assigned",
      label: "New assigned",
      hint: "Prospects given to the agent in these dates, each counted once.",
      value: (r) => r.assigned,
      link: (r) => acted(r, "assigned"),
    },
    {
      id: "worked",
      label: "Worked",
      hint: "Prospects with at least one saved outcome in these dates, each counted once, including follow-ups and retries from earlier days. It can be higher than New assigned.",
      value: (r) => r.worked,
      link: (r) => acted(r, "worked"),
    },
    {
      id: "carriedOver",
      label: "Carried over",
      hint: "Open prospects the agent holds now that were assigned before these dates.",
      value: (r) => r.carriedOver,
      link: (r) =>
        prospects(r.agent.id, `status=assigned,follow_up,retry&assignedBefore=${from}${lineQ}`),
    },
    { id: "lostToRecycling", label: "Lost to recycling", value: (r) => r.lostToRecycling },
    {
      id: "closed",
      label: "Closed",
      hint: "Prospects closed in these dates: Not interested, Wrong number, Do not contact or Unreachable.",
      value: (r) => r.closed,
      link: (r) => acted(r, "closed"),
    },
    {
      id: "interested",
      label: "Interested",
      hint: "Prospects marked Interested or Booked in these dates, each counted once.",
      value: (r) => r.interested,
      link: (r) => acted(r, "interested"),
    },
    {
      id: "callbacks",
      label: "Callbacks",
      hint: "Prospects given a callback in these dates, each counted once.",
      value: (r) => r.callbacks,
      link: (r) => acted(r, "callback"),
    },
    {
      id: "unreachable",
      label: "Unreachable",
      hint: "Prospects closed in these dates after the set number of unanswered calls.",
      value: (r) => r.unreachable,
      link: (r) => acted(r, "unreachable"),
    },
    {
      id: "converted",
      label: "Converted",
      hint: "Prospects converted to a lead in these dates.",
      value: (r) => r.converted,
      link: (r) => acted(r, "converted"),
    },
    {
      id: "callsMade",
      label: "Calls",
      hint: "Every call attempt, so one prospect called three times counts three.",
      value: (r) => r.callsMade,
      link: (r) => prospectCalls(r),
    },
    {
      id: "connected",
      label: "Connected",
      hint: "Calls where someone answered (any outcome except No answer and Busy).",
      value: (r) => r.connected,
      link: (r) => prospectCalls(r, "connected=yes"),
    },
    {
      id: "noAnswer",
      label: "No answer",
      value: (r) => r.noAnswer,
      link: (r) => prospectCalls(r, "outcome=no_answer"),
    },
    {
      id: "busy",
      label: "Busy",
      value: (r) => r.busy,
      link: (r) => prospectCalls(r, "outcome=busy"),
    },
    { id: "dndBlocked", label: "DND blocked", value: (r) => r.dndBlocked },
    // Manual calls run on the agent's own phone, so Leadbase cannot time them.
    {
      id: "talkTimeSec",
      label: "Talk time",
      hint: "Dialer calls only. Manual calls are not timed.",
      value: (r) =>
        r.callsMade && r.manualCalls === r.callsMade
          ? "Not tracked"
          : formatDuration(r.talkTimeSec),
    },
    {
      id: "avgTalkSec",
      label: "Average talk",
      hint: "Dialer calls only. Manual calls are not timed.",
      value: (r) =>
        r.callsMade && r.manualCalls === r.callsMade ? "Not tracked" : formatDuration(r.avgTalkSec),
    },
    {
      id: "recordedCalls",
      label: "Recorded",
      value: (r) => r.recordedCalls,
      link: (r) => prospectCalls(r, "recorded=yes"),
    },
    { id: "manualCalls", label: "Manual calls", value: (r) => r.manualCalls },
    {
      id: "avgFirstCallMin",
      label: "Minutes to first call",
      value: (r) => r.avgFirstCallMin ?? "—",
    },
  ];

  const rows = [...(report.data?.rows ?? [])].sort((a, b) => {
    const col = cols.find((c) => c.id === sort);
    const raw = (r: PerformanceRow) =>
      col ? Number((r as Record<string, unknown>)[col.id] ?? 0) : 0;
    return raw(b) - raw(a) || a.agent.name.localeCompare(b.agent.name);
  });
  const att = report.data?.attention;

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
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-13 text-text-muted">
          From
          <Input
            type="date"
            value={url.get("from")}
            onChange={(e) => url.set({ from: e.target.value || null })}
            className="h-8 w-36"
          />
        </label>
        <label className="flex items-center gap-1.5 text-13 text-text-muted">
          To
          <Input
            type="date"
            value={url.get("to")}
            onChange={(e) => url.set({ to: e.target.value || null })}
            className="h-8 w-36"
          />
        </label>
        <Select
          value={url.get("line") || "any"}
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
            value={url.get("team") || "any"}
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
              {cols.map((c) => (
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
        <div className="flex flex-col gap-6">
          {/* Shown only when something needs attention (owner decision, 4 Dec 2026). */}
          {att &&
          (att.noActivity.length ||
            att.oldUntouched ||
            att.recycledThisWeek ||
            att.overdueFollowUps) ? (
            <section
              aria-labelledby="attention"
              className="rounded-card border border-warning/30 bg-warning-tint p-5"
            >
              <h2
                id="attention"
                className="mb-2 flex items-center gap-2 text-base font-semibold text-text"
              >
                <TriangleAlert aria-hidden className="size-4 text-warning" />
                Needs attention
              </h2>
              {
                <ul className="flex flex-col gap-1 text-sm">
                  {att.overdueFollowUps ? (
                    <li>
                      <Link href="/tasks/?due=overdue" className="text-primary hover:underline">
                        {att.overdueFollowUps} callbacks and next steps
                      </Link>{" "}
                      overdue since before today.
                    </li>
                  ) : null}
                  {att.noActivity.length ? (
                    <li>
                      No activity since this morning (checked at {att.attentionTime} IST):{" "}
                      {att.noActivity.map((a, i) => (
                        <span key={a.id}>
                          {i ? ", " : ""}
                          <Link
                            href={`/sourcing/prospects/?owner=${a.id}`}
                            className="text-primary hover:underline"
                          >
                            {a.name}
                          </Link>
                        </span>
                      ))}
                    </li>
                  ) : null}
                  {att.oldUntouched ? (
                    <li>
                      <Link
                        href={`/sourcing/prospects/?status=assigned&phone=any&assignedBefore=${olderThan(att.oldUntouchedDays)}&sort=createdAt`}
                        className="text-primary hover:underline"
                      >
                        {att.oldUntouched} prospects
                      </Link>{" "}
                      assigned more than {att.oldUntouchedDays} days ago with no outcome.
                    </li>
                  ) : null}
                  {att.recycledThisWeek ? (
                    <li>
                      <Link
                        href="/sourcing/prospects/?view=pool"
                        className="text-primary hover:underline"
                      >
                        {att.recycledThisWeek} prospects
                      </Link>{" "}
                      lost to recycling this week.
                    </li>
                  ) : null}
                </ul>
              }
            </section>
          ) : null}

          <section aria-labelledby="today">
            <h2 id="today" className="mb-2 text-base font-semibold text-text">
              Today
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {rows.map((r) => {
                const pct = r.today.limit
                  ? Math.min(100, Math.round((r.today.worked / r.today.limit) * 100))
                  : 0;
                return (
                  <li key={r.agent.id} className="rounded-card border border-border bg-surface p-4">
                    <div className="mb-2 flex items-center gap-2">
                      <span className="font-medium text-text">{r.agent.name}</span>
                      {r.agent.paused ? (
                        <Badge tone="warning">Paused</Badge>
                      ) : !r.agent.onDuty ? (
                        <Badge>Off duty</Badge>
                      ) : null}
                    </div>
                    <p className="mb-2 text-13 tabular-nums text-text-muted">
                      {r.today.worked} of {r.today.limit} worked
                    </p>
                    <div
                      role="progressbar"
                      aria-label={`${r.agent.name}: ${String(r.today.worked)} of ${String(r.today.limit)} worked today`}
                      aria-valuemin={0}
                      aria-valuemax={r.today.limit}
                      aria-valuenow={r.today.worked}
                      className="h-2 overflow-hidden rounded-full bg-subtle"
                    >
                      <div className="h-full bg-primary" style={{ width: `${String(pct)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="ranking">
            <h2 id="ranking" className="mb-2 text-base font-semibold text-text">
              {report.data.scope === "own" ? "Your figures" : "Ranking"}
            </h2>
            <Table>
              <TableCaption>
                Per agent,{" "}
                {report.data.from === report.data.to
                  ? report.data.from
                  : `${report.data.from} to ${report.data.to}`}
              </TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead pin="lead">Agent</TableHead>
                  {cols.map((c) => (
                    <TableHead key={c.id} className="text-right" title={c.hint}>
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.agent.id}>
                    <TableCell pin="lead" className="font-medium">
                      {r.agent.name}
                    </TableCell>
                    {cols.map((c) => {
                      const href = c.link?.(r);
                      const v = c.value(r);
                      return (
                        <TableCell key={c.id} className="text-right tabular-nums">
                          {href ? (
                            <Link href={href} className="text-primary hover:underline">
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
          </section>

          <section aria-labelledby="breakdown" className="grid gap-4 md:grid-cols-2">
            <h2 id="breakdown" className="sr-only">
              Breakdowns
            </h2>
            {rows.map((r) => (
              <div
                key={r.agent.id}
                className="rounded-card border border-border bg-surface p-4 text-13"
              >
                <p className="mb-2 font-medium text-text">{r.agent.name}</p>
                <p className="text-text-muted">
                  Closed by reason:{" "}
                  {Object.keys(r.closedBy).length
                    ? Object.entries(r.closedBy)
                        .map(
                          ([k, v]) =>
                            `${prospectClosedReasonLabels[k as keyof typeof prospectClosedReasonLabels] ?? k} ${String(v)}`,
                        )
                        .join(", ")
                    : "none"}
                </p>
                <p className="text-text-muted">
                  Call outcomes:{" "}
                  {Object.keys(r.callOutcomes).length
                    ? Object.entries(r.callOutcomes)
                        .map(
                          ([k, v]) =>
                            `${teamCallOutcomeLabels[k as TeamCallOutcome] ?? k} ${String(v)}`,
                        )
                        .join(", ")
                    : "none"}
                </p>
              </div>
            ))}
          </section>
        </div>
      )}
    </>
  );
}
