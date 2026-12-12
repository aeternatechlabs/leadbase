"use client";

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
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import {
  ChangeLineDialog,
  OverLimitNote,
  overLimit,
  type OverLimit,
} from "@/components/change-line";
import { SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ColumnPicker, Pager, useHiddenColumns, useSelection } from "@/components/list-tools";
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
import { ProspectFilterBar, quiet, withoutPanel } from "./prospect-filters";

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

export function ProspectsView() {
  const url = useUrlState();
  const me = useMe().data;
  const qc = useQueryClient();
  // The popover's open state lives in the URL but is not a filter. Status applies only on the
  // All and Done tabs, where it is shown; a tab click keeps it for when the user comes back.
  const tabNow = url.get("tab");
  const query = withoutPanel(url.query, tabNow === "" || tabNow === "closed" ? [] : ["status"]);
  const prospects = useProspects(query);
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
  const selection = useSelection(query);
  const [pulling, setPulling] = useState(false);
  const [changing, setChanging] = useState(false);
  // A bulk assign that puts someone above their hold limit waits for one more click (§3.18).
  const [overAssign, setOverAssign] = useState<{
    id: string;
    name: string;
    over: OverLimit[];
  } | null>(null);
  useListKeys();
  const page = Number(url.get("page") || "1");
  const rows = prospects.data?.prospects ?? [];
  const total = prospects.data?.total ?? 0;
  const filtered = query.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;
  const allIds = rows.map((p) => p.id);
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
        agents={agents.data?.agents ?? []}
        searches={searches.data?.searches ?? []}
        end={
          <>
            <Select
              value={url.get("sort") || "-createdAt"}
              onValueChange={(v) => url.set({ sort: v === "-createdAt" ? null : v })}
            >
              <SelectTrigger
                className={cn("h-8 w-auto whitespace-nowrap", quiet)}
                aria-label="Sort"
              >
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
              quiet
            />
            <ColumnPicker
              columns={columns}
              isVisible={cols.isVisible}
              onToggle={cols.toggle}
              quiet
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
                      onSelect={() => {
                        const over = overLimit(
                          [{ name: a.name, untouched: a.untouched, limit: a.effectiveLimit }],
                          selection.ids.length,
                        );
                        if (over.length) setOverAssign({ id: a.id, name: a.name, over });
                        else void assign(a.id, `Assigned to ${a.name}:`);
                      }}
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
          {/* While a new filter loads, the last rows stay, dimmed, instead of a skeleton. */}
          <div
            aria-busy={prospects.isPlaceholderData}
            className={cn(
              "transition-opacity duration-150",
              prospects.isPlaceholderData && "pointer-events-none opacity-60",
            )}
          >
            <Table>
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
                ))}
              </TableBody>
            </Table>
          </div>
          {overAssign ? (
            <Dialog open onOpenChange={(v) => !v && setOverAssign(null)}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>
                    Assign {String(selection.ids.length)} to {overAssign.name}?
                  </DialogTitle>
                  <DialogDescription>
                    Managers can assign above the limit. Distribution and Get more never do.
                  </DialogDescription>
                </DialogHeader>
                <OverLimitNote over={overAssign.over} />
                <DialogFooter>
                  <Button variant="secondary" onClick={() => setOverAssign(null)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => {
                      const { id, name } = overAssign;
                      setOverAssign(null);
                      void assign(id, `Assigned to ${name}:`);
                    }}
                  >
                    Assign anyway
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
