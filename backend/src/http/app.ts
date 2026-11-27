import type { PrismaClient } from "@leadbase/db";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Env } from "../config/env.js";
import type { Logger } from "../lib/logger.js";
import type { Mailer } from "../lib/mailer.js";
import { createCsrf, CSRF_HEADER } from "./csrf.js";
import { createErrorHandler, notFoundHandler } from "./error-handler.js";
import { createRateLimiters, defaultRateLimits, type RateLimits } from "./rate-limit.js";
import { healthRoutes } from "./routes/health.js";

export type AppDeps = {
  env: Env;
  prisma: PrismaClient;
  logger: Logger;
  mailer: Mailer;
  rateLimits?: RateLimits;
};

/** CORS allows only the CRM origin, plus localhost:3000 outside production (MASTER-PLAN §4.2). */
export function allowedOrigins(env: Env): string[] {
  const origins = new Set([env.APP_URL]);
  if (env.NODE_ENV !== "production") origins.add("http://localhost:3000");
  return [...origins];
}

export function createApp(deps: AppDeps): Express {
  const { env, prisma, logger } = deps;
  const origins = allowedOrigins(env);
  const secure = env.API_URL.startsWith("https://");
  const limits = createRateLimiters(deps.rateLimits ?? defaultRateLimits);
  const csrf = createCsrf({ secure, allowedOrigins: origins });

  const app = express();
  app.disable("x-powered-by");
  // Behind Caddy (and Cloudflare) in production; trust one proxy hop for req.ip.
  app.set("trust proxy", env.NODE_ENV === "production" ? 1 : false);

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === "/health" } }));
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
      maxAge: 600,
    }),
  );
  app.use(cookieParser());

  app.use(healthRoutes(prisma));

  app.use("/api", limits.api);
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/csrf", csrf.issue);
  app.use("/api", csrf.verify);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
