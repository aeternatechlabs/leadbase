import type { PrismaClient } from "@leadbase/db";
import type { Request } from "express";
import { verifyPlivoV3Signature } from "../integrations/plivo-signatures.js";
import { AppError } from "../lib/errors.js";
import { parsePlivoForm } from "./plivo-parse.js";

export async function verifyPlivoWebhook(
  req: Request,
  deps: { prisma: PrismaClient; authToken?: string; publicBase?: string },
): Promise<Record<string, string>> {
  if (!deps.authToken || !deps.publicBase)
    throw new AppError("service_unavailable", "Plivo webhooks are not configured.");
  let origin: URL;
  try {
    origin = new URL(deps.publicBase);
  } catch {
    throw new AppError("service_unavailable", "Plivo webhook origin is invalid.");
  }
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/"
  )
    throw new AppError("service_unavailable", "Plivo webhook origin must be a clean HTTPS origin.");

  let params: Record<string, string>;
  try {
    params = parsePlivoForm(req);
  } catch {
    throw new AppError("bad_request", "Invalid Plivo webhook form.");
  }
  const nonce = req.get("X-Plivo-Signature-V3-Nonce");
  const signature = req.get("X-Plivo-Signature-V3");
  const url = `${origin.origin}${req.originalUrl}`;
  if (
    !verifyPlivoV3Signature({
      method: req.method,
      url,
      nonce,
      signature,
      authToken: deps.authToken,
      params,
    })
  )
    throw new AppError("unauthenticated", "Invalid Plivo webhook signature.");

  const claimed = await deps.prisma.webhookNonce.createManyAndReturn({
    data: [{ key: `plivo:${nonce}` }],
    skipDuplicates: true,
  });
  if (!claimed.length) throw new AppError("unauthenticated", "Replayed Plivo webhook.");
  return params;
}
