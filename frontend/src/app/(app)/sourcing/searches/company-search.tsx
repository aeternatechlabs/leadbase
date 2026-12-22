"use client";

import {
  bands,
  states,
  phoneAttributionLabels,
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
import {
  ArrowLeft,
  Building2,
  UsersRound,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL } from "@/lib/api";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime } from "@/lib/format";
import {
  companySearchApi,
  useCompanyRun,
  useBusinessLines,
  useSourcingAgents,
  useSourcingTeams,
} from "@/lib/sourcing-api";

// Company search v2 (blueprint 17 Dec 2026): one compact form, one total limit, company rows
// with their own phone, name and role. No provider, person or campaign fields.

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;

const COUNTRIES: Record<string, string> = {
  india: "IN",
  "united states": "US",
  usa: "US",
  "united kingdom": "GB",
  uk: "GB",
  singapore: "SG",
  "united arab emirates": "AE",
  uae: "AE",
  canada: "CA",
  australia: "AU",
};

function parseLocation(
  text: string,
): { ok: true; value: CompanySearchDraft["locations"][number] } | { ok: false; error: string } {
  const parts = text
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 2)
    return { ok: false, error: "Enter city and state, for example Bengaluru, Karnataka, India." };
  const city = parts[0] ?? "";
  const state = parts[1] ?? "";
  const rawCountry = parts[2] ?? "India";
  const country = COUNTRIES[rawCountry.toLowerCase()] ?? rawCountry.toUpperCase();
  if (!/^[A-Z]{2}$/.test(country))
    return { ok: false, error: "Use a two-letter country code or a known country name." };
  return { ok: true, value: { country, state, city } };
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
  const [term, setTerm] = useState(d?.term ?? "");
  const [city, setCity] = useState(d?.locations[0]?.city ?? "");
  const [state, setState] = useState(d?.locations[0]?.state ?? "");
  const location =
    city.trim() && state.trim() ? [city, state, d?.locations[0]?.country ?? "IN"].join(", ") : "";
  const [limit, setLimit] = useState(d ? String(d.limit) : "10");
  const [website, setWebsite] = useState<"any" | "listed" | "without">(d?.website ?? "any");
  const [exclude, setExclude] = useState(d?.exclude.join(", ") ?? "");
  const [categories, setCategories] = useState(d?.categories.join(", ") ?? "");
  const [minRating, setMinRating] = useState(
    d && d.minimumRating !== null ? String(d.minimumRating) : "",
  );
  const [more, setMore] = useState(
    Boolean(d && (d.exclude.length || d.categories.length || d.minimumRating !== null)),
  );
  const [busy, setBusy] = useState(false);
  const notes = d?.removed ?? [];
  const [lineTeam, setLineTeam] = useState<{ businessLineId?: string; teamId?: string }>({
    businessLineId: d?.businessLineId,
    teamId: d?.teamId,
  });
  const lines = useBusinessLines();
  const teams = useSourcingTeams();
  const [source, setSource] = useState<NonNullable<CompanySearchDraft["source"]>>(
    original?.source ?? "auto",
  );
  const structured = source === "b2bsearch" || source === "crafter";
  const [conflict, setConflict] = useState<typeof source | null>(null);
  const [jobTitle, setJobTitle] = useState(original?.jobTitle ?? "");
  const [verifyMobiles, setVerify] = useState(false);
  const [refill, setRefill] = useState(false);
  const [threshold, setThreshold] = useState("3");
  const [autoAssign, setAutoAssign] = useState(false);
  const [size, setSize] = useState(
    original?.filters.employeeRanges
      .map((r) => String(r.min) + (r.max ? "-" + String(r.max) : "+"))
      .join(",") ?? "",
  );
  const [industry, setIndustry] = useState(original?.filters.industries.join(", ") ?? "");
  const [pin, setPin] = useState(original?.locations[0]?.pin ?? "");
  const [hq, setHq] = useState(original?.geography === "hq");
  const [named, setNamed] = useState(!!original?.namedRequired);
  const [confirmed, setConfirmed] = useState(original?.sizeMode === "confirmed");
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  const parsed = useMemo(() => parseLocation(location), [location]);
  const limitNumber = Number(limit);
  const limitOk = Number.isInteger(limitNumber) && limitNumber >= 1 && limitNumber <= 100;
  const terms = term
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x.length >= 2);
  const excludeList = exclude
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const categoryList = categories
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 10);
  const ratingNumber = Number(minRating);
  const ratingOk =
    !minRating.trim() || (Number.isFinite(ratingNumber) && ratingNumber >= 1 && ratingNumber <= 5);

  const draft: CompanySearchDraft | null =
    terms.length && parsed.ok && limitOk && ratingOk
      ? {
          ...(lineTeam.businessLineId ? { businessLineId: lineTeam.businessLineId } : {}),
          ...(lineTeam.teamId ? { teamId: lineTeam.teamId } : {}),
          terms,
          locations: [{ ...parsed.value, pin: pin || undefined }],
          policyVersion: 3,
          verifyMobiles,
          source,
          jobTitle,
          refillBelow: refill ? Number(threshold) : undefined,
          autoAssign,
          namedRequired: named,
          geography: hq ? "hq" : "local",
          sizeMode: confirmed ? "confirmed" : "reported",
          companyLimit: limitNumber,
          filters: {
            website,
            employeeRanges: size.trim()
              ? size.split(",").map((x) => {
                  const [lo, hi] = x.trim().split("-");
                  return {
                    min: Number(lo?.replace("+", "")),
                    max: x.endsWith("+") ? null : Number(hi ?? lo),
                  };
                })
              : [],
            industries: industry
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
            exclude: excludeList,
            minimumRating: minRating.trim() ? ratingNumber : null,
            categories: categoryList,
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
  const blocked = !!conflict || !pv || pv.blockers.length > 0 || preview.isError;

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
      className="mb-6 rounded-card border border-border bg-surface p-4 sm:p-6"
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
      <h2 className="mb-5 flex items-center gap-2.5 text-lg font-semibold">
        <Building2 aria-hidden className="size-5 text-primary" />
        Search criteria
      </h2>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-[1.45fr_1fr_1fr]">
        <Field
          id="cs-term"
          label="Business type or keywords"
          error={term && !terms.length ? "Enter at least two letters." : undefined}
        >
          <Input
            id="cs-term"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Machinery manufacturers"
            autoComplete="off"
          />
        </Field>
        <Field id="cs-state" label="State">
          <Input
            list="india-states"
            id="cs-state"
            value={state}
            onChange={(e) => setState(e.target.value)}
            placeholder="Karnataka"
          />
          <datalist id="india-states">
            {Object.values(states).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </Field>
        <Field id="cs-location" label="City or area">
          <Input
            id="cs-location"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="Bengaluru"
          />
        </Field>
        <Field
          id="cs-limit"
          label="Number of leads"

          error={limit && !limitOk ? "Use 1 to 100." : undefined}
        >
          <Input
            id="cs-limit"
            type="number"
            min={1}
            max={100}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            className="tabular-nums"
          />
        </Field>
        <Field id="cs-website" label="Website">
          <Select value={website} onValueChange={(v) => setWebsite(v as typeof website)}>
            <SelectTrigger id="cs-website" aria-label="Website">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any</SelectItem>
              <SelectItem value="listed">Website listed</SelectItem>
              <SelectItem value="without">No website listed</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field id="cs-source" label="Source">
          <Select
            value={source}
            onValueChange={(value) => {
              const next = value as typeof source;
              if (
                (next === "maps" && (size || industry || jobTitle || hq || confirmed)) ||
                ((next === "crafter" || next === "b2bsearch") && (pin || minRating || categories))
              ) {
                setConflict(next);
                return;
              }
              setSource(next);
              setConflict(null);
              if (next === "crafter" || next === "b2bsearch") setHq(true);
            }}
          >
            <SelectTrigger id="cs-source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Automatic</SelectItem>
              <SelectItem value="maps">Google Maps</SelectItem>
              <SelectItem value="crafter">Leads Finder</SelectItem>
              <SelectItem value="b2bsearch">B2B Leads</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {conflict ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-input border border-border bg-subtle p-3 text-13 sm:col-span-2"
          >
            This source cannot use all selected filters.
            <Button
              variant="secondary"
              onClick={() => {
                if (conflict === "maps") {
                  setSize("");
                  setIndustry("");
                  setJobTitle("");
                  setHq(false);
                  setConfirmed(false);
                } else {
                  setPin("");
                  setMinRating("");
                  setCategories("");
                  setHq(true);
                }
                setSource(conflict);
                setConflict(null);
              }}
            >
              Clear incompatible filters
            </Button>
            <Button variant="secondary" onClick={() => setConflict(null)}>
              Cancel
            </Button>
          </div>
        ) : null}
      </div>
      <h2 className="mb-5 mt-6 flex items-center gap-2.5 border-t border-border pt-6 text-lg font-semibold">
        <UsersRound aria-hidden className="size-5 text-primary" />
        Lead assignment
      </h2>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Field id="cs-line" label="Business line">
          <Select
            value={lineTeam.businessLineId || "default"}
            onValueChange={(value) =>
              setLineTeam({ ...lineTeam, businessLineId: value === "default" ? "" : value })
            }
          >
            <SelectTrigger id="cs-line">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Workspace default</SelectItem>
              {lines.data?.lines
                .filter((l) => l.active)
                .map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="cs-team" label="Receiving team">
          <Select
            value={lineTeam.teamId || "default"}
            onValueChange={(value) =>
              setLineTeam({ ...lineTeam, teamId: value === "default" ? "" : value })
            }
          >
            <SelectTrigger id="cs-team">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">My team</SelectItem>
              {teams.data?.teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="mt-6 border-t border-border pt-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-expanded={more}
            aria-controls="cs-advanced-filters"
            className="inline-flex min-h-12 items-center gap-2 rounded-input text-sm font-semibold text-primary hover:underline"
          >
            <ChevronRight
              aria-hidden
              className={cn("size-4 motion-safe:transition-transform", more && "rotate-90")}
            />
            Advanced filters{" "}
            {[
              industry,
              size,
              jobTitle,
              minRating,
              exclude,
              categories,
              pin,
              source !== "auto",
              hq,
              named,
              confirmed,
            ].filter(Boolean).length || ""}
          </button>
          {more ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setConflict(null);
                setVerify(false);
                setRefill(false);
                setAutoAssign(false);
                setSource("auto");
                setJobTitle("");
                setIndustry("");
                setSize("");
                setMinRating("");
                setExclude("");
                setCategories("");
                setPin("");
                setHq(false);
                setNamed(false);
                setConfirmed(false);
              }}
            >
              Reset options
            </Button>
          ) : null}
        </div>
        <Collapse open={more} id="cs-advanced-filters" className="scroll-mt-20">
          <div className="rounded-input bg-subtle/60 px-4 sm:px-6">
            {source !== "maps" ? (
              <fieldset className="min-w-0 border-b border-border py-6">
                <legend className="float-left mb-4 w-full text-base font-semibold">
                  Company and contacts
                </legend>
                <div className="grid clear-both gap-x-6 gap-y-5 sm:grid-cols-2">
                  <Field id="cs-title" label="Job title">
                    <Input
                      id="cs-title"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                    />
                  </Field>
                  <Field id="cs-industry" label="Industry">
                    <Input
                      id="cs-industry"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                    />
                  </Field>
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
                  <CheckLabel>
                    <Checkbox
                      checked={confirmed}
                      onCheckedChange={(checked) => setConfirmed(checked === true)}
                    />
                    Require independently confirmed size
                  </CheckLabel>
                  {source === "auto" ? (
                    <CheckLabel>
                      <Checkbox
                        checked={hq}
                        onCheckedChange={(checked) => setHq(checked === true)}
                      />
                      Match employer headquarters
                    </CheckLabel>
                  ) : null}
                </div>
              </fieldset>
            ) : null}
            <fieldset className="min-w-0 border-b border-border py-6">
              <legend className="float-left mb-4 w-full text-base font-semibold">
                Location and listings
              </legend>
              <div className="grid clear-both gap-x-6 gap-y-5 sm:grid-cols-2">
                {!structured ? (
                  <Field id="cs-pin" label="Postal PIN code" optional>
                    <Input id="cs-pin" value={pin} onChange={(e) => setPin(e.target.value)} />
                  </Field>
                ) : null}
                <Field id="cs-exclude" label="Exclude words" optional hint="Comma separated">
                  <Input
                    id="cs-exclude"
                    value={exclude}
                    onChange={(e) => setExclude(e.target.value)}
                    placeholder="franchise, wholesale"
                  />
                </Field>

                {!structured ? (
                  <>
                    <Field
                      id="cs-categories"
                      label="Google categories"
                      optional
                      hint="Comma separated"
                    >
                      <Input
                        id="cs-categories"
                        value={categories}
                        onChange={(e) => setCategories(e.target.value)}
                        placeholder="Cafe, Bakery"
                      />
                    </Field>
                    <Field
                      id="cs-rating"
                      label="Minimum rating"
                      optional
                      hint="From 1 to 5. Leave blank for any rating."
                      error={minRating && !ratingOk ? "Use a number from 1 to 5." : undefined}
                    >
                      <Input
                        id="cs-rating"
                        type="number"
                        min={1}
                        max={5}
                        step="0.1"
                        value={minRating}
                        onChange={(e) => setMinRating(e.target.value)}
                        className="tabular-nums"
                      />
                    </Field>
                  </>
                ) : null}
              </div>
            </fieldset>
            <CheckLabel>
              <Checkbox checked={named} onCheckedChange={(checked) => setNamed(checked === true)} />
              Require a named person’s mobile
            </CheckLabel>
          </div>
        </Collapse>
      </div>

      <details className="group mt-2 border-t border-border pt-2 text-sm">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-input font-semibold text-primary hover:underline [&::-webkit-details-marker]:hidden">
          <ChevronRight
            aria-hidden
            className="size-4 motion-safe:transition-transform group-open:rotate-90"
          />
          Automation
          <span className="font-normal text-text-muted">{refill || autoAssign ? "On" : "Off"}</span>
        </summary>
        <div className="divide-y divide-border rounded-input bg-subtle/60 px-4">
          <CheckLabel>
            <Checkbox
              checked={verifyMobiles}
              onCheckedChange={(checked) => setVerify(checked === true)}
            />
            Include paid mobile checks
          </CheckLabel>
          <div className="py-2">
            <CheckLabel>
              <Checkbox
                checked={refill}
                onCheckedChange={(checked) => setRefill(checked === true)}
              />
              Repeat paid search when inventory is low
            </CheckLabel>
            {refill ? (
              <div className="ml-8 mt-2 max-w-52 pb-2">
                <Field id="cs-refill-threshold" label="Refill below (businesses)">
                  <Input
                    id="cs-refill-threshold"
                    type="number"
                    value={threshold}
                    min={1}
                    max={100}
                    onChange={(e) => setThreshold(e.target.value)}
                  />
                </Field>
              </div>
            ) : null}
          </div>
          <CheckLabel>
            <Checkbox
              checked={autoAssign}
              onCheckedChange={(checked) => setAutoAssign(checked === true)}
            />
            Assign ready businesses automatically
          </CheckLabel>
        </div>
      </details>
      {pv ? (
        <div className="mt-4 rounded-card border border-border bg-subtle/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-text">Search preview</h3>
              <p className="mt-1 text-13 text-text-muted">
                {pv.plan}
                {pv.line
                  ? ` · ${pv.line.name}${pv.line.websiteRule !== "any" ? ` · ${pv.line.websiteRule === "without" ? "No website listed" : "Website listed"} by line rule` : ""}`
                  : ""}
              </p>
            </div>
            <Button onClick={() => void find()} disabled={blocked || busy}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Search aria-hidden />}
              Search leads
            </Button>
          </div>
          <dl className="mt-4 grid gap-3 border-y border-border py-3 sm:grid-cols-3">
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
            {refill ? "Refill purchases are enabled." : "Automatic refill is off."} Fewer businesses
            may match.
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
                          <dd className="text-text">{pv.request.filters.minimumRating} and up</dd>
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
              </dl>
            </details>
          ) : null}
          {pv.warnings
            .filter((w) => !w.startsWith("Some listings"))
            .map((w) => (
              <p
                key={w}
                className="mt-3 rounded-input border border-warning-border bg-warning-tint px-3 py-2 text-sm text-warning"
              >
                {w}
              </p>
            ))}
          {pv.blockers.slice(0, 1).map((b) => (
            <p
              key={b}
              role="alert"
              className="mt-3 rounded-input border border-danger-border bg-danger-tint px-3 py-2 text-sm text-danger"
            >
              {b}
            </p>
          ))}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-13 text-text-muted">
            Enter a business type and location to preview the cost.
          </p>
          <Button disabled>
            <Search aria-hidden />
            Search leads
          </Button>
        </div>
      )}
      {draft ? (
        <details className="mt-3 text-13">
          <summary>Admin tools</summary>
          <DirectoryImport key={draftKey} draft={draft} />
        </details>
      ) : null}
      {preview.isError ? (
        <div className="mt-3">
          <InlineAlert tone="danger">{preview.error.message}</InlineAlert>
        </div>
      ) : null}
    </section>
  );
}

