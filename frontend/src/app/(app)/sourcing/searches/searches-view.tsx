"use client";

import {
  effectiveCapMicroUsd,
  googleCategories,
  maxPlacesForCap,
  runReviewLabels,
  runStatusLabels,
  searchWebsiteForRule,
  websiteRuleLabels,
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
  EmptyState,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, MapPinned, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import {
  sourcingApi,
  useBusinessLines,
  useEstimate,
  useSearches,
  useSourcingSettings,
  type SavedSearch,
  type SearchInput,
} from "@/lib/sourcing-api";

// Saved searches (MASTER-PLAN §11.5 steps 1–2): Apify Google Maps searches per business line,
// Run now with the cost shown first; automatic refill runs them when a line's pool is short.

/** Terms and categories: one per line or comma-separated. */
const lines = (s: string) =>
  s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
const usd = (n: number) => `$${n.toFixed(2)}`;

function runTone(status: string) {
  if (status === "succeeded") return "success" as const;
  if (["failed", "refused", "timed_out"].includes(status)) return "danger" as const;
  if (status === "aborted") return "warning" as const;
  return "info" as const;
}

/** Google categories that contain a word of the search terms, as suggestions. */
function suggestFor(terms: string[], chosen: string[]): string[] {
  const words = [
    ...new Set(
      terms.flatMap((t) =>
        t
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length > 3),
      ),
    ),
  ];
  if (!words.length) return [];
  return googleCategories
    .filter((c) => !chosen.includes(c) && words.some((w) => c.split(" ").includes(w)))
    .slice(0, 12);
}

/**
 * Google categories (owner decision, 4 Dec 2026): optional, picked from Google's own list of
 * 4,036 names, with suggestions from the search terms. Nothing is added on its own: a category
 * is a paid filter and drops places Google filed under a synonym.
 */
