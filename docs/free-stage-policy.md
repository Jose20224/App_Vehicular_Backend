# Alcance actual de la aplicación móvil

## Objetivo

La aplicación está dirigida únicamente a la persona propietaria o responsable de uno o varios vehículos. Es una aplicación móvil para que cada usuario pueda ingresar a su cuenta, guardar y consultar su información personal y mantener ordenados los datos y documentos de sus vehículos.

## Funciones dentro del alcance

- Registro, inicio y cierre de sesión del usuario.
- Perfil y datos personales básicos del titular de la cuenta.
- Registro y administración de vehículos propios.
- Documentos del vehículo: circulación, revisión técnica/mecánica, pólizas y otros documentos vinculados al vehículo.
- Documentos personales del conductor, especialmente licencia de conducir, mediante un registro independiente vinculado a la cuenta (pendiente de implementar).
- Registro y seguimiento de pólizas de seguro, aseguradora, número de póliza y vigencias.
- Almacenamiento privado de PDF e imágenes aportados por el propio usuario.
- Fechas de vencimiento, recordatorios e historial de documentos.
- Preferencias de notificación y sincronización segura de los datos propios.
- Contactos personales de emergencia, si el usuario decide registrarlos.

La licencia de conducir no debe asociarse artificialmente a un vehículo: actualmente se conserva como hallazgo de diseño y se implementará mediante una entidad de documentos personales. Cada cuenta solo puede consultar y modificar sus propios datos. Los documentos personales y vehiculares se almacenan de forma privada y protegida; la app no crea documentos oficiales ni reemplaza su emisor.

## Fuera del alcance actual

Por ahora la aplicación no administra información de negocios ni de terceros. No se crearán ni mantendrán:

- Cuentas o roles para mecánicos, talleres, grúas o proveedores.
- Perfiles comerciales, fichas de negocios, direcciones de talleres, horarios, teléfonos o coberturas de proveedores.
- Catálogos de ofertas, servicios mecánicos, cotizaciones o precios de talleres.
- Reclamaciones de propiedad de negocios, verificación de talleres o aprobación de proveedores.
- Solicitudes de contratación/servicio dirigidas a mecánicos o proveedores.
- Reseñas, calificaciones o respuestas de talleres.
- Campañas, anuncios, suscripciones, pagos B2B o facturación comercial.

La consulta de un taller, la solicitud de una revisión mecánica o la contratación de un servicio podrán evaluarse como funciones futuras. No deben condicionar ni ampliar el flujo actual de registro, vehículos y documentos.

## Reglas de cuenta y acceso

- El único rol de usuario final de la app es el conductor/propietario (`user`).
- No se ofrece registro de mecánicos ni conversión a roles de negocio.
- La información de inicio de sesión se limita a los métodos de autenticación habilitados para el titular.
- No se debe exigir el teléfono personal si el usuario utiliza una modalidad de acceso que no lo necesita.
- Las APIs de sincronización solo aceptan el perfil y las entidades personales/vehiculares expresamente permitidas.

El teléfono personal puede permanecer vacío en una cuenta email/password. La app todavía no incluye el flujo autenticado para vincular un teléfono opcional; ese proceso deberá verificarlo con OTP antes de guardarlo. Diseño: [optional-phone-linking.md](optional-phone-linking.md).

## Autenticación antes de pruebas externas

- El acceso por correo/contraseña no requiere teléfono personal.
- El OTP por teléfono es opcional como método alternativo.
- El acceso con Google está temporalmente deshabilitado; el flujo anterior aceptaba un identificador fabricado desde el correo y no verificaba una credencial de Google.
- El registro por correo marca actualmente `email_verified_at` al crear la cuenta sin enviar un enlace/código de verificación. La propiedad del buzón no está comprobada.

No considerar la autenticación lista para un piloto externo hasta implementar verificación real del correo y recuperación segura de contraseña. El login con Google seguirá deshabilitado hasta verificar un ID token real si se decide ofrecerlo.
## Estado técnico de los módulos diferidos

Los módulos B6 (talleres), B7 (proveedores y solicitudes de asistencia), B8 (reseñas), B9 (publicidad) y B10 (facturación de anunciantes) no forman parte del producto móvil activo. Sus controladores se retiran del montaje de la API y sus pantallas del enrutamiento móvil.

Las migraciones y tablas que ya existen en Supabase se conservan temporalmente para no borrar datos ni alterar el historial de migraciones. La aplicación activa no expone endpoints para crear o administrar esos registros y la sincronización móvil no los acepta. Su eliminación física, si se decide más adelante, requerirá una migración de base de datos independiente, revisión de datos existentes y un respaldo previo.

## Criterio para futuras ampliaciones

Antes de incorporar talleres, inspecciones, asistencia o contratación de servicios, se definirá por separado el flujo de usuario, los datos necesarios, el responsable de verificarlos y las reglas de privacidad. Hasta esa decisión, el desarrollo se concentra en ofrecer una experiencia móvil confiable para administrar la información propia del conductor y sus vehículos.
