# Traspaso backend → aplicación móvil

La aplicación activa se ejecuta en Android/iOS mediante React + Capacitor. El navegador solo se utiliza para desarrollo y previsualización; no existe un portal web de talleres, mecánicos o proveedores dentro de este alcance.

Todas las rutas, salvo las marcadas públicas, requieren `Authorization: Bearer <access_token>`. La cuenta de la app representa a un conductor/propietario con rol `user`. El correo/contraseña es el acceso principal; el OTP por teléfono es alternativo y no debe exigirse a quien utiliza correo. El acceso con Google está deshabilitado hasta validar un ID token real en el servidor.

## Pantallas móviles y rutas

| Pantalla | Rutas principales |
|---|---|
| Ingreso y cuenta | `POST /auth/email/register`, `POST /auth/email/login`, `POST /auth/otp/request` y `POST /auth/otp/verify` (alternativa por teléfono), `POST /auth/refresh`, `POST /auth/logout`, `GET/PATCH /me`, `GET /me/export`, `DELETE /me`, `GET/DELETE /me/devices` |
| Inicio y vehículos | `GET/POST /vehicles`, `GET/PATCH/DELETE /vehicles/:id`, `GET /vehicles/:id/summary`, `POST /vehicles/:id/photo/upload-url`, `POST /vehicles/:id/photo/confirm` |
| Documentos | `GET/POST /vehicles/:vehicleId/documents`, `GET/PATCH/DELETE /documents/:id`, `POST /documents/:id/upload-url`, `POST /documents/:id/confirm`, `POST /documents/:id/download-url` |
| Pólizas | `GET/POST /vehicles/:vehicleId/policies` y consulta de detalle según la póliza asociada al vehículo |
| Recordatorios | `GET /reminders/schedule`, `GET /notifications` (cursor), `PATCH /notifications/:id/read`, `PATCH /notifications/read-all`, `GET/PATCH /me/notification-preferences` |
| Contactos personales de emergencia | `GET/POST/PATCH/DELETE /me/emergency-contacts` |
| Catálogos | `GET /catalogs/vehicle-brands`, `GET /catalogs/vehicle-models`, `GET /catalogs/insurers`, `GET /catalogs/emergency-numbers` |
| Sincronización del usuario | `GET /sync/status`, `GET /sync/bootstrap`, `GET /sync/pull`, `POST /sync/push` |

La licencia de conducir pertenece al titular, no a un vehículo. No se debe usar `/vehicles/:vehicleId/documents` para crear una licencia. La entidad y las rutas `/me/documents` están propuestas en [personal-documents-scope.md](personal-documents-scope.md) y aún no están implementadas.

## Alcance excluido

No mostrar ni consumir rutas de talleres, mecánicos, proveedores de asistencia, contratación de servicios, reseñas, publicidad, pagos ni facturación B2B. Los módulos B6–B10 quedan fuera del montaje de la API y del enrutamiento móvil. No existe alta ni promoción de roles `workshop_owner` o `provider_owner` en esta aplicación.

Los contactos de emergencia son datos personales elegidos por el titular. No equivalen a una solicitud de contratación de una grúa, mecánico u otro proveedor.

## Datos y seguridad

- El servidor valida que cada vehículo, documento, póliza, contacto y preferencia pertenezca a la cuenta autenticada.
- Los documentos binarios se transfieren mediante URLs firmadas y permanecen privados.
- El móvil no se conecta directamente a PostgreSQL, Redis o almacenamiento de objetos.
- La sincronización offline solo permite el perfil, vehículos, documentos, pólizas, preferencias y contactos personales habilitados por el contrato vigente.
- Los metadatos de sincronización son opacos para el cliente; el servidor administra `sync_version` y los cursores.

## Errores

Las respuestas de error siguen la forma:

```json
{
  "code": "RESOURCE_NOT_FOUND",
  "message": "No se encontró el recurso solicitado.",
  "details": {},
  "request_id": "req_..."
}
```

La ruta `GET /docs-json` es la fuente OpenAPI generada por los controladores activos. Sincronizar tipos con `OPENAPI_URL=... npm run openapi:types` antes de una release.

### Interacciones de vehículo y pólizas

- `VehicleDetail` permite subir o reemplazar la foto del vehículo mediante las rutas privadas de subida firmada y confirmación. Formatos admitidos: JPEG, PNG y WEBP; límite predeterminado del servidor: 5 MiB.
- `VehicleDetail` muestra la lista de pólizas del vehículo, incluidas las renovaciones archivadas. Cada registro abre `PolicyDetail`.
- `PolicyDetail` distingue el estado de vigencia (`vigente`, `por_vencer`, `vencido`) del estado histórico (`active` o `archived`) y enlaza con la póliza anterior cuando existe.

### Edición de contactos de emergencia

- La pantalla `Contactos SOS` permite editar nombre, relación, teléfono E.164 y si la persona es el contacto principal mediante `PATCH /me/emergency-contacts/:id`.
- Al guardar, se invalida la caché de contactos y se vuelve a mostrar la información actualizada. La relación puede dejarse vacía; el teléfono sigue siendo obligatorio para completar el formulario y se valida en formato E.164.
- El servidor limita cada cuenta a cinco contactos activos y garantiza un solo contacto principal: al marcar uno como principal, desmarca al anterior. La edición solo afecta contactos activos pertenecientes al usuario autenticado.


### Perfil, sesiones y notificaciones
- `GET /me` incluye `email_verified_at` como fecha ISO 8601 o `null`.
- `GET /me/devices` lista únicamente dispositivos activos. `DELETE /me/devices/:id` revoca el dispositivo, sus refresh tokens y sus tokens FCM; si se revoca el actual, el cliente borra la sesión local.
- Los dispositivos web se identifican como plataforma `web`; el token FCM continúa siendo exclusivo de Android/iOS.
- Inicio y notificaciones consumen páginas con cursores del servidor y carga progresiva. Notificaciones devuelve `unread_count` y permite marcar todo como leído.
- La pantalla Contactos SOS conserva el enlace `Ver documento` cuando una notificación incluye `document_id`.
- La versión de cliente enviada a Sync se obtiene de `frontend/package.json`, no de un literal de versión.
- En Android/iOS, la exportación escribe el JSON temporalmente en el caché nativo de Capacitor y abre el diálogo de compartir/guardar. En web usa Web Share cuando admite archivos y mantiene una descarga de respaldo.
