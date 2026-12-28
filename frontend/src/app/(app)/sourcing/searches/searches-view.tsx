"use client";

import { advancedSourcingEnabled } from "@/lib/sourcing-mode";
import {
  companyDraftFromLegacySearch,
  type CompanySearchDraft,
  type LegacySearchDraft,
} from "@leadbase/shared";
import { Campaign, Comparison } from "../b2b";

import {
  Badge,
  Button,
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
  Tooltip,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  Copy,
  Loader2,
  MapPinned,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime, relativeTime } from "@/lib/format";
import {
  companySearchApi,
  sourcingApi,
  useEstimate,
  useRunHistory,
  useSearches,
  type Run,
  type SavedSearch,
  type SearchInput,
} from "@/lib/sourcing-api";
import { CompanySearchForm } from "./company-search";
import { SearchDialog } from "./search-dialog";
import { CampaignHistoryView } from "../campaigns/campaigns-view";
import { useUrlState } from "@/lib/url-state";

// Saved searches (MASTER-PLAN §11.5 steps 1–2): Apify Google Maps searches per business line,
// Run now with the cost shown first; automatic refill runs them when a line's pool is short.

const usd = (n: number) => `$${n.toFixed(2)}`;

const historyStatus: Record<
  string,
  { label: string; tone: "success" | "danger" | "info" | "neutral" }
> = {
  succeeded: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  timed_out: { label: "Timed out", tone: "danger" },
  aborted: { label: "Stopped", tone: "danger" },
  starting: { label: "Starting", tone: "info" },
  running: { label: "Running", tone: "info" },
  importing: { label: "Importing", tone: "info" },
};

