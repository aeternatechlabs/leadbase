"use client";

import { advancedSourcingEnabled } from "@/lib/sourcing-mode";

import { istDate, weekStart } from "@leadbase/shared";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  SegmentedControl,
  SegmentedItem,
} from "@leadbase/ui";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Layers3,
  ListChecks,
  PhoneOutgoing,
  UserRoundPlus,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useUnifiedOverview, type OverviewResponse } from "@/lib/unified-api";

const buckets = [
  { key: "unassigned", label: "Unassigned", color: "var(--lb-chart-2)" },
  { key: "awaiting_first_action", label: "Awaiting first action", color: "var(--lb-chart-1)" },
  { key: "retry", label: "Retry", color: "var(--lb-chart-3)" },
  { key: "follow_up", label: "Follow-up", color: "var(--lb-chart-4)" },
  { key: "converted", label: "Converted", color: "var(--lb-chart-5)" },
  { key: "closed", label: "Closed", color: "var(--lb-muted)" },
] as const;

const number = new Intl.NumberFormat("en-IN");
const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const updated = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
const periods = [
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
] as const;

export function OverviewView() {
  const today = istDate(new Date());
  const [preset, setPreset] = useState<(typeof periods)[number]["key"]>("week");
  const from =
    preset === "today" ? today : preset === "week" ? weekStart(today) : today.slice(0, 7) + "-01";
  const q = useUnifiedOverview({ from, to: today });

  return (
    <>
      <PageHeader
        title="Sourcing overview"
        description="Spot queues that need attention and see how new prospects move through sourcing."
        actions={
          advancedSourcingEnabled ? (
            <Button asChild variant="secondary">
              <Link href="/sourcing/campaigns/?tab=plans">
                <Layers3 aria-hidden />
                Campaign plans
              </Link>
            </Button>
          ) : undefined
        }
      />
      {q.isPending ? (
        <ListSkeleton label="Loading overview" rows={4} />
      ) : q.isError ? (
        <ListError error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <QueueSummary data={q.data} />
          <div className="@container">
            <div className="grid items-start gap-6 @min-[850px]:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
              <Inventory data={q.data} />
              <Funnel
                data={q.data}
                preset={preset}
                onPeriod={setPreset}
                pending={q.isPlaceholderData}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function QueueSummary({ data }: { data: OverviewResponse }) {
  const queues = [
    {
      label: "Unassigned",
      count: data.lines.reduce((sum, line) => sum + line.counts.unassigned, 0),
      tab: "unassigned",
      icon: UserRoundPlus,
    },
    {
      label: "Awaiting first action",
      count: data.lines.reduce((sum, line) => sum + line.counts.awaiting_first_action, 0),
      tab: "awaiting",
      icon: PhoneOutgoing,
    },
    {
      label: "Follow-up",
      count: data.lines.reduce((sum, line) => sum + line.counts.follow_up, 0),
      tab: "follow_ups",
      icon: ListChecks,
    },
  ];
  return (
    <section
      aria-label="Current work queues"
      className="grid gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
    >
      {queues.map(({ label, count, tab, icon: Icon }) => (
        <Link
          key={tab}
          href={`/sourcing/prospects/?view=team&inventory=active_human&tab=${tab}`}
          className="group flex min-w-0 items-center gap-3 bg-surface p-4 transition-colors hover:bg-subtle focus-visible:-outline-offset-2 sm:p-5"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-input bg-primary-tint text-primary">
            <Icon aria-hidden className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-text-muted">{label}</span>
            <span className="mt-1 block text-2xl font-semibold tabular-nums">
              {number.format(count)}
            </span>
          </span>
          <ArrowUpRight
            aria-hidden
            className="size-4 shrink-0 text-text-muted group-hover:text-primary"
          />
        </Link>
      ))}
    </section>
  );
}

function Inventory({ data }: { data: OverviewResponse }) {
  const largest = Math.max(1, ...data.lines.map((line) => line.counts.total));
  const hasInventory = data.lines.some((line) => line.counts.total > 0);

  return (
    <Card aria-labelledby="inventory-title">
      <CardHeader className="justify-between border-b border-border">
        <div>
          <CardTitle id="inventory-title" className="flex items-center gap-2">
            <Layers3 aria-hidden className="size-5 text-primary" />
            Inventory by business line
          </CardTitle>
          <p className="mt-1 text-sm text-text-muted">
            As of {updated.format(new Date(data.asOf))} IST
          </p>
        </div>
        <Badge>Current</Badge>
      </CardHeader>
      {!hasInventory ? (
        <CardBody>
          <p className="text-sm text-text-muted">
            There are no prospects in the visible business lines yet.
          </p>
          <Button asChild variant="secondary" size="sm" className="mt-4">
            <Link href="/sourcing/searches/">Find leads</Link>
          </Button>
        </CardBody>
      ) : (
        <CardBody>
          <ul aria-label="Inventory by line" className="space-y-5">
            {data.lines.map(({ lineId, name, counts }) => (
              <li key={lineId}>
                <div className="mb-2 flex items-start justify-between gap-3">
                  <Link
                    href={`/sourcing/prospects/?view=team&inventory=active_human&line=${encodeURIComponent(lineId)}`}
                    className="break-words font-medium text-text hover:text-primary hover:underline"
                  >
                    {name}
                  </Link>
                  <span className="font-semibold tabular-nums">{number.format(counts.total)}</span>
                </div>
                <div aria-hidden className="h-2.5 overflow-hidden rounded-full bg-subtle">
                  <div
                    className="flex h-full overflow-hidden rounded-full"
                    style={{ width: `${(100 * counts.total) / largest}%` }}
                  >
                    {buckets.map((bucket) =>
                      counts[bucket.key] > 0 ? (
                        <span
                          key={bucket.key}
                          style={{ flex: counts[bucket.key], background: bucket.color }}
                        />
                      ) : null,
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <ul
            aria-label="Inventory chart legend"
            className="mt-5 flex flex-wrap gap-x-4 gap-y-2 text-13 text-text-muted"
          >
            {buckets.map((bucket) => (
              <li key={bucket.key} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2.5 rounded-xs"
                  style={{ background: bucket.color }}
                />
                {bucket.label}
              </li>
            ))}
          </ul>
          <details className="mt-4 border-t border-border">
            <summary className="py-3 font-medium text-primary">Show exact inventory counts</summary>
            <Table framed={false}>
              <TableCaption>Current prospect counts by business line</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Line</TableHead>
                  {buckets.map((bucket) => (
                    <TableHead key={bucket.key} className="text-right">
                      {bucket.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.lines.map((line) => (
                  <TableRow key={line.lineId}>
                    <TableCell>{line.name}</TableCell>
                    {buckets.map((bucket) => (
                      <TableCell key={bucket.key} className="text-right">
                        {number.format(line.counts[bucket.key])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        </CardBody>
      )}
    </Card>
  );
}

function Funnel({
  data,
  preset,
  onPeriod,
  pending,
}: {
  data: OverviewResponse;
  preset: (typeof periods)[number]["key"];
  onPeriod: (p: (typeof periods)[number]["key"]) => void;
  pending: boolean;
}) {
  const f = data.funnel;
  const stages = [
    { label: "Added", value: f.added },
    { label: "Ever assigned", value: f.everAssigned },
    { label: "Worked", value: f.worked },
    { label: "Qualified", value: f.qualified },
    { label: "Converted", value: f.converted },
  ];
  const max = Math.max(1, ...stages.map((stage) => stage.value));
  const range = date.formatRange(
    new Date(data.period.from + "T00:00:00Z"),
    new Date(data.period.to + "T00:00:00Z"),
  );
  return (
    <Card aria-labelledby="funnel-title" aria-busy={pending}>
      <CardHeader className="border-b border-border">
        <div className="min-w-0">
          <CardTitle id="funnel-title" className="flex items-center gap-2">
            <ChartNoAxesCombined aria-hidden className="size-5 text-primary" />
            Progress by stage
          </CardTitle>
          <p className="mt-1 text-sm text-text-muted">Prospects added {range} IST</p>
        </div>
        <SegmentedControl label="Prospect intake period" className="w-fit max-w-full">
          {periods.map((period) => (
            <SegmentedItem
              key={period.key}
              active={preset === period.key}
              onClick={() => onPeriod(period.key)}
            >
              {period.label}
            </SegmentedItem>
          ))}
        </SegmentedControl>
      </CardHeader>
      {f.added === 0 ? (
        <CardBody>
          <p className="font-medium">No prospects added in this period</p>
          <p className="mt-2 text-sm text-text-muted">
            Choose a longer period to include earlier prospects.
          </p>
        </CardBody>
      ) : (
        <CardBody>
          <ol className="space-y-4">
            {stages.map((stage) => (
              <li key={stage.label}>
                <div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{stage.label}</span>
                  <span className="font-semibold tabular-nums">{number.format(stage.value)}</span>
                </div>
                <div aria-hidden className="h-2.5 overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-200"
                    style={{ width: `${(100 * stage.value) / max}%` }}
                  />
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-5 text-13 text-text-muted">
            Each count includes prospects who reached that stage or progressed beyond it.
          </p>
          {f.missingLinks > 0 ? (
            <p className="mt-2 text-13 text-warning">
              {number.format(f.missingLinks)} with incomplete stage history.
            </p>
          ) : null}
        </CardBody>
      )}
    </Card>
  );
}
