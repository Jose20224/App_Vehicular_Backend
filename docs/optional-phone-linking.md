# Teléfono opcional del titular — flujo propuesto

## Regla de producto

El teléfono personal no es obligatorio para registrarse, iniciar sesión, consultar el perfil ni administrar vehículos/documentos cuando el usuario utiliza correo y contraseña. El OTP telefónico es un método alternativo de acceso y, por separado, la app podrá permitir vincular un teléfono de contacto opcional.

Un teléfono no se debe guardar como verificado solo porque el usuario lo escribió. Si se ofrece el campo, debe confirmarse mediante OTP antes de persistirlo en `users.phone_*`.

## Estado actual

- Las cuentas con correo y contraseña pueden tener `phone = NULL`; la migración 18 permite identidad por email.
- El login por correo no consulta ni exige `phone`.
- El login OTP permite crear e iniciar sesión con una cuenta identificada por teléfono.
- No existe todavía un flujo autenticado que vincule un teléfono nuevo a una cuenta email/password existente. La pantalla de edición de perfil muestra el teléfono como opcional y de solo lectura.
- El flujo Google se mantiene deshabilitado hasta implementar validación de ID token de Google en servidor.

## Flujo futuro sugerido

1. En Perfil > Datos de contacto, mostrar `Teléfono (opcional)` y el estado `No agregado` o `Verificado`.
2. El usuario introduce un número; el cliente solicita un OTP por SMS o WhatsApp a través del proveedor ya configurado.
3. La API devuelve un identificador de desafío opaco; no guarda el teléfono en `users` todavía.
4. El usuario introduce el código; el servidor confirma el OTP y, dentro de una transacción, calcula el HMAC, comprueba unicidad y guarda el teléfono cifrado con AAD asociado al usuario. Solo entonces establece `phone_verified_at`.
5. Si el teléfono ya pertenece a otra cuenta activa, devolver `409 PHONE_ALREADY_REGISTERED`; nunca reasignar ni fusionar cuentas automáticamente.
6. La app permite eliminar/desvincular el teléfono solo si la cuenta conserva otro método de acceso verificado (correo realmente verificado o credencial alternativa funcional). No dejar una cuenta activa sin identidad válida.

## Endpoints sugeridos

- `POST /me/phone-verification/request`: solicita OTP para vincular un teléfono opcional a la cuenta autenticada.
- `POST /me/phone-verification/confirm`: confirma el desafío y vincula el teléfono cifrado.
- `DELETE /me/phone`: desvincula el teléfono si existe otro método de acceso verificado y se cumple la regla de identidad de la base de datos.

Las rutas deben estar autenticadas, sujetas a límites por cuenta/dispositivo/IP y no deben recibir `user_id` del cliente. El desafío debe ligarse al usuario autenticado, al teléfono normalizado, al propósito `link_phone` y tener caducidad/intent limit. No reutilizar ciegamente los challenges del login OTP si eso permite cambiar de identidad.

## Reglas que no deben cambiar

- El correo/contraseña no requiere ni consulta teléfono.
- No enviar mensajes al teléfono sin una solicitud explícita del titular.
- No persistir el teléfono antes de validar el OTP.
- No exponer el teléfono en claro en logs, eventos, analítica ni payloads de sync.
- La modificación del teléfono no cambia `email`, no fusiona cuentas y no altera el método de inicio de sesión principal.
- Un número alternativo nunca se usa como dato obligatorio para guardar vehículo, licencia, póliza, documentos o recordatorios.

## Bloqueos previos a piloto externo

La verificación real del correo también está pendiente: el registro actual establece `email_verified_at` al crear la cuenta sin enviar un enlace/código. Antes de considerar el correo como método de recuperación verificado, implementar el flujo de confirmación de correo. El flag no debe ser una marca de conveniencia.