/** The newest three runs across this person's searches; full history lives on its own page. */
function RecentRuns() {
  const history = useRunHistory(
    advancedSourcingEnabled ? "pageSize=3" : "pageSize=3&mapsOnly=true",
  );
  if (history.isPending || history.isError) return null;
  const runs = history.data.runs;
  if (!runs.length) return null;
  return (
    <section aria-labelledby="recent-runs" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="recent-runs" className="text-[15px] font-semibold text-text">
          Recent runs
        </h2>
        <Link
          href="/sourcing/searches/?tab=runs"
          className="text-13 font-medium text-primary hover:underline"
        >
          All runs
        </Link>
      </div>
      <ul className="divide-y divide-border rounded-card border border-border bg-surface">
        {runs.map((r) => {
          const look = historyStatus[r.status] ?? { label: r.status, tone: "neutral" as const };
          return (
            <li
              key={r.id}
              className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:px-5"
            >
              <span className="min-w-0">
                <span className="block break-words text-sm font-medium text-text">
                  {r.searchName}
                </span>
                <span className="block text-13 text-text-muted">
                  {r.lineName} · {formatDateTime(r.createdAt)}
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Badge tone={look.tone}>{look.label}</Badge>
                <dl className="flex items-center gap-3 text-13 tabular-nums">
                  <div>
                    <dt className="sr-only">Businesses found</dt>
                    <dd>
                      <span className="font-medium text-text">{r.placesFound}</span> found
                    </dd>
                  </div>
                  <div>
                    <dt className="sr-only">Businesses added</dt>
                    <dd>
                      <span className="font-medium text-text">{r.created}</span> added
                    </dd>
                  </div>
                </dl>
              </div>
              <Button asChild variant="secondary" size="sm" className="w-full sm:w-auto">
                <Link href={`/sourcing/searches/run/?id=${r.id}`}>View results</Link>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Run now": the estimate, cap and budget are shown before every run (§11.5 step 2). */
function RunDialog({ search, onClose }: { search: SavedSearch; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const est = useEstimate(search.id);
  const [pending, setPending] = useState(false);

  async function run() {
    setPending(true);
    try {
      const res = await sourcingApi.run(search.id);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(
        "Run started. Review the results when Apify finishes, usually in a few minutes. Nothing goes to agents until you release it.",
      );
      onClose();
      router.push(`/sourcing/searches/run/?id=${res.run.id}`);
    } catch (err) {
      toastError(err);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run “{search.name}” now?</DialogTitle>
          <DialogDescription>
            {search.strict
              ? "Review the selected segment and maximum reserved charge before starting."
              : "Apify charges per place found, up to the per-run cap."}
          </DialogDescription>
        </DialogHeader>
        {est.isPending ? (
          <ListSkeleton label="Loading the estimate" rows={2} />
        ) : est.isError ? (
          <ListError error={est.error} onRetry={() => void est.refetch()} />
        ) : (
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {est.data.strict && !est.data.reason && (
                <>
                  <dt>Segment</dt>
                  <dd>{est.data.strict.segment}</dd>
                  <dt>Available agents</dt>
                  <dd>
                    {est.data.strict.agents} · {est.data.strict.capacity} slots
                  </dd>
                  <dt>Shortage</dt>
                  <dd>{est.data.strict.shortage}</dd>
                  <dt>Monthly balance</dt>
                  <dd>₹{est.data.strict.remainingInr.toFixed(2)}</dd>
                </>
              )}
              <dt className="text-text-muted">Area this run</dt>
              <dd>{est.data.area ?? "—"}</dd>
              <dt className="text-text-muted">
                {search.strict ? "Records requested" : "Places asked for"}
              </dt>
              <dd className="tabular-nums">
                {est.data.reason && search.strict ? (
                  "Unavailable until the block is resolved"
                ) : (
                  <>
                    {est.data.placesAsked}
                    {!search.strict && ` (${est.data.placesPerTerm} per term)`}
                  </>
                )}
              </dd>
              <dt className="text-text-muted">Estimated cost</dt>
              <dd className="tabular-nums">
                {search.strict && est.data.reason ? "—" : usd(est.data.estimateUsd)}
              </dd>
              <dt className="text-text-muted">Charge cap for this run</dt>
              <dd className="tabular-nums">
                {search.strict && est.data.reason ? "—" : usd(est.data.capUsd)}
                {est.data.maxPlacesForCap !== null
                  ? ` (pays for up to ${String(est.data.maxPlacesForCap)} places)`
                  : ""}
              </dd>
              <dt className="text-text-muted">Used this month</dt>
              <dd className="tabular-nums">
                {usd(est.data.spentUsd)} of {usd(est.data.budgetUsd)}
                {est.data.apifyUsedUsd !== null
                  ? ` (Apify: ${usd(est.data.apifyUsedUsd)} charged${est.data.heldUsd ? `, ${usd(est.data.heldUsd)} held for runs in progress` : ""})`
                  : " (Leadbase's own record; Apify could not be reached)"}
              </dd>
              <dt className="text-text-muted">Left this month</dt>
              <dd className="tabular-nums">{usd(est.data.remainingUsd)}</dd>
            </dl>
            {search.strict ? (
              <p className="text-13 text-text-muted">
                Provider reports enter review. Only candidates meeting the campaign rules can be
                released. A run may return fewer usable contacts than requested.
              </p>
            ) : est.data.pastYield !== null ? (
              <p className="text-13 text-text-muted">
                In past runs of this search, {Math.round(est.data.pastYield * 100)}% of the places
                found became new callable prospects. Expect about{" "}
                {Math.round(
                  Math.min(est.data.placesAsked, est.data.maxPlacesForCap ?? Infinity) *
                    est.data.pastYield,
                )}{" "}
                this time. Google decides how many places exist, so the number can differ.
              </p>
            ) : (
              <p className="text-13 text-text-muted">
                Google decides how many places exist, so a run can return fewer places than asked.
                Duplicates, closed places and places with no phone are skipped.
              </p>
            )}
            {est.data.capLimitsRun ? (
              <InlineAlert tone="info">
                The estimate is above the cap, so Apify stops the run at {usd(est.data.capUsd)} and
                the places found by then are imported.
              </InlineAlert>
            ) : null}
            {est.data.areaSearchedAt ? (
              <InlineAlert tone="info">
                {est.data.area} was searched {formatDateTime(est.data.areaSearchedAt)}. A new run
                there mostly finds places you already have, and Apify charges for them too.
              </InlineAlert>
            ) : null}
            <p className="text-13 text-text-muted">
              Apify charges while it searches, so the cost is spent even if you discard the results.
              Results wait for your review before anything goes to agents.
            </p>
            {est.data.reason ? <InlineAlert>{est.data.reason}</InlineAlert> : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => void run()}
            disabled={pending || !est.data || Boolean(est.data.block)}
          >
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Play aria-hidden />}
            Run now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One badge from the run status and its review (§3.12). */
function runBadge(run: Run): {
  label: string;
  tone: "info" | "warning" | "success" | "neutral" | "danger";
} {
  if (["starting", "running", "importing"].includes(run.status))
    return { label: "Running", tone: "info" };
  if (run.status === "uncertain") return { label: "Submission uncertain", tone: "warning" };
  // A failed or timed-out run that created prospects still waits for review (§3.17).
  if (run.review === "pending") return { label: "Waiting for review", tone: "warning" };
  if (["failed", "refused", "timed_out"].includes(run.status))
    return { label: "Failed", tone: "danger" };
  if (run.status === "aborted") return { label: "Stopped at cap", tone: "warning" };
  if (run.review === "assigned") return { label: "Assigned", tone: "success" };
  if (run.review === "discarded") return { label: "Discarded", tone: "neutral" };
  if (run.review !== "released") return { label: "Completed", tone: "neutral" };
  return { label: "Released", tone: "success" };
}

const num = (n: number) => n.toLocaleString("en-IN");

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-text">{value}</dd>
    </div>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="text-sm text-text">{children}</dd>
    </div>
  );
}

function SearchCard({
  s,
  onRun,
  onEdit,
  onDuplicate,
  onDelete,
  onUseCompanySearch,
}: {
  s: SavedSearch;
  onRun: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onUseCompanySearch: (draft: LegacySearchDraft) => void;
}) {
  const run = s.lastRun;
  const badge = run ? runBadge(run) : null;
  const skipped = run
    ? run.noPhone + run.duplicates + run.existingContact + run.closedDropped + run.websiteDropped
    : 0;
  const terms = s.searchTerms.slice(0, 2);
  const moreTerms = s.searchTerms.length - terms.length;
  const areaIndex = s.areas.length ? (s.nextAreaIndex % s.areas.length) + 1 : 0;
  const waiting = s.waiting;
  return (
    <li className="flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-xs">
      {waiting?.runs && waiting.firstRunId ? (
        <div
          role="status"
          className="flex items-center gap-3 border-b border-border bg-subtle px-5 py-2.5 text-13 text-text-muted"
        >
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {num(waiting.prospects)} prospects waiting for review
            {waiting.runs > 1 ? ` from ${String(waiting.runs)} runs` : ""}
          </span>
          <Button size="sm" variant="secondary" asChild>
            <Link href={`/sourcing/searches/run/?id=${waiting.firstRunId}`}>Review</Link>
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {/* Two lines on a phone, one on a wide screen: a long name stays readable instead
                of being cut to a stub beside the actions. */}
            <h2 className="line-clamp-2 text-base font-semibold text-text">{s.name}</h2>
            <Badge tone="neutral">{s.businessLine.name}</Badge>
          </div>
          <div className="ml-auto flex shrink-0 gap-1">
            <Button size="sm" variant="secondary" onClick={onRun}>
              <Play aria-hidden />
              Run now
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label={`More actions for ${s.name}`}>
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil aria-hidden />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => onUseCompanySearch(companyDraftFromLegacySearch(s))}
                >
                  <Copy aria-hidden />
                  Use as company search
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onDuplicate}>
                  <Copy aria-hidden />
                  Duplicate
                </DropdownMenuItem>
                {!s.strict && (
                  <DropdownMenuItem onSelect={onDelete} className="text-danger">
                    <Trash2 aria-hidden />
                    Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {/* Wide columns for the terms and the area, which carry place names; short ones last. */}
        {s.strict ? (
          <Campaign s={s} />
        ) : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-[2fr_1.5fr_2fr_1fr_1fr]">
            <Meta label="Search terms">
              <span className="line-clamp-2">{terms.join(", ")}</span>
              {moreTerms > 0 ? <span className="text-text-muted">+{moreTerms} more</span> : null}
            </Meta>
            <Meta label="Google categories">
              <span className="line-clamp-2">
                {s.categories.length ? s.categories.join(", ") : "None"}
              </span>
            </Meta>
            <Meta label="Next area">
              {s.nextArea ? (
                <>
                  <span className="line-clamp-2 block">{s.nextArea}</span>
                  <span className="text-13 text-text-muted">
                    {areaIndex} of {s.areas.length} areas
                  </span>
                </>
              ) : (
                "None"
              )}
            </Meta>
            <Meta label="Refill">{s.autoRefill ? "Automatic" : "Manual only"}</Meta>
            <Meta label="Cost per run">
              <span className="tabular-nums">{usd(s.estimateUsd)}</span>
            </Meta>
          </dl>
        )}
      </div>
      <div className="flex flex-col gap-3 border-t border-border px-5 py-3">
        {run ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
              {/* The state, the time and the two links read as one block; the run's figures sit
                  on the right, so the links never dangle on a line of their own. */}
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
                  <span className="text-13 text-text-muted">
                    {relativeTime(run.createdAt)} · {run.area}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-13">
                  {run ? (
                    <Link
                      href={`/sourcing/searches/run/?id=${run.id}`}
                      className={
                        run.review === "pending"
                          ? "font-medium text-primary hover:underline"
                          : "text-primary hover:underline"
                      }
                    >
                      {run.review === "pending" ? "Review results" : "View results"}
                    </Link>
                  ) : null}
                  {s.prospects ? (
                    <Link
                      href={`/sourcing/prospects/?search=${s.id}`}
                      className="text-primary hover:underline"
                    >
                      View {num(s.prospects)} prospects
                    </Link>
                  ) : (
                    <span className="text-text-muted">No prospects yet</span>
                  )}
                </div>
              </div>
              <dl className="flex shrink-0 gap-5">
                <Stat label="New" value={num(run.created)} />
                <Stat label="Found" value={num(run.placesFound)} />
                <Tooltip
                  content={
                    <span className="flex flex-col gap-0.5 tabular-nums">
                      <span>No phone: {num(run.noPhone)}</span>
                      <span>Duplicates: {num(run.duplicates)}</span>
                      <span>Existing contacts: {num(run.existingContact)}</span>
                      <span>Closed: {num(run.closedDropped)}</span>
                      <span>Website rule: {num(run.websiteDropped)}</span>
                    </span>
                  }
                >
                  {/* The dt and dd sit directly in this div, so the dl stays valid. */}
                  <div
                    tabIndex={0}
                    aria-label={`Skipped ${num(skipped)}: ${num(run.noPhone)} no phone, ${num(run.duplicates)} duplicates, ${num(run.existingContact)} existing contacts, ${num(run.closedDropped)} closed, ${num(run.websiteDropped)} website rule`}
                    className="flex cursor-help flex-col rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <dt className="text-xs text-text-muted">Skipped</dt>
                    <dd className="text-sm font-medium tabular-nums text-text">{num(skipped)}</dd>
                  </div>
                </Tooltip>
                <Stat label="Charged" value={run.chargedUsd !== null ? usd(run.chargedUsd) : "—"} />
              </dl>
            </div>
            {run.error ? <InlineAlert>{run.error}</InlineAlert> : null}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-13">
            <span className="text-text-muted">Not run yet</span>
            {s.prospects ? (
              <Link
                href={`/sourcing/prospects/?search=${s.id}`}
                className="text-primary hover:underline"
              >
                View {num(s.prospects)} prospects
              </Link>
            ) : (
              <span className="text-text-muted">No prospects yet</span>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function searchCopy(s: SavedSearch): SearchInput {
  return {
    name: `${s.name} (copy)`,
    businessLineId: s.businessLineId,
    ...(s.strict ? { strict: { ...s.strict, mode: "manual" as const } } : {}),
    searchTerms: s.searchTerms,
    categories: s.categories,
    areas: s.areas,
    website: s.website,
    maxPlaces: s.maxPlaces,
    totalPlaces: s.totalPlaces,
    skipClosed: s.skipClosed,
    minRating: s.minRating,
    enrichmentRecords: s.enrichmentRecords,
    schedule: "off",
    scheduleDay: s.scheduleDay,
    autoRefill: s.autoRefill,
  };
}

export function SearchesView() {
  const url = useUrlState();
  const searches = useSearches();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SavedSearch | null | "new">(null);
  const [running, setRunning] = useState<SavedSearch | null>(null);
  const [impact, setImpact] = useState("");
  const [deleting, setDeleting] = useState<SavedSearch | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [prefill, setPrefill] = useState<{
    draft: LegacySearchDraft;
    original?: CompanySearchDraft;
    nonce: number;
  } | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const historyTab = url.get("tab");
  useEffect(() => {
    if (historyTab !== "runs" && historyTab !== "plans") return;
    const tab = historyRef.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    tab?.focus({ preventScroll: true });
    tab?.scrollIntoView({ block: "start" });
  }, [historyTab]);

  function useAsCompanySearch(draft: LegacySearchDraft) {
    setPrefill({ draft, nonce: Date.now() });
    formRef.current?.scrollIntoView({ block: "start" });
  }

  const allSearches = searches.data?.searches ?? [];
  const companySearches = allSearches.filter(
    (s) =>
      s.kind === "company_v2" &&
      (advancedSourcingEnabled || !s.lastRun?.provider || s.lastRun.provider === "maps"),
  );
  const legacySearches = allSearches.filter(
    (s) => s.kind !== "company_v2" && (advancedSourcingEnabled || !s.strict),
  );

  async function remove(s: SavedSearch) {
    setBusy(true);
    try {
      if (s.kind === "company_v2") {
        const result = await sourcingApi.archive(s.id, true);
        if (result.pending) {
          toast.error("Waiting for the search and charges to settle. Try again later.");
          return;
        }
      } else await sourcingApi.deleteSearch(s.id);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Search deleted");
      setDeleting(null);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  async function duplicate(s: SavedSearch) {
    try {
      const res = await sourcingApi.createSearch(searchCopy(s));
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Search duplicated");
      setEditing(res.search);
    } catch (err) {
      toastError(err);
    }
  }

  const waitingTotal = (searches.data?.searches ?? []).reduce(
    (n, s) => n + (s.waiting?.prospects ?? 0),
    0,
  );

  return (
    <>
      <PageHeader
        title="Find leads"
        description={
          <>
            {waitingTotal ? (
              <span className="text-text-muted">
                {num(waitingTotal)} prospects are waiting for review.
              </span>
            ) : null}
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {advancedSourcingEnabled ? (
              <Button asChild variant="secondary">
                <Link href="/sourcing/searches/?tab=plans">Schedules</Link>
              </Button>
            ) : null}
            <Button asChild variant="secondary">
              <Link href="/sourcing/searches/?tab=runs">View run history</Link>
            </Button>
          </div>
        }
      />
      <div ref={formRef}>
        <CompanySearchForm key={prefill?.nonce ?? "new"} prefill={prefill} />
      </div>
      <RecentRuns />
      {companySearches.length ? (
        <section aria-labelledby="recent-company-searches" className="mb-6">
          <h2 id="recent-company-searches" className="mb-3 text-[15px] font-semibold text-text">
            Recent searches
          </h2>
          <ul className="divide-y divide-border rounded-card border border-border bg-surface shadow-xs">
            {companySearches.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
                <span className="min-w-0 flex-[1_1_15rem] break-words text-13 font-medium text-text">
                  {s.name}
                </span>
                <span className="text-13 text-text-muted">{relativeTime(s.createdAt)}</span>
                {s.lastRun ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      try {
                        const original = (await companySearchApi.run(s.lastRun!.id)).request;
                        setPrefill({
                          nonce: Date.now(),
                          original,
                          draft: {
                            businessLineId: original.businessLineId,
                            teamId: original.teamId ?? undefined,
                            term: original.terms.join(", "),
                            locations: original.locations,
                            limit: original.companyLimit,
                            location: "",
                            website: original.filters.website,
                            exclude: original.filters.exclude,
                            categories: original.filters.categories,
                            minimumRating: original.filters.minimumRating ?? null,
                            removed: [],
                          },
                        });
                        formRef.current?.scrollIntoView({ block: "start" });
                      } catch (error) {
                        toastError(error);
                      }
                    }}
                  >
                    Edit and search again
                  </Button>
                ) : null}
                {s.autoRefill ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      try {
                        await sourcingApi.stopRefill(s.id);
                        await searches.refetch();
                        toast.success("Refill stopped");
                      } catch (error) {
                        toastError(error);
                      }
                    }}
                  >
                    Stop refill
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const a = await sourcingApi.archive(s.id);
                      setImpact(
                        a.pending
                          ? "This stops future schedules. Retry after pending charges settle."
                          : String(a.removable) +
                              " unassigned results will be removed. " +
                              String(a.protected) +
                              " prospects, their activity and all billing records stay.",
                      );
                      setDeleting(s);
                    } catch (err) {
                      toastError(err);
                    }
                  }}
                >
                  Delete
                </Button>
                {s.lastRun ? (
                  <Button size="sm" variant="secondary" asChild>
                    <Link href={`/sourcing/searches/run/?id=${s.lastRun.id}`}>View results</Link>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <details
        className="mt-5"
        open={showAdvanced || url.get("tab") === "plans" || url.get("tab") === "runs"}
        onToggle={(event) => {
          const nextOpen = event.currentTarget.open;
          if (!nextOpen && (url.get("tab") === "plans" || url.get("tab") === "runs"))
            url.set({ tab: null });
          setShowAdvanced(nextOpen);
        }}
      >
        <summary className="cursor-pointer py-3 text-13 font-medium text-primary">
          {advancedSourcingEnabled
            ? "More search options, schedules and run history"
            : "Run history"}
        </summary>
        {advancedSourcingEnabled ? (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-text">Older saved searches</h2>
              <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
                <Plus aria-hidden />
                New saved search
              </Button>
            </div>
            {legacySearches.some((x) => x.strict) && <Comparison />}
            {searches.isPending ? (
              <ListSkeleton label="Loading searches" rows={4} />
            ) : searches.isError ? (
              <ListError error={searches.error} onRetry={() => void searches.refetch()} />
            ) : legacySearches.length === 0 ? (
              <EmptyState
                icon={MapPinned}
                title="No older saved searches"
                description="Saved searches created with earlier sourcing settings appear here. Start a new search with the form above."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {legacySearches.map((s) => (
                  <SearchCard
                    key={s.id}
                    s={s}
                    onRun={() => setRunning(s)}
                    onEdit={() => setEditing(s)}
                    onDuplicate={() => void duplicate(s)}
                    onDelete={() => setDeleting(s)}
                    onUseCompanySearch={useAsCompanySearch}
                  />
                ))}
              </ul>
            )}
          </>
        ) : null}
        <div ref={historyRef} className="mt-5 border-t border-border pt-4">
          <CampaignHistoryView embedded />
        </div>
      </details>
      {deleting ? (
        <Dialog open onOpenChange={(v) => !v && !busy && setDeleting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete “{deleting.name}”?</DialogTitle>
              <DialogDescription>
                {deleting.kind === "company_v2"
                  ? impact
                  : "The search and its run history go. Its prospects stay where they are."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setDeleting(null)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => void remove(deleting)} disabled={busy}>
                {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Trash2 aria-hidden />}
                Delete search
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {editing ? (
        <SearchDialog
          key={editing === "new" ? "new" : editing.id}
          search={editing === "new" ? null : editing}
          open
          onOpenChange={(v) => !v && setEditing(null)}
        />
      ) : null}
      {running ? <RunDialog search={running} onClose={() => setRunning(null)} /> : null}
    </>
  );
}
