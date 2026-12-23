"use client";

import { advancedSourcingEnabled } from "@/lib/sourcing-mode";

import {
  Badge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Button,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  EmptyState,
  Field,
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
import { CheckCircle2, CircleAlert, History, Info, Loader2, Megaphone, Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useListKeys } from "@/lib/list-keys";
import { formatDateTime } from "@/lib/format";
import {
  useBusinessLines,
  useRunHistory,
  type HistoryRun,
  type HistorySpend,
} from "@/lib/sourcing-api";
import { CampaignPlans } from "./campaign-plans";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 25;
const RUN_FILTERS = ["search", "status", "line", "from", "to"] as const;

/** Saved run statuses, mapped to the semantic tone and an icon so color is never the only cue. */
const statusLook: Record<
  string,
  { label: string; tone: "success" | "danger" | "info" | "neutral"; icon: typeof Info }
> = {
  succeeded: { label: "Completed", tone: "success", icon: CheckCircle2 },
  failed: { label: "Failed", tone: "danger", icon: CircleAlert },
  timed_out: { label: "Timed out", tone: "danger", icon: CircleAlert },
  refused: { label: "Refused", tone: "neutral", icon: Info },
  aborted: { label: "Stopped", tone: "danger", icon: CircleAlert },
  starting: { label: "Starting", tone: "info", icon: Loader2 },
  running: { label: "Running", tone: "info", icon: Loader2 },
  importing: { label: "Importing", tone: "info", icon: Loader2 },
};

function StatusBadge({ status }: { status: string }) {
  const look = statusLook[status] ?? { label: status, tone: "neutral" as const, icon: Info };
  const Icon = look.icon;
  return (
    <Badge tone={look.tone}>
      <Icon aria-hidden className={look.tone === "info" ? "animate-spin" : undefined} />
      {look.label}
    </Badge>
  );
}

/** Cost text: settled charge, the held cap while a run is in flight, or an honest "Unavailable". */
function costText(r: HistoryRun): string {
  if (r.chargedUsd !== null) return `$${r.chargedUsd.toFixed(2)}`;
  if (["starting", "running", "importing"].includes(r.status))
    return `Up to $${r.estimateUsd.toFixed(2)} (held)`;
  return "Unavailable";
}

function runHref(r: HistoryRun): string {
  return `/sourcing/searches/run/?id=${r.id}`;
}

function HistoryMobileList({ runs }: { runs: HistoryRun[] }) {
  return (
    <ul aria-label="Campaign runs" className="divide-y divide-border">
      {runs.map((r) => (
        <li key={r.id} className="px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <Link
              href={runHref(r)}
              className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
            >
              {r.searchName}
            </Link>
            <StatusBadge status={r.status} />
          </div>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-13 text-text-muted">
            <span>{formatDateTime(r.createdAt)}</span>
            <span>{r.lineName}</span>
          </p>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-13">
            <dt className="text-text-muted">Found</dt>
            <dd className="tabular-nums text-text">{r.placesFound}</dd>
            <dt className="text-text-muted">Added</dt>
            <dd className="tabular-nums text-text">{r.added}</dd>
            <dt className="text-text-muted">Ever assigned</dt>
            <dd className="tabular-nums text-text">{r.everAssigned}</dd>
            <dt className="text-text-muted">Owned now</dt>
            <dd className="tabular-nums text-text">{r.currentlyOwned}</dd>
            <dt className="text-text-muted">Cost</dt>
            <dd className="tabular-nums text-text">{costText(r)}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** Cost per added prospect from the selected runs, with pending charges shown separately (§7.1). */
function SpendSummary({ rows, spend }: { rows: HistoryRun[]; spend?: HistorySpend }) {
  if (!spend) return null;
  const settled = rows
    .filter((r) => r.added > 0 && r.chargedUsd !== null)
    .map((r) => ({
      name: r.searchName.length > 28 ? `${r.searchName.slice(0, 27)}…` : r.searchName,
      value: Number(((r.chargedUsd ?? 0) / r.added).toFixed(2)),
    }));
  const height = Math.max(140, settled.length * 40 + 50);
  return (
    <section
      aria-labelledby="campaign-spend-chart"
      className="mb-5 rounded-card border border-border bg-surface p-5"
    >
      <h2 id="campaign-spend-chart" className="text-base font-semibold text-text">
        Run spending
      </h2>
      <p className="mt-1 text-sm text-text-muted">
        Totals across runs matching the current filters.
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          ["Settled spend", "$" + spend.settledUsd.toFixed(2)],
          ["Pending charges", "$" + spend.pendingUsd.toFixed(2)],
          ["Prospects added", spend.addedProspects.toLocaleString("en-IN")],
          [
            "Cost per added prospect",
            spend.costPerAddedUsd === null ? "Unavailable" : "$" + spend.costPerAddedUsd.toFixed(2),
          ],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0 border-t border-border pt-3">
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-4 border-t border-border">
        <summary className="py-3 font-medium text-primary">Compare runs on this page</summary>
        {settled.length ? (
          <>
            <ChartContainer
              config={{ value: { label: "USD per added prospect", color: "var(--lb-chart-1)" } }}
              className="w-full"
              style={{ height }}
            >
              <BarChart
                data={settled}
                layout="vertical"
                margin={{ left: 8, right: 24, top: 4, bottom: 4 }}
              >
                <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                <XAxis type="number" tickLine={false} axisLine={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={160}
                  tickLine={false}
                  axisLine={false}
                />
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
          </>
        ) : (
          <p className="text-13 text-text-muted">
            No settled cost per added prospect on this page of runs.
          </p>
        )}

        <Table framed={false} className="mt-2">
          <TableCaption>Cost and usable output for runs on this page</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Run</TableHead>
              <TableHead className="text-right">Added</TableHead>
              <TableHead className="text-right">Delivered rows</TableHead>
              <TableHead className="text-right">Settled cost</TableHead>
              <TableHead className="text-right">Pending</TableHead>
              <TableHead className="text-right">Cost per added</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.searchName}</TableCell>
                <TableCell className="text-right tabular-nums">{r.added}</TableCell>
                <TableCell className="text-right tabular-nums">{r.placesFound}</TableCell>
                <TableCell className="text-right tabular-nums">{costText(r)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {["starting", "running", "importing"].includes(r.status)
                    ? `$${r.estimateUsd.toFixed(2)}`
                    : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.added > 0 && r.chargedUsd !== null
                    ? `$${(r.chargedUsd / r.added).toFixed(2)}`
                    : "No data"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </section>
  );
}

export function CampaignHistoryView({ embedded = false }: { embedded?: boolean } = {}) {
  const url = useUrlState();
  const filtered = RUN_FILTERS.some((key) => url.get(key) !== "");
  const showHistory =
    url.get("tab") === "runs" || (!url.get("tab") && (filtered || Boolean(url.get("page"))));
  const tab = showHistory || !advancedSourcingEnabled ? "runs" : "plans";
  const runParams = new URLSearchParams(url.query);
  runParams.delete("tab");
  if (!advancedSourcingEnabled) runParams.set("mapsOnly", "true");
  const runs = useRunHistory(runParams.toString(), tab === "runs");
  const lines = useBusinessLines().data?.lines ?? [];
  const q = url.get("search");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  useListKeys();

  const page = runs.data?.page ?? Number(url.get("page") || "1");
  const total = runs.data?.total ?? 0;
  const pages = runs.data?.pages ?? 1;
  const rows = runs.data?.runs ?? [];

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ search: search.trim() || null, page: null });
  }

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Find leads"
          description="Plan recurring searches and review their results and spending."
          actions={
            <Button asChild variant="secondary">
              <Link href="/sourcing/searches/">
                <Search aria-hidden />
                Find leads
              </Link>
            </Button>
          }
        />
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(value) => url.replaceAll(value === "runs" ? "tab=runs" : "tab=plans")}
      >
        <TabsList aria-label="Campaigns views" className="mb-2 flex-wrap gap-x-6">
          {advancedSourcingEnabled ? (
            <TabsTrigger value="plans">
              <Megaphone aria-hidden className="size-4" />
              Campaign plans
            </TabsTrigger>
          ) : null}
          <TabsTrigger value="runs">
            <History aria-hidden className="size-4" />
            Run history
          </TabsTrigger>
        </TabsList>
        {advancedSourcingEnabled ? (
          <TabsContent value="plans">
            <CampaignPlans />
          </TabsContent>
        ) : null}
        <TabsContent value="runs">
          <div className="mb-4 rounded-card border border-border bg-surface p-4">
            <form role="search" onSubmit={onSearch} className="flex flex-wrap items-end gap-3">
              <div className="w-full sm:w-64">
                <label
                  htmlFor="history-search"
                  className="mb-1 block text-13 font-medium text-text"
                >
                  Search by name
                </label>
                <Input
                  id="history-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name…"
                  className="w-full"
                />
              </div>
              <div>
                <label
                  htmlFor="history-status"
                  className="mb-1 block text-13 font-medium text-text"
                >
                  Status
                </label>
                <Select
                  value={url.get("status") || "any"}
                  onValueChange={(v) => url.set({ status: v === "any" ? null : v, page: null })}
                >
                  <SelectTrigger id="history-status" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any status</SelectItem>
                    <SelectItem value="succeeded">Completed</SelectItem>
                    <SelectItem value="running">Running</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                    <SelectItem value="timed_out">Timed out</SelectItem>
                    <SelectItem value="aborted">Stopped</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label htmlFor="history-line" className="mb-1 block text-13 font-medium text-text">
                  Business line
                </label>
                <Select
                  value={url.get("line") || "any"}
                  onValueChange={(v) => url.set({ line: v === "any" ? null : v, page: null })}
                >
                  <SelectTrigger id="history-line" className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">All lines</SelectItem>
                    {lines.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <fieldset className="flex flex-wrap gap-2">
                <legend className="sr-only">Date range</legend>
                <Field id="history-from" label="From">
                  <Input
                    id="history-from"
                    type="date"
                    value={url.get("from") || ""}
                    onChange={(e) => url.set({ from: e.target.value || null, page: null })}
                    className="w-40"
                  />
                </Field>
                <Field id="history-to" label="To">
                  <Input
                    id="history-to"
                    type="date"
                    value={url.get("to") || ""}
                    onChange={(e) => url.set({ to: e.target.value || null, page: null })}
                    className="w-40"
                  />
                </Field>
              </fieldset>
              {filtered ? (
                <Button variant="ghost" size="sm" onClick={() => url.replaceAll("tab=runs")}>
                  Clear filters
                </Button>
              ) : null}
            </form>
          </div>

          {!runs.isPending && !runs.isError && rows.length > 0 ? (
            <SpendSummary rows={rows} spend={runs.data?.spend} />
          ) : null}
          {runs.isPending ? (
            <ListSkeleton label="Loading campaign history" rows={6} />
          ) : runs.isError ? (
            <ListError error={runs.error} onRetry={() => void runs.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={History}
              title={filtered ? "No runs match these filters" : "No runs yet"}
              description={
                filtered
                  ? "Try another date range or status, or clear the filters."
                  : "Completed, running, and failed searches appear here after a manual or scheduled run."
              }
              action={
                filtered ? (
                  <Button variant="secondary" onClick={() => url.replaceAll("tab=runs")}>
                    Clear filters
                  </Button>
                ) : (
                  <Button asChild variant="secondary">
                    <Link href="/sourcing/searches/">Go to Searches</Link>
                  </Button>
                )
              }
            />
          ) : (
            <div className="@container min-w-0 overflow-hidden rounded-card border border-border bg-surface">
              <div className="hidden @min-[58rem]:block">
                <Table framed={false} className="table-auto [&_th]:whitespace-normal">
                  <TableCaption>Campaign runs</TableCaption>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-1/4">Search</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-36">Started</TableHead>
                      <TableHead className="px-2 text-right">Found</TableHead>
                      <TableHead className="text-right">Added</TableHead>
                      <TableHead className="text-right">Ever assigned</TableHead>
                      <TableHead className="text-right">Owned now</TableHead>
                      <TableHead className="text-right">Cost</TableHead>
                      <TableHead>
                        <span className="sr-only">Results</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-normal py-3 font-medium [overflow-wrap:anywhere]">
                          <Link
                            href={runHref(r)}
                            className="text-text hover:text-primary hover:underline"
                          >
                            {r.area && r.searchName.endsWith(" · " + r.area)
                              ? r.searchName.slice(0, -(r.area.length + 3))
                              : r.searchName}
                          </Link>
                          <span className="block text-13 font-normal text-text-muted">
                            {[r.area, r.lineName].filter(Boolean).join(" · ")}
                          </span>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={r.status} />
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {formatDateTime(r.createdAt)}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums">
                          {r.placesFound}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums">{r.added}</TableCell>
                        <TableCell className="px-2 text-right tabular-nums">
                          {r.everAssigned}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums">
                          {r.currentlyOwned}
                        </TableCell>
                        <TableCell className="px-2 text-right whitespace-normal tabular-nums">
                          {costText(r)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Link
                            href={runHref(r)}
                            aria-label={`View results for ${r.searchName}`}
                            className="text-13 font-medium text-primary hover:underline"
                          >
                            View
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="@min-[58rem]:hidden">
                <HistoryMobileList runs={rows} />
              </div>
              <nav
                aria-label="Pages"
                className="flex items-center justify-between gap-2 border-t border-border px-4 py-2 text-13 text-text-muted sm:px-5"
              >
                <span className="tabular-nums">
                  {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
                </span>
                <div className={pages === 1 ? "invisible flex gap-2" : "flex gap-2"}>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => url.set({ page: String(page - 1) }, { keepPage: true })}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page >= pages}
                    onClick={() => url.set({ page: String(page + 1) }, { keepPage: true })}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
