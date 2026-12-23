import { createHash } from "node:crypto";
import type { Prisma } from "@leadbase/db";
import {
  stateCode,
  COMPANY_V2_ROLLOUT_DEFAULT,
  companyV2RolloutSchema,
  type CompanyResultRow,
  type CompanySearchCounts,
  type CompanySearchDraft,
  type CompanyV2Rollout,
  type WebsiteEvidence,
} from "@leadbase/shared";
import { toE164, phoneType } from "../../lib/phone.js";
import {
  rights,
  hasSourceRights,
  day,
  digest,
  internallyAssignable,
  permitted,
  score,
  resultReadChecks,
  allowedPersonEvidence,
} from "./research.js";
import { sizeDecision, norm } from "./strict.js";
import { websiteDomain } from "./rules.js";

// Company search v2 helpers (blueprint 17 Dec 2026): rollout switch, planning arithmetic,
// Maps place → company result, counts and row shaping. Kept separate from the legacy strict code.

export type Tx = Prisma.TransactionClient;
export type Db = Pick<
  Prisma.TransactionClient,
  "setting" | "sourcingCompanyResult" | "sourcingPhone" | "sourcingPerson" | "prospect" | "company"
>;

export const ROLLOUT_KEY = "sourcing.v2.rollout";
export const V2_QUOTE_TTL_MS = 10 * 60 * 1000;
export const V2_START_FEE_MICRO = 200;

/** An omitted website is covered by the accepted Maps withoutWebsite predicate. */
export function filteredNoWebsite(
  result: {
    sourceKey: string;
    websiteEvidence: string;
    domain: string | null;
    reasons: string[];
    sourceRefs: unknown;
  },
  filteredRunIds: ReadonlySet<string>,
): boolean {
  return (
    result.sourceKey === "maps" &&
    result.websiteEvidence === "unknown" &&
    !result.domain &&
    result.reasons.length === 1 &&
    result.reasons[0] === "website" &&
    Array.isArray(result.sourceRefs) &&
    result.sourceRefs.some((ref: unknown) => {
      if (!ref || typeof ref !== "object" || !("fact" in ref) || !("runId" in ref)) return false;
      return (
        ref.fact === "website" && typeof ref.runId === "string" && filteredRunIds.has(ref.runId)
      );
    })
  );
}

export async function rolloutOf(
  db: Pick<Prisma.TransactionClient, "setting">,
): Promise<CompanyV2Rollout> {
  const row = await db.setting.findUnique({ where: { key: ROLLOUT_KEY } });
  return row
    ? companyV2RolloutSchema.catch(COMPANY_V2_ROLLOUT_DEFAULT).parse(row.value)
    : COMPANY_V2_ROLLOUT_DEFAULT;
}

/** Quotient and remainder split in stable order: 10 over 3 jobs → 4, 3, 3. */
export function splitAllowance(total: number, groups: number): number[] {
  if (groups <= 0) return [];
  const base = Math.floor(total / groups);
  const rest = total % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < rest ? 1 : 0));
}

/** Highest company count whose Maps run still fits the per-run ceiling. */
export function maxCompaniesForCap(
  pricePer1000Usd: number,
  runCapUsd: number,
  startFeeMicro = V2_START_FEE_MICRO,
): number {
  const capMicro = Math.floor(runCapUsd * 1_000_000);
  const perPlace = Math.max(1, Math.round(pricePer1000Usd * 1000));
  if (capMicro < 500_000) return 0;
  return Math.max(0, Math.floor((capMicro - startFeeMicro) / perPlace));
}

/** Maps run cap in whole cents: start fee + places, at least $0.50. */
export function mapsRunCapUsd(places: number, pricePer1000Usd: number): number {
  const estimate = V2_START_FEE_MICRO / 1_000_000 + (places * pricePer1000Usd) / 1000;
  return Math.ceil(Math.max(0.5, estimate) * 100) / 100;
}

export function mapsRunEstimateMicro(places: number, pricePer1000Usd: number): number {
  return Math.round(V2_START_FEE_MICRO + places * pricePer1000Usd * 1000);
}

