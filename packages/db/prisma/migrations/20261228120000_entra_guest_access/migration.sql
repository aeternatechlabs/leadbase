BEGIN;
ALTER TABLE "users" ADD COLUMN "entraGuestOid" TEXT;
ALTER TABLE "invites" ADD COLUMN "entraGuestOid" TEXT;
CREATE UNIQUE INDEX "users_entraGuestOid_key" ON "users"("entraGuestOid");
CREATE INDEX "invites_entraGuestOid_idx" ON "invites"("entraGuestOid");
COMMIT;
