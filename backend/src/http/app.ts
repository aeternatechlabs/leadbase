import type { PrismaClient } from "@leadbase/db";
import { GOOGLE_MAPS_ACTOR } from "@leadbase/shared";
import { toNodeHandler } from "better-auth/node";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { stdSerializers } from "pino";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Env } from "../config/env.js";
import type { Logger } from "../lib/logger.js";
import type { Mailer } from "../lib/mailer.js";
import { requestContext, setRequestValue } from "../lib/request-context.js";
import { createAuth, MICROSOFT_INVITE_TOKEN, type Auth } from "../modules/auth/auth.js";
import { cookieConfig } from "../modules/auth/cookies.js";
import { createRequireAuth } from "../modules/auth/middleware.js";
import { meRoutes } from "../modules/auth/routes.js";
import { inviteRoutes } from "../modules/invites/routes.js";
import { createInviteService } from "../modules/invites/service.js";
import { createGuestDirectory, type GuestDirectory } from "../modules/invites/entra.js";
import { auditRoutes } from "../modules/audit/routes.js";
import { roleRoutes } from "../modules/roles/routes.js";
import { createRoleService } from "../modules/roles/service.js";
import { teamRoutes } from "../modules/teams/routes.js";
import { createTeamService } from "../modules/teams/service.js";
import { userRoutes } from "../modules/users/routes.js";
import { createUserService } from "../modules/users/service.js";
import type { EventHub } from "../lib/events.js";
import { createApifyCampaignProvider } from "../modules/sourcing/unified/campaigns.js";
import type { JobQueue } from "../lib/queue.js";
import { crmRoutes } from "../modules/crm/routes.js";
import { whatsappRoutes } from "../modules/whatsapp/routes.js";
import { apifyWebhookUrl, createServices, type Services } from "../services.js";
import { apifyWebhookRoutes } from "../webhooks/apify.js";
import { coldEmailRoutes } from "../modules/cold-email/routes.js";
import { sourcingRoutes } from "../modules/sourcing/routes.js";
import { unifiedRoutes } from "../modules/sourcing/unified/routes.js";
import { salesRoutingRoutes } from "../modules/sales-routing/routes.js";
import { integrationsFromEnv } from "../integrations/index.js";
import { metaWebhookRoutes } from "../webhooks/meta.js";
import { sarvamWebhookRoutes } from "../webhooks/sarvam.js";
import { aiCallRoutes } from "../modules/ai-calls/routes.js";
import { websiteFormRoutes } from "../webhooks/website-form.js";
import { vobizWebhookRoutes } from "../webhooks/vobiz.js";
import { plivoWebhookRoutes } from "../webhooks/plivo.js";
import { dialerRoutes } from "../modules/dialer/routes.js";
import { createCsrf, CSRF_HEADER } from "./csrf.js";
import { createErrorHandler, notFoundHandler } from "./error-handler.js";
import { createRateLimiters, defaultRateLimits, type RateLimits } from "./rate-limit.js";
import { healthRoutes } from "./routes/health.js";

export type AppDeps = {
  env: Env;
  prisma: PrismaClient;
  logger: Logger;
  mailer: Mailer;
  /** Background jobs: pg-boss in the server, an inline queue in tests. */
  queue: JobQueue;
  services?: Services;
  /** Live updates for /api/events. Absent in tests that don't need them. */
  events?: EventHub;
  rateLimits?: RateLimits;
  auth?: Auth;
  guestDirectory?: GuestDirectory;
};

/** CORS allows only the CRM origin, plus localhost:3000 outside production (MASTER-PLAN §4.2). */
export function allowedOrigins(env: Env): string[] {
  const origins = new Set([env.APP_URL]);
  if (env.NODE_ENV !== "production") origins.add("http://localhost:3000");
  return [...origins];
}

