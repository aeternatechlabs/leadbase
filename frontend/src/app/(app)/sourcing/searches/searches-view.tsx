"use client";

import { runReviewLabels, runStatusLabels } from "@leadbase/shared";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, MapPinned, Pencil, Play, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime } from "@/lib/format";
import { sourcingApi, useEstimate, useSearches, type SavedSearch } from "@/lib/sourcing-api";
import { SearchDialog } from "./search-dialog";

// Saved searches (MASTER-PLAN §11.5 steps 1–2): Apify Google Maps searches per business line,
// Run now with the cost shown first; automatic refill runs them when a line's pool is short.

const usd = (n: number) => `$${n.toFixed(2)}`;

function runTone(status: string) {
  if (status === "succeeded") return "success" as const;
  if (["failed", "refused", "timed_out"].includes(status)) return "danger" as const;
  if (status === "aborted") return "warning" as const;
  return "info" as const;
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

export function SearchesView() {
  const searches = useSearches();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SavedSearch | null | "new">(null);
  const [running, setRunning] = useState<SavedSearch | null>(null);

  async function remove(s: SavedSearch) {
    if (!window.confirm(`Delete the search “${s.name}”? Its prospects stay.`)) return;
    try {
      await sourcingApi.deleteSearch(s.id);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Search deleted");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Searches"
        description="Google Maps searches that fill the prospect pool for each business line."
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
            <li
              key={s.id}
              className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-text">{s.name}</h2>
                <Badge tone="primary">{s.businessLine.name}</Badge>
                <Badge tone={s.autoRefill ? "success" : "neutral"}>
                  {s.autoRefill ? "Automatic refill on" : "Run by hand only"}
                </Badge>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" onClick={() => setRunning(s)}>
                    <Play aria-hidden />
                    Run now
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditing(s)}
                    aria-label={`Edit ${s.name}`}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void remove(s)}
                    aria-label={`Delete ${s.name}`}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </div>
              <dl className="flex flex-wrap gap-x-6 gap-y-1 text-13">
                <div>
                  <dt className="inline text-text-muted">Terms: </dt>
                  <dd className="inline">{s.searchTerms.join(", ")}</dd>
                </div>
                <div>
                  <dt className="inline text-text-muted">Categories: </dt>
                  <dd className="inline">{s.categories.join(", ")}</dd>
                </div>
                <div>
                  <dt className="inline text-text-muted">Next area: </dt>
                  <dd className="inline">{s.nextArea ?? "—"}</dd>
                </div>
                <div>
                  <dt className="inline text-text-muted">Estimate per run: </dt>
                  <dd className="inline tabular-nums">{usd(s.estimateUsd)}</dd>
                </div>
              </dl>
              {s.lastRun ? (
                <p className="flex flex-wrap items-center gap-2 text-13 text-text-muted">
                  <Badge tone={runTone(s.lastRun.status)}>
                    {runStatusLabels[s.lastRun.status] ?? s.lastRun.status}
                  </Badge>
                  {s.lastRun.review ? (
                    <Badge tone={s.lastRun.review === "pending" ? "warning" : "neutral"}>
                      {runReviewLabels[s.lastRun.review] ?? s.lastRun.review}
                    </Badge>
                  ) : null}
                  <span className="min-w-0 flex-1 tabular-nums">
                    Last run {formatDateTime(s.lastRun.createdAt)} in {s.lastRun.area}:{" "}
                    {s.lastRun.placesFound} found, {s.lastRun.created} new ({s.lastRun.noPhone} with
                    no phone), {s.lastRun.duplicates} duplicates, {s.lastRun.existingContact}{" "}
                    existing contacts, {s.lastRun.closedDropped} closed
                    {s.lastRun.websiteDropped
                      ? `, ${String(s.lastRun.websiteDropped)} failed the website filter`
                      : ""}
                    {s.lastRun.chargedUsd !== null ? `, charged ${usd(s.lastRun.chargedUsd)}` : ""}
                  </span>
                  <Link
                    href={`/sourcing/searches/run/?id=${s.lastRun.id}`}
                    className="text-primary hover:underline"
                  >
                    {s.lastRun.review === "pending" ? "Review results" : "See results"}
                  </Link>
                  {s.lastRun.error ? (
                    <span className="basis-full text-danger">{s.lastRun.error}</span>
                  ) : null}
                </p>
              ) : (
                <p className="text-13 text-text-muted">Not run yet.</p>
              )}
              {s.prospects ? (
                <Link
                  href={`/sourcing/prospects/?search=${s.id}`}
                  className="text-13 text-primary hover:underline"
                >
                  {s.prospects.toLocaleString("en-IN")} prospects
                </Link>
              ) : (
                <p className="text-13 text-text-muted">No prospects yet</p>
              )}
            </li>
          ))}
        </ul>
      )}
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
