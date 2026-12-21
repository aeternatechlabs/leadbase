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

/** An optional value where an empty `KEY=` line in .env counts as unset. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

/** Phase 1–4 variables. Later phases add theirs here; everything else in .env.example is optional for now. */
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
    GEMINI_API_KEY: optional(z.string().min(20)),
    GEMINI_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
    R2_ACCOUNT_ID: optional(z.string().min(1)),
    R2_ACCESS_KEY_ID: optional(z.string().min(1)),
    R2_SECRET_ACCESS_KEY: optional(z.string().min(1)),
    R2_BUCKET_FILES: z.string().min(1).default("leadbase-files"),
    // Phase 4: Sarvam Voice Agents (§11.3). Optional like Phase 3's keys.
    SARVAM_API_KEY: optional(z.string().min(20)),
    SARVAM_ORG_ID: optional(z.string().min(1)),
    SARVAM_WORKSPACE_ID: optional(z.string().min(1)),
    /** The agent ID and its committed version that campaigns run. */
    SARVAM_APP_ID: optional(z.string().min(1)),
    SARVAM_APP_VERSION: optional(z.coerce.number().int().positive()),
    /** The rented number's telephony connection, and the number in E.164. */
    SARVAM_CONNECTION_ID: optional(z.string().min(1)),
    SARVAM_AGENT_NUMBER: optional(z.string().regex(/^\+[1-9]\d{7,14}$/)),
    /** Secret path segment of /webhooks/sarvam/{token}/… (§4.3). */
    SARVAM_WEBHOOK_TOKEN: optional(z.string().min(32)),
    /** The stored webhook config campaigns send results to, and its HMAC signing secret. */
    SARVAM_WEBHOOK_ID: optional(z.string().min(1)),
    SARVAM_WEBHOOK_SECRET: optional(z.string().min(16)),
    // Phase 5: Vobiz team dialer (§11.4). The auth token also signs every Vobiz callback (§4.3).
    VOBIZ_AUTH_ID: optional(z.string().min(4)),
    VOBIZ_AUTH_TOKEN: optional(z.string().min(16)),
    /** The ordinary DID: caller ID for enquiry follow-ups and existing clients (§3.1). */
    VOBIZ_CALLER_ID: optional(z.string().regex(/^\+[1-9]\d{7,14}$/)),
    /** Empty until a 140-series number exists; cold leads stay blocked without it (§3.1). */
    VOBIZ_CALLER_ID_140: optional(z.string().regex(/^\+[1-9]\d{7,14}$/)),
    TEAM_CALL_PROVIDER: z.enum(["vobiz", "plivo"]).default("vobiz"),
    PLIVO_AUTH_ID: optional(z.string().min(4)),
    PLIVO_AUTH_TOKEN: optional(z.string().min(16)),
    PLIVO_CALLER_ID: optional(z.string().regex(/^\+[1-9]\d{7,14}$/)),
    PLIVO_CALLER_ID_140: optional(z.string().regex(/^\+[1-9]\d{7,14}$/)),
    PLIVO_LIVE_MODE: z.enum(["test", "service"]).default("test"),
    PLIVO_LOCAL_MAX_LEGS: z.coerce.number().int().min(2).default(2),
    PLIVO_OUTBOUND_CPS: z.coerce.number().int().positive().default(1),
    /** Public HTTPS base of /webhooks/* that Vobiz calls back (the leadbase-dev tunnel locally). */
    WEBHOOK_BASE_URL: optional(z.url()),
    /** Sarvam Model API key (indus.sarvam.ai), for the recording notice clips in EN/HI/KN (§3.4). */
    SARVAM_TTS_API_KEY: optional(z.string().min(16)),
    // Phase 8A: Apify lead sourcing (§11.5). The webhook secret is the path segment of
    // /webhooks/apify/{secret}, generated on each server.
    TWILIO_LINE_STATUS: optional(z.enum(["on", "off"])),
    TWILIO_ACCOUNT_SID: optional(z.string().regex(/^AC[a-fA-F0-9]{32}$/)),
    TWILIO_AUTH_TOKEN: optional(z.string().min(20)),
    TWILIO_CHECK_MICRO_USD: optional(z.coerce.number().int().positive()),
    APIFY_TOKEN: optional(z.string().min(20)),
    APIFY_WEBHOOK_SECRET: optional(z.string().min(32)),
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
