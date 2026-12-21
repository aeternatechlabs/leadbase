"use client";

import {
  RECOGNITION_MIN_PARTICIPANTS,
  addDays,
  can,
  istDate,
  recognitionCategoryLabels,
  recognitionCategories,
  weekStart,
  type RecognitionCategory,
} from "@leadbase/shared";
import {
  Avatar,
  Badge,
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
import { Trophy } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useMe } from "@/lib/auth";
import { useLeaderboard, useRecognitionReview, type LeaderboardRow } from "@/lib/unified-api";

// Team Performance → Leaderboard (§8). One weekly recognition board, shared with the Home
// summary through the same endpoint. Peer rows appear only with explicit opt-in, the
// recognition permission and at least three eligible opted-in participants.

const CHART_COLORS = [
  "var(--lb-chart-1)",
  "var(--lb-chart-2)",
  "var(--lb-chart-3)",
  "var(--lb-chart-4)",
  "var(--lb-chart-5)",
];

function rankLabel(rank: number | null): string {
  if (rank === null) return "—";
  return `#${String(rank)}`;
}

function explanation(row: LeaderboardRow, isRate: boolean): string {
  if (row.reason === "below_sample") return "Not ranked: fewer than 5 due follow-ups.";
  if (row.reason === "no_data")
    return isRate ? "No due follow-ups yet." : "No credited results yet.";
  if (row.reason === "not_eligible") return "Not eligible this week.";
  return "";
}

