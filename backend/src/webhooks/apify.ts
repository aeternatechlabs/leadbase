import type { PrismaClient } from "@leadbase/db";
import express, { Router } from "express";
import { safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { handler } from "../http/handler.js";
import { APIFY_PROVIDER } from "../modules/sourcing/service.js";

// POST /webhooks/apify/{secret} (MASTER-PLAN §4.3, §11.5 step 3). The ad-hoc webhook each run
// is started with. The secret in the path is compared in constant time; a wrong one looks like an
// unknown path. The body is never trusted: only the run id is taken from it, stored once per run
// and event, answered 200, and the worker fetches the run and its dataset from the Apify API.

const RUN_ID = /^[A-Za-z0-9]{6,40}$/;

export function apifyWebhookRoutes({
  prisma,
  secret,
  queue,
  limiter,
  logger,
}: {
  prisma: PrismaClient;
  secret: string | undefined;
  queue: JobQueue;
  limiter: express.RequestHandler;
  logger: Logger;
}): Router {
  const router = Router();
  router.post(
    "/webhooks/apify/:secret",
    limiter,
    (req, _res, next) => {
      const given = req.params.secret;
      if (!secret || typeof given !== "string" || !safeEqual(given, secret)) {
        next(new AppError("not_found", "Not found"));
        return;
      }
      next();
    },
    express.json({ limit: "64kb" }),
    handler(async (req, res) => {
      const body = (req.body ?? {}) as {
        eventType?: unknown;
        eventData?: { actorRunId?: unknown };
        resource?: { id?: unknown };
      };
      const runId = body.eventData?.actorRunId ?? body.resource?.id;
      if (typeof runId !== "string" || !RUN_ID.test(runId))
        throw new AppError("bad_request", "Malformed request.");
      const eventType = typeof body.eventType === "string" ? body.eventType.slice(0, 40) : "run";
      const stored = await prisma.webhookEvent.createManyAndReturn({
        data: [
          {
            provider: APIFY_PROVIDER,
            eventKey: `${APIFY_PROVIDER}:${runId}:${eventType}`,
            // Only the run id is kept; everything else is fetched from Apify.
            payload: { runId, eventType },
          },
        ],
        skipDuplicates: true,
      });
      const event = stored[0];
      if (!event) {
        res.json({ status: "duplicate" });
        return;
      }
      await queue.send(jobNames.apifyWebhook, { eventId: event.id }).catch((err: unknown) => {
        logger.error({ err, eventId: event.id }, "could not queue an apify webhook");
      });
      res.json({ status: "accepted" });
    }),
  );
  return router;
}