function PhoneLine({
  row,
  phone,
}: {
  row: CompanyResultRow;
  phone: CompanyResultRow["phones"][number];
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-13">
      <span className="font-medium tabular-nums text-text">{phone.display ?? "No number"}</span>
      <span className="text-text-muted">{phoneAttributionLabels[phone.attribution]}</span>
      {phone.personName ? (
        <span className="text-text">
          {phone.personName}
          {phone.personRole ? ` · ${phone.personRole}` : ""}
        </span>
      ) : (
        <span className="text-text-muted">No person listed</span>
      )}
      {phone.verification !== "reported" ? (
        <Badge tone={phone.verification === "conflict" ? "danger" : "success"}>
          {phone.verification === "conflict" ? "Needs review" : "Confirmed"}
        </Badge>
      ) : null}
      <span className="text-xs text-text-muted">
        {phone.source ?? "Source"}
        {phone.observedAt ? ` · ${formatDateTime(phone.observedAt)}` : ""}
      </span>
      {row.existing ? <Badge>Already in CRM</Badge> : null}
    </li>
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
}: {
  row: CompanyResultRow;
  selected: boolean;
  primary?: string;
  choose?: (id: string) => void;
  onSelect: (v: boolean) => void;
  runId?: string;
  onCorrect?: (
    row: CompanyResultRow,
    effective: "own_site_listed" | "no_own_site_listed",
    evidence: string,
  ) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [evidence, setEvidence] = useState("");
  const [correcting, setCorrecting] = useState(false);

  async function correct(effective: "own_site_listed" | "no_own_site_listed") {
    if (!onCorrect || evidence.trim().length < 2) return;
    setCorrecting(true);
    try {
      await onCorrect(row, effective, evidence.trim());
      setEvidence("");
    } finally {
      setCorrecting(false);
    }
  }
  const top = row.phones.find((p) => p.id === primary) ?? row.phones[0];
  return (
    <li className="border-b border-border last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <Checkbox
          disabled={row.state === "review" || row.assigned}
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
          <Badge>Already assigned</Badge>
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
            {row.phones.filter((p) => p.permitted).length > 1 && !primary
              ? "Choose phone"
              : "Ready to assign"}
          </Badge>
        ) : null}
      </div>
      {open ? (
        <div className="border-t border-border bg-subtle/30 px-4 py-4 sm:px-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <section
              aria-label="Phone numbers"
              className="min-w-0 rounded-input border border-border bg-surface p-3"
            >
              <h3 className="text-sm font-semibold text-text">Phone numbers</h3>
              {row.phones.length ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {row.phones.map((p) => (
                    <PhoneLine key={p.id} row={row} phone={p} />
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
              <h3 className="text-sm font-semibold text-text">Company evidence</h3>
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
                      {e.status}{" "}
                      <span className="text-text-muted">
                        · {e.source} · {formatDateTime(e.observedAt)}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
          {runId && choose
            ? row.phones.map((p) => (
                <PhoneReview
                  key={p.id}
                  phone={p}
                  row={row}
                  runId={runId}
                  choose={choose}
                  primary={primary}
                />
              ))
            : null}
          {row.people.length ? (
            <p className="mt-2 text-13 text-text-muted">
              People:{" "}
              {row.people
                .map((p) => [p.name, p.role].filter(Boolean).join(" · ") || "Name not listed")
                .join("; ")}
            </p>
          ) : null}
          {row.reasons.length ? (
            <p className="mt-1 text-13 text-warning">
              Needs confirmation: {row.reasons.join(", ")}
            </p>
          ) : null}
          {runId && onCorrect ? (
            <div className="mt-4 rounded-input border border-border bg-surface p-3">
              <h3 className="text-sm font-semibold text-text">Correct website status</h3>
              <p className="mt-1 text-13 text-text-muted">
                Add a source and date, then choose the correct status.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,24rem)_auto] sm:items-end">
                <Field id={`ev-${row.id}`} label="Source and date">
                  <Input
                    id={`ev-${row.id}`}
                    value={evidence}
                    onChange={(e) => setEvidence(e.target.value)}
                    placeholder="For example, company site checked 20 Dec"
                    className="max-w-xl"
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={correcting || evidence.trim().length < 2}
                    onClick={() => void correct("own_site_listed")}
                  >
                    Website listed
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={correcting || evidence.trim().length < 2}
                    onClick={() => void correct("no_own_site_listed")}
                  >
                    No website listed
                  </Button>
                </div>
              </div>
              {evidence.trim().length < 2 ? (
                <p className="mt-2 text-13 text-text-muted">
                  Enter the source you checked and the date to enable these actions.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function CompanyResults({ id }: { id: string }) {
  const q = useCompanyRun(id);
  const [tab, setTab] = useState("All retained");
  const [region, setRegion] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [agent, setAgent] = useState("");
  const agents = useSourcingAgents(!!q.data?.batch.unified);
  const request = useRef<{ key: string; sig: string } | null>(null);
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
  const visible = d.rows.filter(
    (r) =>
      (!region || (r.stateCode ?? "unknown") === region) &&
      (tab === "All retained" ||
        (tab === "Ready" && r.eligible) ||
        (tab === "Needs review" && r.state === "review") ||
        (tab === "Assigned" && r.assigned)),
  );
  const matches = visible.filter((r) => r.state === "match");
  const selectable = matches.filter((r) => !r.assigned);
  const allVisibleSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  const review = visible.filter((r) => r.state === "review");
  const running = ["running", "checking"].includes(d.batch.state);
  const chosen = matches.filter((r) => selected.has(r.id));
  const eligible = chosen.filter(
    (r) =>
      r.eligible &&
      r.phones.some(
        (p) =>
          p.permitted &&
          (primary[r.id] === p.id ||
            (!primary[r.id] && r.phones.filter((x) => x.permitted).length === 1)),
      ),
  );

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

  async function release() {
    if (!eligible.length) return;
    setBusy(true);
    try {
      const sig = JSON.stringify([
        id,
        agent,
        eligible.map((r) => [r.id, r.revision, primary[r.id]]),
      ]);
      if (request.current?.sig !== sig) request.current = { sig, key: crypto.randomUUID() };
      const res = await companySearchApi.release(
        id,
        eligible.map((r) => ({
          resultId: r.id,
          phoneId: primary[r.id] ?? r.phones.find((x) => x.permitted)?.id,
          revision: r.revision,
        })),
        d.batch.unified && d.batch.teamId
          ? { teamId: d.batch.teamId, key: request.current.key, agentId: agent || undefined }
          : undefined,
      );
      const added = res.outcomes.filter((o) => o.status === "added").length;
      const held = res.outcomes.filter((o) => o.status !== "added");
      toast.success(
        `${String(added)} added to Prospects${held.length ? `, ${String(held.length)} held: ${held[0]?.reason ?? ""}` : ""}`,
      );
      dialog.current?.close();
      request.current = null;
      setSelected(new Set(held.map((o) => o.resultId)));
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } catch (err) {
      toastError(err);
    } finally {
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
          {d.counts.physical} checked · {d.counts.companies} match · {d.counts.needsReview} need
          review · {d.counts.released} assigned · {d.counts.excluded} skipped ·{" "}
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
        </p>
        <div className="flex flex-wrap items-center gap-2 text-13">
          <SegmentedControl label="Filter company results" className="max-w-full">
            {["All retained", "Ready", "Needs review", "Assigned"].map((name) => (
              <SegmentedItem
                key={name}
                active={tab === name}
                onClick={() => {
                  setTab(name);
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
            {agents.data?.agents
              .filter(
                (a) =>
                  a.team?.id === d.batch.teamId &&
                  a.onDuty &&
                  !a.sourcingPaused &&
                  a.effectiveLineIds.includes(d.search.businessLineId) &&
                  a.role !== "Admin",
              )
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void release()}>
              Confirm assignment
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
            Research only. Check team and manual assignment settings.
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
                        allVisibleSelected
                          ? "Clear visible selection"
                          : "Select all visible companies"
                      }
                      onCheckedChange={(checked) => {
                        setEnrichOpen(false);
                        setSelected(
                          checked === true ? new Set(selectable.map((row) => row.id)) : new Set(),
                        );
                      }}
                    />
                    Select all visible ({selectable.length})
                  </label>
                ) : null}
                <Button
                  variant="secondary"
                  onClick={() => setEnrichOpen((v) => !v)}
                  aria-expanded={enrichOpen}
                  disabled={!chosen.length || running}
                >
                  Look up contact details
                  <span className="text-text-muted">(optional)</span>
                </Button>
                <Button
                  onClick={() => (d.batch.unified ? dialog.current?.showModal() : void release())}
                  disabled={
                    !eligible.length ||
                    busy ||
                    running ||
                    (d.batch.unified && !d.batch.manualEnabled)
                  }
                >
                  {busy ? <Loader2 aria-hidden className="animate-spin" /> : null}
                  {d.batch.unified ? (
                    "Assign"
                  ) : (
                    <>Add {eligible.length || ""} eligible to Prospects</>
                  )}
                </Button>
              </div>
            </div>
            {enrichOpen ? (
              <div className="border-b border-border bg-subtle/40 px-5 py-4 text-13">
                {enrichPreview.isPending ? (
                  <span className="text-text-muted">Checking eligible companies…</span>
                ) : enrichPreview.isError ? (
                  <InlineAlert tone="danger">{enrichPreview.error.message}</InlineAlert>
                ) : enrichPreview.data ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold text-text">Contact details estimate</h3>
                      <span className="text-text-muted">Company phones stay included.</span>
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
              {matches.map((r) => (
                <CompanyRow
                  key={r.id}
                  row={r}
                  runId={id}
                  onCorrect={correct}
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
                ? "No businesses are ready to assign. Check All retained for details."
                : tab === "Assigned"
                  ? "No businesses have been assigned from this search yet."
                  : "No retained businesses in this search. Check the search details below for excluded or duplicate listings."}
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
              {review.map((r) => (
                <CompanyRow
                  key={r.id}
                  row={r}
                  runId={id}
                  onCorrect={correct}
                  selected={false}
                  onSelect={() => undefined}
                />
              ))}
            </ul>
          </section>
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
            <dd>{d.counts.needsReview}</dd>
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
}: {
  row: CompanyResultRow;
  phone: CompanyResultRow["phones"][number];
  runId: string;
  choose: (id: string) => void;
  primary?: string;
}) {
  const qc = useQueryClient();
  const [evidence, setEvidence] = useState("");
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof companySearchApi.network>>>();
  const [busy, setBusy] = useState(false);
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
          evidence,
          effective: action,
        });
      setEvidence("");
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
      <legend>
        {phone.display} · {phone.type} · {phone.network}
        {phone.checkedAt ? " · Checked " + formatDateTime(phone.checkedAt) : ""}
      </legend>
      {phone.permitted ? (
        <label>
          <input
            type="radio"
            name={row.id}
            checked={
              primary === phone.id ||
              (!primary && row.phones.filter((p) => p.permitted).length === 1)
            }
            onChange={() => choose(phone.id)}
          />{" "}
          Primary for Prospects
        </label>
      ) : null}
      {phone.type === "mobile" && ["unchecked", "temporary"].includes(phone.network) ? (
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
        Business association evidence
        <Input
          placeholder="Independent source and date"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {(["confirmed", "conflict", "suppressed"] as const).map((x) => (
          <Button
            size="sm"
            variant="secondary"
            key={x}
            disabled={busy || evidence.trim().length < 2}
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
      {evidence.trim().length < 2 ? (
        <p className="text-text-muted">
          Enter an independent source and date to enable these actions.
        </p>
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
