BEGIN;
ALTER TABLE public.vehicles
  ADD COLUMN photo_pending_url_issued_at TIMESTAMPTZ(6) NULL;
UPDATE public.vehicles
SET photo_pending_url_issued_at = updated_at
WHERE photo_pending_object_key IS NOT NULL;
ALTER TABLE public.vehicles
  DROP CONSTRAINT chk_vehicles_photo_pending_metadata;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_photo_pending_metadata CHECK (
    (photo_pending_object_key IS NULL AND photo_pending_mime_type IS NULL
      AND photo_pending_size_bytes IS NULL AND photo_pending_url_issued_at IS NULL)
    OR
    (photo_pending_object_key IS NOT NULL
      AND photo_pending_mime_type IN ('image/jpeg', 'image/png', 'image/webp')
      AND photo_pending_size_bytes > 0
      AND photo_pending_url_issued_at IS NOT NULL)
  );

CREATE TABLE public.storage_cleanup_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  bucket_name VARCHAR(100) NOT NULL,
  object_key VARCHAR(700) NOT NULL,
  is_prefix BOOLEAN NOT NULL DEFAULT FALSE,
  reason VARCHAR(40) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  locked_at TIMESTAMPTZ(6) NULL,
  last_error VARCHAR(80) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  completed_at TIMESTAMPTZ(6) NULL,
  CONSTRAINT chk_storage_cleanup_reason CHECK (reason IN (
    'document_deleted','document_upload_superseded','document_file_replaced',
    'vehicle_deleted','vehicle_photo_upload_superseded','vehicle_photo_replaced',
    'abandoned_upload','account_deletion'
  )),
  CONSTRAINT chk_storage_cleanup_status CHECK (status IN ('pending','processing','failed','completed')),
  CONSTRAINT chk_storage_cleanup_attempts CHECK (attempt_count >= 0),
  CONSTRAINT chk_storage_cleanup_key CHECK (
    length(object_key) BETWEEN 1 AND 700
    AND left(object_key, 1) <> '/'
    AND position('//' IN object_key) = 0
  ),
  CONSTRAINT uq_storage_cleanup_bucket_key_reason UNIQUE (bucket_name, object_key, reason)
);
CREATE INDEX idx_storage_cleanup_due
  ON public.storage_cleanup_tasks(status, next_attempt_at, created_at);
CREATE INDEX idx_storage_cleanup_owner_reason_status
  ON public.storage_cleanup_tasks(user_id, reason, status);
ALTER TABLE public.storage_cleanup_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY storage_cleanup_tasks_backend_access
  ON public.storage_cleanup_tasks FOR ALL TO app_runtime
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storage_cleanup_tasks TO app_runtime;
GRANT DELETE ON public.processed_mutations TO app_runtime;
COMMENT ON TABLE public.storage_cleanup_tasks IS
  'Outbox durable para borrado idempotente de objetos/prefijos en Supabase Storage. Las tareas fallidas se reintentan con backoff.';
COMMIT;
