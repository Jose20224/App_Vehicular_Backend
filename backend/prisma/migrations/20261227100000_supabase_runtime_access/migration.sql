-- Migracion Prisma: 20261227100000_supabase_runtime_access
BEGIN;

-- Las tablas public de Supabase se crean con RLS automaticamente por el evento
-- ensure_rls. El backend se conecta con app_runtime y no tiene BYPASSRLS, por lo
-- que este rol necesita politicas explicitas. No se concede acceso a anon ni
-- authenticated. La autorizacion por usuario permanece en la API NestJS.

-- Mantener el permiso DELETE fuera de los privilegios predeterminados.
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  REVOKE DELETE ON TABLES FROM app_runtime;

-- Reforzar las tablas ya creadas por esta cadena de migraciones.
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM app_runtime;
GRANT DELETE ON TABLE public.sync_bootstraps TO app_runtime;

-- No permitir que el proceso HTTP lea ni modifique el historial de migraciones.
REVOKE ALL ON TABLE public._prisma_migrations FROM app_runtime;

-- El runtime no consume la secuencia global de sync; el trigger la usa con el
-- propietario SECURITY DEFINER. Otras secuencias solo se conceden en su propia
-- migracion (por ejemplo ad_invoice_number_seq).
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM app_runtime;
REVOKE ALL ON SEQUENCE public.sync_version_seq FROM app_runtime;

-- Crear una politica backend-only para cada tabla de la aplicacion creada por
-- app_migrator. Se excluye _prisma_migrations deliberadamente.
DO $policies$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tableowner = 'app_migrator'
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',
      item.tablename
    );

    EXECUTE format(
      'DROP POLICY IF EXISTS app_runtime_backend_access ON public.%I',
      item.tablename
    );

    EXECUTE format(
      'CREATE POLICY app_runtime_backend_access ON public.%I ' ||
      'FOR ALL TO app_runtime USING (true) WITH CHECK (true)',
      item.tablename
    );
  END LOOP;
END
$policies$;

COMMIT;
