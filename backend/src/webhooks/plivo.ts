import type { PrismaClient } from "@leadbase/db";
import express, { Router, type Response } from "express";
import { handler } from "../http/handler.js";
import type { Logger } from "../lib/logger.js";
import { AppError } from "../lib/errors.js";
import { verifyPlivoWebhook } from "./plivo-security.js";

const EMPTY_XML = `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;
const SAFE_HANGUP_XML = `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;

export type PlivoWebhookActions = {
  answer(params: Record<string, string>, attempt: string | null): Promise<string>;
  notice(params: Record<string, string>, attempt: string | null): Promise<string>;
  status(
    params: Record<string, string>,
    actionStep: number | null,
    attempt: string | null,
  ): Promise<string | undefined>;
  hangup(params: Record<string, string>, attempt: string | null): Promise<void>;
  recording(params: Record<string, string>): Promise<void>;
};

export function plivoWebhookRoutes(deps: {
  prisma: PrismaClient;
  actions: PlivoWebhookActions;
  authToken?: string;
  publicBase?: string;
  limiter: express.RequestHandler;
  logger: Logger;
}): Router {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: "64kb" });
  const sendXml = (res: Response, value: string) =>
    res.set("content-type", "application/xml; charset=utf-8").send(value);
  const verify = (req: express.Request) =>
    verifyPlivoWebhook(req, {
      prisma: deps.prisma,
      authToken: deps.authToken,
      publicBase: deps.publicBase,
    });

  router.post(
    "/webhooks/plivo/answer",
    deps.limiter,
    raw,
    handler(async (req, res) => {
      const params = await verify(req);
      try {
        sendXml(
          res,
          await deps.actions.answer(
            params,
            typeof req.query.attempt === "string" ? req.query.attempt : null,
          ),
        );
      } catch (err) {
        deps.logger.error({ err }, "plivo answer callback failed");
        sendXml(res, SAFE_HANGUP_XML);
      }
    }),
  );

  router.post(
    "/webhooks/plivo/notice",
    deps.limiter,
    raw,
    handler(async (req, res) => {
      const params = await verify(req);
      if (typeof req.query.notice === "string") params.notice = req.query.notice;
      sendXml(
        res,
        await deps.actions.notice(
          params,
          typeof req.query.attempt === "string" ? req.query.attempt : null,
        ),
      );
    }),
  );

  router.post(
    "/webhooks/plivo/status",
    deps.limiter,
    raw,
    handler(async (req, res) => {
      const params = await verify(req);
      const rawStep = req.query.step;
      const step = typeof rawStep === "string" ? Number(rawStep) : null;
      if (step !== null && (!Number.isInteger(step) || step < 0 || step > 100))
        throw new AppError("bad_request", "Invalid Plivo Dial step.");
      const xml = await deps.actions.status(
        params,
        step,
        typeof req.query.attempt === "string" ? req.query.attempt : null,
      );
      sendXml(res, xml ?? EMPTY_XML);
    }),
  );

  router.post(
    "/webhooks/plivo/hangup",
    deps.limiter,
    raw,
    handler(async (req, res) => {
      await deps.actions.hangup(
        await verify(req),
        typeof req.query.attempt === "string" ? req.query.attempt : null,
      );
      sendXml(res, EMPTY_XML);
    }),
  );

  router.post(
    "/webhooks/plivo/recording",
    deps.limiter,
    raw,
    handler(async (req, res) => {
      await deps.actions.recording(await verify(req));
      sendXml(res, EMPTY_XML);
    }),
  );
  return router;
}
