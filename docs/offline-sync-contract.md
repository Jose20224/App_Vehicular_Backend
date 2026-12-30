# Contrato de almacenamiento local y sincronización

> **Alcance vigente:** este contrato aplica únicamente a la aplicación móvil del conductor/propietario. No incluye cachés, perfiles ni sincronización de talleres, mecánicos, proveedores de asistencia, solicitudes de servicios, reseñas, campañas, pagos o facturas. Los apartados históricos de B6–B10 quedan fuera de operación.

**Producto:** aplicación móvil de gestión de vehículos y documentos personales para Nicaragua  
**Versión del contrato activo:** 1.0  
**Zona horaria:** `America/Managua`  
**Cliente:** React + Capacitor (Android/iOS)  
**Backend:** NestJS, Prisma y PostgreSQL

## 1. Propósito

El usuario inicia sesión en una cuenta personal y administra exclusivamente sus propios datos. La sincronización permite consultar y actualizar los datos de perfil y vehículos entre el móvil y el servidor, incluso cuando la conectividad es intermitente.

PostgreSQL es la fuente de verdad. El móvil solo consume HTTPS y no se conecta directamente a PostgreSQL, Redis ni al almacenamiento de objetos. Cada operación autenticada se vincula al usuario y al dispositivo de la sesión.

## 2. Datos que puede conservar el móvil

| Entidad | Uso | Sincronización |
|---|---|---|
| Perfil propio | Nombre visible y datos de cuenta permitidos | Pull + push limitado |
| Vehículos propios | Datos de identificación y características del vehículo | Pull + push |
| Documentos de vehículos | Tipo de documento, fechas, estado y metadatos | Pull + push |
| Pólizas de seguro | Aseguradora, vigencia, referencia y datos permitidos | Pull + push |
| Preferencias de notificación | Preferencias del usuario | Pull + push |
| Contactos personales de emergencia | Personas de confianza que el titular registra voluntariamente | Pull + push |
| Recordatorios | Avisos derivados de fechas y preferencias | Pull solamente |
| Historial de notificaciones | Avisos generados por el servidor | Pull solamente, según endpoints habilitados |
| Catálogos | Marcas/modelos, aseguradoras y catálogos personales aplicables | Solo lectura/versionados |

Los PDF e imágenes son archivos privados del usuario. La sincronización replica metadatos; los binarios se cargan y descargan mediante el flujo de URL firmada y se guardan localmente solo bajo las reglas de privacidad y almacenamiento de la app.

La licencia de conducir no se replica todavía: el esquema activo `vehicle_documents` exige un vehículo propietario y no es correcto asociar ahí un documento personal. La entidad `user_documents` y su canal se implementarán de forma aditiva en una fase posterior; consulta [personal-documents-scope.md](personal-documents-scope.md).

## 3. Datos fuera del alcance

El móvil no descarga ni guarda como datos de negocio:

- Perfiles, contactos comerciales, ubicaciones o coberturas de talleres y mecánicos.
- Perfiles de grúas, talleres o proveedores de asistencia.
- Solicitudes de reparación, revisión mecánica, auxilio o contratación.
- Cotizaciones, ofertas y precios de servicios de terceros.
- Reseñas, calificaciones, respuestas o métricas de negocios.
- Anuncios, campañas patrocinadas, planes, pagos, comprobantes o facturas B2B.
- Datos de administración, moderación o auditoría interna.

Los módulos y tablas históricos que se hayan creado en el repositorio o en Supabase para esos dominios no forman parte de la sincronización activa. No se deben reconstruir cachés ni aceptar mutaciones para ellos.

## 4. Canales de sincronización

`GET /api/v1/sync/status` devuelve los canales vigentes. La allow-list actual es:

| Canal | Entidades |
|---|---|
| `all` | Perfil, vehículo, documento, póliza, preferencias, contactos personales y recordatorios |
| `profile` | Perfil |
| `vehicles` | Vehículos |
| `documents` | Documentos de vehículos |
| `policies` | Pólizas |
| `notification_preferences` | Preferencias de notificación |
| `emergency_contacts` | Contactos personales de emergencia |
| `reminders` | Recordatorios generados por el servidor |

No existe un canal `assistance_requests` en el contrato activo.

## 5. Endpoints

| Método | Ruta | Función |
|---|---|---|
| `GET` | `/api/v1/sync/status?device_id=` | Negociar versión, dispositivo, canales y cursores |
| `GET` | `/api/v1/sync/bootstrap?device_id=&limit=` | Obtener una instantánea inicial paginada |
| `GET` | `/api/v1/sync/pull?device_id=&cursor=&channel=` | Descargar cambios y tombstones de un canal |
| `POST` | `/api/v1/sync/push` | Enviar mutaciones permitidas e idempotentes |

Las cuatro rutas requieren una sesión válida. `device_id` debe corresponder al dispositivo incluido en el token; el cliente no puede consultar la sincronización de otra cuenta o dispositivo.

## 6. Escrituras permitidas

