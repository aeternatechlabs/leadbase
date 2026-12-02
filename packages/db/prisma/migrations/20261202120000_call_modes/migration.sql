-- Phase 8A.1 call modes (owner decision, 2 Dec 2026): each agent's prospect call mode, Manual or
-- Automatic, with null meaning the default from Settings → Lead sourcing. A Manual call entry is
-- made from the agent's own phone, so Leadbase did not place or record it.
ALTER TABLE "users" ADD COLUMN "callMode" TEXT;
ALTER TABLE "calls" ADD COLUMN "manual" BOOLEAN NOT NULL DEFAULT false;
