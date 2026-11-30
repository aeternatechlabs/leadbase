import { createHash } from "node:crypto";
import type { PrismaClient } from "@leadbase/db";
import express, { Router, type Request, type Response } from "express";
import {
  VOBIZ_NONCE_V3,
  VOBIZ_SIGNATURE_V1,
  VOBIZ_SIGNATURE_V3,
  verifyVobizSignature,
} from "../integrations/vobiz.js";
import { handler } from "../http/handler.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { jobNames, type JobQueue } from "../lib/queue.js";
import { VOBIZ_PROVIDER, type DialerService, type VobizParams } from "../modules/dialer/service.js";
import type { NoticeService } from "../modules/dialer/notice.js";
import { noticeLanguage } from "../modules/dialer/rules.js";

// POST /webhooks/vobiz/{answer,hangup,recording,status} and /notice (MASTER-PLAN §4.3). Every
// request must carry valid X-Vobiz-Signature (V1, covers the parameters) and
// X-Vobiz-Signature-V3 with its nonce, signed with the account auth token over the public URL.
// A nonce seen in the last 5 minutes is refused, so a captured request cannot be replayed. Then:
// answer, notice and the Dial action return VobizXML at once (call control); hangup, recording
// and Dial events are stored once (a duplicate delivery is ignored), answered 200 and processed
// in a job (§4.1).

/** Seen nonces are kept this long (§4.3); the dialer sweep deletes older rows. */
export const NONCE_TTL_MS = 5 * 60 * 1000;

const EMPTY = `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;

/** The decoded parameters in the order received: form fields, or a flat JSON object. */
export function callbackParams(req: Request): [string, string][] {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!raw) return [];
  if ((req.get("content-type") ?? "").includes("application/json")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      return Object.entries(obj).map(([k, v]) => [
        k,
        typeof v === "string" ? v : JSON.stringify(v),
      ]);
    } catch {
      return [];
    }
  }
  return [...new URLSearchParams(raw).entries()];
}

export function vobizWebhookRoutes({
  prisma,
  dialer,
  notice,
  authToken,
  publicBase,
  queue,
  limiter,
  logger,
}: {
  prisma: PrismaClient;
  dialer: DialerService;
  notice: NoticeService;
  authToken: string | undefined;
  /** WEBHOOK_BASE_URL: the URL Vobiz signs is this base plus the path. */
  publicBase: string | undefined;
  queue: JobQueue;
  limiter: express.RequestHandler;
  logger: Logger;
}): Router {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: "64kb" });

  /** Verifies both signatures and the nonce. Fails closed. Returns the params. */
  async function verified(req: Request): Promise<VobizParams> {
    if (!authToken || !publicBase)
      throw new AppError("service_unavailable", "Vobiz is not configured on this server.");
    const params = callbackParams(req);
    const url = `${publicBase.replace(/\/$/, "")}${req.originalUrl}`;
    const nonce = req.get(VOBIZ_NONCE_V3);
    const ok = verifyVobizSignature({
      url,
      params,
      headers: { v1: req.get(VOBIZ_SIGNATURE_V1), v3: req.get(VOBIZ_SIGNATURE_V3), nonce },
      authToken,
    });
    if (!ok) throw new AppError("unauthenticated", "Invalid signature.");
    const seen = await prisma.webhookNonce.createManyAndReturn({
      data: [{ key: `${VOBIZ_PROVIDER}:${nonce ?? ""}` }],
      skipDuplicates: true,
    });
    if (!seen.length) throw new AppError("unauthenticated", "Replayed request.");
    return Object.fromEntries(params);
  }

  /** Stores a callback once, keyed by its content, and queues it (§4.1). */
  async function store(kind: string, p: VobizParams) {
    const sorted = Object.keys(p)
      .sort()
      .map((k) => `${k}=${p[k] ?? ""}`)
      .join("&");
    const key = `${VOBIZ_PROVIDER}:${kind}:${createHash("sha256").update(sorted).digest("hex")}`;
    const stored = await prisma.webhookEvent.createManyAndReturn({
      data: [
        {
          provider: VOBIZ_PROVIDER,
          eventKey: key,
          payload: { ...p, _kind: kind },
        },
      ],
      skipDuplicates: true,
    });
    const event = stored[0];
    if (!event) return false;
    await queue.send(jobNames.vobizWebhook, { eventId: event.id }).catch((err: unknown) => {
      logger.error({ err, eventId: event.id }, "could not queue a vobiz webhook");
    });
    return true;
  }

  const xml = (res: Response, body: string) => {
    res.set("content-type", "application/xml; charset=utf-8").send(body);
  };

  router.post(
    "/webhooks/vobiz/answer",
    limiter,
    raw,
    handler(async (req, res) => {
      const p = await verified(req);
      // An inbound call's hangup goes to the application's hangup_url, which is /hangup too.
      try {
        xml(res, await dialer.answer(p));
      } catch (err) {
        logger.error({ err }, "vobiz answer failed");
        xml(res, `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
      }
    }),
  );

  /** The confirmSound document: the recording notice, played to the customer on answer (§3.4). */
  router.post(
    "/webhooks/vobiz/notice",
    limiter,
    raw,
    handler(async (req, res) => {
      await verified(req);
      const lang = noticeLanguage(typeof req.query.notice === "string" ? req.query.notice : "en");
      xml(
        res,
        `<?xml version="1.0" encoding="UTF-8"?><Response>${await notice.xml(lang)}</Response>`,
      );
    }),
  );

  /** Dial callbackUrl events, and with ?step= the Dial action, which returns the next step. */
  router.post(
    "/webhooks/vobiz/status",
    limiter,
    raw,
    handler(async (req, res) => {
      const p = await verified(req);
      await store("dial", p);
      const step = typeof req.query.step === "string" ? Number(req.query.step) : NaN;
      if (Number.isInteger(step)) {
        // Process the final result now, so the next step sees the call's real state.
        try {
          await dialer.onDialEvent(p);
        } catch (err) {
          logger.warn({ err }, "vobiz dial result not applied inline; the job retries it");
        }
        xml(res, await dialer.dialAction(p, step));
        return;
      }
      xml(res, EMPTY);
    }),
  );

  router.post(
    "/webhooks/vobiz/hangup",
    limiter,
    raw,
    handler(async (req, res) => {
      await store("hangup", await verified(req));
      xml(res, EMPTY);
    }),
  );

  router.post(
    "/webhooks/vobiz/recording",
    limiter,
    raw,
    handler(async (req, res) => {
      await store("recording", await verified(req));
      xml(res, EMPTY);
    }),
  );

  return router;
}
