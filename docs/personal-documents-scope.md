# Documentos personales del conductor — propuesta de siguiente fase

## Objetivo

Guardar documentos que pertenecen al titular de la cuenta y no a un vehículo específico. El primer caso es la licencia de conducir.

## Separación de dominios

- `vehicle_documents`: documentos vinculados a un vehículo (circulación, revisión, póliza y otros del vehículo). Requiere `vehicle_id`.
- `user_documents` (propuesta): documentos personales vinculados solo a `user_id`, como licencia de conducir y otros documentos personales que se aprueben.

No se debe almacenar una licencia de conducir como `vehicle_document` ni duplicarla por cada vehículo. El enum histórico `VehicleDocumentType.licencia` se conserva para compatibilidad con datos antiguos, pero las nuevas altas vía API y sincronización se rechazan.

## Modelo lógico propuesto

| Campo | Uso |
|---|---|
| `id` | UUID v7 generado por el móvil |
| `user_id` | Propietario; FK a `users.id` |
| `document_type` | `driver_license`, `identity_document` (solo si se aprueba) u `other` |
| `title` | Nombre visible del documento |
| `issuer_name` | Emisor, opcional |
| `document_number` | Cifrado y con HMAC ciego si se necesita búsqueda exacta; no texto claro |
| `valid_from`, `valid_until` | Fechas civiles de vigencia |
| `file_status` | Pendiente o disponible |
| `object_key` | Referencia privada a objeto S3; nunca pública |
| `created_at`, `updated_at`, `deleted_at`, `sync_version` | Auditoría y sincronización bajo control del servidor |

El número de documento debe permanecer opcional hasta definir si realmente es necesario. La app puede almacenar el archivo y sus fechas sin obligar a guardar ese número.

## API sugerida

- `GET /me/documents` — listar documentos personales propios.
- `POST /me/documents` — crear metadata personal.
- `GET /me/documents/:id` — consultar documento propio.
- `POST /me/documents/:id/upload-url` — URL PUT firmada para carga privada.
- `POST /me/documents/:id/confirm` — verificar tamaño, MIME y contenido.
- `POST /me/documents/:id/download-url` — generar URL GET firmada de corta duración.
- `PATCH /me/documents/:id` — editar título, emisor y vigencias.
- `DELETE /me/documents/:id` — borrado lógico y purga según política.

Cada operación debe verificar `user_id = authenticated_user.id`; nunca aceptar un propietario enviado por el móvil.

## Recordatorios y sincronización

Las vigencias deben generar recordatorios con la misma política de fechas y notificaciones que `vehicle_documents`. La sincronización debe admitir la metadata del documento personal, pero el binario seguirá usando URLs firmadas y no se replicará dentro del payload de sync.

La operación debe integrarse con exportación y eliminación de cuenta (`GET /me/export`, `DELETE /me`) y con la política de borrado de objetos privados.

## Migración

La nueva tabla requiere una migración aditiva. No modificar ni borrar el enum o la tabla `vehicle_documents` con datos existentes. No desplegar hasta revisar la migración, actualizar Prisma, servicios, DTOs, almacenamiento, triggers de `sync_version`, RLS/permisos `app_runtime`, exportación/eliminación y contrato offline.

## Estado

Pendiente de implementación. En esta rama se evita crear nuevos registros mal modelados como documentos de vehículo. Las licencias antiguas, si existen, se conservan para migración/consulta posterior.
