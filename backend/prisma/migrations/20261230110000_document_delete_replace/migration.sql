-- Keep a replacement filename separate until the new object is confirmed.
ALTER TABLE public.vehicle_documents
  ADD COLUMN pending_original_file_name VARCHAR(255) NULL;

-- While a replacement is pending, the old file remains available.
ALTER TABLE public.vehicle_documents
  DROP CONSTRAINT chk_vehicle_documents_file_state;

ALTER TABLE public.vehicle_documents
  ADD CONSTRAINT chk_vehicle_documents_file_state CHECK (
    (file_status = 'pendiente_subida' AND file_object_key IS NULL)
    OR (file_status = 'disponible' AND file_object_key IS NOT NULL)
  );

COMMENT ON COLUMN public.vehicle_documents.pending_original_file_name IS
  'Sanitized filename for the pending upload; promoted to original_file_name only after confirmation.';
