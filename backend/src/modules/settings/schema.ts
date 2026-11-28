import { leadStageSchema } from "@leadbase/shared";
import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, for example 09:30.");
/** 0 = Sunday ... 6 = Saturday, as in Date#getDay. */
const weekday = z.number().int().min(0).max(6);

const window = z
  .object({ days: z.array(weekday).min(1).max(7), start: time, end: time })
  .refine((w) => w.start < w.end, { error: "The end time must be after the start time." });

/** Support and outbound calling hours, in IST (MASTER-PLAN §2, §13). */
export const hoursSchema = z.object({
  support: window,
  outbound: window,
  /** ISO dates (YYYY-MM-DD) when outbound calls stop. */
  holidays: z.array(z.iso.date()).max(100),
});
export type HoursSettings = z.infer<typeof hoursSchema>;

export const defaultHours: HoursSettings = {
  support: { days: [0, 1, 2, 3, 4, 5, 6], start: "09:30", end: "22:00" },
  outbound: { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "19:00" },
  holidays: [],
};

/** Relationship bases and the two call switches (MASTER-PLAN §3.1, §13). */
export const complianceSchema = z.object({
  /** TCCCPR §2(bb)(ii): enquiry basis, default 7 days. */
  enquiryDays: z.number().int().min(1).max(90),
  /** TCCCPR §2(bb)(iii): application basis, default 3 months (90 days). */
  applicationDays: z.number().int().min(1).max(365),
  /** Lead stages that start a basis. Pending the Phase 9 lawyer's confirmation. */
  stageBasis: z.object({
    application: z.array(leadStageSchema),
    relationship: z.array(leadStageSchema),
  }),
  /** Off until the A2P declaration and Consent Register questions are answered. */
  aiCallsToCustomers: z.boolean(),
  /** Off until Vobiz confirms in writing which number series may be used. */
  teamCallsToCustomers: z.boolean(),
  /** E.164 numbers that may be called while the switches are off. */
  testNumbers: z.array(z.string().regex(/^\+[1-9]\d{7,14}$/)).max(20),
});
export type ComplianceSettings = z.infer<typeof complianceSchema>;

export const defaultCompliance: ComplianceSettings = {
  enquiryDays: 7,
  applicationDays: 90,
  stageBasis: { application: ["proposal_sent"], relationship: ["won"] },
  aiCallsToCustomers: false,
  teamCallsToCustomers: false,
  testNumbers: [],
};

export const settingKeys = { hours: "hours", compliance: "compliance" } as const;
