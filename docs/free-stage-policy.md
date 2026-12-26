# Etapa gratuita del producto

## Decisión de producto

Durante la etapa actual, la aplicación vehicular es gratuita para conductores, talleres, mecánicos y proveedores de asistencia.

No se cobra por:

- Crear una cuenta de conductor.
- Iniciar sesión con correo o Google.
- Registrar y administrar vehículos, documentos, pólizas y recordatorios.
- Solicitar asistencia desde la aplicación.
- Crear una ficha estándar de taller o proveedor.
- Aparecer en el directorio orgánico una vez completada la verificación administrativa.
- Publicar ofertas de servicios y rangos de precios estimados.

La aplicación no cobra comisión por las reparaciones ni procesa el pago entre conductor y taller/proveedor. Los rangos publicados son estimaciones y el pago del servicio se acuerda directamente entre el conductor y el negocio.

## Verificación no equivale a pago

La activación de una ficha pública sigue requiriendo revisión administrativa de los datos, ubicación, cobertura y medios de contacto que correspondan. Esta revisión existe para evitar fichas falsas, duplicadas o inseguras; no es una tarifa ni una suscripción.

El teléfono personal del conductor no es obligatorio para registrar o iniciar sesión con correo o Google. El teléfono de contacto comercial de un proveedor de asistencia es un dato distinto: se mantiene como requisito de publicación cuando es necesario para que el conductor pueda contactar al proveedor. El perfil de taller admite teléfono, WhatsApp y correo opcionales.

## Monetización diferida

B9 (campañas patrocinadas) y B10 (pagos/facturación de anunciantes) quedan implementadas en el repositorio como código y esquema reservado para una futura etapa comercial, pero deben permanecer deshabilitadas mientras el producto se estabiliza.

- `MONETIZATION_ENABLED=false` es el valor predeterminado.
- Cuando está deshabilitada, las rutas `/ads/*` responden `503 MONETIZATION_DISABLED`.
- No se programan trabajos diarios de anuncios ni recordatorios de pago.
- Los resultados patrocinados no alteran la búsqueda orgánica de talleres.
- La interfaz móvil no muestra el bloque publicitario del inicio.
- Las tablas y migraciones B9/B10 se conservan; no se borran registros ni se revierten migraciones.

Solo se habilitará esta funcionalidad mediante una decisión explícita de producto y una revisión separada de precios, documentos, impuestos, protección al consumidor y experiencia de pago.

## Acceso de negocios

El registro normal crea cuentas con rol `user`. Para la etapa actual, un administrador puede asignar gratuitamente `workshop_owner` o `provider_owner` mediante:

`PATCH /api/v1/admin/users/:id/business-role`

La asignación de rol permite gestionar la ficha, pero no publica el negocio automáticamente. El dueño debe completar y enviar su ficha, y la administración debe verificarla y activarla. Esta aprobación es un control de calidad, no un cobro.

El cambio de rol se registra en la auditoría administrativa. No se puede asignar el rol `admin` por esta ruta. Después de cambiar el rol, el usuario debe renovar su sesión o volver a iniciar sesión para recibir un JWT con los permisos nuevos.

## Fuera de alcance por ahora

- Suscripciones o planes premium para talleres/proveedores.
- Posicionamiento patrocinado, banners y pines pagados.
- Cobro, comisión o procesamiento de pagos del servicio mecánico.
- Cobro por registro o mantenimiento de una ficha.
- Facturación comercial B10 y exportaciones financieras como operación activa.

La generación de documentos personales del conductor (por ejemplo, guardar o consultar PDFs que él suba de sus vehículos) sigue siendo una función de gestión documental y no se confunde con la facturación publicitaria B10.
