-- AlterTable
ALTER TABLE "public"."users"
  ADD COLUMN IF NOT EXISTS "password_hash" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "google_id_hmac" BYTEA,
  ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ux_users_google_id_hmac" ON "public"."users"("google_id_hmac");
