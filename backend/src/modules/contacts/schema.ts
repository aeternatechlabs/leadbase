import { consentChannelSchema, languageSchema } from "@leadbase/shared";
import { z } from "zod";

const name = z.string().trim().min(1, "Enter a name.").max(120);
const email = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email("Enter an email address like name@example.com."));
const phone = z.string().trim().min(6, "Enter a phone number.").max(30);

/**
 * Who said yes, and how (MASTER-PLAN §10: "the entering user must give the consent source").
 * `channels` may be empty when the person gave no permission to contact them yet.
 */
export const consentSourceSchema = z.object({
  channels: z.array(consentChannelSchema).max(4),
  evidence: z
    .string()
    .trim()
    .min(10, "Say how and when the customer asked to be contacted, in at least 10 characters.")
    .max(500),
});
export type ConsentSourceInput = z.infer<typeof consentSourceSchema>;

export const updateContactSchema = z
  .object({
    name: name.optional(),
    email: email.nullable().optional(),
    language: languageSchema.optional(),
    doNotRecord: z.boolean().optional(),
    existingClient: z.boolean().optional(),
    companyName: z.string().trim().max(160).nullable().optional(),
    tagIds: z.array(z.string().min(1).max(64)).max(20).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

export const addPhoneSchema = z.object({
  phone,
  label: z.enum(["mobile", "work", "home", "other"]).default("mobile"),
});

export const contactQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  tag: z.string().max(64).optional(),
  owner: z.string().max(64).optional(),
  client: z.enum(["yes", "no"]).optional(),
  company: z.string().max(64).optional(),
  sort: z.enum(["name", "-name", "createdAt", "-createdAt"]).default("-createdAt"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ContactQuery = z.infer<typeof contactQuerySchema>;

export const mergeSchema = z.object({ duplicateId: z.string().min(1).max(64) });

export const recordConsentSchema = consentSourceSchema
  .extend({
    channels: z.array(consentChannelSchema).min(1, "Choose at least one channel.").max(4),
    purpose: z.enum(["enquiry", "promotional"]).default("enquiry"),
  })
  .superRefine((input, ctx) => {
    if (
      input.purpose === "promotional" &&
      (input.channels.length !== 1 || input.channels[0] !== "call")
    )
      ctx.addIssue({
        code: "custom",
        path: ["channels"],
        message: "Promotional consent must be for phone calls only.",
      });
  });

export const stopSchema = z.object({
  reason: z.string().trim().min(3, "Say why, for example: asked on the phone.").max(200),
});

const ids = z.array(z.string().min(1).max(64)).min(1).max(500);

/** Bulk actions on contacts (§12). Each is permission-checked per contact and audited. */
export const contactBulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), ids, ownerId: z.string().min(1).max(64).nullable() }),
  z.object({ action: z.literal("tag"), ids, tagId: z.string().min(1).max(64) }),
  // Stop on every channel (§3.2), for several people at once.
  z.object({ action: z.literal("stop"), ids, reason: stopSchema.shape.reason }),
]);
export type ContactBulkInput = z.infer<typeof contactBulkSchema>;

export const contactFields = { name, email, phone };