export const rawHash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** JSON with sorted object keys, so a quote fingerprint never depends on key order. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export type MapsPlace = {
  state?: string | null;
  country?: string | null;
  pin?: string | null;
  locality?: string | null;
  scope?: "local" | "hq" | "residence";
  legalId?: string;
  industry?: string;
  size?: { min: number; max: number | null };
  confirmedSize?: boolean;
  personal?: string;
  person?: string;
  role?: string;
  conflict?: boolean;
  forwarding?: boolean;
  placeId?: string | null;
  title?: string | null;
  categoryName?: string | null;
  categories?: string[] | null;
  phone?: string | null;
  extraPhones?: string[];
  phoneUnformatted?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  totalScore?: number | null;
  reviewsCount?: number | null;
  permanentlyClosed?: boolean | null;
  temporarilyClosed?: boolean | null;
};

export function asMapsPlace(raw: unknown, unified = false): MapsPlace | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title && !(unified && typeof r.placeId === "string" && r.placeId.trim())) return null;
  const str = (k: string) => (typeof r[k] === "string" ? r[k].trim().slice(0, 512) : "");
  return {
    state: str("state") || str("region"),
    country: str("countryCode") || str("country"),
    pin: str("postalCode"),
    locality: str("neighborhood"),
    scope: "local",
    forwarding: r.forwarding === true,
    placeId: str("placeId") || null,
    title: title.slice(0, 240),
    extraPhones: unified
      ? [r.companyPhone, r.company_phone, r.mobile, r.directPhone, r.phones, r.phoneNumbers]
          .flat()
          .filter((v): v is string => typeof v === "string" && v.length < 80)
      : [],
    categoryName: str("categoryName") || null,
    categories: Array.isArray(r.categories)
      ? r.categories.filter((x): x is string => typeof x === "string")
      : null,
    phone: str("phone") || null,
    phoneUnformatted: str("phoneUnformatted") || null,
    website:
      typeof r.website === "string" || r.website === null ? str("website") || null : undefined,
    address: str("address") || null,
    city: str("city") || null,
    totalScore: typeof r.totalScore === "number" ? r.totalScore : null,
    reviewsCount: typeof r.reviewsCount === "number" ? r.reviewsCount : null,
    permanentlyClosed: r.permanentlyClosed === true,
    temporarilyClosed: r.temporarilyClosed === true,
  };
}

export function ownSiteDomain(website: string | null | undefined): string {
  if (!website) return "";
  const d = websiteDomain(website);
  if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d)) return "";
  // Social, directory and mailbox hosts are not an own website.
  return /(^|\.)(facebook|linkedin|instagram|gmail|yahoo|google|justdial|indiamart|youtube|twitter|outlook|wixsite|wordpress|linktr|wa)\./.test(
    d,
  )
    ? ""
    : d;
}

export function websiteEvidenceOf(place: MapsPlace): WebsiteEvidence {
  const own = ownSiteDomain(place.website);
  if (place.website === undefined) return "unknown";
  return own ? "own_site_listed" : "no_own_site_listed";
}

type State = "supported" | "contradicted" | "unknown";
const clean = (s: string) =>
  norm(s)
    .replace(/\bbangalore\b/g, "bengaluru")
    .replace(/\bindia\b/g, "in")
    .replace(/\bbakeries\b/g, "bakery")
    .replace(/\bcafes\b/g, "cafe");
