"use client";

import { Badge, ChartContainer } from "@leadbase/ui";
import { ArrowRight, Trophy } from "lucide-react";
import Link from "next/link";
import { Bar, BarChart, Cell } from "recharts";
import { useLeaderboard } from "@/lib/unified-api";

// Home compact recognition summary (§8). Same endpoint, period, authorization and score version
// as Team Performance -> Leaderboard. No second ranking calculation.
export function RecognitionSummary() {
  const board = useLeaderboard({ category: "prospects_called" });
  const data = board.data;
  if (board.isPending || board.isError || !data) return null;
  if (!data.own && !data.teamRecognitionEnabled) return null;
  const own = data.own;
  const won = own?.rank === 1 && own.ranked;
  const bar = own ? [{ name: "You", value: own.display }] : [];
  return (
    <section
      aria-labelledby="home-recognition"
      className="rounded-card border border-border bg-surface p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="home-recognition"
            className="flex items-center gap-1.5 text-base font-semibold text-text"
          >
            <Trophy aria-hidden className="size-4 text-primary" />
            This week&apos;s recognition
          </h2>
          <p className="mt-1.5 text-sm text-text-muted">
            Week of {data.period.weekStart} IST ·{" "}
            {data.period.provisional
              ? "provisional"
              : `frozen${data.period.version ? ` · version ${data.period.version}` : ""}`}
          </p>
        </div>
        <Link
          href="/team-performance/?view=leaderboard"
          className="inline-flex shrink-0 items-center gap-1 text-13 font-medium text-primary hover:underline"
        >
          View this week
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {own ? (
          <>
            <span className="text-sm text-text">
              <strong className="tabular-nums">{own.display}</strong> prospects called
            </span>
            {won ? <Badge tone="success">Top 1 this week</Badge> : null}
          </>
        ) : (
          <span className="text-13 text-text-muted">No personal results yet this week.</span>
        )}
        {data.teamRecognitionEnabled ? (
          <span className="text-13 text-text-muted">
            {data.cohort} eligible teammate{data.cohort === 1 ? "" : "s"} ·{" "}
            {data.teamProgress.daysWithPlan} planned day
            {data.teamProgress.daysWithPlan === 1 ? "" : "s"} logged
          </span>
        ) : null}
      </div>
      {bar.length ? (
        <ChartContainer
          config={{ value: { label: "Prospects called", color: "var(--lb-chart-1)" } }}
          className="mt-2 h-8 w-full"
        >
          <BarChart data={bar} layout="vertical" margin={{ left: 0, right: 0, top: 0, bottom: 0 }}>
            <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false}>
              <Cell fill="var(--lb-chart-1)" />
            </Bar>
          </BarChart>
        </ChartContainer>
      ) : null}
      <p className="mt-1 text-13 text-text-muted">
        Personal progress is always visible. Peer rankings need admin opt-in and at least three
        eligible teammates. No phone numbers or customer names are shown.
      </p>
    </section>
  );
}
