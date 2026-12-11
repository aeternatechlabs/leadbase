"use client";

import {
  can,
  moveSkipReasonLabels,
  taskTypeLabels,
  worksProspects,
  phoneTypeLabels,
  phoneTypes,
  prospectClosedReasonLabels,
  prospectStatusLabels,
  prospectStatuses,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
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
  Tooltip,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, Phone, Search, Sparkles, Store } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ChangeLineDialog } from "@/components/change-line";
import { SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  ColumnPicker,
  ListToolbar,
  Pager,
  countSet,
  useHiddenColumns,
  useSelection,
} from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { dueLabel, formatDate, formatPhone } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import {
  sourcingApi,
  useBusinessLines,
  useProspects,
  useSearches,
  useSourcingAgents,
  type ProspectRow,
} from "@/lib/sourcing-api";
import { useUrlState } from "@/lib/url-state";

// The prospect list (MASTER-PLAN §11.5 step 4, §12). Places with no phone are skipped at import
// (owner decision, 11 Dec 2026), so there is no phone filter.

const PAGE_SIZE = 25;

const columns = [
  { id: "phone", label: "Phone" },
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

const builtIn = [
  { name: "My prospects", query: "view=mine" },
  { name: "My follow-ups", query: "view=follow_ups" },
  { name: "Unassigned pool", query: "view=pool" },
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

export function ProspectsView() {
  const url = useUrlState();
  const me = useMe().data;
  const qc = useQueryClient();
  const prospects = useProspects(url.query);
  const linesQ = useBusinessLines();
  const canManage = me ? can(me.permissions, "sourcing.manage") : false;
  // Only agents receive prospects; admins and managers assign them (owner decision, 2 Dec 2026).
  const canWork = me ? worksProspects(me.permissions, me.user.role.name) : false;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const searches = useSearches(canManage);
  const agents = useSourcingAgents(canManage);
  // The lines shown as tabs: an agent's own lines, every line for a manager.
  const myLines = canManage
    ? linesQ.data?.lines
    : linesQ.data?.lines.filter((l) => me?.user.businessLineIds?.includes(l.id));
  const cols = useHiddenColumns("leadbase.prospects.columns");
  const selection = useSelection(url.query);
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  const [pulling, setPulling] = useState(false);
  const [changing, setChanging] = useState(false);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  useListKeys();
  const page = Number(url.get("page") || "1");
  const rows = prospects.data?.prospects ?? [];
  const total = prospects.data?.total ?? 0;
  const filtered = url.query.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;
  const allIds = rows.map((p) => p.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  // A line chip filters only by line (owner decision, 11 Dec 2026), so a prospect never shows
  // under All lines and vanishes under its own line.
  function setLine(id: string | null) {
    url.set({ line: id });
  }
  const tabs = prospects.data?.tabs;
  const tab = url.get("tab");
  /** Why a prospect breaks its line's website rule, for the "Outside line rule" badge. */
  function outsideReason(lineId: string): string {
    const line = linesQ.data?.lines.find((l) => l.id === lineId);
    const name = line?.name ?? "This line";
    return line?.websiteRule === "with"
      ? `${name} hands out only businesses with their own website, and this one has none.`
      : `${name} hands out only businesses without their own website, and this one has one.`;
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  async function refresh() {
    await Promise.all(
      ["sourcing", "dialer", "team-performance"].map((k) =>
        qc.invalidateQueries({ queryKey: [k] }),
      ),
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

  async function assign(ownerId: string | null, label: string) {
    try {
      const res = await sourcingApi.assign(selection.ids, ownerId);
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
        `${API_URL}/api/sourcing/prospects/export${url.query ? `?${url.query}` : ""}`,
        "prospects.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  const sel = (
    key: string,
    label: string,
    options: { value: string; label: string }[],
    any = "any",
  ) => (
    <Select
      value={url.get(key) || any}
      onValueChange={(v) => url.set({ [key]: v === any ? null : v })}
    >
      <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <PageHeader
        title="Prospects"
        description="Places found on Google Maps, for your team to call. Human outreach only: no WhatsApp, email or AI calls."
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
              <Button variant="secondary" disabled={pulling} onClick={() => void getMore()}>
                <Sparkles aria-hidden />
                Get more
              </Button>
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
      {/* One table for every line, with a tab per line (owner decision, 4 Dec 2026): someone
          working two lines sees all their prospects together or one line at a time. */}
      {(myLines?.length ?? 0) > 1 ? (
        <div role="group" aria-label="Business line" className="mb-3 flex flex-wrap gap-2">
          {[{ id: "", name: "All lines" }, ...(myLines ?? [])].map((l) => {
            const n = l.id ? (prospects.data?.lines?.[l.id] ?? 0) : prospects.data?.linesTotal;
            return (
              <Button
                key={l.id || "all"}
                size="sm"
                variant={url.get("line") === l.id ? "primary" : "secondary"}
                aria-pressed={url.get("line") === l.id}
                onClick={() => setLine(l.id || null)}
              >
                {l.name}
                {n === undefined ? null : (
                  <span className="tabular-nums opacity-80">{n.toLocaleString("en-IN")}</span>
                )}
              </Button>
            );
          })}
        </div>
      ) : null}
      {/* Work tabs with counts (owner decision, 5 Dec 2026). */}
      <div role="group" aria-label="Work" className="mb-3 flex flex-wrap gap-2">
        {(
          [
            ["", "All", tabs?.all],
            ["to_call", "To call", tabs?.to_call],
            ["retry", "Retry", tabs?.retry],
            ["follow_ups", "Follow-ups", tabs?.follow_ups],
            ["closed", "Closed / converted", tabs?.closed],
          ] as const
        ).map(([id, label, n]) => (
          <Button
            key={id || "all"}
            size="sm"
            variant={tab === id ? "primary" : "secondary"}
            aria-pressed={tab === id}
            onClick={() => url.set({ tab: id || null, status: null, sort: null })}
          >
            {label}
            {n === null || n === undefined ? null : (
              <span className="tabular-nums opacity-80">{String(n)}</span>
            )}
          </Button>
        ))}
      </div>
      <ListToolbar
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="prospects-search" className="sr-only">
              Search prospects
            </label>
            <div className="relative">
              <Search aria-hidden className="absolute left-2.5 top-2.5 size-4 text-text-muted" />
              <Input
                id="prospects-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, phone, website…"
                className="h-8 w-full pl-8 sm:w-56"
              />
            </div>
          </form>
        }
        filters={
          <>
            {sel("status", "Status", [
              { value: "any", label: "Any status" },
              ...prospectStatuses.map((s) => ({ value: s, label: prospectStatusLabels[s] })),
            ])}
            <Select
              value={url.get("line") || "any"}
              onValueChange={(v) => setLine(v === "any" ? null : v)}
            >
              <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label="Business line">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any line</SelectItem>
                {linesQ.data?.lines.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canManage
              ? sel("owner", "Owner", [
                  { value: "any", label: "Any owner" },
                  { value: "none", label: "Unassigned" },
                  ...(agents.data?.agents.map((a) => ({ value: a.id, label: a.name })) ?? []),
                ])
              : null}
          </>
        }
        more={
          <>
            {sel("phoneType", "Phone type", [
              { value: "any", label: "Any phone type" },
              ...phoneTypes.map((t) => ({ value: t, label: phoneTypeLabels[t] })),
            ])}
            {sel("website", "Website", [
              { value: "any", label: "Any website" },
              { value: "yes", label: "Has its own website" },
              { value: "no", label: "No own website" },
            ])}
            {sel("minRating", "Minimum rating", [
              { value: "any", label: "Any rating" },
              ...["3", "3.5", "4", "4.5"].map((r) => ({ value: r, label: `${r}+ stars` })),
            ])}
            {sel("minReviews", "Minimum reviews", [
              { value: "any", label: "Any reviews" },
              ...["10", "50", "100", "500"].map((r) => ({ value: r, label: `${r}+ reviews` })),
            ])}
            {canManage
              ? sel("search", "Search", [
                  { value: "any", label: "Any search" },
                  ...(searches.data?.searches.map((s) => ({ value: s.id, label: s.name })) ?? []),
                ])
              : null}
            <label className="flex flex-col gap-1 text-13 text-text-muted">
              Category
              <Input
                defaultValue={url.get("category")}
                onBlur={(e) => url.set({ category: e.target.value.trim() || null })}
                className="h-8 w-36"
              />
            </label>
            <label className="flex flex-col gap-1 text-13 text-text-muted">
              Area or pincode
              <Input
                defaultValue={url.get("area")}
                onBlur={(e) => url.set({ area: e.target.value.trim() || null })}
                className="h-8 w-36"
              />
            </label>
            <label className="flex flex-col gap-1 text-13 text-text-muted">
              Imported from
              <Input
                type="date"
                value={url.get("from")}
                onChange={(e) => url.set({ from: e.target.value || null })}
                className="h-8 w-40"
              />
            </label>
            <label className="flex flex-col gap-1 text-13 text-text-muted">
              Imported to
              <Input
                type="date"
                value={url.get("to")}
                onChange={(e) => url.set({ to: e.target.value || null })}
                className="h-8 w-40"
              />
            </label>
          </>
        }
        moreCount={countSet(url, [
          "phoneType",
          "website",
          "minRating",
          "minReviews",
          "search",
          "category",
          "area",
          "from",
          "to",
        ])}
        filterCount={countSet(url, [
          "status",
          "line",
          "owner",
          "website",
          "minRating",
          "category",
          "area",
        ])}
        clear={
          filtered ? (
            <Button variant="ghost" size="sm" onClick={() => url.replaceAll("")}>
              Clear filters
            </Button>
          ) : null
        }
        end={
          <>
            {sel(
              "sort",
              "Sort",
              [
                { value: "-createdAt", label: "Newest first" },
                { value: "createdAt", label: "Oldest first" },
                { value: "name", label: "Name A–Z" },
                { value: "-rating", label: "Highest rated" },
                { value: "-reviewCount", label: "Most reviews" },
                { value: "-lastActivityAt", label: "Recent activity" },
                { value: "nextStep", label: "Next step due" },
              ],
              "-createdAt",
            )}
            <SavedViews
              module="prospects"
              query={url.query}
              onApply={url.replaceAll}
              builtIn={builtIn}
            />
            <ColumnPicker columns={columns} isVisible={cols.isVisible} onToggle={cols.toggle} />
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
                ? "Run a saved search to fill the pool. New prospects are shared out to agents by business line."
                : "Prospects assigned to you appear here. When you have worked them, use Get more."
          }
        />
      ) : (
        <>
          {canManage && selection.ids.length ? (
            <div
              role="region"
              aria-label="Bulk actions"
              className="mb-3 flex flex-wrap items-center gap-2 rounded-input border border-primary bg-primary-tint px-3 py-2"
            >
              <span className="text-13 font-medium text-primary">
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
                      onSelect={() => void assign(a.id, `Assigned to ${a.name}:`)}
                    >
                      {a.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
                Change line
              </Button>
              <Button variant="ghost" size="sm" onClick={selection.clear} className="ml-auto">
                Clear selection
              </Button>
            </div>
          ) : null}
          <Table>
            <TableCaption>Prospects</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {canManage ? (
                  <TableHead pin="select">
                    <Checkbox
                      aria-label="Select all prospects on this page"
                      checked={allSelected ? true : selection.ids.length ? "indeterminate" : false}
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
              {rows.map((p) => (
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
                    <TableCell className="text-13">
                      <span className="font-mono">{formatPhone(p.e164)}</span>
                      {p.phoneType && p.phoneType !== "mobile" ? (
                        <Badge className="ml-2">
                          {phoneTypeLabels[p.phoneType as PhoneType] ?? p.phoneType}
                        </Badge>
                      ) : null}
                    </TableCell>
                  ) : null}
                  {cols.isVisible("category") ? <TableCell>{p.category ?? "—"}</TableCell> : null}
                  {cols.isVisible("area") ? (
                    <TableCell>
                      {p.area ?? "—"}
                      {p.pincode ? <span className="ml-1 text-text-muted">{p.pincode}</span> : null}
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
                          className="text-primary hover:underline"
                        >
                          {p.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                        </a>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  ) : null}
                  {cols.isVisible("line") ? <TableCell>{p.businessLine.name}</TableCell> : null}
                  {cols.isVisible("owner") ? (
                    <TableCell>
                      {p.owner?.name ?? <span className="text-text-muted">Pool</span>}
                    </TableCell>
                  ) : null}
                  {cols.isVisible("status") ? (
                    <TableCell>
                      <StatusBadge p={p} />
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
                    <TableCell className="text-13">
                      {p.nextStep ? (
                        <span className="flex flex-col">
                          <span>
                            {taskTypeLabels[p.nextStep.type as TaskType] ?? p.nextStep.type}
                          </span>
                          <span className="text-text-muted">{dueLabel(p.nextStep.dueAt).text}</span>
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
              ))}
            </TableBody>
          </Table>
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
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={(n) => url.set({ page: String(n) }, { keepPage: true })}
          />
        </>
      )}
    </>
  );
}
