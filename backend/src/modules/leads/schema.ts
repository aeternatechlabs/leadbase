import { leadSourceSchema, replyChoiceSchema, serviceSlugSchema } from "@leadbase/shared";
import { z } from "zod";
import { consentSourceSchema, contactFields } from "../contacts/schema.js";

/** A comma-separated query value, such as ?stage=new,contacted, read as a list of known values. */
const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.slice(0, 500).split(",").filter(Boolean) : v),
    z.array(item).max(20),
  );

/** List filters. They mirror the CRM's URL query, so a saved view is the same as a shared link (§12). */
export const leadQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  stage: csv(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).optional(),
  line: z.string().max(64).optional(),
  owner: z.string().max(64).optional(),
  source: csv(leadSourceSchema).optional(),
  service: csv(serviceSlugSchema).optional(),
  tag: z.string().max(64).optional(),
  nextBefore: z.iso.date().optional(),
  createdFrom: z.iso.date().optional(),
  createdTo: z.iso.date().optional(),
  sort: z
    .enum(["createdAt", "-createdAt", "nextActionAt", "-nextActionAt", "name", "-name", "stage"])
    .default("-createdAt"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type LeadQuery = z.infer<typeof leadQuerySchema>;

export const createLeadSchema = z.object({
  name: contactFields.name,
  email: contactFields.email.nullable().optional(),
  phone: contactFields.phone.nullable().optional(),
  companyName: z.string().trim().max(160).nullable().optional(),
  serviceInterest: z.array(serviceSlugSchema).max(9).default([]),
  preferredChannel: replyChoiceSchema.nullable().optional(),
  ownerId: z.string().min(1).max(64).nullable().optional(),
  message: z.string().trim().max(5000).nullable().optional(),
  /** Required field on leads (Phase 8A); the default line when left out */
  businessLineId: z.string().min(1).max(64).optional(),
  consent: consentSourceSchema,
});
export type CreateLeadInput = z.infer<typeof createLeadSchema>;

/** A stage key; which keys are valid depends on the lead's business line (§10, Phase 8A). */
const stageKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const updateLeadSchema = z
  .object({
    stage: stageKey.optional(),
    businessLineId: z.string().min(1).max(64).optional(),
    lostReason: z.string().trim().min(3).max(300).nullable().optional(),
    ownerId: z.string().min(1).max(64).nullable().optional(),
    serviceInterest: z.array(serviceSlugSchema).max(9).optional(),
    valueEstimatePaise: z.number().int().min(0).max(1e12).nullable().optional(),
    nextActionAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

/** Bulk actions (§12). Each one is permission-checked per lead and audited. */
export const bulkSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("assign"),
    ids: z.array(z.string().min(1).max(64)).min(1).max(500),
    ownerId: z.string().min(1).max(64).nullable(),
  }),
  z.object({
    action: z.literal("stage"),
    ids: z.array(z.string().min(1).max(64)).min(1).max(500),
    stage: stageKey.refine((s) => s !== "lost", "Lost needs a reason; set it on each lead."),
  }),
  z.object({
    action: z.literal("tag"),
    ids: z.array(z.string().min(1).max(64)).min(1).max(500),
    tagId: z.string().min(1).max(64),
  }),
]);
export type BulkInput = z.infer<typeof bulkSchema>;
