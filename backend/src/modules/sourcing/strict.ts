import {
  parseBand,
  mergeBands,
  type Band,
  type StrictSearch,
  type TerritoryPolicy,
  type B2BPolicy,
  languageSchema,
} from "@leadbase/shared";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { toE164, phoneType } from "../../lib/phone.js";
import { websiteDomain } from "./rules.js";
import { ApifyOutputError } from "../../integrations/apify.js";
export type Snapshot = {
  config: StrictSearch;
  areas: TerritoryPolicy[];
  aliases: B2BPolicy["aliases"];
  website: string;
  line: string;
  mapping: number;
};
export const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\d]+/gu, " ")
    .trim();
export function sizeDecision(bands: Band[], size: Band | null) {
  if (!size) return "SIZE_UNKNOWN";
  if (
    mergeBands(bands).some(
      (b) => b.min <= size.min && (size.max ?? Infinity) <= (b.max ?? Infinity),
    )
  )
    return null;
  return bands.some((b) => b.min <= (size.max ?? Infinity) && size.min <= (b.max ?? Infinity))
    ? "SIZE_PARTIAL"
    : "SIZE_OUTSIDE";
}
export function matchesLanguage(
  t: TerritoryPolicy,
  c: StrictSearch,
  spoken: string[],
  preferred?: string | null,
) {
  const allowed = t.languages.filter((x) => c.languages.includes(x));
  return (
    (!preferred || spoken.includes(preferred)) &&
    (t.bilingual
      ? t.languages.every((x) => spoken.includes(x))
      : !!preferred || allowed.some((x) => spoken.includes(x)))
  );
}
export function cost(p: B2BPolicy, metered: number) {
  return (
    (p.subscription + Math.max(0, metered - p.credits)) *
    p.fx *
    (1 + p.tax / 100) *
    (1 + p.buffer / 100)
  );
}
export const estimate = (p: B2BPolicy, c: StrictSearch, n: number) =>
  p[c.provider].start + (n * (p[c.provider].perThousand + p[c.provider].mobilePerThousand)) / 1000;
// ISO 3166-1 alpha-2 codes. Intl also recognizes non-country regions such as EU.
const countryCodes = new Map<string, string>();
const regions = new Intl.DisplayNames("en", { type: "region" });
for (const code of `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN
BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL
GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM
JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME
MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP
NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD
SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO
TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`
  .trim()
  .split(/\s+/)) {
  countryCodes.set(code.toLowerCase(), code.toLowerCase());
  countryCodes.set(norm(regions.of(code) ?? code), code.toLowerCase());
}

function b2bCountry(country: string) {
  const code = countryCodes.get(norm(country));
  if (!code)
    throw new AppError(
      "validation_failed",
      `Unknown B2BSearch country "${country}". Use an English country name or a two-letter ISO code.`,
    );
  return code;
}

