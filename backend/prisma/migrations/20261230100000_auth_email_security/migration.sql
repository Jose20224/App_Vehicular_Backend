-- El correo no se considera verificado hasta consumir un token enviado al buzón.
-- Las marcas antiguas eran automáticas; se invalidan y se conserva el estado suspendido.

BEGIN;

ALTER TABLE public.users
  ADD COLUMN email_verification_previous_status public.user_status;

UPDATE public.users
SET email_verification_previous_status = status,
    status = 'pending_verification'::public.user_status,
    email_verified_at = NULL
WHERE email_ciphertext IS NOT NULL
  AND phone_ciphertext IS NULL
  AND status IN ('active', 'suspended');

UPDATE public.users
SET email_verified_at = NULL
WHERE email_ciphertext IS NOT NULL
  AND phone_ciphertext IS NOT NULL;

CREATE TYPE public.auth_email_token_purpose AS ENUM ('email_verification', 'password_reset');

CREATE TABLE public.auth_email_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  purpose public.auth_email_token_purpose NOT NULL,
  token_hash BYTEA NOT NULL,
  expires_at TIMESTAMPTZ(6) NOT NULL,
  consumed_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT auth_email_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT ux_auth_email_tokens_token_hash UNIQUE (token_hash),
  CONSTRAINT auth_email_tokens_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT auth_email_tokens_hash_length CHECK (octet_length(token_hash) = 32),
  CONSTRAINT auth_email_tokens_expiry CHECK (expires_at > created_at)
);

CREATE INDEX ix_auth_email_tokens_user_purpose
  ON public.auth_email_tokens(user_id, purpose, consumed_at, expires_at);

GRANT SELECT, INSERT, UPDATE ON public.auth_email_tokens TO app_runtime;

COMMIT;
