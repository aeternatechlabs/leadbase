import { z } from "zod";
import { languageSchema } from "./crm.js";
import { states } from "./india.js";
import { websiteRuleSchema } from "./sourcing.js";

// Teams, line catalogues and employee profiles (OUTREACH-BLUEPRINT §3.2–3.4).

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");
const weekdays = z.array(z.number().int().min(0).max(6)).max(7);
const stateCodeSchema = z.enum(
  Object.keys(states) as [keyof typeof states, ...(keyof typeof states)[]],
);

/** The defaults in §3.2, used for a user with no team. */
export const teamDefaults = {
  dailyAllowance: 100,
  holdingCapacity: 200,
  shiftStart: "09:00",
  shiftEnd: "17:00",
  workingDays: [1, 2, 3, 4, 5, 6],
} as const;

export const teamInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    active: z.boolean().default(true),
    officeLocation: z.string().trim().max(120).nullable().optional(),
    managerIds: z.array(z.string().min(1).max(64)).max(20).default([]),
    dailyAllowance: z.number().int().min(0).max(1000).default(teamDefaults.dailyAllowance),
    holdingCapacity: z.number().int().min(0).max(5000).default(teamDefaults.holdingCapacity),
    shiftStart: clock.default(teamDefaults.shiftStart),
    shiftEnd: clock.default(teamDefaults.shiftEnd),
    workingDays: weekdays.min(1).default([...teamDefaults.workingDays]),
  })
  .refine((t) => t.shiftStart < t.shiftEnd, {
    path: ["shiftEnd"],
    error: "The shift must end after it starts.",
  });
export type TeamInput = z.infer<typeof teamInputSchema>;

/** One industry in a line's catalogue (§3.3). */
export const industrySchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  keywords: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  categories: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
});
export type Industry = z.infer<typeof industrySchema>;

export const catalogueInputSchema = z.object({
  industries: z
    .array(industrySchema)
    .max(200)
    .refine((list) => new Set(list.map((i) => i.id)).size === list.length, "Duplicate industry."),
  products: z.array(z.string().trim().min(1).max(80)).max(50),
});

/** A state, either whole (no districts) or limited to chosen districts (§3.4). */
export const stateTargetSchema = z.object({
  code: stateCodeSchema,
  districts: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
});
export type StateTarget = z.infer<typeof stateTargetSchema>;

/**
 * One line of an employee's profile. Order is priority. No states means any location and no
 * industries means all industries (§3.4). `website` null uses the line's rule.
 */
export const lineShareSchema = z.object({
  lineId: z.string().min(1).max(64),
  share: z.number().int().min(0).max(100),
  states: z.array(stateTargetSchema).max(40).default([]),
  industryIds: z.array(z.string().min(1).max(64)).max(200).default([]),
  keywords: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  website: websiteRuleSchema.nullable().default(null),
});
export type LineShare = z.infer<typeof lineShareSchema>;

export const lineSharesSchema = z
  .array(lineShareSchema)
  .min(1, "Choose at least one business line.")
  .max(10)
  .refine((l) => new Set(l.map((x) => x.lineId)).size === l.length, "Each line appears once.")
  .refine((l) => !l.length || l.reduce((sum, x) => sum + x.share, 0) === 100, {
    error: "The shares must total 100%.",
  });

/** What a manager edits on Lead sourcing → Employees (§3.4). Null clears to the team default. */
export const profileInputSchema = z.object({
  workingLanguages: z.array(languageSchema).max(12).optional(),
  lineShares: lineSharesSchema.optional(),
  dailyLimitOverride: z.number().int().min(0).max(1000).nullable().optional(),
  holdingCapacityOverride: z.number().int().min(0).max(5000).nullable().optional(),
  shiftStart: clock.nullable().optional(),
  shiftEnd: clock.nullable().optional(),
  workingDays: weekdays.optional(),
  leaveDays: z.array(z.iso.date()).max(366).optional(),
  automatic: z.boolean().optional(),
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

export const changeRequestSchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

/** Suggested states per language (§3.4). Never a matching filter. */
export const languageStatesSchema = z.record(z.string(), z.array(stateCodeSchema).max(40));
export const defaultLanguageStates: Record<string, (keyof typeof states)[]> = {
  kn: ["KA"],
  te: ["TS", "AP"],
  ta: ["TN"],
  hi: [],
  en: [],
};
