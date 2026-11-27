import { z } from "zod";

export const idParamSchema = z.object({ id: z.string().min(1).max(64) });

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(120).optional(),
    roleId: z.string().min(1).optional(),
    teamId: z.string().min(1).nullable().optional(),
    onDuty: z.boolean().optional(),
    mobileE164: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, "Use international format, for example +919876543210.")
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
