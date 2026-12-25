# Pruebas en Render con Supabase

## Estado de la migración AWS → Supabase

La migración de código desde AWS S3 y AWS KMS hacia **Supabase Storage** y **Supabase Vault** está completada en el backend:

- **Almacenamiento de archivos (`ObjectStorageService` y `AccountStorageCleanupService`):** reemplazado `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner` por `@supabase/supabase-js`. Soporta `STORAGE_MODE=mock` (pruebas/CI) y `STORAGE_MODE=supabase` (bucket privado con URLs firmadas, verificación de metadata/encabezado por rango y eliminación recursiva por prefijo).
- **Cifrado de campos e índices ciegos (`FieldCryptoService`):** reemplazado `@aws-sdk/client-kms` por `ENCRYPTION_MODE=supabase-vault` (leyendo claves Base64 de 32 bytes mediante `public.get_supabase_vault_secret(text)`), manteniendo `ENCRYPTION_MODE=local` únicamente para desarrollo/pruebas.
- **Migración SQL de Vault:** `backend/prisma/migrations/20261224180000_supabase_vault_runtime_access/migration.sql` crea la función `SECURITY DEFINER` `public.get_supabase_vault_secret(text)` y otorga `EXECUTE` solo a `app_runtime` cuando existe el esquema `vault` (se omite de forma segura en PostgreSQL local/CI sin Supabase Vault).
- **Dependencias:** se retiraron `@aws-sdk/client-kms`, `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner` de `backend/package.json`.

## Servicios

- **Supabase Postgres:** base de datos y extensión PostGIS/pgcrypto + Supabase Vault para secretos de cifrado.
- **Supabase Storage:** bucket privado para fotos de vehículos, talleres y documentos (no exponer el bucket como público).
- **Render (`render.yaml`):** ejecuta la API Docker y Redis Key Value. En plan free las instancias pueden suspenderse por inactividad.
- **Twilio:** pruebas limitadas de SMS y Verify (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`, `TWILIO_SMS_FROM`).

## Variables de entorno en Render

Configuradas en `render.yaml` (reemplazar los valores marcados con `sync: false` en el panel de Render):

- `STORAGE_MODE`: `supabase` (o `mock` si aún no se crea el bucket)
- `SUPABASE_URL`: `https://<proyecto>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: clave *service role* (solo en backend, nunca en el frontend)
- `SUPABASE_STORAGE_BUCKET`: nombre del bucket privado (ej. `vehicular-private`)
- `SUPABASE_STORAGE_DOWNLOAD_TTL_SECONDS`: `600`
- `ENCRYPTION_MODE`: `supabase-vault`
- `SUPABASE_VAULT_DATA_KEY_NAME`: nombre del secreto en Vault (32 bytes en Base64)
- `SUPABASE_VAULT_BLIND_INDEX_KEY_NAME`: nombre de un segundo secreto **distinto** en Vault (32 bytes en Base64)

> **Importante sobre Supabase Vault:** antes de ejecutar `prisma migrate deploy` como `app_migrator`, asegúrate de que en Supabase existan ambos secretos en `vault.secrets` (con valores Base64 de exactamente 32 bytes y distintos entre sí) y que `app_migrator` tenga permisos `USAGE` sobre `vault` y `SELECT` sobre `vault.decrypted_secrets` (si no los tiene, un administrador/rol `postgres` en Supabase debe otorgar esos dos `GRANT` una sola vez antes del primer deploy).

## Checklist de validación en entorno real

1. Crear el bucket privado en Supabase Storage (`vehicular-private`).
2. Crear ambos secretos en Supabase Vault y verificar los permisos de `app_migrator` / `app_runtime`.
3. Verificar arranque de Render y respuesta `200 OK` en `/health`.
4. Probar subida de documento (`upload-url` → `PUT` → `confirm`), descarga (`download-url`) y borrado de cuenta (`DELETE /me`).
5. Confirmar que el proyecto no mantiene ningún secreto `SUPABASE_SERVICE_ROLE_KEY` en el frontend.
