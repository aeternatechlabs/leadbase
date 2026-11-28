import { permissionKeySchema, permissionKeys, scopeSchema } from "@leadbase/shared";
import { z } from "zod";

const name = z.string().trim().min(2, "Use at least 2 characters.").max(60);
const description = z.string().trim().max(200).nullable().optional();

export const createRoleSchema = z.object({
  name,
  description,
  /** Start from another role's permissions. */
  copyFromRoleId: z.string().min(1).optional(),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z
  .object({ name: name.optional(), description })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const setPermissionsSchema = z.object({
  permissions: z
    .array(z.object({ key: permissionKeySchema, scope: scopeSchema }))
    .max(permissionKeys.length),
});
export type SetPermissionsInput = z.infer<typeof setPermissionsSchema>;

export const teamSchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters.").max(60),
});
