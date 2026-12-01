"use client";

import { runStatusLabels } from "@leadbase/shared";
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
import { Loader2, MapPinned, Pencil, Play, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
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
// Run now with the cost shown first, and a daily or weekly schedule (off for new searches).

const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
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
  const [lineId, setLineId] = useState(search?.businessLineId ?? "");
  const [terms, setTerms] = useState(search?.searchTerms.join("\n") ?? "");
  const [categories, setCategories] = useState(search?.categories.join("\n") ?? "");
  const [areas, setAreas] = useState(search?.areas.join("\n") ?? "Bengaluru, India");
  const [website, setWebsite] = useState<SearchInput["website"]>(search?.website ?? "all");
  const [maxPlaces, setMaxPlaces] = useState(
    String(search?.maxPlaces ?? settings.data?.sourcing.defaultMaxPlaces ?? 100),
  );
  const [skipClosed, setSkipClosed] = useState(search?.skipClosed ?? true);
  const [minRating, setMinRating] = useState(search?.minRating ? String(search.minRating) : "any");
  const [schedule, setSchedule] = useState<SearchInput["schedule"]>(search?.schedule ?? "off");
  const [scheduleDay, setScheduleDay] = useState(String(search?.scheduleDay ?? 1));
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, setPending] = useState(false);
  const enrichment = settings.data?.sourcing.companySizeEnrichment ?? false;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: SearchInput = {
      name: name.trim(),
      businessLineId: lineId,
      searchTerms: lines(terms),
      categories: lines(categories),
      areas: areas
        .split("\n")
        .map((a) => a.trim())
        .filter(Boolean),
      website,
      maxPlaces: Number(maxPlaces),
      skipClosed,
      minRating: minRating === "any" ? null : Number(minRating),
      enrichmentRecords: search?.enrichmentRecords ?? 0,
      schedule: search ? schedule : "off",
      scheduleDay: Number(scheduleDay),
    };
    setPending(true);
    try {
      if (search) await sourcingApi.updateSearch(search.id, body);
      else await sourcingApi.createSearch(body);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(search ? "Search saved" : "Search created. Its schedule starts off.");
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
          <div className="grid gap-4 sm:grid-cols-2">
            {area("s-terms", "Search terms", terms, setTerms, "One per line, for example: cafe")}
            {area(
              "s-cats",
              "Google categories",
              categories,
              setCategories,
              "Google's own names, one per line, for example: cafe, coffee shop, dental clinic",
            )}
          </div>
          {area(
            "s-areas",
            "Areas",
            areas,
            setAreas,
            "One per line, for example: Koramangala, Bengaluru, India",
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="s-web" label="Website">
              <Select
                value={website}
                onValueChange={(v) => setWebsite(v as SearchInput["website"])}
              >
                <SelectTrigger id="s-web">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All places</SelectItem>
                  <SelectItem value="with">With a website</SelectItem>
                  <SelectItem value="without">Without a website</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id="s-max" label="Max places per term" error={err("maxPlaces")}>
              <Input
                id="s-max"
                type="number"
                min={1}
                max={1000}
                value={maxPlaces}
                onChange={(e) => setMaxPlaces(e.target.value)}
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
            <Label htmlFor="s-closed">Skip closed places</Label>
          </div>
          {search ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="s-sched"
                label="Schedule"
                hint={`Runs at the scheduled-search time (${settings.data?.sourcing.searchTime ?? "07:00"} IST).`}
              >
                <Select
                  value={schedule}
                  onValueChange={(v) => setSchedule(v as SearchInput["schedule"])}
                >
                  <SelectTrigger id="s-sched" aria-describedby="s-sched-hint">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">Off</SelectItem>
                    <SelectItem value="daily">Daily</SelectItem>
                    <SelectItem value="weekly">Weekly</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {schedule === "weekly" ? (
                <Field id="s-day" label="Day">
                  <Select value={scheduleDay} onValueChange={setScheduleDay}>
                    <SelectTrigger id="s-day">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {days.map((d, i) => (
                        <SelectItem key={d} value={String(i)}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}
            </div>
          ) : (
            <p className="text-13 text-text-muted">New searches start with the schedule off.</p>
          )}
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
  const est = useEstimate(search.id);
  const [pending, setPending] = useState(false);

  async function run() {
    setPending(true);
    try {
      await sourcingApi.run(search.id);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Run started. Prospects appear when Apify finishes, usually in a few minutes.");
      onClose();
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
              <dt className="text-text-muted">Estimated cost</dt>
              <dd className="tabular-nums">{usd(est.data.estimateUsd)}</dd>
              <dt className="text-text-muted">Charge cap for this run</dt>
              <dd className="tabular-nums">{usd(est.data.capUsd)}</dd>
              <dt className="text-text-muted">Used this month</dt>
              <dd className="tabular-nums">
                {usd(est.data.spentUsd)} of {usd(est.data.budgetUsd)}
              </dd>
            </dl>
            {est.data.capLimitsRun ? (
              <InlineAlert tone="info">
                The estimate is above the cap, so Apify stops the run at {usd(est.data.capUsd)} and
                the places found by then are imported.
              </InlineAlert>
            ) : null}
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
                <Badge>
                  {s.schedule === "off"
                    ? "Schedule off"
                    : s.schedule === "daily"
                      ? "Daily"
                      : `Weekly, ${days[s.scheduleDay] ?? ""}`}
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
              <dl className="grid gap-x-6 gap-y-1 text-13 sm:grid-cols-2 lg:grid-cols-4">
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
                  Last run {formatDateTime(s.lastRun.createdAt)} in {s.lastRun.area}:{" "}
                  <span className="tabular-nums">
                    {s.lastRun.created} new, {s.lastRun.duplicates} duplicates,{" "}
                    {s.lastRun.existingContact} existing contacts, {s.lastRun.closedDropped} closed
                    {s.lastRun.chargedUsd !== null ? `, charged ${usd(s.lastRun.chargedUsd)}` : ""}
                  </span>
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
                  {s.prospects} prospects from this search
                </Link>
              ) : null}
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