export function LeaderboardPanel({
  line,
  team,
  week,
  onWeekChange,
}: {
  line?: string;
  team?: string;
  week?: string;
  onWeekChange: (week: string | null) => void;
}) {
  const today = istDate(new Date());
  const thisWeek = weekStart(today);
  const prevWeek = addDays(thisWeek, -7);
  const selectedWeek = week && week <= thisWeek ? weekStart(week) : thisWeek;
  const [category, setCategory] = useCategory();
  const me = useMe().data;
  const board = useLeaderboard({
    week: selectedWeek,
    category,
    line,
    team,
  });
  const isRate = category === "follow_ups_kept";
  const data = board.data;
  const canReview = Boolean(me && can(me.permissions, "sourcing.manage"));
  const review = useRecognitionReview({ week: selectedWeek, category }, canReview);

  return (
    <div
      id="tp-panel-leaderboard"
      role="tabpanel"
      aria-labelledby="tp-tab-leaderboard"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-wrap items-end gap-3">
        <Select value={selectedWeek} onValueChange={(v) => onWeekChange(v === thisWeek ? null : v)}>
          <SelectTrigger className="h-8 w-auto min-w-40" aria-label="Week">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={thisWeek}>This week ({thisWeek})</SelectItem>
            <SelectItem value={prevWeek}>Previous week ({prevWeek})</SelectItem>
          </SelectContent>
        </Select>
        <Select value={category} onValueChange={(v) => setCategory(v as RecognitionCategory)}>
          <SelectTrigger className="h-8 w-auto min-w-48" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {recognitionCategories.map((c) => (
              <SelectItem key={c} value={c}>
                {recognitionCategoryLabels[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {board.isPending ? (
        <ListSkeleton label="Loading leaderboard" rows={4} />
      ) : board.isError ? (
        <ListError error={board.error} onRetry={() => void board.refetch()} />
      ) : !data ? null : (
        <>
          <p className="text-13 text-text-muted">
            Week of {data.period.weekStart} IST.{" "}
            {data.period.provisional
              ? "Provisional until next Monday 09:00 IST."
              : "Frozen results."}{" "}
            {data.teamRecognitionEnabled
              ? `${String(data.cohort)} eligible participant${data.cohort === 1 ? "" : "s"}.`
              : "Team recognition is off. You see your own progress only."}
          </p>

          {!data.teamRecognitionEnabled || !data.peerVisible ? (
            <section
              aria-labelledby="lb-personal"
              className="rounded-card border border-border bg-surface p-5 shadow-xs"
            >
              <h3 id="lb-personal" className="mb-1 text-base font-semibold text-text">
                Your week
              </h3>
              {data.own ? (
                <p className="text-sm text-text">
                  <span className="font-semibold tabular-nums">{data.own.display}</span>{" "}
                  {recognitionCategoryLabels[category].toLowerCase()}
                  {data.own.reason ? ` · ${explanation(data.own, isRate)}` : ""}
                </p>
              ) : (
                <p className="text-sm text-text-muted">
                  You are not in a lead generation cohort, so there is no personal figure here.
                </p>
              )}
              <p className="mt-2 text-13 text-text-muted">
                Peer rankings appear when an admin turns on team recognition, gives the recognition
                permission and at least {RECOGNITION_MIN_PARTICIPANTS} eligible teammates take part.
              </p>
            </section>
          ) : data.rows.length === 0 ? (
            <EmptyState
              icon={Trophy}
              title="No ranked results this week"
              description="Nobody has a qualifying sample yet. Personal progress is still visible on each person's Home."
            />
          ) : (
            <>
              <ChartCard rows={data.rows} category={category} isRate={isRate} unit={data.unit} />
              <TableCard
                title={recognitionCategoryLabels[category]}
                description={
                  isRate
                    ? "Share of eligible due follow-ups completed on time (due time + 15 minutes grace). Minimum 5 due to rank."
                    : "Distinct credited records. Equal results share a rank; ties list alphabetically."
                }
                labelledBy="lb-table"
              >
                <Table framed={false}>
                  <TableCaption>
                    {recognitionCategoryLabels[category]}, week of {data.period.weekStart} IST
                  </TableCaption>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Rank</TableHead>
                      <TableHead>Teammate</TableHead>
                      <TableHead className="text-right">Result</TableHead>
                      <TableHead>Note</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((r) => (
                      <TableRow key={r.userId}>
                        <TableCell className="tabular-nums">{rankLabel(r.rank)}</TableCell>
                        <TableCell className="font-medium">
                          <span className="flex items-center gap-2.5">
                            <Avatar name={r.name} size="sm" />
                            {r.name}
                            {me?.user.id === r.userId ? <Badge>You</Badge> : null}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{r.display}</TableCell>
                        <TableCell className="text-text-muted">
                          {r.rank !== null && r.rank <= 3 && r.ranked ? (
                            <Badge tone="success">Top {String(r.rank)}</Badge>
                          ) : null}{" "}
                          {explanation(r, isRate)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            </>
          )}

          {canReview ? (
            <section
              aria-labelledby="lb-review"
              className="rounded-card border border-border bg-surface p-5 shadow-xs"
            >
              <h3 id="lb-review" className="mb-1 text-base font-semibold text-text">
                Review flags
              </h3>
              {review.isPending ? (
                <p className="text-13 text-text-muted">Checking for unusual patterns…</p>
              ) : review.isError ? (
                <p className="text-13 text-text-muted">
                  Review flags could not be loaded.{" "}
                  <button
                    type="button"
                    onClick={() => void review.refetch()}
                    className="font-medium text-primary hover:underline"
                  >
                    Try again
                  </button>
                </p>
              ) : review.data ? (
                <>
                  {review.data.flags.length === 0 ? (
                    <p className="text-13 text-text-muted">
                      No unusual patterns found for this week and category.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-border rounded-input border border-border text-13">
                      {review.data.flags.map((f, i) => (
                        <li key={`${f.userId}-${f.code}-${String(i)}`} className="px-3 py-2">
                          <span className="font-medium text-text">{f.name}</span>{" "}
                          <Badge tone="warning">{f.code.replaceAll("_", " ")}</Badge>
                          <p className="mt-0.5 text-text-muted">{f.evidence.detail}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  {review.data.adjustments.length > 0 ? (
                    <div className="mt-3">
                      <h4 className="text-13 font-semibold text-text">Corrections</h4>
                      <ul className="mt-1 space-y-1 text-13 text-text-muted">
                        {review.data.adjustments.map((a) => (
                          <li key={a.id}>
                            {a.name}: {a.delta > 0 ? "+" : ""}
                            {a.delta} · {a.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <p className="mt-2 text-13 text-text-muted">{review.data.note}</p>
                </>
              ) : null}
            </section>
          ) : null}

          <section
            aria-labelledby="lb-about"
            className="rounded-card border border-border bg-surface p-5 text-13 text-text-muted shadow-xs"
          >
            <h3 id="lb-about" className="mb-1 text-base font-semibold text-text">
              How this week is counted
            </h3>
            <ul className="list-disc space-y-1 pl-5">
              <li>Week starts Monday 00:00 IST. Only activity inside the working shift counts.</li>
              <li>
                Prospects called: distinct allocated prospects with a real attempt and a saved
                outcome. Repeated calls and extra numbers earn nothing extra.
              </li>
              <li>
                Follow-ups kept: completed on time out of due tasks. Minimum 5 due to rank.
                Cancellations before due are excluded.
              </li>
              <li>
                Opportunities qualified: first Interested with a next step, or Booked, once per
                prospect lifetime, credited to the person who qualified it.
              </li>
              <li>
                Leads converted: distinct new CRM leads from a valid conversion, once per lead.
              </li>
              <li>
                No universal points score. Equal exact results share a rank. No public last-place
                list, phone numbers or customer names.
              </li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function ChartCard({
  rows,
  category,
  isRate,
  unit,
}: {
  rows: LeaderboardRow[];
  category: RecognitionCategory;
  isRate: boolean;
  unit: string;
}) {
  const seen = new Map<string, number>();
  const data = rows.map((r) => {
    const n = seen.get(r.name) ?? 0;
    seen.set(r.name, n + 1);
    const label = n === 0 ? r.name : `${r.name} (${String(n + 1)})`;
    return {
      name: label,
      value: isRate ? Math.round((r.rate ?? 0) * 100) : r.credit,
      display: r.display,
    };
  });
  const height = Math.max(180, data.length * 44 + 60);
  return (
    <section
      aria-labelledby="lb-chart"
      className="rounded-card border border-border bg-surface p-5 shadow-xs"
    >
      <h3 id="lb-chart" className="text-base font-semibold text-text">
        {recognitionCategoryLabels[category]} by teammate
      </h3>
      <p className="mb-3 mt-1.5 text-sm text-text-muted">
        {isRate ? "Percentage of due follow-ups kept on time." : `Credited ${unit}, distinct.`} The
        table below gives the exact values.
      </p>
      <ChartContainer
        config={{
          value: { label: recognitionCategoryLabels[category], color: "var(--lb-chart-1)" },
        }}
        className="w-full"
        style={{ height }}
      >
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <XAxis
            type="number"
            allowDecimals={false}
            domain={isRate ? [0, 100] : [0, "auto"]}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => (isRate ? `${String(v)}%` : String(v))}
          />
          <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} />
          <ChartTooltip
            cursor={{ fill: "var(--lb-subtle)" }}
            content={
              <ChartTooltipContent
                hideLabel
                formatter={(value) => (isRate ? `${String(value)}%` : `${String(value)} ${unit}`)}
              />
            }
          />
          <Bar
            dataKey="value"
            name="value"
            radius={[0, 4, 4, 0]}
            maxBarSize={24}
            isAnimationActive={false}
          >
            {data.map((_, i) => (
              <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </section>
  );
}

function useCategory() {
  return useState<RecognitionCategory>("prospects_called");
}
