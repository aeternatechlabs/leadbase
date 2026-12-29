"use client";

import { advancedSourcingEnabled } from "@/lib/sourcing-mode";

import {
  bands,
  COMPANY_LIMIT_MAX,
  COMPANY_TERMS_MAX,
  COMPANY_LOCATIONS_MAX,
  can,
  states,
  phoneAttributionLabels,
  websiteDomain,
  type CompanyResultRow,
  type CompanySearchDraft,
  type LegacySearchDraft,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  Checkbox,
  CheckLabel,
  Collapse,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SegmentedControl,
  SegmentedItem,
  cn,
  controlClass,
  toast,
} from "@leadbase/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, ChevronDown, ChevronRight, Loader2, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL } from "@/lib/api";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { WorkDateField } from "@/components/work-date-field";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime } from "@/lib/format";
import {
  companySearchApi,
  useBusinessLines,
  useCompanyRun,
  useSourcingAgents,
  useSourcingSettings,
  useSourcingTeams,
} from "@/lib/sourcing-api";
import { useMe } from "@/lib/auth";

// Company search v2 (blueprint 17 Dec 2026): one compact form, one total limit, company rows
// with their own phone, name and role. No provider, person or campaign fields.

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
const searchServiceNames = {
  maps: "Google Maps",
  crafter: "Leads Finder",
  b2bsearch: "B2B Leads",
} as const;
const sourceStatusNames = {
  ready: "Ready",
  plan_unavailable: "Not available on the current plan",
  needs_approval: "Approval is needed",
  rates_out_of_date: "Rates need review",
  not_connected: "Provider not connected",
  unavailable: "Unavailable for this workspace",
} as const;
const phoneNetworkLabels: Record<string, string> = {
  unchecked: "Not checked",
  reachable: "Reachable",
  active: "Active",
  inactive: "Inactive",
  invalid: "Invalid number",
  temporary: "Temporary check issue",
  unknown: "Validity unknown",
  timeout: "Check timed out",
  unsupported: "Check unsupported",
};

const COUNTRIES = [
  { code: "IN", name: "India" },
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
  { code: "SG", name: "Singapore" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
];

function parseLocations(
  cityText: string,
  stateText: string,
  countryText = "IN",
): { ok: true; value: CompanySearchDraft["locations"] } | { ok: false; error: string } {
  const selectedStates = stateText
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!selectedStates.length) return { ok: false, error: "Choose at least one state or region." };
  if (selectedStates.length > COMPANY_LOCATIONS_MAX)
    return { ok: false, error: "Choose up to 50 states." };
  const cities = [
    ...new Set(
      cityText
        .split(",")
        .map((city) => city.trim())
        .filter(Boolean),
    ),
  ];
  const country = COUNTRIES.find((item) => item.code === countryText)?.code;
  if (!country) return { ok: false, error: "Choose a supported country." };
  return {
    ok: true,
    value: selectedStates.flatMap((state) =>
      (cities.length ? cities : [""]).map((city) => ({ country, state, city })),
    ),
  };
}

