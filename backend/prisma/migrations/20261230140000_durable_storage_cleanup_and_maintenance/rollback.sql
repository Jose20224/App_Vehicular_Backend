BEGIN;
REVOKE DELETE ON public.processed_mutations FROM app_runtime;
DROP TABLE IF EXISTS public.storage_cleanup_tasks;
ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_photo_pending_metadata;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_photo_pending_metadata CHECK (
    (photo_pending_object_key IS NULL AND photo_pending_mime_type IS NULL AND photo_pending_size_bytes IS NULL)
    OR (photo_pending_object_key IS NOT NULL
      AND photo_pending_mime_type IN ('image/jpeg', 'image/png', 'image/webp')
      AND photo_pending_size_bytes > 0)
  );
ALTER TABLE public.vehicles DROP COLUMN IF EXISTS photo_pending_url_issued_at;
COMMIT;
