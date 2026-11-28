import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";

export type RequestMeta = { ip: string | null; userAgent: string | null };

type Store = RequestMeta & { values: Map<string, unknown> };

const storage = new AsyncLocalStorage<Store>();

/** Makes the caller's IP and user agent available to code that has no `req`, such as auth hooks. */
export const requestContext: RequestHandler = (req, _res, next) => {
  storage.run(
    { ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null, values: new Map() },
    next,
  );
};

export function currentRequestMeta(): RequestMeta {
  const store = storage.getStore();
  return { ip: store?.ip ?? null, userAgent: store?.userAgent ?? null };
}

/** Per-request scratch values, for passing a decision between auth steps of one request. */
export function setRequestValue(key: string, value: unknown): void {
  storage.getStore()?.values.set(key, value);
}

export function getRequestValue(key: string): unknown {
  return storage.getStore()?.values.get(key);
}