function geography(place: MapsPlace, d: CompanySearchDraft): State {
  if ((place.scope ?? "local") !== (d.geography ?? "local")) return "contradicted";
  const address = " " + clean(place.address ?? "") + " ";
  const decisions = d.locations.map((l) => {
    const pairs = [
      [l.country, place.country],
      [l.state, place.state],
      [l.city, place.city],
      [l.locality, place.locality],
      [l.pin, place.pin ?? place.address?.match(/\b[1-9]\d{5}\b/)?.[0]],
    ];
    let missing = false;
    for (const [wanted, actual] of pairs) {
      if (!wanted) continue;
      if (d.policyVersion === 3 && wanted === l.state && l.country === "IN") {
        const found = stateCode(place.state, place.address);
        if (!found) missing = true;
        else if (found !== stateCode(l.state)) return "contradicted";
        continue;
      }
      if (actual && clean(wanted) !== clean(actual)) return "contradicted";
      if (!actual && !address.includes(" " + clean(wanted) + " ")) missing = true;
    }
    return missing ? "unknown" : "supported";
  });
  return decisions.includes("supported")
    ? "supported"
    : decisions.includes("unknown")
      ? "unknown"
      : "contradicted";
}
function business(place: MapsPlace, terms: string[]): State {
  const category = clean(
    [place.categoryName, ...(place.categories ?? []), place.industry].filter(Boolean).join(" "),
  );
  if (!category) return "unknown";
  if (
    terms.some((t) => {
      const q = clean(t);
      if (/\bmanufactur/.test(q)) {
        const production = /\b(manufactur\w*|production|oem|machining|factory)\b/.test(category);
        if (!production || /\b(dealer|retail|repair only|store)\b/.test(category)) return false;
        return q
          .replace(/\bmanufactur\w*/g, "")
          .trim()
          .split(" ")
          .every(
            (w) =>
              !w ||
              (w === "machinery"
                ? /\b(machinery|machine|machining|cnc)\b/.test(category)
                : (" " + category + " ").includes(" " + w + " ")),
          );
      }
      return (" " + category + " ").includes(" " + q + " ");
    })
  )
    return "supported";
  return "contradicted";
}
export function qualify(place: MapsPlace, d: CompanySearchDraft, rule: "any" | "with" | "without") {
  const facts: Record<string, State> = {
    business: d.policyVersion === 3 ? "supported" : business(place, d.terms),
    geography: geography(place, d),
  };
  if (place.conflict) facts.employer = "unknown";
  if (d.jobTitle)
    facts.position = !place.role
      ? "unknown"
      : d.jobTitle
            .split(",")
            .some((title) => title.trim() && norm(place.role ?? "").includes(norm(title)))
        ? "supported"
        : "contradicted";
  const f = d.filters;
  const website = rule === "with" ? "listed" : rule === "without" ? "without" : f.website;
  const evidence = websiteEvidenceOf(place);
  if (website !== "any")
    facts.website =
      evidence === "unknown"
        ? "unknown"
        : (website === "listed") === (evidence === "own_site_listed")
          ? "supported"
          : "contradicted";
  if (place.permanentlyClosed || place.temporarilyClosed) facts.closed = "contradicted";
  const text =
    " " + norm([place.title, place.categoryName, place.address, place.industry].join(" ")) + " ";
  if (f.exclude.some((t) => text.includes(" " + norm(t) + " "))) facts.exclusion = "contradicted";
  if (f.minimumRating != null)
    facts.rating =
      place.totalScore == null
        ? "unknown"
        : place.totalScore >= f.minimumRating
          ? "supported"
          : "contradicted";
  if (f.categories.length) {
    const cats = [place.categoryName, ...(place.categories ?? [])]
      .filter(Boolean)
      .map((x) => norm(x ?? ""));
    facts.category = !cats.length
      ? "unknown"
      : f.categories.some((c) => cats.includes(norm(c)))
        ? "supported"
        : "contradicted";
  }
  if (f.industries.length)
    facts.industry = !place.industry
      ? "unknown"
      : f.industries.includes(norm(place.industry))
        ? "supported"
        : "contradicted";
  if (f.employeeRanges.length) {
    const size = sizeDecision(f.employeeRanges, place.size ?? null);
    facts.size =
      size === "SIZE_OUTSIDE"
        ? "contradicted"
        : size || (d.sizeMode === "confirmed" && !place.confirmedSize)
          ? "unknown"
          : "supported";
  }
  const domain = ownSiteDomain(place.website);
  if (!place.placeId && !place.legalId && (!place.title || (!domain && !place.address)))
    facts.identity = "unknown";
  return {
    facts,
    domain,
    evidence,
    reasons: Object.keys(facts).filter((k) => facts[k] !== "supported"),
    excluded: Object.values(facts).includes("contradicted"),
  };
}
export function normalizedPhones(place: MapsPlace) {
  return [
    ...new Set(
      [place.phone, place.phoneUnformatted, ...(place.extraPhones ?? [])].flatMap((n) =>
        n ? (toE164(n) ?? []) : [],
      ),
    ),
  ].filter((n) => ["mobile", "landline", "toll_free"].includes(phoneType(n) ?? ""));
}
export async function upsertMapsResult(
  tx: Tx,
  opts: {
    batchId: string;
    runId: string;
    place: MapsPlace;
    draft: CompanySearchDraft;
    lineWebsite: "any" | "with" | "without";
    expiresAt: Date;
    observedAt: Date;
    source: string;
    sourceKey?: string;
    recovery: boolean;
    row: number;
  },
) {
  const { place, observedAt, batchId } = opts;
  const unified = opts.draft.policyVersion === 3;
  const nums = normalizedPhones(place);
  if (unified && !nums.length)
    return { decision: "excluded", resultId: null, duplicate: false, reason: "No usable phone" };
  if (unified && (await tx.suppression.findFirst({ where: { e164: { in: nums } } })))
    return { decision: "excluded", resultId: null, duplicate: false, reason: "Suppressed" };
  const v = qualify(place, opts.draft, opts.lineWebsite);
  const sourceKey = opts.sourceKey ?? "maps";
  const listing = place.placeId
    ? sourceKey === "maps"
      ? place.placeId
      : sourceKey + ":" + place.placeId
    : null;
  const legalKey = place.legalId ? digest(place.legalId.toUpperCase()) : null;
  const name = place.title ?? "";
  const addressKey = name && place.address ? digest(clean(name + " " + place.address)) : null;
  const all = await tx.sourcingCompanyResult.findMany({
    where: {
      batchId,
      OR: [
        ...(listing ? [{ listingIds: { has: listing } }] : []),
        ...(legalKey ? [{ legalKey }] : []),
        ...(v.domain ? [{ domain: v.domain }] : []),
        ...(addressKey ? [{ addressKey }] : []),
      ],
    },
    include: { phones: true },
  });
  const prior =
    all.find((r) => listing && r.listingIds.includes(listing)) ??
    all.find(
      (r) =>
        !!name &&
        clean(r.displayName) === clean(name) &&
        ((legalKey && legalKey === r.legalKey) ||
          (v.domain && r.domain === v.domain) ||
          (addressKey && addressKey === r.addressKey)),
    );
  const reject = (reason: string) => ({
    decision: "excluded",
    resultId: null,
    reason,
    duplicate: false,
  });
  if (v.excluded) {
    if (prior && (v.facts.website === "contradicted" || v.facts.closed === "contradicted"))
      await tx.sourcingCompanyResult.update({
        where: { id: prior.id },
        data: {
          matchState: "review",
          reasons: { push: "Contradictory listing" },
          revision: { increment: 1 },
          expiresAt: new Date(Math.min(+prior.expiresAt, +observedAt + 7 * day)),
        },
      });
    return reject(v.reasons.join(", "));
  }
  const hasPhone =
    nums.some((n) => ["mobile", "landline"].includes(phoneType(n) ?? "") && !place.forwarding) ||
    !!prior?.phones.some((p) => p.phoneType === "landline" || p.phoneType === "mobile");
  if (!unified && !hasPhone && (!v.domain || !opts.recovery || v.reasons.length))
    return reject("No usable phone or recovery key");
  const key =
    prior?.companyKey ??
    (listing
      ? "place:" + listing
      : (addressKey ??
        digest(name + " " + (legalKey ?? v.domain) + " " + opts.runId + " " + String(opts.row))));
  const locations = [
    ...new Set(
      [
        ...((prior?.locations as string[] | undefined) ?? []),
        [place.address, place.city].filter(Boolean).join(", "),
      ].filter(Boolean),
    ),
  ];
  const reasons = [...new Set([...(prior?.reasons ?? []), ...v.reasons])];
  if (
    prior &&
    ((prior.domain && v.domain && prior.domain !== v.domain) ||
      (prior.legalKey && legalKey && prior.legalKey !== legalKey) ||
      clean(prior.displayName) !== clean(name))
  )
    reasons.push("Disputed identity");
  // Later branch observations cannot extend the licence for facts already retained.
  const retentionUntil = new Date(
    Math.min(+opts.expiresAt, +(prior?.retentionUntil ?? opts.expiresAt)),
  );
  const expiresAt = new Date(
    Math.min(
      +retentionUntil,
      +(prior?.expiresAt ?? retentionUntil),
      +observedAt + (hasPhone ? (reasons.length ? 7 : 365) : 1) * day,
    ),
  );
  const facts = Object.entries(v.facts).map(([fact, status]) => ({
    fact,
    status,
    source: opts.source,
    observedAt: observedAt.toISOString(),
    runId: opts.runId,
  }));
  const data = {
    stateCode: stateCode(place.state, place.address) ?? prior?.stateCode,
    businessCountry: place.country ?? prior?.businessCountry,
    businessCity: place.city ?? prior?.businessCity,
    locationEvidence: [
      ...((prior?.locationEvidence ?? []) as Prisma.InputJsonValue[]),
      {
        city: place.city ?? null,
        stateCode: stateCode(place.state, place.address),
        pin: place.pin ?? null,
        locality: place.locality ?? null,
        source: opts.source,
        observedAt: observedAt.toISOString(),
      },
    ],
    displayName: name,
    domain: prior?.domain || v.domain || null,
    website: prior?.website || (v.domain ? "https://" + v.domain : null),
    websiteEvidence: prior?.domain ? "own_site_listed" : v.evidence,
    locations,
    sourceKey,
    legalKey: prior?.legalKey ?? legalKey,
    addressKey: prior?.addressKey ?? addressKey,
    listingIds: [...new Set([...(prior?.listingIds ?? []), ...(listing ? [listing] : [])])],
    namedRequired: !!opts.draft.namedRequired,
    sizeLow: place.size?.min,
    sizeHigh: place.size?.max,
    sizeEvidence: place.size ? (place.confirmedSize ? "confirmed" : "reported") : undefined,
    matchState: reasons.length ? "review" : "match",
    reasons,
    sourceRefs: [...((prior?.sourceRefs ?? []) as Prisma.InputJsonValue[]), ...facts],
    expiresAt,
    retentionUntil,
  };
  const result = await tx.sourcingCompanyResult.upsert({
    where: { batchId_companyKey: { batchId, companyKey: key } },
    create: { batchId, companyKey: key, ...data },
    update: { ...data, revision: { increment: 1 } },
  });
  for (const n of nums) {
    const suppressed = !unified && !!(await tx.suppression.findFirst({ where: { e164: n } }));
    const personal = place.personal === n;
    const person =
      personal && place.person && !suppressed
        ? ((await tx.sourcingPerson.findFirst({
            where: { resultId: result.id, name: place.person, role: place.role },
          })) ??
          (await tx.sourcingPerson.create({
            data: { resultId: result.id, name: place.person, role: place.role },
          })))
        : null;
    await tx.sourcingPhone.upsert({
      where: { resultId_phoneKey: { resultId: result.id, phoneKey: n } },
      create: {
        resultId: result.id,
        phoneKey: n,
        e164: n,
        phoneType: phoneType(n),
        source: opts.source,
        observedAt,
        personId: person?.id,
        attribution: place.forwarding
          ? "forwarding"
          : personal
            ? person
              ? "person"
              : "unknown"
            : "company",
        suppressed,
        expiresAt,
      },
      update: { ...(place.forwarding ? { attribution: "forwarding" } : {}), expiresAt },
    });
  }
  return { decision: data.matchState, resultId: result.id, duplicate: !!prior, reason: null };
}

