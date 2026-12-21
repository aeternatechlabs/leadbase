import type { Request } from "express";

const MAX_FIELD_COUNT = 80;
const MAX_KEY_LENGTH = 128;
const MAX_VALUE_LENGTH = 4096;

/** Plivo Voice callbacks are form POSTs. Reject duplicate fields because the verifier takes a map. */
export function parsePlivoForm(req: Request): Record<string, string> {
  if (req.method !== "POST") throw new Error("Plivo webhook method must be POST.");
  const contentType = req.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded")
    throw new Error("Unsupported Plivo webhook content type.");
  if (!Buffer.isBuffer(req.body) || req.body.length > 64 * 1024)
    throw new Error("Invalid Plivo webhook body.");

  const params = new URLSearchParams(req.body.toString("utf8"));
  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  let count = 0;
  for (const [key, value] of params) {
    if (++count > MAX_FIELD_COUNT) throw new Error("Too many Plivo webhook fields.");
    if (!key || key.length > MAX_KEY_LENGTH || value.length > MAX_VALUE_LENGTH)
      throw new Error("Invalid Plivo webhook field.");
    if (Object.hasOwn(result, key)) throw new Error("Duplicate Plivo webhook field.");
    result[key] = value;
  }
  return result;
}

/** Builds only callback URLs under the configured API origin; values are opaque correlation IDs. */
export function plivoCallbackUrl(base: string, path: string, correlation?: string): string {
  const origin = new URL(base);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/"
  )
    throw new Error("Plivo callback base must be a clean HTTPS origin.");
  if (!path.startsWith("/webhooks/plivo/") || path.includes(".."))
    throw new Error("Invalid Plivo callback path.");
  const url = new URL(path, origin);
  if (correlation) url.searchParams.set("attempt", correlation);
  return url.toString();
}
