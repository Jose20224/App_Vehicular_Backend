DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'vault') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA vault TO app_migrator';
    EXECUTE 'GRANT SELECT ON vault.decrypted_secrets TO app_migrator';

    EXECUTE $function$
      CREATE OR REPLACE FUNCTION public.get_supabase_vault_secret(secret_name text)
      RETURNS text
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = vault, pg_temp
      AS $body$
        SELECT decrypted_secret
        FROM decrypted_secrets
        WHERE name = secret_name
        LIMIT 1
      $body$
    $function$;

    EXECUTE 'REVOKE ALL ON FUNCTION public.get_supabase_vault_secret(text) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_supabase_vault_secret(text) TO app_runtime';
  END IF;
END
$migration$;
