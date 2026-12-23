import { z } from "zod";
import type { Prisma, PrismaClient } from "@leadbase/db";
import { createHash } from "node:crypto";
import { phoneType, toE164 } from "../../lib/phone.js";

type Tx = Prisma.TransactionClient;
export const day = 86400000;
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
// Provisioned separately from rollout. A switch alone never authorizes processing.
export const rightsSchema = z.object({
  approval: z.string().trim().min(5),
  rateDate: z.iso.date(),
  retentionDays: z.number().int().min(1).max(365),
  maps: z.boolean().default(false),
  directory: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{3,50}$/)
    .optional(),
  structured: z.boolean().default(false),
  discoverySources: z.array(z.enum(["crafter", "b2bsearch"])).default([]),
  network: z.boolean().default(false),
  networkMicro: z.number().int().min(1).max(1000000).default(7000),
  networkBudgetMicro: z.number().int().nonnegative().default(0),
  filterMicro: z.number().int().positive().default(1000),
  startMicro: z.number().int().positive().default(50),
  directoryMonthlyInr: z.number().nonnegative().default(0),
  reviewHourlyInr: z.number().nonnegative().default(0),
});
export const sourceApprovalSchema = rightsSchema
  .pick({
    approval: true,
    rateDate: true,
    retentionDays: true,
    maps: true,
  })
  .extend({
    discoverySources: z.array(z.enum(["crafter", "b2bsearch"])).optional(),
  });
export async function rights(db: Tx) {
  const row = await db.setting.findUnique({ where: { key: "sourcing.v2.rights" } });
  return rightsSchema.safeParse(row?.value).data;
}
export function fresh(date: string | undefined, now: Date) {
  const age = +now - Date.parse(date ?? "");
  return age >= 0 && age < 31 * day;
}
export async function cleanupResearch(db: PrismaClient, now: Date) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
    const expired = await tx.sourcingCompanyResult.findMany({
      where: { expiresAt: { lte: now } },
      select: { id: true },
      take: 500,
    });
    const ids = expired.map((x) => x.id);
    await tx.sourcingEvidenceCorrection.deleteMany({ where: { resultId: { in: ids } } });
    await tx.sourcingObservation.deleteMany({
      where: {
        OR: [
          { resultId: { in: ids } },
          { resultId: null, createdAt: { lte: new Date(+now - day) } },
        ],
      },
    });
    await tx.sourcingCompanyResult.deleteMany({ where: { id: { in: ids } } });
    await tx.sourcingPhone.deleteMany({ where: { expiresAt: { lte: now } } });
    await tx.sourcingPurchase.deleteMany({ where: { expiresAt: { lte: now } } });
  });
}
type Company = Prisma.SourcingCompanyResultGetPayload<{ include: { phones: true } }>;
type Phone = Company["phones"][number];
function reportedDiscoveryPhone(phone: Phone) {
  return (
    phone.attribution === "person" &&
    !!phone.personId &&
    (phone.source === "Leads Finder" || phone.source === "B2B Leads")
  );
}

export function internallyAssignable(phone: Phone, named: boolean, now: Date) {
  const person = reportedDiscoveryPhone(phone);
  return (
    (!named || person) &&
    !!phone.e164 &&
    phone.expiresAt > now &&
    !phone.suppressed &&
    (phone.attribution === "company" || person) &&
    phone.verification !== "conflict" &&
    !!phone.observedAt &&
    phone.observedAt <= now &&
    ["mobile", "landline"].includes(phone.phoneType ?? "") &&
    !["inactive", "invalid"].includes(phone.network)
  );
}
export function permitted(phone: Phone, named: boolean, now: Date, optionalStatus = false) {
  if (
    !phone.e164 ||
    phone.suppressed ||
    phone.expiresAt <= now ||
    phone.verification !== "confirmed" ||
    !phone.associationAt ||
    +phone.associationAt > +now ||
    +now - +phone.associationAt > 30 * day ||
    !phone.observedAt ||
    +phone.observedAt > +now ||
    +now - +phone.observedAt > 30 * day ||
    !["company", "person"].includes(phone.attribution) ||
    (named && !phone.personId)
  )
    return false;
  if (optionalStatus && phone.phoneType === "mobile" && phone.network === "unchecked") return true;
  if (phone.phoneType === "landline") return !named && phone.attribution === "company";
  return (
    phone.phoneType === "mobile" &&
    ["reachable", "active"].includes(phone.network) &&
    !!phone.checkedAt &&
    phone.checkedAt <= now &&
    !!phone.validUntil &&
    phone.validUntil > now
  );
}
export function hasSourceRights(a: Awaited<ReturnType<typeof rights>>, source: string) {
  if (!a) return false;
  if (source === "crafter" || source === "b2bsearch")
    return a.structured && a.discoverySources.includes(source);
  return source === "maps" ? a.maps : source === a.directory;
}
export function allowedPersonEvidence(
  person: { name: string | null; role: string | null; employerEvidence: string } | null | undefined,
  phone: Phone,
  internal: boolean,
) {
  if (!phone.personId) return true;
  return (
    !!person?.name &&
    !!person.role &&
    (person.employerEvidence === "current" ||
      (internal && reportedDiscoveryPhone(phone) && person.employerEvidence === "reported"))
  );
}

