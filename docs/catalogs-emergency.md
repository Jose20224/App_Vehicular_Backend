# Catálogos y contactos personales de emergencia

> **Alcance vigente:** documento limitado a los catálogos necesarios para que el titular gestione sus vehículos y a sus contactos personales de emergencia. Los catálogos de talleres/servicios y las funciones de compartir ubicación o solicitar auxilio no forman parte de la aplicación móvil actual.

## Catálogos públicos activos

`GET /api/v1/catalogs/:name` permite actualmente:

- `vehicle-brands`
- `vehicle-models`
- `insurers`
- `emergency-numbers`
- `departments`
- `municipalities`

Los filtros soportados son `brand_id` (solo modelos) y `department_id` (solo municipios). Cada respuesta contiene `catalog`, `catalog_version` e `items`, e incluye el header `ETag`. Si `If-None-Match` coincide, responde `304` sin cuerpo.

`GET /api/v1/catalogs/status` devuelve las versiones, ETags y fechas de modificación de los catálogos activos. El móvil consulta ese endpoint durante el bootstrap y descarga únicamente los catálogos cuyo ETag local cambió.

Redis almacena el contenido por catálogo, filtros y versión durante una hora. La versión se consulta desde PostgreSQL en cada petición; los triggers incrementan la versión en la misma transacción que modifica un catálogo. Si Redis no está disponible, el servicio consulta PostgreSQL.

Los nombres históricos `service-types` y `specialties` no están expuestos por la API activa y no se incluyen en los seeds de desarrollo/producción.

## Catálogos territoriales

Los seeds activos cargan 17 unidades administrativas de primer nivel (15 departamentos y 2 regiones autónomas) y 153 municipios. Los códigos usados por la aplicación son claves internas estables; no se presentan como códigos INIDE oficiales.

Fuentes de referencia existentes:

- CSE, [Ley de División Política Administrativa](https://cse.gob.ni/es/documentos/marco-juridico-vigente/ley-de-division-politica-administrativa).
- INETER, [Límites de Nicaragua](https://www.ineter.gob.ni/geoportales/miacnicaragua/index.html).
- MINED, [División política y administrativa de Nicaragua](https://www.mined.gob.ni/biblioteca/wp-content/uploads/2024/09/eess-4to-BAJA.pdf).

La Ley 59 describe adscripciones administrativas provisionales para algunos municipios de las regiones autónomas. El seed conserva la agrupación base del Artículo 6; los códigos del seed son identificadores internos y no códigos oficiales INIDE.

## Números oficiales de emergencia

La administración de números oficiales se conserva como catálogo de referencia operativa; solo los números activos y verificados se devuelven al catálogo público.

La API de administración requiere rol `admin`:

| Método | Ruta | Comportamiento |
|---|---|---|
| GET | `/api/v1/admin/emergency-numbers` | Lista registros verificados, pendientes e inactivos. |
| POST | `/api/v1/admin/emergency-numbers` | Crea un registro no verificado por defecto. |
| PATCH | `/api/v1/admin/emergency-numbers/:id` | Edita datos o estado; un cambio relevante invalida la verificación previa. |
| DELETE | `/api/v1/admin/emergency-numbers/:id` | Desactiva lógicamente el número. |

La API pública devuelve únicamente `is_active=true AND verified=true`. Para verificar un número se exige `source_name`; el servidor asigna `verified_at` y `verified_by_user_id`. Un trigger PostgreSQL invalida la verificación previa cuando cambia el teléfono, categoría o ámbito territorial. No se publican números de ejemplo ni datos inferidos; el seed no inserta registros en `emergency_numbers` hasta disponer de números confirmados por una fuente primaria.

> La app actual no incluye solicitudes de auxilio, búsqueda de proveedores ni botón para compartir la ubicación. Este catálogo no sustituye esos flujos ni debe interpretarse como una integración de servicios.

## Contactos personales de emergencia

El usuario autenticado gestiona exclusivamente las personas que él mismo registra como contactos de confianza:

- `GET /api/v1/me/emergency-contacts`
- `POST /api/v1/me/emergency-contacts`
- `PATCH /api/v1/me/emergency-contacts/:id`
- `DELETE /api/v1/me/emergency-contacts/:id`

El móvil genera UUID v7. El teléfono E.164 se cifra AES-256-GCM con AAD v2 vinculada al propietario y al contacto; el HMAC utiliza una clave de propósito separado. La API descifra el teléfono únicamente para el titular autenticado sobre TLS. La base de datos y el servicio limitan la cuenta a cinco contactos activos y un contacto principal. El borrado lógico anonimiza los campos cifrados del teléfono. La exportación de datos personales incluye los contactos propios.

Estos contactos son personas de confianza elegidas por el usuario. No representan talleres, mecánicos, grúas, proveedores ni solicitudes de contratación.

## Seeds activos

`npm run db:seed` se ejecuta con `DATABASE_MIGRATION_URL` y el rol `app_migrator`. En desarrollo y producción solo se cargan:

- Marcas y modelos de vehículos.
- Departamentos, regiones autónomas y municipios.

Los seeds de desarrollo/producción no insertan tipos de asistencia ni especialidades mecánicas. Las fixtures de talleres permanecen aisladas en `NODE_ENV=test` y no se ejecutan en desarrollo o producción.

## Migración e historial

- Migración: `backend/prisma/migrations/20261104150000_emergency_catalogs/migration.sql`.
- Reversa para pruebas aisladas: `backend/prisma/migrations/20261104150000_emergency_catalogs/rollback.sql`.

Las tablas históricas de tipos de servicio/especialidades y los módulos B6–B10 se conservan en el repositorio y en la base de datos para evitar borrar datos o alterar el historial de migraciones. No están expuestos ni se alimentan desde los seeds activos.

No ejecutar `rollback.sql` en producción. Cualquier eliminación futura de tablas históricas requerirá una migración independiente, revisión de dependencias/datos y respaldo previo.
