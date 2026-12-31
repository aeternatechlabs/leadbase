"use client";
import { states } from "@leadbase/shared";

import {
  can,
  moveSkipReasonLabels,
  taskTypeLabels,
  worksProspects,
  phoneTypeLabels,
  prospectClosedReasonLabels,
  prospectStatusLabels,
  teamCallOutcomeLabels,
  type MoveSkipReason,
  type PhoneType,
  type ProspectClosedReason,
  type ProspectStatus,
  type TaskType,
  type TeamCallOutcome,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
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
  Tooltip,
  cn,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, Phone, Sparkles, Store } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ChangeLineDialog } from "@/components/change-line";
import { MyTargeting } from "@/components/my-targeting";
import { WorkDateField } from "@/components/work-date-field";
import { SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ColumnPicker, Pager, useHiddenColumns, useSelection } from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { dueLabel, formatDate, formatDateTime, formatPhone } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import {
  sourcingApi,
  useBusinessLines,
  useProspects,
  useSearches,
  useSourcingAgents,
  type ProspectRow,
} from "@/lib/sourcing-api";
import { useUnifiedClock, useUnifiedDayPlan } from "@/lib/unified-api";
import { useUrlState } from "@/lib/url-state";
import { ProspectFilterBar, withoutPanel } from "./prospect-filters";

// The prospect list (MASTER-PLAN §11.5 step 4, §12). Places with no phone are skipped at import
// (owner decision, 11 Dec 2026), so there is no phone filter.

const PAGE_SIZE = 25;

const columns = [
  { id: "phone", label: "Phone" },
  { id: "contactName", label: "Person name" },
  { id: "jobTitle", label: "Role" },
  { id: "companySize", label: "Company size" },
  { id: "category", label: "Category" },
  { id: "area", label: "Area" },
  { id: "rating", label: "Rating" },
  { id: "website", label: "Website" },
  { id: "line", label: "Business line" },
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
  { id: "nextStep", label: "Next step" },
  { id: "imported", label: "Imported" },
] as const;

// Columns hidden until the user turns them on: company, status, next step, owner, phone and
// location are the default workflow set. A saved column choice still wins.
const DEFAULT_HIDDEN = [
  "contactName",
  "jobTitle",
  "companySize",
  "category",
  "rating",
  "website",
  "line",
  "imported",
] as const;

// "My follow-ups" is gone: it duplicated the Follow-ups tab (11 Dec 2026).
const builtIn = [
  { name: "All prospects", query: "" },
  { name: "My prospects", query: "view=mine" },
  { name: "Prospect pool", query: "view=pool" },
];

const sorts = [
  { value: "-createdAt", label: "Newest first" },
  { value: "createdAt", label: "Oldest first" },
  { value: "name", label: "Name A–Z" },
  { value: "-rating", label: "Highest rated" },
  { value: "-reviewCount", label: "Most reviews" },
  { value: "-lastActivityAt", label: "Recent activity" },
  { value: "nextStep", label: "Next step due" },
];

export function StatusBadge({
  p,
}: {
  p: Pick<ProspectRow, "status" | "closedReason" | "lastOutcome" | "lostReason">;
}) {
  const label =
    p.status === "closed" && p.closedReason
      ? `Closed: ${prospectClosedReasonLabels[p.closedReason as ProspectClosedReason] ?? p.closedReason}${p.closedReason === "not_interested" && p.lostReason ? ` (${p.lostReason})` : ""}`
      : (prospectStatusLabels[p.status as ProspectStatus] ?? p.status);
  const tone =
    p.status === "converted"
      ? "success"
      : p.status === "closed"
        ? "danger"
        : p.status === "follow_up"
          ? "primary"
          : p.status === "retry"
            ? "warning"
            : "neutral";
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge tone={tone}>{label}</Badge>
      {p.lastOutcome && p.status !== "closed" ? (
        <span className="text-xs text-text-muted">
          {teamCallOutcomeLabels[p.lastOutcome as TeamCallOutcome] ?? p.lastOutcome}
        </span>
      ) : null}
    </span>
  );
}