function CategoryPicker({
  value,
  onChange,
  terms,
  error,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  terms: string[];
  error?: string;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const matches = query
    ? googleCategories.filter((c) => c.includes(query) && !value.includes(c)).slice(0, 12)
    : [];
  const suggested = suggestFor(terms, value);
  const add = (c: string) => {
    onChange([...value, c]);
    setQ("");
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-text">Google categories (optional)</legend>
      <p id="s-cats-hint" className="text-13 text-text-muted">
        Leave empty to keep every place the terms find. A category keeps only places Google filed
        under it, drops places filed under a synonym, and Apify charges $1 more per 1,000 places.
      </p>
      {value.length ? (
        <ul aria-label="Chosen categories" className="flex flex-wrap gap-2">
          {value.map((c) => (
            <li key={c}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label={`Remove ${c}`}
                onClick={() => onChange(value.filter((x) => x !== c))}
              >
                {c}
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        id="s-cats"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search Google's categories, for example: dental clinic"
        aria-describedby="s-cats-hint"
        aria-label="Search Google categories"
      />
      {matches.length || (!query && suggested.length) ? (
        <div>
          <p className="mb-1 text-13 text-text-muted">
            {query ? "Matching categories" : "Suggested from your search terms"}
          </p>
          <ul className="flex flex-wrap gap-2">
            {(query ? matches : suggested).map((c) => (
              <li key={c}>
                <Button type="button" size="sm" variant="ghost" onClick={() => add(c)}>
                  <Plus aria-hidden />
                  {c}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : query ? (
        <p className="text-13 text-text-muted">No Google category matches “{q.trim()}”.</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-13 text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function SearchDialog({
  search,
  open,
  onOpenChange,
}: {
  search: SavedSearch | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const lineList = useBusinessLines();
  const settings = useSourcingSettings();
  const [name, setName] = useState(search?.name ?? "");
  const [lineId, setLineId] = useState(
    search?.businessLineId ?? settings.data?.sourcing.defaultLineId ?? "",
  );
  const [terms, setTerms] = useState(search?.searchTerms.join("\n") ?? "");
  const [categories, setCategories] = useState<string[]>(search?.categories ?? []);
  const [areas, setAreas] = useState(search?.areas.join("\n") ?? "Bengaluru, India");
  // A new search starts with its line's website rule until the user picks one (5 Dec 2026).
  const [picked, setPicked] = useState<SearchInput["website"] | null>(search?.website ?? null);
  const chosenLine = lineList.data?.lines.find((l) => l.id === lineId);
  const lineRule = chosenLine?.websiteRule ?? "any";
  // A line with a rule sets the option; only a line with rule "any" lets the search choose
  // (owner decision, 11 Dec 2026).
  const lockedWebsite = lineRule !== "any";
  const website = lockedWebsite
    ? searchWebsiteForRule[lineRule]
    : (picked ?? searchWebsiteForRule[lineRule]);
  const setWebsite = setPicked;
  // One number for the whole run, split across the terms (owner decision, 4 Dec 2026). An older
  // search keeps its per-term number until it is saved again.
  const [totalPlaces, setTotalPlaces] = useState(
    String(
      search?.totalPlaces ??
        (search ? search.maxPlaces * search.searchTerms.length : null) ??
        settings.data?.sourcing.defaultMaxPlaces ??
        100,
    ),
  );
  const [skipClosed, setSkipClosed] = useState(search?.skipClosed ?? false);
  const [autoRefill, setAutoRefill] = useState(search?.autoRefill ?? true);
  const [minRating, setMinRating] = useState(search?.minRating ? String(search.minRating) : "any");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, setPending] = useState(false);
  const enrichment = settings.data?.sourcing.companySizeEnrichment ?? false;
  const prices = settings.data?.sourcing;
  const capUsd = prices?.runCapUsd ?? 0;
  // The same maths as the server (shared code), so the limit here is the one a run is sized to.
  const capFit = prices
    ? maxPlacesForCap(
        effectiveCapMicroUsd(prices.runCapUsd),
        {
          categories,
          website,
          skipClosed,
          minRating: minRating === "any" ? null : Number(minRating),
        },
        prices,
      )
    : null;
  const capText =
    capFit === null
      ? ""
      : `Your $${capUsd.toFixed(2)} cap pays for up to ${String(capFit)} places per run.`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (capFit !== null && Number(totalPlaces) > capFit) {
      setErrors({ totalPlaces: [capText] });
      return;
    }
    const body: SearchInput = {
      name: name.trim(),
      businessLineId: lineId,
      searchTerms: lines(terms),
      categories,
      areas: areas
        .split("\n")
        .map((a) => a.trim())
        .filter(Boolean),
      website,
      totalPlaces: Number(totalPlaces),
      maxPlaces: Math.max(1, Math.ceil(Number(totalPlaces) / Math.max(1, lines(terms).length))),
      skipClosed,
      minRating: minRating === "any" ? null : Number(minRating),
      enrichmentRecords: search?.enrichmentRecords ?? 0,
      schedule: "off",
      scheduleDay: 1,
      autoRefill,
    };
    setPending(true);
    try {
      if (search) await sourcingApi.updateSearch(search.id, body);
      else await sourcingApi.createSearch(body);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(search ? "Search saved" : "Search created");
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  const err = (k: string) => errors[k]?.[0];
  const area = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    hint: string,
  ) => (
    <Field
      id={id}
      label={label}
      hint={hint}
      error={err(id === "s-terms" ? "searchTerms" : id === "s-cats" ? "categories" : "areas")}
    >
      <textarea
        id={id}
        value={value}
        onChange={(e) => set(e.target.value)}
        rows={3}
        aria-describedby={`${id}-hint`}
        className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
      />
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{search ? "Edit search" : "New search"}</DialogTitle>
          <DialogDescription>
            Google Maps places through Apify. Each run searches the next area in the list.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="s-name" label="Name" error={err("name")}>
              <Input
                id="s-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
              />
            </Field>
            <Field id="s-line" label="Business line" error={err("businessLineId")}>
              <Select value={lineId} onValueChange={setLineId}>
                <SelectTrigger id="s-line">
                  <SelectValue placeholder="Choose a line" />
                </SelectTrigger>
                <SelectContent>
                  {lineList.data?.lines.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {area(
            "s-terms",
            "Search terms",
            terms,
            setTerms,
            "What you would type in Google Maps, one per line, for example: manufacturing company. Use different terms, not synonyms.",
          )}
          <CategoryPicker
            value={categories}
            onChange={setCategories}
            terms={lines(terms)}
            error={err("categories")}
          />
          {area(
            "s-areas",
            "Areas",
            areas,
            setAreas,
            "One per line, for example: Koramangala, Bengaluru, India",
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            {lockedWebsite ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-text">Own website</span>
                <p id="s-web" className="text-13 text-text-muted">
                  Set by the {chosenLine?.name ?? "line"} rule: {websiteRuleLabels[lineRule]}
                </p>
              </div>
            ) : (
              <Field id="s-web" label="Own website">
                <Select
                  value={website}
                  onValueChange={(v) => setWebsite(v as SearchInput["website"])}
                >
                  <SelectTrigger id="s-web">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any</SelectItem>
                    <SelectItem value="with">Yes</SelectItem>
                    <SelectItem value="without">No</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field
              id="s-max"
              label="Places to search for, per run"
              hint={`Split across the terms: ${String(Math.max(1, Math.ceil(Number(totalPlaces || 0) / Math.max(1, lines(terms).length))))} per term. ${capText} Duplicates, closed places and places with no phone are skipped.`}
              error={err("totalPlaces") ?? err("maxPlaces")}
            >
              <Input
                id="s-max"
                type="number"
                min={1}
                max={5000}
                value={totalPlaces}
                aria-describedby="s-max-hint"
                onChange={(e) => setTotalPlaces(e.target.value)}
              />
            </Field>
            <Field id="s-rating" label="Minimum rating">
              <Select value={minRating} onValueChange={setMinRating}>
                <SelectTrigger id="s-rating">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any rating</SelectItem>
                  {["2", "2.5", "3", "3.5", "4", "4.5"].map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}+
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="s-closed"
              checked={skipClosed}
              onCheckedChange={(v) => setSkipClosed(v === true)}
            />
            <Label htmlFor="s-closed">
              Skip closed places (Apify charges for this filter; the import drops closed places
              anyway)
            </Label>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="s-refill"
              checked={autoRefill}
              onCheckedChange={(v) => setAutoRefill(v === true)}
            />
            <div>
              <Label htmlFor="s-refill">Use for automatic refill</Label>
              <p className="text-13 text-text-muted">
                At {settings.data?.sourcing.searchTime ?? "07:00"} IST on working days, while
                prospect calls or manual prospect calls are on, Leadbase runs the next area of this
                search when its line has less than {String(settings.data?.sourcing.refillDays ?? 2)}{" "}
                days of prospects. Each area is searched again after{" "}
                {String(settings.data?.sourcing.areaCooldownDays ?? 90)} days.
              </p>
            </div>
          </div>
          {enrichment ? null : (
            <p className="text-13 text-text-muted">
              Company-size enrichment is off until the Phase 9 review.
            </p>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Save search
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
