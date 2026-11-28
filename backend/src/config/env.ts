import { z } from "zod";

const MICROSOFT_AUTHORITY = "https://login.microsoftonline.com";

const emailList = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

/** Phase 1 and 2 variables. Later phases add theirs here; everything else in .env.example is optional for now. */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    APP_URL: z.url(),
    API_URL: z.url(),
    DATABASE_URL: z.string().startsWith("postgresql://"),
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    MS_TENANT_ID: z.uuid(),
    MS_CLIENT_ID: z.uuid(),
    MS_CLIENT_SECRET: z.string().min(1),
    /** Development and tests only: points sign-in at the local mock identity provider. */
    MS_AUTHORITY: z.url().default(MICROSOFT_AUTHORITY),
    MAIL_SENDER: z.email(),
    /** "graph" sends through Microsoft Graph; "outbox" writes JSON files (tests and offline dev). */
    MAIL_TRANSPORT: z.enum(["graph", "outbox"]).default("graph"),
    MAIL_OUTBOX_DIR: z.string().default(".outbox"),
    ALLOWED_EMAIL_DOMAIN: z
      .string()
      .min(1)
      .transform((v) => v.toLowerCase()),
    ALERT_EMAILS: emailList,
    /** Shared with the company website's server; signs /webhooks/website-form (MASTER-PLAN §4.3). */
    WEBSITE_FORM_SECRET: z.string().min(32, "WEBSITE_FORM_SECRET must be at least 32 characters"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    if (env.MS_AUTHORITY !== MICROSOFT_AUTHORITY)
      ctx.addIssue({
        code: "custom",
        path: ["MS_AUTHORITY"],
        message: "must be the Microsoft authority in production",
      });
    if (env.MAIL_TRANSPORT !== "graph")
      ctx.addIssue({
        code: "custom",
        path: ["MAIL_TRANSPORT"],
        message: "must be graph in production",
      });
    if (!env.APP_URL.startsWith("https://") || !env.API_URL.startsWith("https://"))
      ctx.addIssue({
        code: "custom",
        path: ["APP_URL"],
        message: "APP_URL and API_URL must be https in production",
      });
  });

export type Env = z.infer<typeof envSchema>;

/** Validates process.env. Error messages name the variable but never echo its value. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
