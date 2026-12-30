-- No se puede volver a Android/iOS si aún existen sesiones web.
-- Se exige revocar y purgar esas sesiones antes de restaurar la restricción anterior.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.sync_devices WHERE platform = 'web') THEN
    RAISE EXCEPTION 'No se puede revertir: existen dispositivos web. Revoca y purga esas sesiones antes de revertir.';
  END IF;
END $$;

ALTER TABLE public.sync_devices
  DROP CONSTRAINT IF EXISTS sync_devices_platform_check;

ALTER TABLE public.sync_devices
  ADD CONSTRAINT sync_devices_platform_check
  CHECK (platform IN ('android', 'ios'));