export async function allowedSource(tx: Tx, r: Company, phone: Phone, internal = false) {
  if (!hasSourceRights(await rights(tx), r.sourceKey)) return false;
  if (phone.personId) {
    const person = await tx.sourcingPerson.findFirst({
      where: { resultId: r.id, id: phone.personId },
    });
    if (!allowedPersonEvidence(person, phone, internal)) return false;
  }
  return true;
}
export async function conflictOf(tx: Tx, r: Company, except?: string) {
  const nums = r.phones.flatMap((p) => (p.e164 ? [p.e164] : []));
  if (
    r.phones.some((p) => p.suppressed) ||
    (await tx.suppression.findFirst({ where: { e164: { in: nums } } }))
  )
    return "Suppressed";
  const other = await tx.prospect.findFirst({
    where: {
      id: except ? { not: except } : undefined,
      OR: [
        { placeId: { in: r.listingIds } },
        { e164: { in: nums } },
        ...(r.domain ? [{ domain: r.domain }] : []),
        ...(r.legalKey
          ? [
              {
                candidateId: {
                  in: (
                    await tx.sourcingCandidate.findMany({
                      where: { employer: r.legalKey },
                      select: { id: true },
                    })
                  ).map((c) => c.id),
                },
              },
            ]
          : []),
      ],
    },
  });
  if (
    other ||
    (await tx.contactPhone.findFirst({ where: { e164: { in: nums } } })) ||
    (r.domain &&
      (await tx.company.findFirst({
        where: {
          OR: [
            { employerKey: r.domain },
            {
              website: {
                in: [
                  r.domain,
                  "https://" + r.domain,
                  "http://" + r.domain,
                  ...(r.website ? [r.website] : []),
                ],
              },
            },
          ],
        },
      })))
  )
    return "Existing CRM history";
  return null;
}
export async function sharedNumber(tx: Tx, r: Company, n: string, now: Date) {
  const others = await tx.sourcingPhone.findMany({
    where: {
      e164: n,
      resultId: { not: r.id },
      expiresAt: { gt: now },
      result: { expiresAt: { gt: now } },
    },
    include: { result: true },
  });
  return others.some(
    ({ result: o }) =>
      o.companyKey !== r.companyKey &&
      !(o.domain && o.domain === r.domain && o.displayName === r.displayName) &&
      !(o.legalKey && o.legalKey === r.legalKey),
  );
}

