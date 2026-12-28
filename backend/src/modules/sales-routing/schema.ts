import { z } from "zod";
import { salesRoutingModes } from "./rules.js";

export const salesRoutingInputSchema = z
  .object({
    mode: z.enum(salesRoutingModes),
    userIds: z.array(z.string().min(1).max(64)).max(100),
    firstResponseHours: z.number().int().min(1).max(24),
  })
  .superRefine((value, ctx) => {
    const unique = new Set(value.userIds);
    if (unique.size !== value.userIds.length)
      ctx.addIssue({ code: "custom", path: ["userIds"], message: "A user can appear only once." });
    if (value.mode === "one_person" && value.userIds.length !== 1)
      ctx.addIssue({ code: "custom", path: ["userIds"], message: "Choose exactly one person." });
    if (value.mode === "round_robin" && value.userIds.length < 1)
      ctx.addIssue({ code: "custom", path: ["userIds"], message: "Choose at least one person." });
    if (value.mode === "unassigned" && value.userIds.length)
      ctx.addIssue({
        code: "custom",
        path: ["userIds"],
        message: "Unassigned routing cannot select users.",
      });
  });

export const businessLineParamSchema = z.object({ businessLineId: z.string().min(1).max(64) });
