import { z } from "zod";

const MICROSOFT_AUTHORITY = "https://login.microsoftonline.com";

const META_GRAPH_URL = "https://graph.facebook.com";
const GEMINI_API_URL = "https://generativelanguage.googleapis.com";

const emailList = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

/** An optional value where an empty `KEY=` line in .env counts as unset. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

/** Phase 1–3 variables. Later phases add theirs here; everything else in .env.example is optional for now. */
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
    // Phase 3. Optional so the API starts without them; each integration reports "not configured"
    // until its keys are set (Settings → Integrations, §13).
    META_APP_SECRET: optional(z.string().min(16)),
    META_VERIFY_TOKEN: optional(z.string().min(32)),
    META_ACCESS_TOKEN: optional(z.string().min(20)),
    META_PHONE_NUMBER_ID: optional(z.string().regex(/^\d+$/)),
    META_WABA_ID: optional(z.string().regex(/^\d+$/)),
    META_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default("v25.0"),
    /** Development and tests only: points Meta Graph calls at a local fake. */
    META_GRAPH_URL: z.url().default(META_GRAPH_URL),
    GEMINI_API_KEY: optional(z.string().min(20)),
    GEMINI_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
    /** Development and tests only: points Gemini calls at a local fake. */
    GEMINI_API_URL: z.url().default(GEMINI_API_URL),
    R2_ACCOUNT_ID: optional(z.string().min(1)),
    R2_ACCESS_KEY_ID: optional(z.string().min(1)),
    R2_SECRET_ACCESS_KEY: optional(z.string().min(1)),
    R2_BUCKET_FILES: z.string().min(1).default("leadbase-files"),
    /** Development and tests only: points R2 at a local fake. */
    R2_ENDPOINT: optional(z.url()),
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
    for (const [key, value, real] of [
      ["META_GRAPH_URL", env.META_GRAPH_URL, META_GRAPH_URL],
      ["GEMINI_API_URL", env.GEMINI_API_URL, GEMINI_API_URL],
    ] as const) {
      if (value !== real)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "must be the real API in production",
        });
    }
    if (env.R2_ENDPOINT)
      ctx.addIssue({
        code: "custom",
        path: ["R2_ENDPOINT"],
        message: "must be unset in production",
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