export function CompanySearchForm({
  prefill,
}: {
  prefill?: { draft: LegacySearchDraft; original?: CompanySearchDraft; nonce: number } | null;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const d = prefill?.draft;
  const original = prefill?.original;
  const originalCompanySearch = Boolean(
    advancedSourcingEnabled &&
    original &&
    (original.jobTitle ||
      original.namedRequired ||
      original.geography === "hq" ||
      original.filters.industries.length ||
      original.filters.employeeRanges.length ||
      original.sizeMode === "confirmed"),
  );
  const [source, setSource] = useState<"maps" | "crafter" | "b2bsearch">(
    advancedSourcingEnabled && (original?.source === "crafter" || original?.source === "b2bsearch")
      ? original.source
      : originalCompanySearch
        ? "b2bsearch"
        : "maps",
  );
  const [term, setTerm] = useState(d?.term ?? "");
  const [city, setCity] = useState(
    [...new Set(d?.locations.flatMap((loc) => (loc.city ? [loc.city] : [])) ?? [])].join(", "),
  );
  const [state, setState] = useState(
    [...new Set(d?.locations.map((loc) => loc.state) ?? [])].join(", "),
  );
  const [country, setCountry] = useState(d?.locations[0]?.country ?? "IN");
  const [lineId, setLineId] = useState(d?.businessLineId ?? "");
  const [teamId, setTeamId] = useState<string | null>(d?.teamId ?? null);
  const [limitInput, setLimit] = useState<string | null>(d ? String(d.limit) : null);
  const [website, setWebsite] = useState<"any" | "listed" | "without">(() =>
    originalCompanySearch && d?.website === "without" ? "any" : (d?.website ?? "any"),
  );
  const [exclude, setExclude] = useState(d?.exclude.join(", ") ?? "");
  const [categories, setCategories] = useState(() =>
    originalCompanySearch ? "" : (d?.categories.join(", ") ?? ""),
  );
  const [minRating, setMinRating] = useState(() =>
    originalCompanySearch || !d || d.minimumRating === null ? "" : String(d.minimumRating),
  );
  const [more, setMore] = useState(
    Boolean(
      originalCompanySearch ||
      original?.locations[0]?.pin ||
      (d && (d.exclude.length || d.categories.length || d.minimumRating !== null)),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const notes = d?.removed ?? [];
  const settings = useSourcingSettings();
  const capabilities = settings.data?.capabilities;
  const lines = useBusinessLines();
  const teams = useSourcingTeams();
  const me = useMe();
  const [jobTitle, setJobTitle] = useState(original?.jobTitle ?? "");
  const [size, setSize] = useState(
    original?.filters.employeeRanges
      .map((r) => String(r.min) + (r.max ? "-" + String(r.max) : "+"))
      .join(",") ?? "",
  );
  const [industry, setIndustry] = useState(original?.filters.industries.join(", ") ?? "");
  const [pin, setPin] = useState(originalCompanySearch ? "" : (original?.locations[0]?.pin ?? ""));
  const [named, setNamed] = useState(!!original?.namedRequired);
  const [confirmed, setConfirmed] = useState(original?.sizeMode === "confirmed");
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  const parsed = useMemo(() => parseLocations(city, state, country), [city, state, country]);
  const selectedStates = state
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const defaultLineId = settings.data?.sourcing.defaultLineId ?? "";
  const selectedLineId = lineId || d?.businessLineId || defaultLineId;
  const lineRule =
    lines.data?.lines.find((item) => item.id === selectedLineId)?.websiteRule ?? "any";
  const selectedTeamId =
    me.data?.user.role.name === "Lead gen team lead"
      ? (me.data.user.teamId ?? "")
      : (teamId ?? me.data?.user.teamId ?? "");
  const allowedTeams =
    me.data?.user.role.name === "Lead gen team lead" && me.data.user.teamId
      ? (teams.data?.teams ?? []).filter((item) => item.id === me.data?.user.teamId)
      : (teams.data?.teams ?? []);
  const limitMax = source === "b2bsearch" ? 10_000 : COMPANY_LIMIT_MAX;
  const limit =
    limitInput ?? String(Math.min(limitMax, settings.data?.sourcing.defaultMaxPlaces ?? 10));
  const limitNumber = Number(limit);
  const limitOk = Number.isInteger(limitNumber) && limitNumber >= 1 && limitNumber <= limitMax;
  const terms = term
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const excludeList = exclude
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const categoryList = categories
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const ratingNumber = Number(minRating);
  const ratingOk =
    !minRating.trim() || (Number.isFinite(ratingNumber) && ratingNumber >= 1 && ratingNumber <= 5);
  const companyFiltersActive = source !== "maps";
  const companyLocationError =
    companyFiltersActive && country !== "IN"
      ? "Choose India for this source."
      : source === "crafter" && !city.trim()
        ? "Enter at least one city."
        : undefined;
  const hq = companyFiltersActive;
  const termsMax = source === "b2bsearch" ? 20 : COMPANY_TERMS_MAX;
  const sizeValid = source !== "b2bsearch" || !size.trim() || /^\d+(?:-\d+|\+)$/.test(size.trim());
  const termError = !terms.length
    ? "Enter at least one search keyword."
    : terms.length > termsMax
      ? `Use up to ${termsMax} ${source === "b2bsearch" ? "industries" : "keywords"}.`
      : terms.some((value) => value.length < 2 || value.length > 80)
        ? "Use 2 to 80 characters per keyword."
        : undefined;
  const stateError = !parsed.ok ? parsed.error : undefined;
  const locationLimitError =
    parsed.ok && parsed.value.length > COMPANY_LOCATIONS_MAX
      ? `Use up to ${COMPANY_LOCATIONS_MAX} city and state combinations.`
      : undefined;
  const cityError =
    source === "crafter" && !city.trim() ? "Enter at least one city." : locationLimitError;
  const countryError =
    companyFiltersActive && country !== "IN" ? "Choose India for this source." : undefined;
  const limitError = !limitOk
    ? `Enter a whole number from 1 to ${limitMax.toLocaleString()}.`
    : undefined;
  const ratingError = !ratingOk ? "Enter a rating from 1 to 5." : undefined;
  const sizeError = !sizeValid ? "Enter a single range, such as 51-200 or 5001+." : undefined;

  function fieldError(id: string, error?: string) {
    return touched[id] ? error : undefined;
  }

  function validationProps(id: string, error?: string, hint = true) {
    const visibleError = fieldError(id, error);
    return {
      onBlur: () => setTouched((current) => ({ ...current, [id]: true })),
      "aria-invalid": Boolean(visibleError),
      "aria-describedby": visibleError ? `${id}-error` : hint ? `${id}-hint` : undefined,
    };
  }

  const draft: CompanySearchDraft | null =
    !termError &&
    !companyLocationError &&
    parsed.ok &&
    parsed.value.length <= COMPANY_LOCATIONS_MAX &&
    limitOk &&
    sizeValid &&
    (hq || ratingOk)
      ? {
          terms,
          locations: parsed.value.map((location) => ({
            ...location,
            pin: hq ? undefined : pin || undefined,
          })),
          ...(selectedLineId ? { businessLineId: selectedLineId } : {}),
          teamId: selectedTeamId || null,
          policyVersion: 3,
          source,
          jobTitle: hq ? jobTitle : "",
          namedRequired: hq && named,
          geography: hq ? "hq" : "local",
          sizeMode: hq && confirmed ? "confirmed" : "reported",
          companyLimit: limitNumber,
          filters: {
            website:
              lineRule === "with"
                ? "listed"
                : lineRule === "without"
                  ? "without"
                  : hq && website === "without"
                    ? "any"
                    : website,
            employeeRanges:
              hq && size.trim()
                ? size.split(",").map((x) => {
                    const [lo, hi] = x.trim().split("-");
                    return {
                      min: Number(lo?.replace("+", "")),
                      max: x.endsWith("+") ? null : Number(hi ?? lo),
                    };
                  })
                : [],
            industries: (source === "crafter" ? industry : "")
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
            exclude: excludeList,
            minimumRating: !hq && minRating.trim() ? ratingNumber : null,
            categories: hq ? [] : categoryList,
          },
        }
      : null;
  const draftKey = draft ? JSON.stringify(draft) : "";
  const [settledKey, setSettledKey] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(draftKey), 350);
    return () => clearTimeout(t);
  }, [draftKey]);
  const ready = draft !== null && settledKey === draftKey;

  const preview = useQuery({
    queryKey: ["sourcing", "company-preview", settledKey],
    queryFn: () => companySearchApi.preview(JSON.parse(settledKey) as CompanySearchDraft),
    enabled: ready,
    staleTime: 0,
  });

  const pv = ready ? preview.data : undefined;
  const blocked = !pv || pv.blockers.length > 0 || preview.isError || preview.isFetching;
  const filterCount = [
    industry,
    size,
    jobTitle,
    minRating,
    exclude,
    categories,
    pin,
    named,
    confirmed,
    lineRule === "any" && website !== "any",
  ].filter(Boolean).length;
  const previewMessage = termError
    ? "Enter keywords to get started."
    : stateError
      ? "Select a search location."
      : countryError || cityError || limitError
        ? "Complete your search criteria."
        : sizeError || (!hq && ratingError)
          ? "Check your additional filters."
          : ready && preview.isError
            ? "Unable to load the cost preview."
            : "Calculating cost...";
  const canOpenSettings = me.data && can(me.data.permissions, "sourcing.settings");
  const setupBlocker = pv?.blockers[0]?.match(
    /not enabled yet|Apify|source approval|needs approval|rates|budget|enable one/i,
  );

  async function find() {
    if (!draft || !pv || blocked) return;
    const sig = draftKey;
    if (keyRef.current?.sig !== sig) keyRef.current = { sig, key: `cs-${crypto.randomUUID()}` };
    setBusy(true);
    try {
      const res = await companySearchApi.start({
        ...draft,
        quoteFingerprint: pv.quoteFingerprint,
        idempotencyKey: keyRef.current.key,
      });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      router.push(`/sourcing/searches/run/?id=${res.rootRunId || res.batchId}`);
    } catch (err) {
      toastError(err);
      await preview.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Business search"
      className="@container mb-6 rounded-card border border-border bg-surface p-4 sm:p-6"
    >
      {notes.length ? (
        <div
          role="status"
          className="mt-3 rounded-card border border-border bg-subtle/60 p-3 text-13 text-text-muted"
        >
          <p className="font-medium text-text">Changes from the legacy search</p>
          <ul className="mt-1 list-disc pl-5">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <p className="mt-1">Nothing starts until you click Search leads.</p>
        </div>
      ) : null}
      <h2 className="mb-5 flex items-center gap-2.5 text-lg font-semibold text-text">
        <Building2 aria-hidden className="size-5 text-primary" />
        {advancedSourcingEnabled ? "Search criteria" : "Google Maps search"}
      </h2>
      <div
        className={cn(
          "max-w-md",
          (advancedSourcingEnabled || (capabilities && capabilities.sources[source] !== "ready")) &&
            "mb-5",
        )}
      >
        {advancedSourcingEnabled ? (
          <Field id="cs-source" label="What do you want to find?">
            <select
              id="cs-source"
              className={cn(controlClass, "w-full")}
              value={source}
              onChange={(event) => {
                const next = event.target.value as typeof source;
                setSource(next);
                setTouched({});
                setMore(next !== "maps");
                if (next !== source) setSize("");
                if (next !== "maps") {
                  setCountry("IN");
                  setWebsite((current) => (current === "without" ? "any" : current));
                }
              }}
            >
              <option
                value="maps"
                disabled={!!capabilities && capabilities.sources.maps !== "ready"}
              >
                Local businesses · Google Maps
              </option>
              <option
                value="crafter"
                disabled={!!capabilities && capabilities.sources.crafter !== "ready"}
              >
                Company contacts · Leads Finder
              </option>
              <option
                value="b2bsearch"
                disabled={!!capabilities && capabilities.sources.b2bsearch !== "ready"}
              >
                Phone-ready contacts · B2B Leads
              </option>
            </select>
          </Field>
        ) : null}
        {capabilities && capabilities.sources[source] !== "ready" ? (
          <p role="status" className="mt-2 text-13 text-warning">
            {sourceStatusNames[capabilities.sources[source]]}. Check {searchServiceNames[source]} in
            settings.{" "}
            <Link href="/settings/sourcing/?section=sources" className="font-medium underline">
              Open settings
            </Link>
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-2 items-start gap-x-4 gap-y-5 @min-[860px]:grid-cols-4">
        <div className="min-w-0 col-span-2">
          <Field
            id="cs-term"
            label={source === "b2bsearch" ? "Industries" : "Business type or keywords"}
            error={fieldError("cs-term", termError)}
          >
            <Input
              id="cs-term"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={
                source === "b2bsearch"
                  ? "e.g. Education, Healthcare"
                  : "e.g. Machinery manufacturers"
              }
              autoComplete="off"
              aria-required="true"
              {...validationProps("cs-term", termError)}
            />
          </Field>
        </div>
        <div className="min-w-0 col-span-2 @min-[480px]:col-span-1">
          <Field id="cs-line" label="Business line">
            <select
              id="cs-line"
              className={controlClass}
              value={selectedLineId}
              onChange={(event) => setLineId(event.target.value)}
              disabled={lines.isPending || lines.isError}
            >
              {!selectedLineId ? (
                <option value="">
                  {lines.isPending ? "Loading business lines…" : "Select a business line"}
                </option>
              ) : null}
              {(lines.data?.lines ?? [])
                .filter((item) => item.active)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </Field>
        </div>
        <div className="min-w-0">
          <Field id="cs-limit" label="Number of leads" error={fieldError("cs-limit", limitError)}>
            <Input
              id="cs-limit"
              type="number"
              min={1}
              max={limitMax}
              step={1}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="tabular-nums"
              aria-required="true"
              {...validationProps("cs-limit", limitError, false)}
            />
          </Field>
        </div>
        <div className="min-w-0">
          <Field id="cs-country" label="Country" error={fieldError("cs-country", countryError)}>
            <select
              id="cs-country"
              className={cn(controlClass, "w-full")}
              value={country}
              onChange={(event) => {
                setCountry(event.target.value);
                setState("");
                setTouched((current) => ({ ...current, "cs-state": false, "cs-country": true }));
              }}
              {...validationProps("cs-country", countryError, false)}
            >
              {COUNTRIES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="min-w-0 col-span-2 @min-[480px]:col-span-1 @min-[860px]:col-span-2">
          <Field
            id="cs-state"
            label={country === "IN" ? "States / territories" : "States / regions"}
            error={fieldError("cs-state", stateError)}
          >
            {country === "IN" ? (
              <select
                id="cs-state"
                className={cn(controlClass, !selectedStates.length && "text-text-muted")}
                value=""
                aria-required="true"
                {...validationProps("cs-state", stateError, false)}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next && !selectedStates.includes(next))
                    setState([...selectedStates, next].join(", "));
                }}
              >
                <option value="">
                  {selectedStates.length ? "Add another state" : "Select states"}
                </option>
                {Object.values(states).map((item) => (
                  <option
                    key={item}
                    value={item}
                    disabled={
                      selectedStates.includes(item) ||
                      selectedStates.length >= COMPANY_LOCATIONS_MAX
                    }
                  >
                    {item}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="cs-state"
                value={state}
                onChange={(event) => setState(event.target.value)}
                placeholder="e.g. California, Nevada"
                aria-required="true"
                {...validationProps("cs-state", stateError, false)}
              />
            )}
            {country === "IN" && selectedStates.length ? (
              <ul className="flex flex-wrap gap-1.5" aria-label="Selected states">
                {[...new Set(selectedStates)].map((item) => (
                  <li key={item}>
                    <button
                      type="button"
                      aria-label={`Remove ${item}`}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-input border border-primary/25 bg-primary-tint px-2.5 text-13 font-medium text-primary-ink hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
                      onClick={() => {
                        setState(selectedStates.filter((selected) => selected !== item).join(", "));
                        setTouched((current) => ({ ...current, "cs-state": true }));
                      }}
                    >
                      {item} <X aria-hidden className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>
        </div>
        <div className="min-w-0 col-span-2 @min-[860px]:col-span-1">
          <Field
            id="cs-location"
            label="City or area"
            optional={source !== "crafter"}
            error={fieldError("cs-location", cityError)}
          >
            <Input
              id="cs-location"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={source !== "crafter" ? "All cities" : undefined}
              aria-required={source === "crafter"}
              {...validationProps("cs-location", cityError, false)}
            />
          </Field>
        </div>
      </div>
      <div className="mt-5 border-t border-border">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-expanded={more}
            aria-controls="cs-advanced-filters"
            className="inline-flex min-h-12 items-center gap-2 rounded-input text-sm font-medium text-text hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ChevronRight
              aria-hidden
              className={cn("size-4 motion-safe:transition-transform", more && "rotate-90")}
            />
            More filters & settings{" "}
            {filterCount > 0 ? <Badge tone="neutral">{filterCount}</Badge> : null}
          </button>
          {!more ? (
            <span className="text-13 text-text-muted">
              Team:{" "}
              {selectedTeamId
                ? (allowedTeams.find((item) => item.id === selectedTeamId)?.name ?? "Assigned team")
                : "Unassigned"}
            </span>
          ) : null}
          {more ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setJobTitle("");
                setIndustry("");
                setSize("");
                setMinRating("");
                setExclude("");
                setCategories("");
                setPin("");
                setNamed(false);
                setConfirmed(false);
                setWebsite("any");
                setTouched((current) => ({ ...current, "cs-rating": false, "cs-size": false }));
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        <Collapse open={more} id="cs-advanced-filters" className="scroll-mt-20">
          <div className="rounded-input bg-subtle/60 p-4">
            <div className="grid items-start gap-x-4 gap-y-4 @min-[480px]:grid-cols-2">
              <div className="min-w-0">
                <Field id="cs-team" label="Assign leads to">
                  <select
                    id="cs-team"
                    className={cn(controlClass, "w-full")}
                    value={selectedTeamId}
                    onChange={(event) => setTeamId(event.target.value)}
                    disabled={
                      teams.isPending ||
                      teams.isError ||
                      (allowedTeams.length === 1 && selectedTeamId === allowedTeams[0]?.id)
                    }
                  >
                    <option value="">Unassigned</option>
                    {allowedTeams.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {lineRule === "any" ? (
                <div className="min-w-0">
                  <Field id="cs-website" label="Website">
                    <Select value={website} onValueChange={(v) => setWebsite(v as typeof website)}>
                      <SelectTrigger id="cs-website">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any website status</SelectItem>
                        <SelectItem value="listed">Website listed</SelectItem>
                        <SelectItem value="without" disabled={companyFiltersActive}>
                          No website listed
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              ) : null}
            </div>
            {hq ? (
              <fieldset className="min-w-0 border-b border-border py-6">
                <legend className="float-left mb-4 w-full text-base font-semibold">
                  Company information
                </legend>
                <div className="grid clear-both gap-x-6 gap-y-5 sm:grid-cols-2">
                  <Field id="cs-title" label="Job titles" optional>
                    <Input
                      id="cs-title"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                      placeholder="e.g. Operations Manager, Founder"
                    />
                  </Field>
                  {source === "crafter" ? (
                    <Field id="cs-industry" label="Industries" optional>
                      <Input
                        id="cs-industry"
                        value={industry}
                        onChange={(e) => setIndustry(e.target.value)}
                        placeholder="e.g. Healthcare, Education"
                      />
                    </Field>
                  ) : null}
                  {source === "b2bsearch" ? (
                    <Field
                      id="cs-size"
                      label="Employee count"
                      optional
                      error={fieldError("cs-size", sizeError)}
                    >
                      <Input
                        id="cs-size"
                        value={size}
                        onChange={(event) => setSize(event.target.value)}
                        placeholder="e.g. 51-200"
                        {...validationProps("cs-size", sizeError)}
                      />
                    </Field>
                  ) : (
                    <fieldset className="min-w-0 sm:col-span-2">
                      <legend className="text-sm font-medium">Employee count</legend>
                      <div className="mt-3 grid grid-cols-1 gap-3 min-[410px]:grid-cols-2 lg:grid-cols-4">
                        {bands.map((b) => (
                          <CheckLabel
                            key={b}
                            className="border border-border-strong bg-surface px-3 tabular-nums hover:border-primary has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary-tint"
                          >
                            <Checkbox
                              checked={size.split(",").includes(b)}
                              onCheckedChange={(checked) =>
                                setSize(
                                  [
                                    ...size.split(",").filter((x) => x && x !== b),
                                    ...(checked === true ? [b] : []),
                                  ].join(","),
                                )
                              }
                            />
                            {b}
                          </CheckLabel>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <Field id="cs-company-exclude" label="Exclude words" optional>
                    <Input
                      id="cs-company-exclude"
                      value={exclude}
                      onChange={(event) => setExclude(event.target.value)}
                      placeholder="e.g. franchise, wholesale"
                    />
                  </Field>
                  <CheckLabel>
                    <Checkbox
                      checked={confirmed}
                      onCheckedChange={(checked) => setConfirmed(checked === true)}
                    />
                    Only include independently confirmed employee counts
                  </CheckLabel>
                </div>
              </fieldset>
            ) : null}
            {!hq ? (
              <div className="mt-4 grid items-start gap-x-4 gap-y-4 @min-[480px]:grid-cols-2 @min-[860px]:grid-cols-4">
                <Field id="cs-pin" label={country === "IN" ? "PIN code" : "Postal code"}>
                  <Input
                    id="cs-pin"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    disabled={hq}
                  />
                </Field>
                <Field id="cs-categories" label="Google Maps categories">
                  <Input
                    id="cs-categories"
                    value={categories}
                    onChange={(e) => setCategories(e.target.value)}
                    placeholder="e.g. Cafe, Bakery"
                    disabled={hq}
                  />
                </Field>
                <Field id="cs-exclude" label="Exclude keywords">
                  <Input
                    id="cs-exclude"
                    value={exclude}
                    onChange={(e) => setExclude(e.target.value)}
                    placeholder="e.g. franchise, wholesale"
                  />
                </Field>
                <Field
                  id="cs-rating"
                  label="Minimum rating"
                  error={fieldError("cs-rating", ratingError)}
                >
                  <Input
                    id="cs-rating"
                    type="number"
                    min={1}
                    max={5}
                    step="0.1"
                    value={minRating}
                    onChange={(e) => setMinRating(e.target.value)}
                    placeholder="1–5"
                    className="tabular-nums"
                    disabled={hq}
                    {...validationProps("cs-rating", ratingError)}
                  />
                </Field>
              </div>
            ) : null}
            {hq && original?.namedRequired ? (
              <CheckLabel>
                <Checkbox
                  checked={named}
                  onCheckedChange={(checked) => setNamed(checked === true)}
                />
                Require a named person’s mobile
              </CheckLabel>
            ) : null}
          </div>
        </Collapse>
      </div>

      {pv ? (
        <div className="mt-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-text">Search preview</h3>
              <p className="mt-1 text-13 text-text-muted">
                Search service:{" "}
                {pv.plan === "No source available"
                  ? "Unavailable for this search."
                  : `${searchServiceNames[pv.provider]}.`}
              </p>
            </div>
            <Button onClick={() => void find()} disabled={blocked || busy}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Search aria-hidden />}
              Search leads
            </Button>
          </div>
          {pv.blockers[0] ? (
            <InlineAlert tone="danger" className="mt-3">
              {pv.blockers[0] === "Company search is not enabled yet."
                ? "Lead search is off. A Leadbase admin can turn it on."
                : pv.blockers[0]}
              {setupBlocker && canOpenSettings ? (
                <>
                  {" "}
                  <Link
                    className="font-medium underline"
                    href="/settings/sourcing/?section=sources"
                  >
                    Open Find leads settings
                  </Link>
                </>
              ) : null}
            </InlineAlert>
          ) : null}
          {pv.plan !== "No source available" ? (
            <>
              <dl className="mt-3 grid grid-cols-2 gap-3 rounded-input bg-subtle px-3 py-3 sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium text-text-muted">Search limit</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-text">
                    Up to {pv.effectiveLimit} listings
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-text-muted">Estimated cost</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-text">
                    {usd(pv.estimateMicroUsd + (pv.verification?.maximum ?? 0))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-text-muted">Maximum charge</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-text">
                    {usd(pv.maximumMicroUsd + (pv.verification?.maximum ?? 0))}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-sm text-text-muted">
                Some results may already exist or lack a usable phone.
              </p>
              {pv.filters.length || pv.steps.length ? (
                <details className="mt-3 border-t border-border pt-3">
                  <summary className="min-h-10 cursor-pointer text-sm font-medium text-primary">
                    Cost and search details
                  </summary>
                  <dl className="grid gap-3 pt-2 text-13 sm:grid-cols-2">
                    <div>
                      <dt className="font-medium text-text">Search criteria</dt>
                      <dd className="mt-2">
                        <dl className="grid gap-y-2 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-x-3">
                          <dt className="text-text-muted">Business type</dt>
                          <dd className="break-words text-text">{pv.request.terms.join(", ")}</dd>
                          <dt className="text-text-muted">Location</dt>
                          <dd className="break-words text-text">
                            {pv.request.locations
                              .map((location) =>
                                [location.city, location.state, location.country]
                                  .filter(Boolean)
                                  .join(", "),
                              )
                              .join(" · ")}
                          </dd>
                          <dt className="text-text-muted">Website</dt>
                          <dd className="text-text">
                            {pv.request.filters.website === "without"
                              ? "No website listed"
                              : pv.request.filters.website === "listed"
                                ? "Website listed"
                                : "Any website"}
                            {pv.line?.websiteRule !== "any" ? " · Required by business line" : ""}
                          </dd>
                          {pv.request.filters.minimumRating != null ? (
                            <>
                              <dt className="text-text-muted">Minimum rating</dt>
                              <dd className="text-text">
                                {pv.request.filters.minimumRating} and up
                              </dd>
                            </>
                          ) : null}
                          {pv.request.filters.categories.length ? (
                            <>
                              <dt className="text-text-muted">Categories</dt>
                              <dd className="break-words text-text">
                                {pv.request.filters.categories.join(", ")}
                              </dd>
                            </>
                          ) : null}
                          {pv.request.filters.exclude.length ? (
                            <>
                              <dt className="text-text-muted">Excluded words</dt>
                              <dd className="break-words text-text">
                                {pv.request.filters.exclude.join(", ")}
                              </dd>
                            </>
                          ) : null}
                        </dl>
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium text-text">Cost assumptions</dt>
                      <dd className="mt-2">
                        {pv.steps.length ? (
                          <dl className="grid gap-y-2 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-x-3">
                            {pv.steps.map((step) => (
                              <div key={step.label} className="contents">
                                <dt className="text-text-muted">{step.label}</dt>
                                <dd className="text-text">{step.detail}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <span className="text-text-muted">No additional charges</span>
                        )}
                      </dd>
                    </div>
                    {pv.maximumInr !== null ? (
                      <>
                        <div>
                          <dt className="font-medium text-text">Available account credit</dt>
                          <dd className="mt-1 text-text-muted">
                            {pv.availableMicroUsd === null ? "Unknown" : usd(pv.availableMicroUsd)}
                          </dd>
                        </div>
                        <div>
                          <dt className="font-medium text-text">Monthly estimate</dt>
                          <dd className="mt-1 text-text-muted">
                            ₹{pv.maximumInr} · Rates {pv.rateDate || "pending approval"}
                          </dd>
                        </div>
                      </>
                    ) : null}
                  </dl>
                </details>
              ) : null}
            </>
          ) : null}
          {(!pv.blockers.length ? pv.warnings : [])
            .filter((w) => !w.startsWith("Some listings"))
            .map((w) => (
              <p
                key={w}
                className="mt-3 rounded-input border border-warning-border bg-warning-tint px-3 py-2 text-sm text-warning"
              >
                {w}
              </p>
            ))}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center gap-2 text-13 text-text-muted" role="status">
            {draft && (!ready || preview.isFetching) ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : null}
            <span>{previewMessage}</span>
            {ready && preview.isError ? (
              <Button size="sm" variant="ghost" onClick={() => void preview.refetch()}>
                Retry
              </Button>
            ) : null}
          </div>
          <Button disabled>
            <Search aria-hidden />
            Search leads
          </Button>
        </div>
      )}
      {advancedSourcingEnabled && draft && capabilities?.canManage ? (
        <details className="mt-3 text-13">
          <summary>Admin tools</summary>
          <DirectoryImport key={draftKey} draft={draft} />
        </details>
      ) : null}
      {ready && preview.isError ? (
        <div className="mt-3">
          <InlineAlert tone="danger">{preview.error.message}</InlineAlert>
        </div>
      ) : null}
    </section>
  );
}

function PhoneLine({
  phone,
  showNumber,
}: {
  phone: CompanyResultRow["phones"][number];
  showNumber: boolean;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-13">
      {showNumber ? (
        <span className="font-medium tabular-nums text-text">{phone.display ?? "No number"}</span>
      ) : null}
      <span className="text-text-muted">{phoneAttributionLabels[phone.attribution]}</span>
      {phone.personName ? (
        <span className="text-text">
          {phone.personName}
          {phone.personRole ? ` · ${phone.personRole}` : ""}
        </span>
      ) : null}
      {phone.verification !== "reported" ? (
        <Badge tone={phone.verification === "conflict" ? "danger" : "success"}>
          {phone.verification === "conflict" ? "Association conflict" : "Association confirmed"}
        </Badge>
      ) : null}
      <span className="text-xs text-text-muted">
        {[
          phone.type,
          `Number check: ${phoneNetworkLabels[phone.network] ?? "Unknown status"}`,
          phone.source,
        ]
          .filter(Boolean)
          .join(" · ")}
        {phone.observedAt ? ` · ${formatDateTime(phone.observedAt)}` : ""}
        {phone.checkedAt ? ` · Checked ${formatDateTime(phone.checkedAt)}` : ""}
      </span>
    </div>
  );
}

function CompanyRow({
  row,
  selected,
  primary,
  choose,
  onSelect,
  runId,
  onCorrect,
  allowNetworkCheck = false,
}: {
  row: CompanyResultRow;
  selected: boolean;
  primary?: string;
  choose?: (id: string) => void;
  onSelect: (v: boolean) => void;
  runId?: string;
  allowNetworkCheck?: boolean;
  onCorrect?: (
    row: CompanyResultRow,
    effective: "own_site_listed" | "no_own_site_listed",
    evidence: string,
  ) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [evidenceSource, setEvidenceSource] = useState("");
  const [evidenceDate, setEvidenceDate] = useState("");
  const [correcting, setCorrecting] = useState(false);

  async function correct(effective: "own_site_listed" | "no_own_site_listed") {
    if (!onCorrect || evidenceSource.trim().length < 2 || !evidenceDate) return;
    setCorrecting(true);
    try {
      await onCorrect(row, effective, `${evidenceSource.trim()} · ${evidenceDate}`);
      setEvidenceSource("");
      setEvidenceDate("");
    } finally {
      setCorrecting(false);
    }
  }
  const top = row.phones.find((p) => p.id === primary) ?? row.phones[0];
  return (
    <li className="border-b border-border last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <Checkbox
          disabled={!row.eligible || row.assigned}
          checked={selected}
          onCheckedChange={(v) => onSelect(v === true)}
          aria-label={`Select ${row.name}`}
        />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-[1_1_14rem] items-center gap-2 text-left"
        >
          {open ? (
            <ChevronDown aria-hidden className="size-4 shrink-0 text-text-muted" />
          ) : (
            <ChevronRight aria-hidden className="size-4 shrink-0 text-text-muted" />
          )}
          <span className="min-w-0">
            <span className="block break-words font-medium text-text">{row.name}</span>
            <span className="block break-words text-13 text-text-muted">
              {[row.city, states[row.stateCode as keyof typeof states]]
                .filter(Boolean)
                .join(", ") ||
                row.locations[0] ||
                "—"}
              {row.websiteEvidence === "own_site_listed"
                ? " · Website listed"
                : row.websiteEvidence === "unknown"
                  ? " · Website unknown"
                  : " · No website listed"}
            </span>
          </span>
        </button>
        <div className="min-w-0 text-13 max-sm:ml-14 sm:w-36 lg:w-48">
          {top ? (
            <>
              <span className="block tabular-nums text-text">
                {top.display} {row.phones.length > 1 ? "+" + String(row.phones.length - 1) : ""}
              </span>
              <span className="block truncate text-text-muted">
                {top.personName
                  ? `${top.personName}${top.personRole ? ` · ${top.personRole}` : ""}`
                  : phoneAttributionLabels[top.attribution]}
              </span>
            </>
          ) : (
            <span className="text-text-muted">No phone listed</span>
          )}
        </div>
        {row.assigned ? (
          <Badge>In Prospects</Badge>
        ) : row.existing ? (
          <Badge>Already in CRM</Badge>
        ) : row.state === "review" ? (
          <Badge>
            {row.reasons.some((x) => /website/i.test(x))
              ? "Check website"
              : row.reasons.includes("geography")
                ? "Check location"
                : "Check evidence"}
          </Badge>
        ) : row.eligible ? (
          <Badge>
            {row.phones.filter((p) => p.permitted).length > 1 &&
            !row.phones.some((p) => p.permitted && p.id === primary)
              ? "Choose phone"
              : "Ready to add"}
          </Badge>
        ) : null}
      </div>
      {open ? (
        <div className="border-t border-border bg-subtle/30 px-4 py-4 sm:px-5">
          <details className="rounded-input border border-border bg-surface p-3">
            <summary className="cursor-pointer font-medium text-text">
              Source and review details
            </summary>
            <div className="grid gap-4 lg:grid-cols-2">
              <section
                aria-label="Phone numbers"
                className="min-w-0 rounded-input border border-border bg-surface p-3"
              >
                <h3 className="text-sm font-semibold text-text">Phone numbers</h3>
                {row.phones.length ? (
                  <ul className="mt-2 flex flex-col gap-3">
                    {row.phones.map((p) => (
                      <li
                        key={p.id}
                        className="border-b border-border pb-3 last:border-0 last:pb-0"
                      >
                        <PhoneLine phone={p} showNumber={p.id !== (primary ?? row.phones[0]?.id)} />
                        {runId && choose && !row.existing && !row.assigned ? (
                          <PhoneReview
                            phone={p}
                            row={row}
                            runId={runId}
                            choose={choose}
                            primary={primary}
                            allowNetworkCheck={allowNetworkCheck}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-13 text-text-muted">No phone number is listed.</p>
                )}
              </section>
              <section
                aria-label="Company evidence"
                className="min-w-0 rounded-input border border-border bg-surface p-3"
              >
                <h3 className="text-sm font-semibold text-text">Source details</h3>
                <dl className="mt-2 grid gap-x-3 gap-y-2 text-13 sm:grid-cols-[auto_minmax(0,1fr)]">
                  {row.size ? (
                    <>
                      <dt className="text-text-muted">Employees</dt>
                      <dd className="text-text">{row.size}</dd>
                    </>
                  ) : null}
                  {row.locations.slice(1).map((location, i) => (
                    <div key={location + i} className="contents">
                      <dt className="text-text-muted">Other location</dt>
                      <dd className="break-words text-text">{location}</dd>
                    </div>
                  ))}
                  {row.evidence.map((e, i) => (
                    <div key={i} className="contents">
                      <dt className="text-text-muted">{e.fact}</dt>
                      <dd className="break-words text-text">
                        {e.fact === "website" && row.websiteEvidence === "no_own_site_listed"
                          ? "not listed"
                          : e.status}{" "}
                        <span className="text-text-muted">
                          · {e.source} · {formatDateTime(e.observedAt)}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            </div>
            {row.people.length ? (
              <p className="mt-2 text-13 text-text-muted">
                People:{" "}
                {row.people
                  .map((p) => [p.name, p.role].filter(Boolean).join(" · ") || "Name not listed")
                  .join("; ")}
              </p>
            ) : null}
            {row.reasons.length && !row.existing && !row.assigned ? (
              <p className="mt-1 text-13 text-warning">Needs review: {row.reasons.join(", ")}</p>
            ) : null}
            {runId && onCorrect && !row.existing && !row.assigned ? (
              <div className="mt-4 rounded-input border border-border bg-surface p-3">
                <h3 className="text-sm font-semibold text-text">Correct website status</h3>
                <p className="mt-1 text-13 text-text-muted">
                  Enter the source and date you checked, then choose the status.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,24rem)_12rem_auto] sm:items-end">
                  <Field id={`ev-source-${row.id}`} label="Source">
                    <Input
                      id={`ev-source-${row.id}`}
                      value={evidenceSource}
                      onChange={(e) => setEvidenceSource(e.target.value)}
                      placeholder="For example, company website"
                      className="max-w-xl"
                    />
                  </Field>
                  <Field id={`ev-date-${row.id}`} label="Date checked">
                    <Input
                      id={`ev-date-${row.id}`}
                      type="date"
                      value={evidenceDate}
                      onChange={(e) => setEvidenceDate(e.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={correcting || evidenceSource.trim().length < 2 || !evidenceDate}
                      onClick={() => void correct("own_site_listed")}
                    >
                      Website listed
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={correcting || evidenceSource.trim().length < 2 || !evidenceDate}
                      onClick={() => void correct("no_own_site_listed")}
                    >
                      No website listed
                    </Button>
                  </div>
                </div>
                {evidenceSource.trim().length < 2 || !evidenceDate ? (
                  <p className="mt-2 text-13 text-text-muted">
                    Enter the source and date before saving a correction.
                  </p>
                ) : null}
              </div>
            ) : null}
          </details>
        </div>
      ) : null}
    </li>
  );
}

export function CompanyResults({ id }: { id: string }) {
  const q = useCompanyRun(id);
  const settings = useSourcingSettings();
  const me = useMe();
  const allowNetworkCheck =
    advancedSourcingEnabled && settings.data?.capabilities?.networkCheck === true;
  const [tab, setTab] = useState("Ready");
  const [region, setRegion] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [agent, setAgent] = useState("");
  const [workDay, setWorkDay] = useState("");
  const agents = useSourcingAgents(!!q.data?.batch.unified);
  const request = useRef<{ keys: string[]; sig: string } | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const qc = useQueryClient();
  const [primary, setPrimary] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [enrichOpen, setEnrichOpen] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const enrichPreview = useQuery({
    queryKey: ["sourcing", "enrich-preview", id, [...selected], q.dataUpdatedAt],
    queryFn: () => companySearchApi.enrichmentPreview(id, [...selected]),
    enabled:
      selected.size > 0 && enrichOpen && q.data?.batch.state !== "running" && q.data !== undefined,
    staleTime: 0,
  });

  if (q.isPending) return <ListSkeleton label="Loading company results" rows={5} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const needsReview = (row: CompanyResultRow) => !row.assigned && !row.existing && !row.eligible;
  const visible = d.rows.filter(
    (r) =>
      (!region || (r.stateCode ?? "unknown") === region) &&
      (tab === "All results" ||
        (tab === "Ready" && r.eligible) ||
        (tab === "Needs review" && needsReview(r)) ||
        (tab === "In Prospects" && r.assigned)),
  );
  const matches = visible.filter(
    (r) => r.state === "match" && (tab !== "Needs review" || !needsReview(r)),
  );
  const selectable = matches.filter((r) => r.eligible && !r.assigned);
  const allVisibleSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  const review = visible.filter((r) =>
    tab === "Needs review" ? needsReview(r) : r.state === "review",
  );
  const running = ["running", "checking"].includes(d.batch.state);
  const assignableAgents = (agents.data?.agents ?? []).filter(
    (a) =>
      (!d.batch.teamId || a.team?.id === d.batch.teamId) &&
      !a.sourcingPaused &&
      a.effectiveLineIds.includes(d.search.businessLineId) &&
      a.role !== "Admin",
  );
  const selfCanReceive = assignableAgents.some((a) => a.id === me.data?.user.id);
  const chosen = matches.filter((r) => selected.has(r.id));
  const selectedRows = d.rows.filter((r) => selected.has(r.id));
  const rowDomainCounts = new Map<string, number>();
  for (const row of d.rows) {
    const domain = websiteDomain(row.website);
    if (domain) rowDomainCounts.set(domain, (rowDomainCounts.get(domain) ?? 0) + 1);
  }
  const hasUniqueLookupDomain = selectedRows.some((row) => {
    const domain = websiteDomain(row.website);
    return domain !== null && rowDomainCounts.get(domain) === 1;
  });
  const lookupNeedsWebsite = selectedRows.length > 0 && !hasUniqueLookupDomain;
  const eligible = chosen.filter((row) => {
    if (row.assigned || !row.eligible) return false;
    const permittedPhones = row.phones.filter((phone) => phone.permitted);
    const primaryPhoneId = primary[row.id];
    return primaryPhoneId
      ? permittedPhones.some((phone) => phone.id === primaryPhoneId)
      : permittedPhones.length === 1;
  });

  async function correct(
    row: CompanyResultRow,
    effective: "own_site_listed" | "no_own_site_listed",
    evidence: string,
  ) {
    try {
      await companySearchApi.correctEvidence(id, row.id, {
        target: "website",
        evidence,
        effective,
        revision: row.revision,
      });
      toast.success("Correction saved.");
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } catch (err) {
      toastError(err);
    }
  }

  async function startEnrichment() {
    const pv = enrichPreview.data;
    if (!pv || pv.blockers.length) return;
    setEnrichBusy(true);
    try {
      await companySearchApi.startEnrichment(id, {
        quoteFingerprint: pv.quoteFingerprint,
        resultIds: [...selected],
        idempotencyKey: `enrich-${crypto.randomUUID()}`,
      });
      toast.success("Contact lookup started.");
      setEnrichOpen(false);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } catch (err) {
      toastError(err);
      await enrichPreview.refetch();
    } finally {
      setEnrichBusy(false);
    }
  }

  async function release(assign = false) {
    if (!eligible.length) return;
    setBusy(true);
    try {
      const sig = JSON.stringify([
        id,
        assign,
        agent,
        workDay,
        eligible.map((r) => [r.id, r.revision, primary[r.id]]),
      ]);
      if (request.current?.sig !== sig) request.current = { sig, keys: [] };
      const outcomes: Awaited<ReturnType<typeof companySearchApi.release>>["outcomes"] = [];
      for (let offset = 0; offset < eligible.length; offset += 100) {
        const index = offset / 100;
        const key = request.current.keys[index] ?? crypto.randomUUID();
        request.current.keys[index] = key;
        const res = await companySearchApi.release(
          id,
          eligible.slice(offset, offset + 100).map((r) => ({
            resultId: r.id,
            phoneId: primary[r.id] ?? r.phones.find((x) => x.permitted)?.id,
            revision: r.revision,
          })),
          assign && d.batch.unified
            ? {
                teamId: d.batch.teamId ?? undefined,
                key,
                agentId: agent || undefined,
                workDay: workDay || undefined,
              }
            : undefined,
        );
        outcomes.push(...res.outcomes);
      }
      const added = outcomes.filter((o) => o.status === "added").length;
      const held = outcomes.filter((o) => o.status !== "added");
      const assigned = outcomes.filter((o) => o.assigned).length;
      const routed = assign ? ` ? ${assigned} assigned ? ${added - assigned} in Unassigned` : "";
      toast.success(
        `${String(added)} added to Prospects${routed}${held.length ? `, ${String(held.length)} held: ${held[0]?.reason ?? ""}` : ""}`,
      );
      dialog.current?.close();
      request.current = null;
      setSelected(new Set(held.map((o) => o.resultId)));
    } catch (err) {
      toastError(err);
    } finally {
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      setBusy(false);
    }
  }

  return (
    <>
      <Link
        href="/sourcing/searches/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-primary hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Searches
      </Link>
      <PageHeader
        title={`Results: ${d.search.name}`}
        description={`${d.batch.line?.name ?? "Business line"} · started ${formatDateTime(d.batch.createdAt)}`}
      />
      <div className="flex flex-col gap-4">
        <p role="status" className="text-13 tabular-nums">
          {d.counts.physical} checked · {d.counts.eligible} ready to add · {d.counts.alreadyInCrm}{" "}
          already in CRM · {d.counts.needsAction ?? d.counts.needsReview} need review ·{" "}
          {d.counts.released} added · {d.counts.excluded} skipped ·{" "}
          {!me.data?.user.isGuest ? (
            <a
              className="text-primary underline"
              href={
                API_URL +
                "/api/sourcing/runs/" +
                id +
                "/results.csv?ids=" +
                encodeURIComponent(
                  visible
                    .filter((r) => !selected.size || selected.has(r.id))
                    .map((r) => r.id)
                    .join(","),
                )
              }
            >
              {selected.size ? "Export selected" : "Export new businesses"}
            </a>
          ) : null}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-13">
          <SegmentedControl label="Filter company results" className="max-w-full">
            {["Ready", "Needs review", "In Prospects", "All results"].map((name) => (
              <SegmentedItem
                key={name}
                active={tab === name}
                onClick={() => {
                  setTab(name);
                  setVisibleCount(50);
                  setEnrichOpen(false);
                  setSelected(new Set());
                }}
              >
                {name}
              </SegmentedItem>
            ))}
          </SegmentedControl>
          <select
            aria-label="State"
            className={cn(controlClass, "w-auto max-w-full")}
            value={region}
            onChange={(e) => {
              setRegion(e.target.value);
              setVisibleCount(50);
              setEnrichOpen(false);
              setSelected(new Set());
            }}
          >
            <option value="">All states</option>
            {[...new Set(d.rows.map((r) => r.stateCode ?? "unknown"))].map((c) => (
              <option key={c} value={c}>
                {states[c as keyof typeof states] ?? "Unknown state"}
              </option>
            ))}
          </select>
        </div>
        <dialog
          ref={dialog}
          aria-labelledby="assign-title"
          className="m-auto w-80 rounded-card bg-surface p-5 text-text shadow-lg backdrop:bg-black/30"
        >
          <h2 className="font-semibold" id="assign-title">
            Assign {eligible.length} {eligible.length === 1 ? "business" : "businesses"}
          </h2>
          <select
            aria-label="Assign to"
            className={cn(controlClass, "my-4")}
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
          >
            <option value="">Receiving team · distribute fairly</option>
            {selfCanReceive ? <option value={me.data?.user.id}>Assign to me</option> : null}
            {assignableAgents
              .filter((a) => a.id !== me.data?.user.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          <WorkDateField value={workDay} onChange={setWorkDay} ownerId={agent || undefined} />
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button disabled={busy || workDay === "custom"} onClick={() => void release(true)}>
              Add and assign
            </Button>
          </div>
        </dialog>
        {running ? (
          <InlineAlert tone="info">
            {d.counts.companies} companies found ·{" "}
            {d.batch.state === "checking" ? "Checking numbers" : "Searching"}
          </InlineAlert>
        ) : null}
        {d.runs
          .filter((r) => r.error)
          .map((r) => (
            <InlineAlert key={r.id}>{r.error}</InlineAlert>
          ))}
        {d.batch.unified && !d.batch.manualEnabled ? (
          <InlineAlert tone="info">
            Adding results to Prospects is off. Enable it in Lead sourcing settings.
          </InlineAlert>
        ) : null}
        {matches.length ? (
          <section className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
              <h2 className="text-[15px] font-semibold text-text">
                {matches.length} {matches.length === 1 ? "company" : "companies"}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {selectable.length ? (
                  <label className="inline-flex min-h-11 items-center gap-2 rounded-input px-2 text-13 font-medium text-text hover:bg-subtle">
                    <Checkbox
                      checked={allVisibleSelected}
                      aria-label={
                        allVisibleSelected ? "Clear selection" : "Select all matching companies"
                      }
                      onCheckedChange={(checked) => {
                        setEnrichOpen(false);
                        setSelected(
                          checked === true ? new Set(selectable.map((row) => row.id)) : new Set(),
                        );
                      }}
                    />
                    Select all matching ({selectable.length})
                  </label>
                ) : null}
                {advancedSourcingEnabled ? (
                  <Button
                    variant="secondary"
                    onClick={() => setEnrichOpen((v) => !v)}
                    aria-expanded={enrichOpen}
                    aria-describedby={
                      lookupNeedsWebsite ? "contact-lookup-website-hint" : undefined
                    }
                    disabled={!chosen.length || !hasUniqueLookupDomain || running}
                  >
                    Find named contacts
                  </Button>
                ) : null}
                <Button
                  onClick={() => void release()}
                  disabled={
                    !eligible.length ||
                    busy ||
                    running ||
                    (d.batch.unified && !d.batch.manualEnabled)
                  }
                >
                  {busy ? <Loader2 aria-hidden className="animate-spin" /> : null}
                  Add to Prospects
                </Button>
                {d.batch.unified && d.batch.manualEnabled ? (
                  <Button
                    variant="secondary"
                    disabled={!eligible.length || busy || running}
                    onClick={() => dialog.current?.showModal()}
                  >
                    Add and assign
                  </Button>
                ) : null}
              </div>
            </div>
            {advancedSourcingEnabled && lookupNeedsWebsite ? (
              <p
                id="contact-lookup-website-hint"
                role="status"
                className="border-b border-border px-5 py-2 text-13 text-text-muted"
              >
                Select a business with a unique website to find named contacts. You can still add
                businesses using the number shown.
              </p>
            ) : null}
            {advancedSourcingEnabled && enrichOpen ? (
              <div className="border-b border-border bg-subtle/40 px-5 py-4 text-13">
                {enrichPreview.isPending ? (
                  <span className="text-text-muted">Checking eligible companies…</span>
                ) : enrichPreview.isError ? (
                  <InlineAlert tone="danger">{enrichPreview.error.message}</InlineAlert>
                ) : enrichPreview.data ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold text-text">Contact details estimate</h3>
                      <span className="text-text-muted">Listed phone numbers stay included.</span>
                    </div>
                    <dl className="grid gap-3 rounded-input border border-border bg-surface p-3 sm:grid-cols-3">
                      <div>
                        <dt className="text-text-muted">Companies with unique domains</dt>
                        <dd className="mt-0.5 font-medium text-text">
                          {enrichPreview.data.companies}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-text-muted">Contact rows</dt>
                        <dd className="mt-0.5 font-medium text-text">
                          Up to {enrichPreview.data.maxResults}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-text-muted">Estimated maximum</dt>
                        <dd className="mt-0.5 font-medium text-text">
                          {usd(enrichPreview.data.maximumMicroUsd)}
                        </dd>
                      </div>
                    </dl>
                    {enrichPreview.data.blockers.length ? (
                      <div
                        role="status"
                        className="rounded-input border border-warning-border bg-warning-tint px-3 py-2 text-warning"
                      >
                        <p className="font-medium">
                          Contact lookup is unavailable for this selection.
                        </p>
                        <ul className="mt-1 list-disc pl-5">
                          {enrichPreview.data.blockers.map((blocker) => (
                            <li key={blocker}>{blocker}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => void startEnrichment()}
                        disabled={enrichBusy || enrichPreview.data.blockers.length > 0}
                      >
                        {enrichBusy ? <Loader2 aria-hidden className="animate-spin" /> : null}
                        Look up contacts
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEnrichOpen(false)}>
                        Close
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <ul>
              {matches.slice(0, visibleCount).map((r) => (
                <CompanyRow
                  key={r.id}
                  row={r}
                  runId={id}
                  onCorrect={correct}
                  allowNetworkCheck={allowNetworkCheck}
                  primary={primary[r.id]}
                  choose={(phoneId) => setPrimary({ ...primary, [r.id]: phoneId })}
                  selected={selected.has(r.id)}
                  onSelect={(v) => {
                    setEnrichOpen(false);
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (v) next.add(r.id);
                      else next.delete(r.id);
                      return next;
                    });
                  }}
                />
              ))}
            </ul>
          </section>
        ) : !running && !review.length ? (
          <div className="rounded-card border border-border bg-surface px-5 py-4 text-13 text-text-muted">
            {tab === "Needs review"
              ? "Nothing needs review."
              : tab === "Ready"
                ? "No businesses are ready to add. Check All results for details."
                : tab === "In Prospects"
                  ? "No businesses have been added from this search yet."
                  : "No businesses in this search. Check All results for duplicates and excluded listings."}
            {tab === "Needs review" && d.counts.eligible > 0 ? (
              <button
                type="button"
                className="ml-1 text-primary underline"
                onClick={() => setTab("Ready")}
              >
                View {d.counts.eligible} {d.counts.eligible === 1 ? "business" : "businesses"} in
                Ready
              </button>
            ) : null}
          </div>
        ) : null}
        {review.length ? (
          <section className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            <div className="border-b border-border px-5 py-3">
              <h2 className="text-[15px] font-semibold text-text">
                Needs confirmation ({review.length})
              </h2>
              <p className="text-13 text-text-muted">
                These companies match the search but one requested fact is missing or unclear.
              </p>
            </div>
            <ul>
              {review.slice(0, visibleCount).map((r) => (
                <CompanyRow
                  key={r.id}
                  row={r}
                  runId={id}
                  onCorrect={correct}
                  allowNetworkCheck={allowNetworkCheck}
                  selected={false}
                  onSelect={() => undefined}
                />
              ))}
            </ul>
          </section>
        ) : null}
        {Math.max(matches.length, review.length) > visibleCount ? (
          <Button variant="secondary" onClick={() => setVisibleCount((count) => count + 50)}>
            Show more results
          </Button>
        ) : null}
        <details className="rounded-card border border-border bg-surface px-5 py-3 text-13 shadow-xs">
          <summary className="cursor-pointer font-medium">Quality and costs</summary>
          <div className="mt-3 grid gap-2">
            {d.quality.attribution.map((x, i) => (
              <p key={i}>
                {x.source} · {x.stage} · {x.territory} · {x.physical} rows · {x.diagnostics}{" "}
                diagnostics ·{" "}
                {x.chargedMicro === null
                  ? "reserved $" + String(x.heldMicro / 1e6)
                  : "$" + String(x.chargedMicro / 1e6)}{" "}
                {Object.entries(x.reasons).map(([r, n]) => " · " + r + " " + String(n))}
              </p>
            ))}
            <p>
              {Object.entries(d.quality.phoneTypes)
                .map(([k, n]) => k + " " + String(n))
                .join(" · ")}{" "}
              ·{" "}
              {Object.entries(d.quality.network)
                .map(([k, n]) => k + " " + String(n))
                .join(" · ")}
            </p>
            <p>
              {d.quality.association} confirmed associations · {d.quality.confirmed} qualified ·
              Yield{" "}
              {d.quality.qualifiedYield === null
                ? "unavailable"
                : (100 * d.quality.qualifiedYield).toFixed(1) + "%"}
            </p>
            <p>
              {d.quality.assigned} assigned · {d.quality.connections} connected ·{" "}
              {d.quality.correctBusiness} correct businesses · {d.quality.decisionMaker}{" "}
              decision-makers · {d.quality.wrongNumber} wrong numbers · {d.quality.interested}{" "}
              interested · {d.quality.appointments} appointments · {d.quality.conversions}{" "}
              conversions
            </p>
            <p>
              ₹{d.quality.totalInr} allocated {d.quality.provisional ? "(provisional)" : ""} · Per
              qualified company{" "}
              {d.quality.perConfirmed === null ? "—" : "₹" + d.quality.perConfirmed.toFixed(2)} ·
              Per correct business{" "}
              {d.quality.perCorrectBusiness === null
                ? "—"
                : "₹" + d.quality.perCorrectBusiness.toFixed(2)}
            </p>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void companySearchApi
                  .reviewTime(id, Number(new FormData(e.currentTarget).get("minutes")))
                  .then(() => q.refetch())
                  .catch(toastError);
              }}
            >
              <label>
                Total review minutes
                <Input
                  type="number"
                  min={0}
                  max={6000}
                  name="minutes"
                  defaultValue={d.quality.reviewMinutes}
                />
              </label>
              <Button size="sm" type="submit">
                Save review time
              </Button>
            </form>
          </div>
        </details>
        <details className="rounded-card border border-border bg-surface px-5 py-3 text-13 shadow-xs">
          <summary className="cursor-pointer font-medium text-text">Search details</summary>
          <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
            <dt className="text-text-muted">Requested</dt>
            <dd>{d.batch.requestedLimit} companies</dd>
            <dt className="text-text-muted">Checked up to</dt>
            <dd>{d.batch.effectiveLimit} companies</dd>
            <dt className="text-text-muted">Excluded by filters</dt>
            <dd>{d.counts.excluded}</dd>
            <dt className="text-text-muted">Needs confirmation</dt>
            <dd>{d.counts.needsAction ?? d.counts.needsReview}</dd>
            {d.runs.map((r) => (
              <div key={r.id} className="contents">
                <dt className="text-text-muted">Job {r.area}</dt>
                <dd>
                  {r.status} · {r.placesFound} rows · charged{" "}
                  {r.chargedUsd !== null ? usd(r.chargedUsd * 1_000_000) : "—"}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </>
  );
}

function PhoneReview({
  row,
  phone,
  runId,
  choose,
  primary,
  allowNetworkCheck,
}: {
  row: CompanyResultRow;
  phone: CompanyResultRow["phones"][number];
  runId: string;
  choose: (id: string) => void;
  primary?: string;
  allowNetworkCheck: boolean;
}) {
  const qc = useQueryClient();
  const [evidenceSource, setEvidenceSource] = useState("");
  const [evidenceDate, setEvidenceDate] = useState("");
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof companySearchApi.network>>>();
  const [busy, setBusy] = useState(false);
  const hasEvidence = evidenceSource.trim().length >= 2 && Boolean(evidenceDate);
  async function act(action: "network" | "confirmed" | "conflict" | "suppressed") {
    setBusy(true);
    try {
      if (action === "network") {
        const res = await companySearchApi.network(runId, {
          phoneId: phone.id,
          revision: row.revision,
          quoteFingerprint: plan?.quoteFingerprint,
        });
        if (!plan) {
          setPlan(res);
          return;
        }
      } else
        await companySearchApi.correctEvidence(runId, row.id, {
          target: "phone",
          targetId: phone.id,
          revision: row.revision,
          evidence: `${evidenceSource.trim()} · ${evidenceDate}`,
          effective: action,
        });
      setEvidenceSource("");
      setEvidenceDate("");
      setPlan(undefined);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } catch (err) {
      setPlan(undefined);
      toastError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="mt-3 grid gap-2 text-13">
      <legend>Review phone details</legend>
      {phone.permitted && row.phones.filter((p) => p.permitted).length > 1 ? (
        <label>
          <input
            type="radio"
            name={row.id}
            checked={primary === phone.id}
            onChange={() => choose(phone.id)}
          />{" "}
          Primary for Prospects
        </label>
      ) : null}
      {allowNetworkCheck &&
      phone.type === "mobile" &&
      ["unchecked", "temporary"].includes(phone.network) ? (
        <div>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act("network")}>
            {plan
              ? "Check with " +
                plan.provider +
                " · maximum $" +
                String(plan.maximumMicroUsd / 1000000) +
                " · monthly ₹" +
                String(plan.maximumInr)
              : "Preview mobile check"}
          </Button>
        </div>
      ) : null}
      <label className="flex max-w-xl flex-col gap-1.5">
        Evidence source
        <Input
          placeholder="For example, business website"
          value={evidenceSource}
          onChange={(e) => setEvidenceSource(e.target.value)}
        />
      </label>
      <label className="flex max-w-xl flex-col gap-1.5">
        Date checked
        <Input type="date" value={evidenceDate} onChange={(e) => setEvidenceDate(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        {(["confirmed", "conflict", "suppressed"] as const).map((x) => (
          <Button
            size="sm"
            variant="secondary"
            key={x}
            disabled={busy || !hasEvidence}
            onClick={() => void act(x)}
          >
            {x === "confirmed"
              ? "Confirm association"
              : x === "conflict"
                ? "Flag conflict"
                : "Suppress"}
          </Button>
        ))}
      </div>
      {!hasEvidence ? (
        <p className="text-text-muted">Add the source and date to record this decision.</p>
      ) : null}
    </fieldset>
  );
}
function DirectoryImport({ draft }: { draft: CompanySearchDraft }) {
  const router = useRouter();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof companySearchApi.directory>>>();
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 90000) throw Error("Use a file under 90 KB.");
      const data = JSON.parse(await file.text()) as { source: string; rows: unknown[] };
      const result = await companySearchApi.directory({
        source: data.source,
        rows: data.rows,
        draft,
        quoteFingerprint: preview?.quoteFingerprint,
      });
      if (result.rootRunId) router.push("/sourcing/searches/run/?id=" + result.rootRunId);
      else setPreview(result);
    } catch (err) {
      setPreview(undefined);
      toastError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt-3 text-13">
      <summary className="cursor-pointer">Stage an authorized directory file</summary>
      <p>
        Use approved JSON with source and rows. Each row needs a source ID (placeId), title, scope,
        city, state, country and observation time (observedAt). No CRM records are created.
      </p>
      <label>
        Directory file{" "}
        <input
          type="file"
          accept=".json"
          className="max-w-full"
          disabled={busy}
          onChange={(e) => {
            setFile(e.target.files?.[0]);
            setPreview(undefined);
          }}
        />
      </label>
      {preview ? (
        <p className="my-2 break-words">
          {preview.permission} · {preview.retention} days · ₹{preview.subscriptionInr}/month ·{" "}
          {preview.duplicates} duplicates · {preview.excluded} excluded
          <br />
          {preview.columns.join(", ")}
          <br />
          IDs {preview.sourceIds.join(", ")}
        </p>
      ) : null}
      <Button variant="secondary" size="sm" disabled={busy || !file} onClick={() => void submit()}>
        {preview ? "Apply to research" : "Preview file"}
      </Button>
    </details>
  );
}
