import type { Prisma, PrismaClient } from "@leadbase/db";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { handler } from "../http/handler.js";
import { verifySarvamSignature, type SarvamAttempt } from "../integrations/sarvam.js";
import { SARVAM_PROVIDER, type AiCallService } from "../modules/ai-calls/service.js";

// POST /webhooks/sarvam/{token}/on-start and /on-end (MASTER-PLAN §4.3). Both need the secret
// token in the path, compared in constant time. On-start is the agent's on_start API tool: it
// returns the call's context, checked against our records (the member id must exist). On-end
// is the campaign webhook: Sarvam HMAC-signs every attempt result with the stored webhook
// config's secret; it is verified on the raw body, stored once per attempt id, answered 200 and
// processed in a job (§4.1).

export const SARVAM_SIGNATURE_HEADER = "sarvam-signature";
export const SARVAM_TIMESTAMP_HEADER = "sarvam-timestamp";

const onStartSchema = z.object({
  member_id: z.string().trim().min(1).max(64),
  lead_id: z.string().trim().max(64).optional(),
  interaction_id: z.string().trim().max(200).optional(),
});

const attemptSchema = z
  .object({
    attempt_id: z.string().min(1).max(200),
    campaign_id: z.string().min(1).max(200),
    user_identifier: z.string().min(1).max(64),
  })
  .loose();

export function sarvamWebhookRoutes({
  prisma,
  aiCalls,
  token,
  signingSecret,
  queue,
  limiter,
  logger,
}: {
  prisma: PrismaClient;
  aiCalls: AiCallService;
  token: string | undefined;
  signingSecret: string | undefined;
  queue: JobQueue;
  limiter: express.RequestHandler;
  logger: Logger;
}): Router {
  const router = Router();

  /** The path token. A wrong token looks the same as an unknown path. */
  function checkToken(req: Request, _res: Response, next: NextFunction) {
    const given = req.params.token;
    if (!token || typeof given !== "string" || !safeEqual(given, token)) {
      next(new AppError("not_found", "Not found"));
      return;
    }
    next();
  }

  router.post(
    "/webhooks/sarvam/:token/on-start",
    limiter,
    checkToken,
    express.json({ limit: "16kb" }),
    handler(async (req, res) => {
      const input = onStartSchema.safeParse(req.body);
      if (!input.success) throw new AppError("bad_request", "Malformed request.");
      const context = await aiCalls.callContext(input.data.member_id);
      if (!context) throw new AppError("not_found", "Unknown call.");
      res.json(context);
    }),
  );

  router.post(
    "/webhooks/sarvam/:token/on-end",
    limiter,
    checkToken,
    express.raw({ type: "application/json", limit: "2mb" }),
    handler(async (req, res) => {
      if (!signingSecret)
        throw new AppError("service_unavailable", "Sarvam is not configured on this server.");
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (
        !verifySarvamSignature(
          signingSecret,
          req.get(SARVAM_SIGNATURE_HEADER),
          req.get(SARVAM_TIMESTAMP_HEADER),
          raw,
        )
      )
        throw new AppError("unauthenticated", "Invalid signature.");
      let body: SarvamAttempt;
      try {
        body = attemptSchema.parse(JSON.parse(raw.toString("utf8"))) as unknown as SarvamAttempt;
      } catch {
        throw new AppError("bad_request", "Malformed request.");
      }
      const stored = await prisma.webhookEvent.createManyAndReturn({
        data: [
          {
            provider: SARVAM_PROVIDER,
            eventKey: `${SARVAM_PROVIDER}:attempt:${body.attempt_id}`,
            payload: body as unknown as Prisma.InputJsonObject,
          },
        ],
        skipDuplicates: true,
      });
      const event = stored[0];
      // A retried delivery is acknowledged but never processed twice (§4.1).
      if (!event) {
        res.json({ status: "duplicate" });
        return;
      }
      await queue.send(jobNames.sarvamWebhook, { eventId: event.id }).catch((err: unknown) => {
        logger.error({ err, eventId: event.id }, "could not queue a sarvam webhook");
      });
      res.json({ status: "accepted" });
    }),
  );
  return router;
}