export function createApp(deps: AppDeps): Express {
  const { env, prisma, logger, mailer } = deps;
  const origins = allowedOrigins(env);
  const cookies = cookieConfig(env);
  const limits = createRateLimiters(deps.rateLimits ?? defaultRateLimits);
  const csrf = createCsrf({ secure: cookies.secure, allowedOrigins: origins });
  const auth = deps.auth ?? createAuth({ env, prisma, logger, mailer });
  const requireAuth = createRequireAuth({ auth, prisma });
  const invites = createInviteService({
    env,
    prisma,
    mailer,
    logger,
    guestDirectory: deps.guestDirectory ?? createGuestDirectory(env),
  });
  const services =
    deps.services ??
    (() => {
      const integrations = integrationsFromEnv(env);
      const apify = integrations.apify;
      const apifyWebhook = apifyWebhookUrl(
        env.WEBHOOK_BASE_URL ?? env.API_URL,
        env.APIFY_WEBHOOK_SECRET,
      );
      return createServices(prisma, {
        integrations,
        mailer,
        logger,
        queue: () => deps.queue,
        webhookBaseUrl: env.WEBHOOK_BASE_URL,
        apifyWebhookUrl: apifyWebhook,
        backupRequired: env.NODE_ENV === "production",
        campaignProvider:
          integrations.apify && apifyWebhook
            ? createApifyCampaignProvider({
                client: integrations.apify,
                actor: GOOGLE_MAPS_ACTOR,
                webhookUrl: apifyWebhook,
              })
            : undefined,
        campaignFunds:
          apify && apifyWebhook
            ? async () => {
                try {
                  const limits = await apify.limits();
                  return {
                    known: true,
                    remainingMicroUsd: Math.max(
                      0,
                      Math.round((limits.maxUsd - limits.usedUsd) * 1_000_000),
                    ),
                  };
                } catch {
                  return { known: false, remainingMicroUsd: null };
                }
              }
            : env.NODE_ENV === "production"
              ? () => Promise.resolve({ known: false, remainingMicroUsd: null })
              : undefined,
      });
    })();

  const app = express();
  app.disable("x-powered-by");
  // Behind Caddy (and Cloudflare) in production; trust one proxy hop for req.ip.
  app.set("trust proxy", env.NODE_ENV === "production" ? 1 : false);

  app.use(
    pinoHttp({
      logger,
      wrapSerializers: false,
      serializers: {
        req(req: IncomingMessage) {
          const serialized = stdSerializers.req(req);
          serialized.url = serialized.url.split("?")[0] ?? "";
          delete serialized.headers.referer;
          delete serialized.headers.referrer;
          return serialized;
        },
        res(res: ServerResponse) {
          const serialized = stdSerializers.res(res);
          delete serialized.headers.location;
          return serialized;
        },
      },
      autoLogging: { ignore: (req) => req.url === "/health" },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: "same-site" },
    }),
  );
  app.use(
    cors({
      origin: origins,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["content-type", CSRF_HEADER],
      // The CSV export's file name is in Content-Disposition (§12).
      exposedHeaders: ["content-disposition"],
      maxAge: 600,
    }),
  );
  app.use(cookieParser());
  app.use(requestContext);

  app.use(healthRoutes(prisma));

  // Webhooks verify their own signature on the raw body, so they come before JSON parsing and CSRF.
  app.use(
    websiteFormRoutes({
      prisma,
      secret: env.WEBSITE_FORM_SECRET,
      queue: deps.queue,
      limiter: limits.webhook,
    }),
  );

  app.use(
    metaWebhookRoutes({
      prisma,
      appSecret: env.META_APP_SECRET,
      verifyToken: env.META_VERIFY_TOKEN,
      queue: deps.queue,
      limiter: limits.webhook,
      logger,
      phoneNumberId: env.META_PHONE_NUMBER_ID,
      wabaId: env.META_WABA_ID,
    }),
  );

  app.use(
    sarvamWebhookRoutes({
      prisma,
      aiCalls: services.aiCalls,
      token: env.SARVAM_WEBHOOK_TOKEN,
      signingSecret: env.SARVAM_WEBHOOK_SECRET,
      queue: deps.queue,
      limiter: limits.webhook,
      logger,
    }),
  );

  app.use(
    vobizWebhookRoutes({
      prisma,
      dialer: services.dialer,
      notice: services.notice,
      authToken: env.VOBIZ_AUTH_TOKEN,
      publicBase: env.WEBHOOK_BASE_URL,
      queue: deps.queue,
      limiter: limits.webhook,
      logger,
    }),
  );

  app.use(
    plivoWebhookRoutes({
      prisma,
      actions: {
        answer: (params, attempt) => services.dialer.answerPlivo(params, attempt),
        notice: (params, attempt) => services.dialer.noticePlivo(params, attempt),
        status: (params, step, attempt) => services.dialer.statusPlivo(params, step, attempt),
        hangup: (params, attempt) => services.dialer.hangupPlivo(params, attempt),
        recording: (params) => services.dialer.recordingPlivo(params),
      },
      authToken: env.PLIVO_AUTH_TOKEN,
      publicBase: env.WEBHOOK_BASE_URL,
      limiter: limits.webhook,
      logger,
    }),
  );

  app.use(
    apifyWebhookRoutes({
      prisma,
      secret: env.APIFY_WEBHOOK_SECRET,
      queue: deps.queue,
      limiter: limits.webhook,
      logger,
    }),
  );

  // Better Auth parses its own body and checks Origin on state-changing requests.
  app.all("/api/auth/{*path}", limits.auth, (req, res) => {
    if (req.method === "GET" && req.path === "/api/auth/callback/microsoft") {
      const token = (req.cookies as Record<string, unknown>)[cookies.invite.name];
      if (typeof token === "string" && /^[\w-]{20,200}$/.test(token))
        setRequestValue(MICROSOFT_INVITE_TOKEN, token);
    }
    return toNodeHandler(auth)(req, res);
  });

  app.use("/api", limits.api);
  // CSV import sends the file's text (up to 2,000 rows); everything else stays small.
  app.use("/api/import", express.json({ limit: "1mb" }));
  // A call list of up to 1,000 rows, as CSV text or base64 XLSX.
  app.use("/api/ai-calls/campaigns", express.json({ limit: "3mb" }));
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/csrf", csrf.issue);
  app.use("/api", csrf.verify);

  app.use("/api", meRoutes(requireAuth));
  app.use("/api", inviteRoutes({ service: invites, requireAuth, inviteCookie: cookies.invite }));
  app.use(
    "/api",
    userRoutes({
      service: createUserService(prisma, {
        handOver: (tx, userId, toId, actorId) =>
          services.sourcing.handOver(tx, userId, toId, actorId),
      }),
      requireAuth,
    }),
  );
  app.use("/api", roleRoutes({ service: createRoleService(prisma), requireAuth }));
  app.use("/api", teamRoutes({ service: createTeamService(prisma), requireAuth }));
  app.use("/api", auditRoutes({ prisma, requireAuth }));
  app.use("/api", crmRoutes({ prisma, services, requireAuth, events: deps.events }));
  app.use("/api", whatsappRoutes({ prisma, services, requireAuth }));
  app.use("/api", aiCallRoutes({ prisma, services, requireAuth }));
  app.use("/api", dialerRoutes({ prisma, services, requireAuth }));
  app.use("/api", coldEmailRoutes(prisma, services, requireAuth));
  app.use("/api", sourcingRoutes({ services, requireAuth }));
  app.use("/api", unifiedRoutes({ services, requireAuth }));
  app.use("/api", salesRoutingRoutes({ service: services.salesRouting, requireAuth }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
