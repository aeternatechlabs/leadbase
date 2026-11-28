import { createHash } from "node:crypto";
import type { PrismaClient } from "@leadbase/db";
import express, { Router } from "express";
import { safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { handler } from "../http/handler.js";
import { verifyMetaSignature, type MetaWebhook } from "../integrations/meta.js";
import { META_PROVIDER, metaEventKeys } from "../modules/whatsapp/service.js";

// GET/POST /webhooks/meta (MASTER-PLAN §4.3). GET answers Meta's subscription check with the
// verify token. POST checks X-Hub-Signature-256 with the app secret on the raw body, stores the
// payload in webhook_events under a unique key, replies 200 and processes it in a job (§4.1).

export const META_SIGNATURE_HEADER = "x-hub-signature-256";

/** One key per delivery. Meta retries the same body, so a retry maps to the same key. */
export function metaDeliveryKey(body: MetaWebhook, raw: Buffer): string {
  const keys = metaEventKeys(body).sort();
  const basis = keys.length ? keys.join("|") : raw.toString("utf8");
  return `${META_PROVIDER}:${createHash("sha256").update(basis).digest("hex")}`;
}

export function metaWebhookRoutes({
  prisma,
  appSecret,
  verifyToken,
  queue,
  limiter,
  logger,
}: {
  prisma: PrismaClient;
  appSecret: string | undefined;
  verifyToken: string | undefined;
  queue: JobQueue;
  limiter: express.RequestHandler;
  logger: Logger;
}): Router {
  const router = Router();

  router.get("/webhooks/meta", limiter, (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    if (
      verifyToken &&
      mode === "subscribe" &&
      typeof token === "string" &&
      typeof challenge === "string" &&
      /^[\w-]{1,200}$/.test(challenge) &&
      safeEqual(token, verifyToken)
    ) {
      res.type("text/plain").send(challenge);
      return;
    }
    res.status(403).json({ error: { code: "forbidden", message: "Verification failed." } });
  });

  router.post(
    "/webhooks/meta",
    limiter,
    express.raw({ type: "application/json", limit: "1mb" }),
    handler(async (req, res) => {
      if (!appSecret)
        throw new AppError("service_unavailable", "WhatsApp is not configured on this server.");
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!verifyMetaSignature(appSecret, req.get(META_SIGNATURE_HEADER), raw))
        throw new AppError("unauthenticated", "Invalid signature.");
      let body: MetaWebhook;
      try {
        body = JSON.parse(raw.toString("utf8")) as MetaWebhook;
      } catch {
        throw new AppError("bad_request", "Malformed request.");
      }
      if (body.object !== "whatsapp_business_account") {
        res.json({ status: "ignored" });
        return;
      }
      const stored = await prisma.webhookEvent.createManyAndReturn({
        data: [{ provider: META_PROVIDER, eventKey: metaDeliveryKey(body, raw), payload: body }],
        skipDuplicates: true,
      });
      const event = stored[0];
      // A retried delivery is acknowledged but never processed twice (§4.1).
      if (!event) {
        res.json({ status: "duplicate" });
        return;
      }
      await queue.send(jobNames.metaWebhook, { eventId: event.id }).catch((err: unknown) => {
        // The event is stored; it can be replayed from webhook_events. Meta must still get 200.
        logger.error({ err, eventId: event.id }, "could not queue a meta webhook");
      });
      res.json({ status: "accepted" });
    }),
  );
  return router;
}
