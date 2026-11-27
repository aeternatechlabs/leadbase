import type { PrismaClient } from "@leadbase/db";
import { Router } from "express";

/** /health is liveness; /ready checks dependencies (MASTER-PLAN §15). */
export function healthRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  router.get("/ready", async (_req, res) => {
    const checks: Record<string, "ok" | "fail"> = {};
    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.database = "ok";
    } catch {
      checks.database = "fail";
    }
    const ready = Object.values(checks).every((c) => c === "ok");
    res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "fail", checks });
  });

  return router;
}
