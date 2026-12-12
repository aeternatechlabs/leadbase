"use client";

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
import { useState, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime, relativeTime } from "@/lib/format";
import {
  sourcingApi,
  useEstimate,
  useSearches,
  type Run,
  type SavedSearch,
  type SearchInput,
} from "@/lib/sourcing-api";
import { SearchDialog } from "./search-dialog";

// Saved searches (MASTER-PLAN §11.5 steps 1–2): Apify Google Maps searches per business line,
// Run now with the cost shown first; automatic refill runs them when a line's pool is short.

const usd = (n: number) => `$${n.toFixed(2)}`;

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
            Apify charges per place found, up to the per-run cap.
          </DialogDescription>
        </DialogHeader>
        {est.isPending ? (
          <ListSkeleton label="Loading the estimate" rows={2} />
        ) : est.isError ? (
          <ListError error={est.error} onRetry={() => void est.refetch()} />
        ) : (
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-muted">Area this run</dt>
              <dd>{est.data.area ?? "—"}</dd>
              <dt className="text-text-muted">Places asked for</dt>
              <dd className="tabular-nums">
                {est.data.placesAsked} ({est.data.placesPerTerm} per term)
              </dd>
              <dt className="text-text-muted">Estimated cost</dt>
              <dd className="tabular-nums">{usd(est.data.estimateUsd)}</dd>
              <dt className="text-text-muted">Charge cap for this run</dt>
              <dd className="tabular-nums">
                {usd(est.data.capUsd)}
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
            {est.data.pastYield !== null ? (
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
  // A failed or timed-out run that created prospects still waits for review (§3.17).
  if (run.review === "pending") return { label: "Waiting for review", tone: "warning" };
  if (["failed", "refused", "timed_out"].includes(run.status))
    return { label: "Failed", tone: "danger" };
  if (run.status === "aborted") return { label: "Stopped at cap", tone: "warning" };
  if (run.review === "assigned") return { label: "Assigned", tone: "success" };
  if (run.review === "discarded") return { label: "Discarded", tone: "neutral" };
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
}: {
  s: SavedSearch;
  onRun: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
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
    <li className="flex flex-col overflow-hidden rounded-card border border-border bg-surface">
      {waiting?.runs && waiting.firstRunId ? (
        <div
          role="status"
          className="flex items-center gap-3 border-b border-warning/30 bg-warning-tint px-5 py-2.5 text-13 text-warning"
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
        <div className="flex items-center gap-2">
          <h2 className="truncate text-base font-semibold text-text">{s.name}</h2>
          <Badge tone="neutral">{s.businessLine.name}</Badge>
          <div className="ml-auto flex shrink-0 gap-2">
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
                <DropdownMenuItem onSelect={onDuplicate}>
                  <Copy aria-hidden />
                  Duplicate
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onDelete} className="text-danger">
                  <Trash2 aria-hidden />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {/* Wide columns for the terms and the area, which carry place names; short ones last. */}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-[2fr_1.5fr_2fr_1fr_1fr]">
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
                <span className="block truncate">{s.nextArea}</span>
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
      </div>
      <div className="flex flex-col gap-3 border-t border-border px-5 py-3">
        {run ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
              <span className="text-13 text-text-muted">
                {relativeTime(run.createdAt)} · {run.area}
              </span>
              <dl className="ml-auto flex gap-5">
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
          <p className="flex h-10 items-center text-13 text-text-muted">Not run yet</p>
        )}
        <div className="flex justify-end gap-4 text-13">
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
    </li>
  );
}

function searchCopy(s: SavedSearch): SearchInput {
  return {
    name: `${s.name} (copy)`,
    businessLineId: s.businessLineId,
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
  const searches = useSearches();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SavedSearch | null | "new">(null);
  const [running, setRunning] = useState<SavedSearch | null>(null);
  const [deleting, setDeleting] = useState<SavedSearch | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(s: SavedSearch) {
    setBusy(true);
    try {
      await sourcingApi.deleteSearch(s.id);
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
        title="Searches"
        description={
          <>
            Google Maps searches that fill the prospect pool for each business line.
            {waitingTotal ? (
              <span className="ml-1 font-medium text-warning">
                {num(waitingTotal)} prospects are waiting for review.
              </span>
            ) : null}
          </>
        }
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            New search
          </Button>
        }
      />
      {searches.isPending ? (
        <ListSkeleton label="Loading searches" rows={4} />
      ) : searches.isError ? (
        <ListError error={searches.error} onRetry={() => void searches.refetch()} />
      ) : searches.data.searches.length === 0 ? (
        <EmptyState
          icon={MapPinned}
          title="No searches yet"
          description="Create a search with terms, Google categories and Bengaluru areas, then run it."
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              New search
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {searches.data.searches.map((s) => (
            <SearchCard
              key={s.id}
              s={s}
              onRun={() => setRunning(s)}
              onEdit={() => setEditing(s)}
              onDuplicate={() => void duplicate(s)}
              onDelete={() => setDeleting(s)}
            />
          ))}
        </ul>
      )}
      {deleting ? (
        <Dialog open onOpenChange={(v) => !v && !busy && setDeleting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete “{deleting.name}”?</DialogTitle>
              <DialogDescription>
                The search and its run history go. Its prospects stay where they are.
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
