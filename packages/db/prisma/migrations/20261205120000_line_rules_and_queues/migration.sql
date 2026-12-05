-- Business lines, queues and phone rules (owner decisions, 5 Dec 2026, MASTER-PLAN §11.5 step 13).
-- Additive: two columns with defaults, and two one-time data fixes.

-- Each line's website rule: "any" | "without" | "with" an own website.
ALTER TABLE "business_lines" ADD COLUMN "websiteRule" TEXT NOT NULL DEFAULT 'any';
UPDATE "business_lines" SET "websiteRule" = 'without', "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 'bl_tech_services' OR "name" = 'Tech Labs services';

-- Details of line changes, referrals and closings by another line's outcome.
ALTER TABLE "prospect_events" ADD COLUMN "data" JSONB;

-- A website on a shared host (a social page, a WhatsApp link, a listing) is not the business's own
-- website: it gives no domain, so it is not used for duplicate checks. The website text is kept.
-- Keep in step with sharedWebsiteHosts in packages/shared/src/sourcing.ts.
UPDATE "prospects" SET "domain" = NULL, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "domain" IS NOT NULL AND EXISTS (
    SELECT 1 FROM unnest(ARRAY[
      'facebook.com', 'm.facebook.com', 'instagram.com', 'wa.me', 'api.whatsapp.com',
      'linktr.ee', 'justdial.com', 'sites.google.com', 'g.page', 'business.site'
    ]) AS h(host)
    WHERE "prospects"."domain" = h.host OR "prospects"."domain" LIKE '%.' || h.host
  );
