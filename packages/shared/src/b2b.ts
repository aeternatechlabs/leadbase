import { z } from "zod";
import { languageSchema } from "./crm.js";
const label = z.string().trim().min(1).max(120);
const list = z.array(label).max(50);
const positive = z.number().int().positive().max(100000000);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const bands = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5001+"];
export const providers = {
  crafter: "code_crafter/leads-finder",
  b2bsearch: "b2bsearch/b2b-leads-with-phones",
};
export const bandSchema = z
  .object({ min: positive, max: positive.nullable() })
  .refine((b) => b.max === null || b.min <= b.max, "Inverted range");
export type Band = z.infer<typeof bandSchema>;
export function mergeBands(input: Band[]) {
  const out: Band[] = [];
  for (const b of [...input].sort((a, b) => a.min - b.min)) {
    const last = out.at(-1);
    if (!last || b.min > (last.max ?? Infinity) + 1) out.push({ ...b });
    else last.max = last.max === null || b.max === null ? null : Math.max(last.max, b.max);
  }
  return out;
}
export const bandLabel = (b: Band) =>
  b.max === null ? `${b.min}+` : b.min === b.max ? String(b.min) : `${b.min}-${b.max}`;
export function parseBand(value: unknown): Band | null {
  const m = /^([1-9]\d*)(?:\s*[-–]\s*([1-9]\d*)|(\+))?$/.exec(
    String(value)
      .trim()
      .replace(/(?<=\d),(?=\d{3}\b)/g, ""),
  );
  if (!m) return null;
  return (
    bandSchema.safeParse({ min: Number(m[1]), max: m[3] ? null : Number(m[2] ?? m[1]) }).data ??
    null
  );
}
export const territorySchema = z.object({
  id: label,
  country: label,
  state: label,
  city: label,
  locality: z.string().max(100).default(""),
  aliases: list,
  source: label,
  teams: list.min(1),
  agentIds: list.min(1).optional(),
  lines: list.min(1),
  languages: z.array(languageSchema).min(1),
  bilingual: z.boolean(),
  priority: positive,
  daily: positive,
  monthlyUsd: z.number().positive(),
  active: z.boolean(),
});
export type TerritoryPolicy = z.infer<typeof territorySchema>;
const rate = z.object({
  start: z.number().nonnegative(),
  perThousand: z.number().positive(),
  mobilePerThousand: z.number().nonnegative(),
  minimum: z.number().min(0.01),
  approved: z.boolean(),
});
export const policySchema = z
  .object({
    enabled: z.boolean(),
    pilot: z.boolean(),
    release: z.boolean(),
    automation: z.boolean(),
    autoRelease: z.boolean(),
    outreach: z.boolean(),
    approval: z.string().max(300),
    retentionDays: positive.max(365),
    expiryDays: positive.max(365),
    plan: label,
    rateDate: z.string(),
    inr: z.number().positive(),
    fx: z.number().positive(),
    tax: z.number().nonnegative(),
    buffer: z.number().nonnegative(),
    subscription: z.number().nonnegative(),
    credits: z.number().nonnegative(),
    crafter: rate,
    b2bsearch: rate,
    territories: z.array(territorySchema).max(250),
    aliases: z.record(label, list),
    strictTeams: list,
  })
  .refine(
    (p) =>
      !p.enabled || (p.approval.trim().length >= 5 && z.iso.date().safeParse(p.rateDate).success),
    "Record legal and retention approval and rate date",
  );
export type B2BPolicy = z.infer<typeof policySchema>;
export const defaults: B2BPolicy = {
  enabled: false,
  pilot: true,
  release: false,
  automation: false,
  autoRelease: false,
  outreach: false,
  approval: "",
  retentionDays: 30,
  expiryDays: 90,
  plan: "Starter",
  rateDate: "",
  inr: 5000,
  fx: 100,
  tax: 18,
  buffer: 10,
  subscription: 0,
  credits: 0,
  crafter: { start: 0.02, perThousand: 2, mobilePerThousand: 0, minimum: 0.5, approved: false },
  b2bsearch: {
    start: 0.0002,
    perThousand: 2.5,
    mobilePerThousand: 4,
    minimum: 0.5,
    approved: false,
  },
  territories: [],
  strictTeams: [],
  aliases: {
    CEO: ["Chief Executive Officer"],
    CTO: ["Chief Technology Officer"],
    "Head of IT": ["IT Head"],
    "Head of Operations": ["Operations Head"],
    Founder: [],
    "Co-founder": [],
    Owner: [],
    Director: [],
    "Managing Director": [],
  },
};
export const strictSchema = z.object({
  provider: z.enum(["crafter", "b2bsearch"]),
  combined: z.boolean(),
  team: label,
  territories: list.min(1),
  ranges: z
    .array(bandSchema)
    .min(1)
    .max(20)
    .refine(
      (rs) =>
        rs.every((b, i) =>
          rs.every((c, j) => i === j || b.min > (c.max ?? Infinity) || c.min > (b.max ?? Infinity)),
        ),
      "Overlapping ranges",
    ),
  roles: list.min(1),
  industries: list.min(1),
  exclude: list,
  confirmed: z.boolean(),
  activeRequired: z.boolean(),
  foundedAfter: z.iso.date().nullable(),
  automaticRelease: z.boolean(),
  mode: z.enum(["manual", "daily", "weekly", "refill"]),
  weekday: z.number().int().min(0).max(6),
  time,
  distribution: time,
  expansion: z.enum(["fixed", "approved", "automatic"]),
  wave: positive,
  limit: positive.max(1000),
  daily: positive,
  monthly: positive,
  bandQuota: positive,
  bandQuotas: z.record(label, positive).optional(),
  monthlyUsd: z.number().positive(),
  priority: positive,
  services: z.record(label, label),
  languages: z.array(languageSchema).min(1),
});
export type StrictSearch = z.infer<typeof strictSchema>;
export const initialStrict: StrictSearch = {
  provider: "crafter",
  combined: false,
  team: "",
  territories: [],
  ranges: [
    { min: 11, max: 50 },
    { min: 51, max: 200 },
    { min: 201, max: 500 },
  ],
  roles: ["Founder", "Co-founder", "CEO", "Managing Director"],
  industries: ["manufacturing"],
  exclude: ["shop", "stall"],
  confirmed: true,
  activeRequired: true,
  foundedAfter: null,
  automaticRelease: false,
  mode: "manual",
  weekday: 1,
  time: "07:00",
  distribution: "09:30",
  expansion: "fixed",
  wave: 1,
  limit: 10,
  daily: 100,
  monthly: 100,
  bandQuota: 34,
  monthlyUsd: 5,
  priority: 1,
  services: {
    manufacturing: "Ask how quotations and stock are tracked",
    logistics: "Ask about shipment tracking",
    healthcare: "Ask about appointment scheduling",
    education: "Ask about admissions enquiries",
    distribution: "Ask about order management",
    absent: "Discuss website development",
  },
  languages: ["kn"],
};
