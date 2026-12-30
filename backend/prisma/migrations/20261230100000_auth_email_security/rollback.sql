-- Bloquea la reversa si dejaría cuentas sin posibilidad de acceso seguro.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE status = 'pending_verification' AND email_ciphertext IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'No se puede revertir auth_email_security mientras haya cuentas pendientes de verificación.';
  END IF;
END $$;

DROP TABLE IF EXISTS public.auth_email_tokens;
DROP TYPE IF EXISTS public.auth_email_token_purpose;
ALTER TABLE public.users DROP COLUMN IF EXISTS email_verification_previous_status;
