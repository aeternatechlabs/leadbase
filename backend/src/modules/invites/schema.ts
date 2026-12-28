import { z } from "zod";

export const createInviteSchema = z.object({
  email: z
    .email("Enter a valid email address.")
    .max(254)
    .transform((v) => v.trim().toLowerCase()),
  roleId: z.string().min(1, "Choose a role."),
  teamId: z.string().min(1).nullish(),
  external: z.boolean().default(false),
  /** The business lines the person works once they accept (owner decision, 4 Dec 2026) */
  businessLineIds: z.array(z.string().min(1).max(64)).max(10).default([]),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const acceptInviteSchema = z.object({ token: z.string().min(20).max(200) });

export const inviteIdSchema = z.object({ id: z.string().min(1).max(64) });
