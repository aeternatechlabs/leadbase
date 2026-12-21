"use client";
import { initialStrict, strictSchema } from "@leadbase/shared";
import { StrictFields } from "../b2b";

import {
  effectiveCapMicroUsd,
  filterCount,
  googleCategories,
  maxPlacesForCap,
  runCostMicroUsd,
  searchWebsiteForRule,
  websiteRuleLabels,
} from "@leadbase/shared";
import {
  Button,
  CheckLabel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  cn,
  controlClass,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Loader2, Plus, X } from "lucide-react";
import {
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import {
  sourcingApi,
  useBusinessLines,
  useSourcingSettings,
  type SavedSearch,
  type SearchInput,
} from "@/lib/sourcing-api";

// The New search modal (11 Dec 2026, §3.11): one column, five fieldsets, the estimate in the
// footer. Saved searches are Google Maps searches per business line (MASTER-PLAN §11.5 step 1).

const usd = (n: number) => `$${n.toFixed(2)}`;
const MICRO = 1_000_000;

/** A control's description: its error when there is one, else its hint. */
const describedBy = (id: string, error: string | undefined) =>
  error ? `${id}-error` : `${id}-hint`;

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

/** Splits typed or pasted text into tags: commas and new lines separate them. */
const split = (s: string) =>
  s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * A tag input: Enter, a comma or a multi-line paste make chips. `ordered` adds move up and down
 * buttons, for areas searched in order.
 */
function TagInput({
  id,
  label,
  hint,
  error,
  value,
  onChange,
  draft,
  onDraft,
  placeholder,
  ordered = false,
}: {
  id: string;
  label: string;
  hint: string;
  error?: string;
  value: string[];
  onChange: (v: string[]) => void;
  /** Text typed but not yet a chip; the form adds it on save */
  draft: string;
  onDraft: (v: string) => void;
  placeholder?: string;
  ordered?: boolean;
}) {
  const add = (text: string) => {
    const next = split(text).filter((t) => !value.includes(t));
    if (next.length) onChange([...value, ...next]);
    onDraft("");
  };
  const move = (i: number, by: number) => {
    const next = [...value];
    const [x] = next.splice(i, 1);
    if (x !== undefined) next.splice(i + by, 0, x);
    onChange(next);
  };
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === "Enter" || e.key === ",") && draft.trim()) {
      e.preventDefault();
      add(draft);
    } else if (e.key === "Enter") e.preventDefault();
    else if (e.key === "Backspace" && !draft && value.length && !ordered)
      onChange(value.slice(0, -1));
  }
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text");
    if (/[\n,]/.test(text)) {
      e.preventDefault();
      add(`${draft}${text}`);
    }
  }
  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <div className="flex flex-col gap-2">
        {value.length ? (
          <ul aria-label={label} className={cn("flex gap-2", ordered ? "flex-col" : "flex-wrap")}>
            {value.map((t, i) => (
              <li
                key={t}
                className={cn(
                  "inline-flex items-center gap-1 rounded-input border border-border bg-subtle text-13 text-text",
                  ordered ? "h-8 pl-2.5 pr-1" : "h-7 pl-2.5 pr-1",
                )}
              >
                {ordered ? (
                  <span className="w-5 tabular-nums text-text-muted">{i + 1}.</span>
                ) : null}
                <span className={cn(ordered && "flex-1")}>{t}</span>
                {ordered ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      disabled={i === 0}
                      aria-label={`Move ${t} up`}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      disabled={i === value.length - 1}
                      aria-label={`Move ${t} down`}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                  </>
                ) : null}
                <button
                  type="button"
                  aria-label={`Remove ${t}`}
                  onClick={() => onChange(value.filter((x) => x !== t))}
                  className="inline-flex size-6 items-center justify-center rounded-full text-text-muted hover:bg-border hover:text-text"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <Input
          id={id}
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            if (draft.trim()) add(draft);
          }}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error)}
        />
      </div>
    </Field>
  );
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
  hint,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  terms: string[];
  error?: string;
  hint: string;
}) {
  const id = "s-cats";
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const matches = query
    ? googleCategories.filter((c) => c.includes(query) && !value.includes(c)).slice(0, 12)
    : [];
  const suggested = suggestFor(terms, value);
  const shown = query ? matches : suggested;
  const add = (c: string) => {
    onChange([...value, c]);
    setQ("");
  };
  return (
    <Field id={id} label="Google categories" optional hint={hint} error={error}>
      <div className="flex flex-col gap-2">
        {value.length ? (
          <ul aria-label="Chosen categories" className="flex flex-wrap gap-2">
            {value.map((c) => (
              <li
                key={c}
                className="inline-flex h-7 items-center gap-1 rounded-input border border-border bg-subtle pl-2.5 pr-1 text-13 text-text"
              >
                {c}
                <button
                  type="button"
                  aria-label={`Remove ${c}`}
                  onClick={() => onChange(value.filter((x) => x !== c))}
                  className="inline-flex size-6 items-center justify-center rounded-full text-text-muted hover:bg-border hover:text-text"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <Input
          id={id}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (matches[0]) add(matches[0]);
            }
          }}
          placeholder="Search Google's categories, for example: dental clinic"
          aria-label="Search Google categories"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error)}
        />
        {shown.length ? (
          <div>
            <p className="mb-1 text-13 text-text-muted">
              {query ? "Matching categories" : "Suggested from your search terms"}
            </p>
            <ul className="flex flex-wrap gap-1">
              {shown.map((c) => (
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
      </div>
    </Field>
  );
}

function Section({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left mb-4 w-full text-base font-semibold text-text">{legend}</legend>
      {children}
    </fieldset>
  );
}

const websiteOptions = [
  { value: "all", label: "Any" },
  { value: "with", label: "Yes" },
  { value: "without", label: "No" },
] as const;

export function SearchDialog({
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
  const formRef = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const [strict, setStrict] = useState(search?.strict ?? initialStrict);
  const [b2b, toggle] = useState(Boolean(search?.strict));
  const [name, setName] = useState(search?.name ?? "");
  const [lineId, setLineId] = useState(search?.businessLineId ?? "");
  const [terms, setTerms] = useState<string[]>(search?.searchTerms ?? []);
  const [termDraft, setTermDraft] = useState("");
  const [categories, setCategories] = useState<string[]>(search?.categories ?? []);
  // Empty by default: the user names the areas (11 Dec 2026).
  const [areas, setAreas] = useState<string[]>(search?.areas ?? []);
  const [areaDraft, setAreaDraft] = useState("");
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
  const prices = settings.data?.sourcing;
  const capUsd = prices?.runCapUsd ?? 0;

  // The terms and areas the save sends, including text typed but not yet a chip.
  const allTerms = [...terms, ...split(termDraft).filter((t) => !terms.includes(t))];
  const allAreas = [...areas, ...split(areaDraft).filter((a) => !areas.includes(a))];
  const places = Math.max(0, Math.floor(Number(totalPlaces) || 0));
  const perTerm = Math.max(1, Math.ceil(places / Math.max(1, allTerms.length)));
  const filters = {
    categories,
    website,
    skipClosed,
    minRating: minRating === "any" ? null : Number(minRating),
  };
  // The same maths as the server (shared code), so the limit here is the one a run is sized to.
  const capFit = prices ? maxPlacesForCap(effectiveCapMicroUsd(capUsd), filters, prices) : null;
  const capText =
    capFit === null ? "" : `Your ${usd(capUsd)} cap pays for up to ${String(capFit)}.`;
  const estimate = prices
    ? runCostMicroUsd(
        { ...filters, searchTerms: allTerms.length ? allTerms : [""], maxPlaces: perTerm },
        prices,
      ) / MICRO
    : null;
  const paidFilters = filterCount(filters);

  /** Scrolls to and focuses the first field with an error. */
  function showFirstError() {
    requestAnimationFrame(() => {
      const first = formRef.current?.querySelector<HTMLElement>('[id$="-error"]');
      if (!first) return;
      first.scrollIntoView({ block: "center", behavior: "smooth" });
      const control = formRef.current?.querySelector<HTMLElement>(
        `#${first.id.replace(/-error$/, "")}`,
      );
      control?.focus({ preventScroll: true });
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving.current) return;
    if (b2b && !strictSchema.safeParse(strict).success) {
      toast.error("Check the strict filters and territories.");
      return;
    }
    if (!b2b && capFit !== null && places > capFit) {
      setErrors({
        totalPlaces: [`Your ${usd(capUsd)} cap pays for up to ${String(capFit)} places per run.`],
      });
      showFirstError();
      return;
    }
    setTerms(allTerms);
    setTermDraft("");
    setAreas(allAreas);
    setAreaDraft("");
    const body: SearchInput = {
      name: name.trim(),
      businessLineId: lineId,
      ...(b2b ? { strict } : {}),
      searchTerms: b2b ? [] : allTerms,
      categories: b2b ? [] : categories,
      areas: b2b ? strict.territories : allAreas,
      website,
      totalPlaces: places,
      maxPlaces: perTerm,
      skipClosed,
      minRating: filters.minRating,
      enrichmentRecords: search?.enrichmentRecords ?? 0,
      schedule: "off",
      scheduleDay: 1,
      autoRefill,
    };
    saving.current = true;
    setPending(true);
    try {
      if (search) await sourcingApi.updateSearch(search.id, body);
      else await sourcingApi.createSearch(body);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(search ? "Search saved" : "Search created");
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(err.details);
        showFirstError();
      } else toastError(err);
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  const err = (k: string) => errors[k]?.[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] gap-0 overflow-hidden p-0 sm:max-w-[720px]">
        <DialogHeader className="border-b border-border px-6 pb-4 pt-6">
          <DialogTitle>{search ? "Edit search" : "New search"}</DialogTitle>
          <DialogDescription>
            {b2b
              ? "Filter companies and decision makers within approved territories."
              : "Google Maps places for one business line. Each run searches the next area."}
          </DialogDescription>
        </DialogHeader>
        <form
          ref={formRef}
          onSubmit={(e) => void submit(e)}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="flex flex-col gap-6">
              <Section legend="Basics">
                <Field id="s-name" label="Name" error={err("name")}>
                  <Input
                    id="s-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    aria-invalid={err("name") ? true : undefined}
                    aria-describedby={err("name") ? "s-name-error" : undefined}
                  />
                </Field>
                <Field id="s-line" label="Business line" error={err("businessLineId")}>
                  <Select value={lineId} onValueChange={setLineId}>
                    <SelectTrigger
                      id="s-line"
                      aria-invalid={err("businessLineId") ? true : undefined}
                      aria-describedby={err("businessLineId") ? "s-line-error" : undefined}
                    >
                      <SelectValue placeholder="Choose a business line" />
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
              </Section>

              {!search && (
                <CheckLabel>
                  <input type="checkbox" checked={b2b} onChange={(e) => toggle(e.target.checked)} />
                  Strict B2B
                </CheckLabel>
              )}
              {b2b ? (
                <>
                  <label className="flex flex-col gap-1 text-13">
                    Company website
                    <select
                      className={controlClass}
                      disabled={lockedWebsite}
                      value={website}
                      onChange={(e) => setPicked(e.target.value as SearchInput["website"])}
                    >
                      <option value="all">Any</option>
                      <option value="with">Required</option>
                      <option value="without">Confirmed absent</option>
                    </select>
                  </label>
                  <StrictFields c={strict} set={setStrict} line={lineId} />
                </>
              ) : (
                <>
                  <Section legend="What to search">
                    <TagInput
                      id="s-terms"
                      label="Search terms"
                      hint="As you'd type them in Google Maps. Avoid synonyms."
                      error={err("searchTerms")}
                      value={terms}
                      onChange={setTerms}
                      draft={termDraft}
                      onDraft={setTermDraft}
                      placeholder="For example: manufacturing company"
                    />
                    <CategoryPicker
                      value={categories}
                      onChange={setCategories}
                      terms={allTerms}
                      error={err("categories")}
                      hint={`Optional. Narrows results and adds ${usd(prices?.filterPricePer1000Usd ?? 1)} per 1,000 places.`}
                    />
                  </Section>

                  <Section legend="Where">
                    <TagInput
                      id="s-areas"
                      label="Areas"
                      hint="Searched in this order, one area per run."
                      error={err("areas")}
                      value={areas}
                      onChange={setAreas}
                      draft={areaDraft}
                      onDraft={setAreaDraft}
                      placeholder="For example: Koramangala, Bengaluru, India"
                      ordered
                    />
                    {search?.nextArea ? (
                      <p className="text-13 text-text-muted">Next run: {search.nextArea}</p>
                    ) : null}
                  </Section>

                  <Section legend="Filters">
                    {lockedWebsite ? (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium text-text">Own website</span>
                        <p id="s-web" className="text-13 text-text-muted">
                          Set by the {chosenLine?.name ?? "line"} rule:{" "}
                          {websiteRuleLabels[lineRule]}
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <span id="s-web-label" className="text-sm font-medium text-text">
                          Own website
                        </span>
                        <div
                          role="radiogroup"
                          aria-labelledby="s-web-label"
                          className="inline-flex w-fit rounded-input border border-border-control p-0.5"
                        >
                          {websiteOptions.map((o) => (
                            <button
                              key={o.value}
                              type="button"
                              role="radio"
                              aria-checked={website === o.value}
                              onClick={() => setPicked(o.value)}
                              className={cn(
                                "inline-flex h-7 min-w-14 items-center justify-center rounded-[calc(var(--radius-input)-2px)] px-3 text-13",
                                website === o.value
                                  ? "bg-primary text-on-primary"
                                  : "text-text hover:bg-subtle",
                              )}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <Field id="s-rating" label="Minimum rating" optional>
                      <Select value={minRating} onValueChange={setMinRating}>
                        <SelectTrigger id="s-rating" className="w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">Any rating</SelectItem>
                          {["2", "2.5", "3", "3.5", "4", "4.5"].map((r) => (
                            <SelectItem key={r} value={r}>
                              {Number(r).toFixed(1)} and up
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <Label htmlFor="s-closed">Skip permanently closed places</Label>
                        <p id="s-closed-hint" className="text-13 text-text-muted">
                          Costs extra. Closed places are skipped on import anyway.
                        </p>
                      </div>
                      <Switch
                        id="s-closed"
                        checked={skipClosed}
                        onCheckedChange={setSkipClosed}
                        aria-describedby="s-closed-hint"
                      />
                    </div>
                  </Section>

                  <Section legend="Volume and automation">
                    <Field
                      id="s-max"
                      label="Places per run"
                      hint={`${String(perTerm)} per search term. ${capText}`}
                      error={err("totalPlaces") ?? err("maxPlaces")}
                    >
                      <Input
                        id="s-max"
                        type="number"
                        min={1}
                        max={5000}
                        value={totalPlaces}
                        onChange={(e) => setTotalPlaces(e.target.value)}
                        className="w-40"
                        aria-invalid={err("totalPlaces") || err("maxPlaces") ? true : undefined}
                        aria-describedby={describedBy(
                          "s-max",
                          err("totalPlaces") ?? err("maxPlaces"),
                        )}
                      />
                    </Field>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <Label htmlFor="s-refill">Automatic refill</Label>
                        <p id="s-refill-hint" className="text-13 text-text-muted">
                          Runs the next area at {prices?.searchTime ?? "07:00"} IST on working days
                          when the line is low on prospects.
                        </p>
                        <details className="mt-1 text-13 text-text-muted">
                          <summary className="cursor-pointer text-primary">
                            How refill works
                          </summary>
                          <p className="mt-1">
                            While prospect calls or manual prospect calls are on, Leadbase runs this
                            search when its line has less than {String(prices?.refillDays ?? 2)}{" "}
                            days of prospects for the team. Each area is searched again only after{" "}
                            {String(prices?.areaCooldownDays ?? 90)} days.
                          </p>
                        </details>
                      </div>
                      <Switch
                        id="s-refill"
                        checked={autoRefill}
                        onCheckedChange={setAutoRefill}
                        aria-describedby="s-refill-hint"
                      />
                    </div>
                  </Section>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-3 border-t border-border px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-13 tabular-nums text-text-muted" aria-live="polite">
              {b2b
                ? "Preview capacity and spending before starting"
                : estimate === null
                  ? "Loading the estimate…"
                  : `Estimated ${usd(estimate)} per run · ${places.toLocaleString("en-IN")} places · ${String(paidFilters)} paid ${paidFilters === 1 ? "filter" : "filters"}`}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              {/* Never disabled (§3.11): a second click while saving is ignored. */}
              <Button type="submit" aria-busy={pending || undefined}>
                {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
                Save search
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
