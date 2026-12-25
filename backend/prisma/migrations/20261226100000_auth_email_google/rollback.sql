DROP INDEX IF EXISTS "public"."ux_users_google_id_hmac";

ALTER TABLE "public"."users"
  DROP COLUMN IF EXISTS "email_verified_at",
  DROP COLUMN IF EXISTS "google_id_hmac",
  DROP COLUMN IF EXISTS "password_hash";
