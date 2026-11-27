import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError, toErrorResponse } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError("not_found", "Route not found"));
};

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const { status, body } = toErrorResponse(err);
    if (status >= 500) logger.error({ err, path: req.path, method: req.method }, "request failed");
    if (res.headersSent) return;
    res.status(status).json(body);
  };
}