/** Batch the same read-only conflict checks used when releasing an individual company. */
export async function resultReadChecks(tx: Tx, companies: Company[], now: Date) {
  const numbers = [
    ...new Set(
      companies.flatMap((company) =>
        company.phones.flatMap((phone) => (phone.e164 ? [phone.e164] : [])),
      ),
    ),
  ];
  const places = [...new Set(companies.flatMap((company) => company.listingIds))];
  const domains = [
    ...new Set(companies.flatMap((company) => (company.domain ? [company.domain] : []))),
  ];
  const legalKeys = [
    ...new Set(companies.flatMap((company) => (company.legalKey ? [company.legalKey] : []))),
  ];
  const urlsFor = (company: Company) =>
    company.domain
      ? [
          company.domain,
          "https://" + company.domain,
          "http://" + company.domain,
          ...(company.website ? [company.website] : []),
        ]
      : [];
  const urls = [...new Set(companies.flatMap(urlsFor))];
  const candidates = await tx.sourcingCandidate.findMany({
    where: { employer: { in: legalKeys } },
    select: { id: true, employer: true },
  });
  const [suppressions, contacts, prospects, existingCompanies, otherPhones] = await Promise.all([
    tx.suppression.findMany({ where: { e164: { in: numbers } }, select: { e164: true } }),
    tx.contactPhone.findMany({ where: { e164: { in: numbers } }, select: { e164: true } }),
    tx.prospect.findMany({
      where: {
        OR: [
          { e164: { in: numbers } },
          { placeId: { in: places } },
          { domain: { in: domains } },
          { candidateId: { in: candidates.map((candidate) => candidate.id) } },
        ],
      },
      select: { e164: true, placeId: true, domain: true, candidateId: true },
    }),
    tx.company.findMany({
      where: { OR: [{ employerKey: { in: domains } }, { website: { in: urls } }] },
      select: { employerKey: true, website: true },
    }),
    tx.sourcingPhone.findMany({
      where: { e164: { in: numbers }, expiresAt: { gt: now }, result: { expiresAt: { gt: now } } },
      select: {
        e164: true,
        result: {
          select: { id: true, companyKey: true, domain: true, displayName: true, legalKey: true },
        },
      },
    }),
  ]);
  const suppressed = new Set(suppressions.map((row) => row.e164));
  const crmNumbers = new Set([...contacts, ...prospects].map((row) => row.e164));
  const crmPlaces = new Set(prospects.map((row) => row.placeId));
  const crmDomains = new Set(prospects.map((row) => row.domain));
  const crmCandidates = new Set(prospects.map((row) => row.candidateId));
  const crmLegal = new Set(
    candidates.filter((row) => crmCandidates.has(row.id)).map((row) => row.employer),
  );
  const crmEmployers = new Set(existingCompanies.map((row) => row.employerKey));
  const crmWebsites = new Set(existingCompanies.map((row) => row.website));
  const byNumber = new Map<string | null, typeof otherPhones>();
  for (const phone of otherPhones) {
    const list = byNumber.get(phone.e164) ?? [];
    list.push(phone);
    byNumber.set(phone.e164, list);
  }
  return {
    conflict(company: Company) {
      if (
        company.phones.some(
          (phone) => phone.suppressed || (phone.e164 && suppressed.has(phone.e164)),
        )
      )
        return "Suppressed";
      if (
        company.phones.some((phone) => phone.e164 && crmNumbers.has(phone.e164)) ||
        company.listingIds.some((id) => crmPlaces.has(id)) ||
        (company.domain &&
          (crmDomains.has(company.domain) ||
            crmEmployers.has(company.domain) ||
            urlsFor(company).some((url) => crmWebsites.has(url)))) ||
        (company.legalKey && crmLegal.has(company.legalKey))
      )
        return "Existing CRM history";
      return null;
    },
    shared(company: Company, number: string) {
      return (byNumber.get(number) ?? []).some(
        ({ result: other }) =>
          other.id !== company.id &&
          other.companyKey !== company.companyKey &&
          !(
            other.domain &&
            other.domain === company.domain &&
            other.displayName === company.displayName
          ) &&
          !(other.legalKey && other.legalKey === company.legalKey),
      );
    },
  };
}
export function score(r: Company, phone: Phone | null) {
  if (!phone || r.matchState !== "match") return null;
  const size = r.sizeEvidence ? 15 : 0;
  const possible = 80 + size + (r.namedRequired || phone.personId ? 5 : 0);
  return Math.round(
    (100 *
      (25 +
        (r.domain || r.legalKey ? 20 : 12) +
        (r.sizeEvidence === "confirmed" ? size : size * 0.7) +
        (phone.network === "active" ? 15 : 20) +
        15 +
        (phone.personId ? 5 : 0))) /
      possible,
  );
}
export const statuses = [
  "reachable",
  "active",
  "inactive",
  "invalid",
  "temporary",
  "unknown",
  "timeout",
  "unsupported",
] as const;
export type Status = (typeof statuses)[number];
export interface NetworkAdapter {
  unitMicro?: number;
  provider: string;
  supports: (number: string) => boolean;
  check: (number: string, key: string) => Promise<{ status: Status; chargedMicro: number }>;
}
export function canCheck(p: Phone, api: NetworkAdapter, now: Date) {
  return (
    !!p.e164 &&
    toE164(p.e164) === p.e164 &&
    phoneType(p.e164) === "mobile" &&
    !p.suppressed &&
    p.expiresAt > now &&
    p.verification !== "conflict" &&
    ["company", "person"].includes(p.attribution) &&
    api.supports(p.e164) &&
    (p.attempts === 0 ||
      (p.network === "temporary" &&
        p.attempts === 1 &&
        !!p.checkedAt &&
        +now - +p.checkedAt >= day))
  );
}