/** Phone layout: company, status, next step, owner, phone and location, then the other fields. */
function ProspectsMobileList({
  rows,
  canManage,
  selection,
  visible,
}: {
  rows: ProspectRow[];
  canManage: boolean;
  selection: { has: (id: string) => boolean; toggle: (id: string, on: boolean) => void };
  visible: (id: string) => boolean;
}) {
  return (
    <ul aria-label="Prospects" className="divide-y divide-border">
      {rows.map((p) => {
        if (p.historicalOnly)
          return (
            <li key={p.id} className="px-4 py-3 text-text-muted">
              Historical prospect
            </li>
          );
        const selected = selection.has(p.id);
        const place = [p.businessCity ?? p.area, states[p.stateCode as keyof typeof states]]
          .filter(Boolean)
          .join(", ");
        return (
          <li
            key={p.id}
            data-state={selected ? "selected" : undefined}
            className={cn("px-4 py-3", selected && "bg-primary-tint")}
          >
            <div className="flex items-start gap-3">
              {canManage ? (
                <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                  <Checkbox
                    aria-label={`Select ${p.name}`}
                    checked={selected}
                    onCheckedChange={(v) => selection.toggle(p.id, v === true)}
                  />
                </label>
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <Link
                    href={`/sourcing/prospects/detail/?id=${p.id}`}
                    data-row-link
                    className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                  >
                    {p.name}
                  </Link>
                  <StatusBadge p={p} />
                  {p.outsideRule ? <Badge tone="neutral">Outside line rule</Badge> : null}
                  {p.notTheirLine ? <Badge tone="warning">No longer your line</Badge> : null}
                  {p.workDay &&
                  p.workDay >
                    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) ? (
                    <span className="text-13 text-text-muted">
                      Scheduled {formatDate(p.workDay + "T12:00:00+05:30")}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 flex flex-col gap-0.5 text-13 text-text-muted">
                  {visible("phone") ? (
                    <span className="font-mono text-text">{formatPhone(p.e164)}</span>
                  ) : null}
                  {visible("area") && place ? <span>{place}</span> : null}
                  <span>
                    {visible("owner") ? (p.owner?.name ?? "Pool") : null}
                    {p.nextStep ? (
                      <>
                        {visible("owner") ? " · " : null}
                        {taskTypeLabels[p.nextStep.type as TaskType] ?? p.nextStep.type}:{" "}
                        {dueLabel(p.nextStep.dueAt).text}
                      </>
                    ) : null}
                  </span>
                </p>
              </div>
            </div>
            <details className={cn("mt-1", canManage && "pl-11")}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 font-medium text-primary">
                Details
              </summary>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 pb-1 text-13">
                {p.contactName?.trim() ? (
                  <>
                    <dt className="text-text-muted">Person</dt>
                    <dd className="text-text">
                      {p.contactName} ({p.verified ? "Confirmed" : "Reported"})
                    </dd>
                  </>
                ) : null}
                {p.jobTitle?.trim() ? (
                  <>
                    <dt className="text-text-muted">Role</dt>
                    <dd className="text-text">{p.jobTitle}</dd>
                  </>
                ) : null}
                {visible("line") && p.businessLine ? (
                  <>
                    <dt className="text-text-muted">Line</dt>
                    <dd className="text-text">{p.businessLine.name}</dd>
                  </>
                ) : null}
                {visible("category") && (p.category || p.industry) ? (
                  <>
                    <dt className="text-text-muted">Category</dt>
                    <dd className="break-words">{p.category ?? p.industry}</dd>
                  </>
                ) : null}
                {visible("website") && p.website ? (
                  <>
                    <dt className="text-text-muted">Website</dt>
                    <dd className="break-all">
                      <a
                        className="text-primary underline"
                        href={p.website}
                        rel="noreferrer noopener"
                        target="_blank"
                      >
                        {p.website}
                      </a>
                    </dd>
                  </>
                ) : null}
                {visible("rating") && p.rating !== null ? (
                  <>
                    <dt className="text-text-muted">Rating</dt>
                    <dd className="text-text">
                      {p.rating.toFixed(1)} ({String(p.reviewCount ?? 0)})
                    </dd>
                  </>
                ) : null}
                <dt className="text-text-muted">Imported</dt>
                <dd className="text-text">{formatDate(p.createdAt)}</dd>
              </dl>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function ProspectsView() {
  const url = useUrlState();
  const me = useMe().data;
  const qc = useQueryClient();
  // The popover's open state lives in the URL but is not a filter. Status applies only on the
  // All and Done tabs, where it is shown; a tab click keeps it for when the user comes back.
  const tabNow = url.get("tab");
  const canManage = me ? can(me.permissions, "sourcing.manage") : false;
  const canWork = me ? worksProspects(me.permissions, me.user.role.name) : false;
  const playerCoach = canManage && canWork;
  const startsInPersonalQueue = playerCoach && url.isBare;
  // Opening Prospects from navigation starts with personal work even if this tab last showed team inventory.
  useEffect(() => {
    if (playerCoach && url.isBare && url.get("view") !== "mine")
      url.set({ view: "mine", tab: "my_work", status: null });
  }, [playerCoach, url]);
  const reportLink = Boolean(
    url.get("act") ||
    url.get("pending") ||
    url.get("next") ||
    url.get("attention") ||
    url.get("handoff"),
  );
  const activeTab = startsInPersonalQueue ? "my_work" : tabNow;
  const baseQuery = withoutPanel(
    url.query,
    activeTab === "" || activeTab === "closed" ? [] : ["status"],
  );
  const params = new URLSearchParams(baseQuery);
  if (startsInPersonalQueue) {
    params.set("view", "mine");
    params.set("tab", "my_work");
    params.delete("status");
  }
  // A Team Lead works their own queue by default. Team inventory is an explicit scope switch.
  if (!reportLink && playerCoach && !startsInPersonalQueue && !params.has("view"))
    params.set("view", "mine");
  if (!reportLink && playerCoach && params.get("view") === "mine" && !activeTab)
    params.set("tab", "my_work");
  // Agents always start with their own open work. Managers see the team inventory by default.
  if (!reportLink && !canManage && !activeTab) params.set("tab", "my_work");
  const query = params.toString();
  // Wait for the viewer role before asking for rows; a remembered team URL must never flash the
  // whole team inventory while a Team Lead's personal default is being established.
  const prospects = useProspects(query, Boolean(me));
  const linesQ = useBusinessLines();
  // Only agents receive prospects; admins and managers assign them (owner decision, 2 Dec 2026).
  const clock = useUnifiedClock(canWork);
  const shiftClosed = clock.data ? !clock.data.open : false;
  const work = useUnifiedDayPlan(clock.data?.day, canWork);
  const atCapacity = work.data?.plan.fresh === 0;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const searches = useSearches(canManage);
  const agents = useSourcingAgents(canManage);
  // The lines shown as tabs: an agent's own lines, every line for a manager.
  const myLines = canManage
    ? linesQ.data?.lines
    : linesQ.data?.lines.filter((l) => me?.user.businessLineIds?.includes(l.id));
  const cols = useHiddenColumns("leadbase.prospects.columns", DEFAULT_HIDDEN);
  const wideList = useMediaQuery("(min-width: 640px)");
  const selection = useSelection(query);
  const [pulling, setPulling] = useState(false);
  const [changing, setChanging] = useState(false);
  const [assignment, setAssignment] = useState<{ id: string; name: string } | null>(null);
  const [workDay, setWorkDay] = useState("");
  useListKeys();
  const page = Number(url.get("page") || "1");
  const rows = prospects.data?.prospects ?? [];
  const total = prospects.data?.total ?? 0;
  const emptyStateFilters = new URLSearchParams(query);
  emptyStateFilters.delete("sort");
  emptyStateFilters.delete("page");
  emptyStateFilters.delete("view");
  if (emptyStateFilters.get("tab") === "my_work") emptyStateFilters.delete("tab");
  const filtered = emptyStateFilters.size > 0;
  const allIds = rows.filter((p) => !p.historicalOnly).map((p) => p.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  /** Why a prospect breaks its line's website rule, for the "Outside line rule" badge. */
  function outsideReason(lineId: string): string {
    const line = linesQ.data?.lines.find((l) => l.id === lineId);
    const name = line?.name ?? "This line";
    return line?.websiteRule === "with"
      ? `${name} hands out only businesses with their own website, and this one has none.`
      : `${name} hands out only businesses without their own website, and this one has one.`;
  }

  async function refresh() {
    await Promise.all(
      [
        "sourcing",
        "dialer",
        "home",
        "team-performance",
        "unified-day-plan",
        "unified-daily",
        "unified-overview",
        "outreach-report",
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
  }

  async function getMore() {
    setPulling(true);
    try {
      const res = await sourcingApi.getMore();
      await refresh();
      toast.success(
        res.assigned
          ? `${String(res.assigned)} more prospects assigned to you.`
          : "The pool is empty for your business lines right now.",
      );
    } catch (err) {
      toastError(err);
    } finally {
      setPulling(false);
    }
  }

  async function assign(ownerId: string | null, label: string, day?: string) {
    try {
      const res = await sourcingApi.assign(selection.ids, ownerId, day);
      await refresh();
      const why = Object.entries(res.skippedBy ?? {})
        .map(([k, n]) => `${moveSkipReasonLabels[k as MoveSkipReason]} ${String(n)}`)
        .join(", ");
      toast.success(
        res.skipped
          ? `${label} ${String(res.updated)}. Skipped ${String(res.skipped)}${why ? `: ${why}` : ""}.`
          : `${label} ${String(res.updated)}.`,
      );
      selection.clear();
    } catch (err) {
      toastError(err);
    }
  }

  async function onExport() {
    try {
      await downloadFromApi(
        `${API_URL}/api/sourcing/prospects/export${query ? `?${query}` : ""}`,
        "prospects.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title={
          url.get("handoff") === "pending"
            ? "Qualified prospects awaiting CRM handoff"
            : "Prospects"
        }
        description={
          prospects.data ? `${total} ${total === 1 ? "prospect" : "prospects"}` : undefined
        }
        actions={
          <>
            {canWork ? (
              // The calling queue: due callbacks first, then untouched, retries and follow-ups.
              <Button asChild>
                <Link href="/dialer/?queue=prospects">
                  <Phone aria-hidden />
                  Start calling
                </Link>
              </Button>
            ) : null}
            {canWork ? (
              <Button
                variant="secondary"
                disabled={pulling || shiftClosed || atCapacity}
                title={shiftClosed ? "Outside working hours" : undefined}
                onClick={() => void getMore()}
              >
                <Sparkles aria-hidden />
                Get more
              </Button>
            ) : null}
            {canWork && !shiftClosed && atCapacity ? (
              <p className="w-full text-13 text-text-muted sm:w-auto" role="status">
                Today’s new-prospect allowance is full, or the optional untouched queue limit is
                reached.
              </p>
            ) : null}
            {shiftClosed ? (
              <p className="w-full text-13 text-text-muted sm:w-auto" role="status">
                {clock.data?.nextOpen
                  ? `Get more opens ${formatDateTime(clock.data.nextOpen)}.`
                  : "Get more opens during working hours."}
              </p>
            ) : null}
            {canExport ? (
              <Button variant="secondary" onClick={() => void onExport()}>
                <Download aria-hidden />
                Export CSV
              </Button>
            ) : null}
          </>
        }
      />
      {canWork ? <MyTargeting /> : null}
      {/* One table for every line (owner decision, 4 Dec 2026); the line control filters by
          line only (11 Dec 2026). */}
      <ProspectFilterBar
        url={url}
        tabs={prospects.data?.tabs ?? {}}
        lines={(myLines ?? []).map((l) => ({
          id: l.id,
          name: l.name,
          count: prospects.data ? (prospects.data.lines?.[l.id] ?? 0) : undefined,
        }))}
        linesTotal={prospects.data?.linesTotal}
        canManage={canManage}
        playerCoach={playerCoach}
        startsInPersonalQueue={startsInPersonalQueue}
        personalView={
          startsInPersonalQueue || (url.get("view") !== "team" && url.get("view") !== "pool")
        }
        agents={agents.data?.agents ?? []}
        searches={searches.data?.searches ?? []}
        end={
          <>
            <Select
              value={url.get("sort") || "-createdAt"}
              onValueChange={(v) => url.set({ sort: v === "-createdAt" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto whitespace-nowrap" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sorts.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <SavedViews
              module="prospects"
              query={query}
              onApply={url.replaceAll}
              builtIn={builtIn}
            />
            <ColumnPicker
              columns={
                wideList
                  ? columns
                  : columns.filter((c) =>
                      ["phone", "area", "owner", "line", "rating", "category", "website"].includes(
                        c.id,
                      ),
                    )
              }
              isVisible={cols.isVisible}
              onToggle={cols.toggle}
            />
          </>
        }
      />

      {prospects.isPending ? (
        <ListSkeleton label="Loading prospects" rows={6} />
      ) : prospects.isError ? (
        <ListError error={prospects.error} onRetry={() => void prospects.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Store}
          title={filtered ? "No prospects match these filters" : "No prospects yet"}
          description={
            filtered
              ? "Try removing a filter."
              : canManage
                ? "Search for leads or upload a file, then assign prospects to your team."
                : "Prospects assigned to you appear here. When you have worked them, use Get more."
          }
        />
      ) : (
        <>
          {canManage && selection.ids.length ? (
            <div
              role="region"
              aria-label="Bulk actions"
              className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface px-3 py-2 shadow-xs"
            >
              <span className="border-r border-border pr-3 text-13 font-semibold text-text">
                {selection.ids.length} selected
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="sm">
                    Assign
                    <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="max-h-72 overflow-y-auto">
                  <DropdownMenuItem onSelect={() => void assign(null, "Returned to the pool:")}>
                    Return to the pool
                  </DropdownMenuItem>
                  {agents.data?.agents.map((a) => (
                    <DropdownMenuItem
                      key={a.id}
                      onSelect={() => {
                        setWorkDay("");
                        setAssignment({ id: a.id, name: a.name });
                      }}
                    >
                      {a.id === me?.user.id ? "Assign to me" : a.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {!me?.user.isGuest ? (
                <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
                  Change line
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={selection.clear} className="ml-auto">
                Clear selection
              </Button>
            </div>
          ) : null}
          {/* Only dim rows during a refresh of this exact query. A different filter gets a loader. */}
          <div
            aria-busy={prospects.isFetching}
            className={cn(
              "overflow-hidden rounded-card border border-border bg-surface shadow-xs transition-opacity duration-150",
              prospects.isFetching && "pointer-events-none opacity-60",
            )}
          >
            {wideList ? (
              <Table framed={false}>
                <TableCaption>Prospects</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {canManage ? (
                      <TableHead pin="select">
                        <Checkbox
                          aria-label="Select all prospects on this page"
                          checked={
                            allSelected ? true : selection.ids.length ? "indeterminate" : false
                          }
                          onCheckedChange={(v) => selection.setAll(allIds, v === true)}
                        />
                      </TableHead>
                    ) : null}
                    <TableHead pin={canManage ? "afterSelect" : "lead"}>Name</TableHead>
                    {columns
                      .filter((c) => cols.isVisible(c.id))
                      .map((c) => (
                        <TableHead key={c.id}>{c.label}</TableHead>
                      ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((p) =>
                    p.historicalOnly ? (
                      <TableRow key={p.id}>
                        <TableCell
                          colSpan={
                            1 +
                            Number(canManage) +
                            columns.filter((column) => cols.isVisible(column.id)).length
                          }
                        >
                          Historical prospect
                        </TableCell>
                      </TableRow>
                    ) : (
                      <TableRow key={p.id}>
                        {canManage ? (
                          <TableCell pin="select">
                            <Checkbox
                              aria-label={`Select ${p.name}`}
                              checked={selection.has(p.id)}
                              onCheckedChange={(v) => selection.toggle(p.id, v === true)}
                            />
                          </TableCell>
                        ) : null}
                        <TableCell pin={canManage ? "afterSelect" : "lead"}>
                          <Link
                            href={`/sourcing/prospects/detail/?id=${p.id}`}
                            data-row-link
                            title={p.name}
                            className="inline-block max-w-48 truncate align-middle font-medium text-text hover:text-primary hover:underline sm:max-w-64"
                          >
                            {p.name}
                          </Link>
                        </TableCell>
                        {cols.isVisible("phone") ? (
                          <TableCell className="max-w-44 whitespace-normal text-13">
                            <span className="font-mono"> {formatPhone(p.e164)}</span>
                            {p.additionalPhones?.length ? (
                              <details className="text-13">
                                <summary className="cursor-pointer">
                                  +{p.additionalPhones.length} more
                                </summary>
                                {p.additionalPhones.map((n) => (
                                  <div key={n} className="font-mono">
                                    {formatPhone(n)}
                                  </div>
                                ))}
                              </details>
                            ) : null}
                            {p.phoneType && p.phoneType !== "mobile" ? (
                              <Badge className="ml-2">
                                {phoneTypeLabels[p.phoneType as PhoneType] ?? p.phoneType}
                              </Badge>
                            ) : null}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("contactName") ? (
                          <TableCell>
                            {p.contactName?.trim() || "—"}
                            {p.contactName?.trim() && (
                              <span className="block text-13 text-text-muted">
                                {p.verified ? "Confirmed" : "Reported"}
                              </span>
                            )}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("jobTitle") ? (
                          <TableCell>{p.jobTitle?.trim() || "—"}</TableCell>
                        ) : null}
                        {cols.isVisible("companySize") ? (
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {p.sizeLow == null
                              ? "—"
                              : p.sizeHigh == null
                                ? `${p.sizeLow}+`
                                : p.sizeLow === p.sizeHigh
                                  ? p.sizeLow
                                  : `${p.sizeLow}–${p.sizeHigh}`}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("category") ? (
                          <TableCell className="max-w-64 whitespace-normal">
                            <span>{p.category ?? p.industry ?? "—"}</span>
                            {p.suitabilityTags?.length ? (
                              <span className="mt-1 flex flex-wrap gap-1">
                                {p.suitabilityTags.map((tag) => (
                                  <Badge key={tag} tone="neutral">
                                    {tag}
                                  </Badge>
                                ))}
                              </span>
                            ) : null}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("area") ? (
                          <TableCell className="max-w-56 whitespace-normal">
                            {[p.businessCity ?? p.area, states[p.stateCode as keyof typeof states]]
                              .filter(Boolean)
                              .join(", ") || "—"}
                            {p.pincode ? (
                              <span className="ml-1 text-text-muted">{p.pincode}</span>
                            ) : null}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("rating") ? (
                          <TableCell className="tabular-nums">
                            {p.rating === null
                              ? "—"
                              : `${p.rating.toFixed(1)} (${String(p.reviewCount ?? 0)})`}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("website") ? (
                          <TableCell className="max-w-44 truncate">
                            {p.website ? (
                              <a
                                href={p.website}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="block truncate text-primary hover:underline"
                              >
                                {p.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                              </a>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("line") ? (
                          <TableCell>{p.businessLine.name}</TableCell>
                        ) : null}
                        {cols.isVisible("owner") ? (
                          <TableCell>
                            {p.owner?.name ?? <span className="text-text-muted">Pool</span>}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("status") ? (
                          <TableCell className="max-w-44 whitespace-normal">
                            <StatusBadge p={p} />
                            {p.workDay &&
                            p.workDay >
                              new Date().toLocaleDateString("en-CA", {
                                timeZone: "Asia/Kolkata",
                              }) ? (
                              <div className="text-13 text-text-muted">
                                Scheduled {formatDate(p.workDay + "T12:00:00+05:30")}
                              </div>
                            ) : null}
                            {p.outsideRule ? (
                              <Tooltip
                                content={`Not handed out automatically: ${outsideReason(p.businessLine.id)}`}
                              >
                                <span tabIndex={0} className="mt-1 inline-flex">
                                  <Badge tone="neutral">Outside line rule</Badge>
                                </span>
                              </Tooltip>
                            ) : null}
                            {p.notTheirLine ? (
                              <Badge tone="warning" className="mt-1">
                                Not your line any more
                              </Badge>
                            ) : null}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("nextStep") ? (
                          <TableCell className="max-w-40 whitespace-normal text-13">
                            {p.nextStep ? (
                              <span className="flex flex-col">
                                <span>
                                  {taskTypeLabels[p.nextStep.type as TaskType] ?? p.nextStep.type}
                                </span>
                                <span className="text-text-muted">
                                  {dueLabel(p.nextStep.dueAt).text}
                                </span>
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("imported") ? (
                          <TableCell>{formatDate(p.createdAt)}</TableCell>
                        ) : null}
                      </TableRow>
                    ),
                  )}
                </TableBody>
              </Table>
            ) : (
              <ProspectsMobileList
                rows={rows}
                canManage={canManage}
                selection={selection}
                visible={cols.isVisible}
              />
            )}
            <div className="border-t border-border px-5 py-2">
              <Pager
                className="mt-0"
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                onPage={(n) => url.set({ page: String(n) }, { keepPage: true })}
              />
            </div>
          </div>
          {assignment ? (
            <Dialog open onOpenChange={(open) => !open && setAssignment(null)}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Assign to {assignment.name}</DialogTitle>
                  <DialogDescription>
                    Assign up to {selection.ids.length} prospects. Any above the available capacity
                    stay with their current owner or in Unassigned.
                  </DialogDescription>
                </DialogHeader>
                <WorkDateField value={workDay} onChange={setWorkDay} ownerId={assignment.id} />
                <DialogFooter>
                  <Button variant="secondary" onClick={() => setAssignment(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={workDay === "custom"}
                    onClick={() => {
                      const { id, name } = assignment;
                      setAssignment(null);
                      void assign(id, `Assigned to ${name}:`, workDay || undefined);
                    }}
                  >
                    Assign
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : null}
          {canManage ? (
            <ChangeLineDialog
              open={changing}
              onOpenChange={setChanging}
              ids={selection.ids}
              lines={linesQ.data?.lines ?? []}
              onDone={async () => {
                await refresh();
                selection.clear();
              }}
            />
          ) : null}
        </>
      )}
    </>
  );
}
