import { z } from "zod";

export const idParamSchema = z.object({ id: z.string().min(1).max(64) });

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(120).optional(),
    roleId: z.string().min(1).optional(),
    teamId: z.string().min(1).nullable().optional(),
    businessLineIds: z.array(z.string().min(1).max(64)).min(1).max(10).optional(),
    onDuty: z.boolean().optional(),
    mobileE164: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, "Use international format, for example +919876543210.")
      .nullable()
      .optional(),
    /** Who takes the person's follow-ups when a role change stops them working prospects */
    handOverTo: z.string().min(1).max(64).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** Who takes the person's follow-ups on deactivation; null: their team lead, else the pool. */
export const deactivateSchema = z
  .object({ handOverTo: z.string().min(1).max(64).nullable().optional() })
  .default({});