async function filteredMapsRuns(db: Tx, batchId: string) {
  const batch = await db.sourcingBatch.findUnique({
    where: { id: batchId },
    select: { versionId: true },
  });
  const version =
    batch &&
    (await db.searchVersion.findUnique({
      where: { id: batch.versionId },
      select: { snapshot: true },
    }));
  const snapshot = version?.snapshot as
    { effectiveWebsite?: string; draft?: { policyVersion?: number } } | undefined;
  if (snapshot?.draft?.policyVersion !== 3 || snapshot.effectiveWebsite !== "without")
    return new Set<string>();
  const runs = await db.sourcingRun.findMany({
    where: { batchId, provider: "maps" },
    select: { id: true },
  });
  return new Set(runs.map((run) => run.id));
}

export async function shapeRows(
  db: Tx,
  batchId: string,
  _lineId: string,
  opts: {
    internal?: boolean;
    cursor?: number;
    limit?: number;
    filteredRunIds?: ReadonlySet<string>;
  } = {},
) {
  const now = new Date();
  const all = await db.sourcingCompanyResult.findMany({
    where: { batchId, expiresAt: { gt: now } },
    include: { phones: { orderBy: { createdAt: "asc" } }, people: true },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
  });
  const rows: CompanyResultRow[] = [];
  const access = await rights(db);
  const filteredRunIds = opts.filteredRunIds ?? (await filteredMapsRuns(db, batchId));
  for (let offset = 0; offset < all.length; offset += 500) {
    const group = all.slice(offset, offset + 500);
    const checks = await resultReadChecks(db, group, now);
    for (const r of group) {
      if (!hasSourceRights(access, r.sourceKey)) continue;
      const conflict = checks.conflict(r);
      if (conflict === "Suppressed") continue;
      const phones: CompanyResultRow["phones"] = [];
      let best = null;
      for (const p of r.phones) {
        if (!p.e164 || p.expiresAt <= now || p.suppressed) continue;
        const shared = checks.shared(r, p.e164);
        const person = shared ? undefined : r.people.find((x) => x.id === p.personId);
        const ok =
          !shared &&
          (opts.internal ? internallyAssignable : permitted)(p, r.namedRequired, now) &&
          allowedPersonEvidence(person, p, !!opts.internal);
        if (ok && (!best || p.personId)) best = p;
        phones.push({
          id: p.id,
          display: p.e164,
          type: p.phoneType,
          attribution: shared
            ? "shared"
            : (p.attribution as CompanyResultRow["phones"][number]["attribution"]),
          verification: p.verification as CompanyResultRow["phones"][number]["verification"],
          personName: person?.name ?? null,
          personRole: person?.role ?? null,
          source: p.source,
          observedAt: p.observedAt?.toISOString() ?? null,
          permitted: ok,
          network: p.network,
          checkedAt: p.checkedAt?.toISOString() ?? null,
          validUntil: p.validUntil?.toISOString() ?? null,
        });
      }
      const inferred = filteredNoWebsite(r, filteredRunIds);
      const match = r.matchState === "match" || inferred;
      const eligible = !!best && !conflict && match;
      rows.push({
        id: r.id,
        name: r.displayName || "Business name unavailable",
        city: r.businessCity,
        stateCode: r.stateCode,
        assigned: r.existingProspectIds.length > 0,
        locations: r.locations as string[],
        website: r.website,
        websiteEvidence: (inferred ? "no_own_site_listed" : r.websiteEvidence) as WebsiteEvidence,
        size: r.sizeLow
          ? String(r.sizeLow) +
            "–" +
            String(r.sizeHigh ?? "+") +
            " (" +
            String(r.sizeEvidence) +
            ")"
          : null,
        state: match ? "match" : "review",
        reasons: [
          ...r.reasons.filter((reason) => !inferred || reason !== "website"),
          ...(conflict
            ? [conflict]
            : !best
              ? [
                  phones.length
                    ? "Confirm association and mobile status"
                    : "Awaiting phone recovery",
                ]
              : []),
        ],
        evidence: (r.sourceRefs as CompanyResultRow["evidence"]).filter((x) => x.fact),
        score: eligible ? score(r, best) : null,
        eligible,
        expanded: false,
        revision: r.revision,
        existing: !!conflict,
        phones,
        people: r.people
          .filter((x) =>
            r.phones.some((p) => p.personId === x.id && p.expiresAt > now && !p.suppressed),
          )
          .map((p) => ({ id: p.id, name: p.name, role: p.role })),
      });
    }
  }
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const start = opts.cursor ?? 0;
  return {
    rows: rows.slice(start, start + (opts.limit ?? rows.length)),
    total: rows.length,
    all: rows,
  };
}
export async function countResults(
  db: Tx,
  batchId: string,
  rootRunId: string | null,
  excluded = 0,
  rows?: CompanyResultRow[],
): Promise<CompanySearchCounts> {
  const all = rows ?? (await shapeRows(db, batchId, "")).all;
  const runs = await db.sourcingRun.findMany({ where: { batchId, stage: "discovery" } });
  const matches = all.filter((r) => r.state === "match");
  const waiting = all.filter((r) => !r.assigned && !r.existing && !r.eligible);
  const released = rootRunId ? await db.prospect.count({ where: { runId: rootRunId } }) : 0;
  return {
    eligible: all.filter((r) => r.eligible).length,
    physical: runs.reduce((n, r) => n + r.cursor, 0),
    diagnostics: runs.reduce((n, r) => n + r.diagnosticRows, 0),
    unique: all.length,
    companies: matches.length,
    alreadyInCrm: all.filter((r) => r.existing).length,
    withPhone: matches.filter((r) => r.phones.length).length,
    withNamedPhone: matches.filter((r) => r.phones.some((p) => !!p.personName)).length,
    needsReview: all.length - matches.length,
    needsAction: waiting.length,
    released,
    duplicates: runs.reduce((n, r) => n + r.duplicates, 0),
    excluded,
  };
}
