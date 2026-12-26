# Registro S.A. · Aplicación móvil

Frontend React + TypeScript + Vite, empaquetable con Capacitor para Android/iOS. Se encuentra dentro del repositorio del backend para mantener el proyecto en una sola carpeta. Las 44 plantillas HTML y sus capturas se conservan en `design-reference/`; la aplicación ejecuta componentes React, CSS y dependencias locales, sin Tailwind por CDN ni HTML incrustado.

## Ejecutar en el navegador

Desde esta carpeta:

```powershell
npm ci
npm run dev
```

Abrir `http://localhost:5173`. Vite envía `/api/*` a `http://127.0.0.1:3000`. Debe estar iniciado el backend con PostgreSQL/PostGIS y Redis. Si no está disponible, la aplicación muestra el error de conexión; no inventa datos ni simula una sesión.

Para configurar otro servidor, copiar `.env.example` a `.env.local` y definir `VITE_API_URL` y `VITE_CONSENT_POLICY_VERSION`. La versión de consentimiento debe coincidir con `CONSENT_POLICY_VERSION` del backend. Las variables `VITE_*` son públicas: nunca incluir JWT secrets, contraseñas, claves AWS ni credenciales de base de datos.

Para iniciar el backend, desde la carpeta superior (raíz del repositorio) y con Docker Desktop en contenedores Linux:

```powershell
npm run install:backend
npm run prisma:generate
npm run infra:up
npm run db:migrate
npm run db:seed
npm run dev:backend
```

La configuración del servidor se toma de `backend/.env`. Verificar `http://localhost:3000/health`. La app no reemplaza la infraestructura y nunca se conecta directamente a PostgreSQL, Redis o AWS.

## Android e iOS

`android/` ya está generado. Para una compilación nativa, usar una API HTTPS alcanzable desde el teléfono; `localhost` es el teléfono, no el equipo de desarrollo. Un build nativo sin una URL HTTPS muestra una pantalla de configuración.

```powershell
$env:VITE_API_URL="https://tu-api.example/api/v1"
$env:VITE_CONSENT_POLICY_VERSION="version-configurada-en-el-servidor"
npm run android:sync
npm run android:open
```

Compilar y ejecutar desde Android Studio con su SDK/JDK compatibles con Capacitor 8. Revisar `appId` (`ni.registro.app`) antes de publicar. Para iOS se necesita macOS y Xcode: `npm run ios:add`, `npm run ios:sync` y `npx cap open ios`. No se ha compilado ni firmado un APK/IPA en esta entrega.

Agregar los orígenes de la aplicación al `CORS_ORIGINS` del backend: `https://localhost` para Android y `capacitor://localhost` para iOS. Para desarrollo web, `http://localhost:5173`. La aplicación no solicita permisos de ubicación en el alcance actual. Si una función futura requiere GPS, se evaluará y documentará por separado. Las fuentes y los iconos están empaquetados localmente.

## Funciones dentro del alcance móvil

- Bienvenida, registro e inicio de sesión, consentimiento, renovación de tokens y cierre de sesión con purga de datos privados.
- Perfil y datos personales del titular de la cuenta.
- Crear, consultar, editar y eliminar vehículos propios.
- Guardar y consultar documentos vinculados al vehículo (circulación, revisión y otros tipos admitidos), con carga/descarga privada de PDF e imágenes. La licencia de conducir pertenece al titular y queda pendiente de un módulo de documentos personales.
- Registrar pólizas, aseguradora, número de póliza, vigencias y documento asociado.
- Recordatorios de vencimientos, notificaciones y preferencias.
- Contactos personales de emergencia bajo control del usuario.
- Estado de conexión y negociación de sincronización mediante `/sync/status`.

La aplicación móvil no incorpora cuentas, perfiles ni almacenamiento de datos de mecánicos, talleres o proveedores. Tampoco incluye búsqueda/contratación de servicios, reseñas, anuncios, pagos o facturación. Estas funciones se evaluarán por separado en una fase futura.

## Alcance que falta integrar

Esto es una primera implementación funcional del cliente del conductor, no una certificación de entrega móvil completa:

- Los tokens y datos privados se mantienen en memoria, sin localStorage. Recargar/cerrar la app requiere OTP de nuevo. Se guarda únicamente un UUID de dispositivo y la selección de departamento como preferencias no sensibles.
- El modo offline permite leer datos cargados durante la sesión. Aún no hay almacenamiento persistente cifrado, cola durable de mutaciones `/sync/push`, bootstrap/pull aplicado a una base local ni resolución de conflictos en UI.
- Las plantillas de huella/PIN necesitan un almacén seguro y autenticación nativa. La pantalla de seguridad explica esta condición; no usa un bloqueo visual como sustituto de seguridad.
- Los controles de recordatorios actualizan las preferencias del backend. La entrega push FCM, registro del token nativo y programación de notificaciones del sistema aún requieren integración y credenciales del proyecto Firebase.
- Los módulos de talleres, proveedores, reseñas, publicidad y facturación están fuera del alcance activo y sus pantallas no están montadas en la navegación móvil.
- La integración de producción con el servidor, S3, OTP real y dispositivos físicos debe probarse con la infraestructura disponible.

## Validaciones

```powershell
npm run typecheck
npm run build
npm test
npm run test:e2e
npm audit --audit-level=high
```

Las pruebas de navegador usan contratos HTTP controlados para verificar acceso, formulario de vehículo, errores de conexión y purga al salir. No sustituyen una prueba contra PostgreSQL/Redis/S3. Playwright usa Chrome instalado; `CHROME_PATH` permite indicar otro ejecutable. `test-results/` contiene las capturas de validación y no se versiona.

## Estructura y decisión técnica

`src/pages` contiene las pantallas; `src/ui.tsx` los componentes y estados comunes; `src/api.ts` el cliente HTTP; `src/session.tsx` la sesión; `src/models.ts` los modelos del contrato; `android` el proyecto Capacitor. Los módulos de vehículos, documentos y ajustes se cargan en el cliente móvil; los antiguos módulos de directorio y asistencia no forman parte del enrutamiento activo.

La arquitectura original mencionaba Flutter como cliente futuro. Para esta conversión se eligió React + Capacitor porque las plantillas suministradas están en HTML/CSS y pueden transformarse en componentes reutilizables conservando el diseño. El backend continúa siendo independiente del framework del cliente.

Se aplicó la guía React del entorno: peticiones independientes en paralelo, estado de sesión central, caché de consultas por cuenta, división de módulos, formularios accesibles, foco de confirmaciones y limpieza de listeners/efectos. La fuente tipada actual es `models.ts`, revisada contra el backend; aún debe completarse OpenAPI antes de sustituirla por generación automática de todas las respuestas.
