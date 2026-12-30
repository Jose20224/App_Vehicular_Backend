-- Los clientes web se registran como dispositivos propios sin fingir ser Android.
-- Los tokens FCM conservan su restricción Android/iOS.
ALTER TABLE public.sync_devices
  DROP CONSTRAINT IF EXISTS sync_devices_platform_check;

ALTER TABLE public.sync_devices
  ADD CONSTRAINT sync_devices_platform_check
  CHECK (platform IN ('android', 'ios', 'web'));
