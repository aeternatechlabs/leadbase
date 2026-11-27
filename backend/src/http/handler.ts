import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Wraps an async route so a rejected promise reaches the error handler. */
export function handler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}
