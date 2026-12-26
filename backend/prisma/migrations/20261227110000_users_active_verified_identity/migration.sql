-- Permite cuentas activas/suspendidas autenticadas por teléfono o por correo.
-- Mantiene completos todos los campos cifrados/HMAC del método de identidad.
-- Para correo exige email_verified_at; para teléfono conserva la regla B1 original.

BEGIN;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_active_phone_required;

ALTER TABLE public.users
  ADD CONSTRAINT users_active_verified_identity_required
  CHECK (
    status NOT IN ('active', 'suspended')
    OR (
      (
        phone_ciphertext IS NOT NULL
        AND phone_nonce IS NOT NULL
        AND phone_tag IS NOT NULL
        AND phone_encrypted_dek IS NOT NULL
        AND phone_key_version IS NOT NULL
        AND phone_hmac IS NOT NULL
        AND phone_hmac_key_version IS NOT NULL
      )
      OR
      (
        email_ciphertext IS NOT NULL
        AND email_nonce IS NOT NULL
        AND email_tag IS NOT NULL
        AND email_encrypted_dek IS NOT NULL
        AND email_key_version IS NOT NULL
        AND email_hmac IS NOT NULL
        AND email_hmac_key_version IS NOT NULL
        AND email_verified_at IS NOT NULL
      )
    )
  );

COMMENT ON CONSTRAINT users_active_verified_identity_required ON public.users IS
  'Las cuentas activas o suspendidas deben tener una identidad completa por teléfono o correo verificado.';

COMMIT;