`POST /sync/push` acepta únicamente estas entidades:

- `profile`: actualización de `display_name` únicamente. El email de acceso es de solo lectura hasta que exista un flujo de verificación de la nueva dirección.
- `vehicle`: alta, actualización y borrado lógico de vehículos propios.
- `vehicle_document`: metadatos de documentos propios.
- `insurance_policy`: pólizas propias.
- `notification_preference`: preferencias configurables.
- `emergency_contact`: contactos personales del titular.

`reminder`, catálogos, historial de notificaciones, identidad administrativa, roles, estado de cuenta y tokens son datos de solo lectura o controlados exclusivamente por el servidor. Cualquier otra entidad es rechazada con `ENTITY_NOT_SYNCABLE` o por validación DTO.

## 7. Identificadores, límites e idempotencia

- Las nuevas entidades offline usan UUID v7 generado en el cliente.
- Cada mutación lleva un `mutation_id` único, reutilizado cuando se reintenta la misma operación.
- El cliente no envía `user_id`, `sync_version`, `created_at`, `updated_at`, `deleted_at` ni estados administrativos para decidir la propiedad o el resultado.
- Máximo 50 mutaciones por lote.
- Máximo 256 KiB por mutación y 12.5 MiB por lote.
- El servidor conserva resultados idempotentes durante al menos 180 días.
- Una mutación ya confirmada reproduce su resultado anterior en los reintentos.

Los borrados son lógicos. El servidor devuelve tombstones para que el móvil retire el registro de su vista sin perder información necesaria para resolver reintentos.

## 8. Cursor y resolución de conflictos

- Los cursores y tokens de bootstrap son opacos y firmados por el servidor.
- El bootstrap tiene una vigencia de 24 horas.
- Los cursores de sincronización tienen una vigencia de 90 días.
- El servidor asigna `sync_version` desde PostgreSQL; el móvil nunca inventa ni incrementa su valor.
- Las escrituras concurrentes se resuelven con la política LWW aplicada por el servidor y devuelven la versión autoritativa.
- Si el cursor expiró o quedó por debajo del mínimo de retención, el cliente debe solicitar un bootstrap nuevo.

El reloj del dispositivo no es fuente de verdad. Los timestamps persistidos por servidor se expresan en UTC y las fechas civiles de vencimiento se interpretan en `America/Managua`.

## 9. Archivos y privacidad

- Los archivos de licencias, circulación, revisión y pólizas se almacenan en espacios privados.
- La API valida propiedad y estado antes de emitir una URL firmada.
- Las URLs firmadas son temporales y no se guardan como referencias permanentes.
- La app no incluye credenciales AWS, PostgreSQL, Redis, Twilio, Firebase server ni secretos del backend.
- Los datos locales privados deben cifrarse en reposo y eliminarse al cerrar sesión o al recibir una orden de purga.
- La copia local de un archivo puede borrarse sin eliminar el documento del servidor.
- Contactos de emergencia personales son voluntarios y no representan un pedido de servicio a una empresa.

## 10. Catálogos

Los catálogos se obtienen mediante los endpoints públicos/versionados y son de solo lectura para la app. El móvil no puede crear ni modificar marcas, modelos, aseguradoras ni elementos administrativos. Los números de emergencia solo deben mostrarse si están activos y verificados con una fuente documentada.

## 11. Regla de alcance para futuras fases

Una futura integración de inspección mecánica, talleres, grúas o contratación de servicios requiere una decisión separada de producto, contratos API, permisos, datos y privacidad. No se añade a los canales de sincronización ni al almacenamiento móvil sin ese diseño y aprobación.

Este documento sustituye los contratos anteriores de sincronización en lo referente al producto móvil vigente. Los diseños de asistencia y directorio anteriores se conservan solo como material histórico y no autorizan su implementación en la app actual.


## 12. Retención y mantenimiento del servidor

Los siguientes plazos se aplican en PostgreSQL y no requieren acción del cliente móvil:

- Los tokens de bootstrap vencidos se eliminan cuando `sync_bootstraps.expires_at <= now()`.
- Los resultados idempotentes de `processed_mutations` se conservan durante 180 días. Los reintentos después de ese plazo ya no tienen garantía de reproducir el resultado histórico; el cliente debe tratar un reintento antiguo como una operación nueva potencial y evitar reutilizar `mutation_id`.
- Los objetos de Storage de subidas sin confirmar se ponen en cola después del TTL de subida más cinco minutos; su borrado se reintenta de forma durable.
- Los tombstones de documentos/vehículos anteriores al outbox son reconciliados mientras todavía conserven keys de Storage.
- Las tareas del outbox completadas se purgan después de 90 días. Las tareas pendientes/fallidas no se purgan por antigüedad.

El worker BullMQ programa una ejecución cada cinco minutos y otra al arrancar. En infraestructura que suspenda el proceso, el intervalo es orientativo: el trabajo permanece persistido en PostgreSQL y se reanuda al activar el servicio.