export function buildInput(
  v: Snapshot,
  t: TerritoryPolicy,
  band: Band,
  industry: string,
  n: number,
  domains?: string[],
) {
  const c = v.config;
  const titles = c.roles.flatMap((r) => [r, ...(v.aliases[r] ?? [])]);
  if (c.provider === "crafter") {
    const size = [
      "1-10",
      "11-20",
      "21-50",
      "51-100",
      "101-200",
      "201-500",
      "501-1000",
      "1001-2000",
      "2001-5000",
      "5001-10000",
      "10001+",
    ].filter((x) => sizeDecision([band], parseBand(x)) !== "SIZE_OUTSIDE");
    return {
      fetch_count: n,
      size,
      contact_job_title: titles,
      company_industry: [industry],
      ...(domains ? { company_domain: domains } : { contact_city: [t.city.toLowerCase()] }),
    };
  }
  return {
    companySizeMin: band.min,
    ...(band.max ? { companySizeMax: band.max } : {}),
    jobTitles: titles,
    titleMatch: "word",
    ...(domains
      ? { companyDomains: domains }
      : { countries: [b2bCountry(t.country)], cities: [t.city] }),
    industries: [industry],
    phoneRequired: true,
    maxPerCompany: 1,
    includeSocialLinks: false,
    maxResults: n,
  };
}
export function host(value: string) {
  const h = websiteDomain(value);
  return h &&
    /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h) &&
    !/(^|\.)(facebook|linkedin|instagram|gmail|yahoo|google|justdial|indiamart|youtube|twitter|outlook|wixsite|wordpress|linktr|wa)\./.test(
      h,
    )
    ? h
    : "";
}
/** Provider text is never shown raw: strip URLs, tokens and control characters, then shorten. */
export function providerText(value: unknown, limit = 300): string {
  if (typeof value !== "string") return "";
  return (
    value
      .replace(/apify_api_[\w-]+/gi, "[redacted]")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number redacted]")
      .replace(/[^\s@]+@[^\s@]+/g, "[email redacted]")
      .replace(/https?:\/\/[^\s"<>]+/gi, "[URL redacted]")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim()
      .slice(0, limit)
  );
}

/** Extract a provider-reported count, labelled as provider-reported, never a CRM count. */
function reportedCount(...texts: string[]): number | null {
  for (const t of texts) {
    const m = /\b(\d[\d,]*)\s+(?:people|persons|contacts|profiles|records|leads|results)\b/i.exec(
      t,
    );
    const digits = m?.[1];
    if (digits) {
      const n = Number(digits.replace(/,/g, ""));
      if (Number.isSafeInteger(n) && n >= 0) return n;
    }
  }
  return null;
}

/**
 * Typed provider row (§5, 17 Dec 2026). Providers finish with SUCCEEDED while returning one
 * diagnostic row instead of lead data. Decode that shape before any normalisation:
 * - data: one record to normalise, even when it also carries a note field;
 * - diagnostic: an informational row (provider skipped or noted), never a company;
 * - input_problem: the provider rejected the request (terminal, no import retry);
 * - access_denied: this account's plan cannot use the adapter (terminal, stop the adapter);
 * - error: the actor reported an error instead of data;
 * - malformed: the row is not an object or has an impossible shape;
 * - unsupported: an unknown or future envelope; review before trusting it.
 */
export type Facts = {
  company: string;
  person: string;
  title: string;
  domain: string;
  website: string;
  industry: string;
  size: string;
  city: string;
  state: string;
  country: string;
  locality: string;
  sizeScope: string;
  sizeEvidence: string;
  observedAt: null;
  mobile: string;
  shared: boolean;
  conflict: boolean;
  closed: boolean;
  placeId: string;
};

export type DecodedRow =
  | { kind: "data"; facts: Facts }
  | {
      kind: "diagnostic";
      code: "skipped_no_contact" | "note";
      message: string;
      reportedCount: number | null;
    }
  | { kind: "input_problem"; message: string }
  | { kind: "access_denied"; message: string }
  | { kind: "error"; message: string }
  | { kind: "malformed"; message: string }
  | { kind: "unsupported"; message: string };

export function isPlanDenied(message: string): boolean {
  return /\b(free plan|free-plan|paid (api|plan)|api access|upgrade (your )?plan|subscription required|plan does not include)\b/i.test(
    message,
  );
}

export function decodeRow(raw: unknown, provider: string): DecodedRow {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { kind: "malformed", message: "The source returned a row that is not a record." };
  const r = raw as Record<string, unknown>;
  const note = providerText(r._note ?? r.note);
  const status = typeof r._status === "string" ? r._status.trim().toLowerCase() : "";
  const errorText = providerText(
    typeof r._error === "string"
      ? r._error
      : typeof r.error === "string"
        ? r.error
        : typeof r.error === "object" && r.error !== null
          ? ((r.error as { message?: unknown }).message ?? "")
          : "",
  );
  // Observed envelope: {"_status":"input_problem","_input":{},"_error":"…"}. `_input` is
  // never stored or echoed. A row that also carries a company is still data with a warning.
  if (status === "input_problem") {
    if (hasCompany(r, provider)) return normalizeData(r, provider);
    return {
      kind: "input_problem",
      message: errorText || "The source rejected the request input.",
    };
  }
  if (status === "skipped_no_contact") {
    if (hasCompany(r, provider)) return normalizeData(r, provider);
    return {
      kind: "diagnostic",
      code: "skipped_no_contact",
      message: note || "The source skipped a contact it could not verify.",
      reportedCount: reportedCount(note, errorText),
    };
  }
  if (status && !["ok", "success", "succeeded", "data", "item"].includes(status)) {
    if (hasCompany(r, provider)) return normalizeData(r, provider);
    if (/error|fail|problem|invalid|rejected/.test(status))
      return {
        kind: isPlanDenied(errorText || note) ? "access_denied" : "input_problem",
        message: errorText || note || "The source rejected the request.",
      };
    return {
      kind: "unsupported",
      message: `Unknown provider status "${providerText(status, 40)}".`,
    };
  }
  if (r.error) {
    const message = errorText || "Actor returned an error instead of lead data.";
    return { kind: isPlanDenied(message) ? "access_denied" : "error", message };
  }
  if (r.type === "skipped_no_contact" || r.skipped_no_contact) {
    if (hasCompany(r, provider)) return normalizeData(r, provider);
    return {
      kind: "diagnostic",
      code: "skipped_no_contact",
      message: note || "The source skipped a contact it could not verify.",
      reportedCount: reportedCount(note),
    };
  }
  if (!hasCompany(r, provider)) {
    // A bare note is informational; a note beside real data keeps the data (handled above).
    if (note)
      return {
        kind: "diagnostic",
        code: "note",
        message: note,
        reportedCount: reportedCount(note),
      };
    return { kind: "unsupported", message: "The source returned a row with no recognised fields." };
  }
  return normalizeData(r, provider);
}

function hasCompany(r: Record<string, unknown>, provider: string): boolean {
  const maps = provider === "maps",
    cc = provider === "crafter";
  const str = (k: string) => {
    const v = r[k];
    return typeof v === "string" && v.trim().length > 0;
  };
  if (maps) return str("title") || str("placeId");
  return str(cc ? "company_name" : "companyName") || str(cc ? "full_name" : "fullName");
}

function normalizeData(r: Record<string, unknown>, provider: string): DecodedRow {
  const get = (k: string) => (typeof r[k] === "string" ? r[k].trim().slice(0, 500) : "");
  const maps = provider === "maps",
    cc = provider === "crafter";
  const field = (a: string, b: string) => get(cc ? a : b);
  const company = maps ? get("title") : field("company_name", "companyName");
  const person = field("full_name", "fullName");
  if (!company && !person) throw Error("Provider contract changed");
  const size = r[cc ? "company_size" : "companySize"];
  if (size != null && typeof size !== "number" && typeof size !== "string")
    throw Error("Unexpected size field");
  const url = maps ? get("website") : field("company_website", "companyWebsite");
  const domain = host(field("company_domain", "companyDomain")) || host(url);
  const phone = maps ? "" : field("mobile_number", "phone");
  const mobile = /^\+?[\d ().-]+$/.test(phone) ? toE164(phone) : null;
  if (!maps && r._employerUnconfirmed != null && typeof r._employerUnconfirmed !== "boolean")
    throw Error("Unexpected employment flag");
  return {
    kind: "data",
    facts: {
      company,
      person,
      title: field("job_title", "jobTitle"),
      domain,
      website:
        host(url) && !url.includes("@") ? (/^https?:\/\//i.test(url) ? url : "https://" + url) : "",
      industry: field("industry", "companyIndustry"),
      size: typeof size === "string" || typeof size === "number" ? String(size) : "",
      city: maps ? get("city") : field("company_city", "companyCity"),
      state: field("company_state", "companyRegion"),
      country: field("company_country", "companyCountry"),
      locality: cc ? get("company_postal_code") : "",
      sizeScope: "employer",
      sizeEvidence: size == null ? "unknown" : cc ? "reported" : "estimate",
      observedAt: null,
      mobile: mobile && mobile.startsWith("+91") && phoneType(mobile) === "mobile" ? mobile : "",
      shared: !!mobile && mobile === toE164(get("company_phone")),
      conflict: r._employerUnconfirmed === true || !!(domain && host(url) && domain !== host(url)),
      closed: r.permanentlyClosed === true || r.temporarilyClosed === true,
      placeId: maps ? get("placeId") : "",
    },
  };
}

/** Legacy helper kept for existing callers and tests: data or null; Actor errors throw. */
export function normalizeRow(raw: unknown, provider: string): Facts | null {
  const d = decodeRow(raw, provider);
  if (d.kind === "data") return d.facts;
  if (d.kind === "error" || d.kind === "access_denied") throw new ApifyOutputError(d.message);
  if (d.kind === "diagnostic") return null;
  throw new ApifyOutputError(d.message);
}
export const proofSchema = z.object({
  reference: z.string().trim().min(5).max(400),
  date: z.iso.date(),
  size: z.number().int().positive(),
  city: z.string(),
  state: z.string(),
  country: z.string(),
  locality: z.string(),
  active: z.boolean(),
  absent: z.boolean(),
  founded: z.iso.date().nullable(),
  language: languageSchema.nullable(),
  employment: z.literal(true),
  role: z.literal(true),
  ownership: z.literal(true),
});
export type Proof = z.infer<typeof proofSchema>;
export function evaluate(
  f: Facts,
  v: Snapshot,
  t: TerritoryPolicy,
  band: Band,
  industry: string,
  proof?: Proof,
) {
  const c = v.config,
    fail: string[] = [],
    review: string[] = [];
  const check = (condition: boolean, reason: string) => {
    if (!condition) fail.push(reason);
  };
  const size = parseBand(f.size);
  const issue = sizeDecision([band], size);
  if (issue === "SIZE_OUTSIDE") fail.push(issue);
  if (proof) {
    check(!size || !sizeDecision([size], parseBand(proof.size)), "SIZE_CONFLICT");
    check(!sizeDecision([band], parseBand(proof.size)), "SIZE_OUTSIDE");
  } else if (issue) review.push(issue);
  if (!proof && (c.confirmed || band.min === band.max || (t.locality && t.locality !== f.locality)))
    review.push("CONFIRMATION_REQUIRED");
  check(!!norm(f.company) && !f.conflict, "IDENTITY_CONFLICT");
  check(!f.closed, "CLOSED");
  if (c.activeRequired && !proof?.active) review.push("ACTIVE_UNKNOWN");
  if (!f.domain && !proof) review.push("EMPLOYER_UNKNOWN");
  if (!f.domain && !proof?.locality) review.push("ADDRESS_UNKNOWN");
  check(
    /^[\p{L}\p{M}.'’ -]+$/u.test(f.person) &&
      norm(f.person).split(" ").length >= 2 &&
      !/\b(x+|unknown|private|user|test|contact|team|linkedin|hidden|not available|john doe|anonymous|admin)\b/.test(
        norm(f.person),
      ),
    "NAME_INVALID",
  );
  const role = c.roles.find((x) =>
    [x, ...(v.aliases[x] ?? [])].some((a) => norm(a) === norm(f.title)),
  );
  check(
    !!role &&
      !!norm(f.title) &&
      !/\b(former|ex|assistant|past|retired|product owner|md)\b/.test(norm(f.title)),
    "ROLE_MISMATCH",
  );
  check(!!f.mobile, "MOBILE_MISSING");
  check(!f.shared, "SHARED_PHONE");
  if (!f.industry) review.push("INDUSTRY_UNKNOWN");
  else check(norm(f.industry) === norm(industry), "INDUSTRY_MISMATCH");
  for (const key of ["country", "state", "city", "locality"] as const) {
    if (!t[key]) continue;
    const allowed = [
      t[key],
      ...(key === "city" ? t.aliases : []),
      ...(key === "country" && norm(t.country) === "india" ? ["IN"] : []),
    ].map(norm);
    if (!f[key] && !proof?.[key]) review.push("COMPANY_GEO_UNKNOWN");
    for (const x of [f[key], proof?.[key]])
      if (x) check(allowed.includes(norm(x)), "COMPANY_GEO_MISMATCH");
  }
  check(
    !c.exclude.some((x) =>
      (" " + norm(f.company + " " + f.industry + " " + f.domain) + " ").includes(
        " " + norm(x) + " ",
      ),
    ),
    "EXCLUDED",
  );
  if (v.website === "with" && !f.website) review.push("WEBSITE_UNKNOWN");
  if (proof?.absent && f.website) fail.push("WEBSITE_CONFLICT");
  if (v.website === "without") {
    if (f.website) fail.push("WEBSITE_PRESENT");
    else if (!proof?.absent) review.push("WEBSITE_UNKNOWN");
  }
  if (c.foundedAfter) {
    if (!proof?.founded) review.push("FOUNDING_UNKNOWN");
    else check(proof.founded >= c.foundedAfter && proof.founded <= proof.date, "FOUNDING_OUTSIDE");
  }
  return {
    decision: fail.length ? "FAIL" : review.length ? "REVIEW" : "PASS",
    reasons: [...new Set([...fail, ...review])],
    role,
    size: proof ? parseBand(proof.size) : size,
    recommendation: c.services[proof?.absent ? "absent" : industry] ?? null,
  };
}
