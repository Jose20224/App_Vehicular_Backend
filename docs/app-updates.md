# Actualizaciones Android desde GitHub Releases

El backend consulta automáticamente los Releases publicados de este repositorio:

`Jose20224/App_Vehicular_Backend`

No se necesita actualizar en Render la versión, el enlace del APK, el SHA-256 ni las notas de cada publicación.

## Cómo funciona para el tester

1. Al abrir la aplicación con conexión o al pulsar **Mi cuenta → Buscar actualizaciones**, el cliente consulta:
   `GET /api/v1/app/version?platform=android&channel=stable&current_version=<versionName>&version_code=<versionCode>`
2. El backend consulta los Releases de GitHub, ignora los borradores y lee `latest-android.json` del Release publicado más reciente.
3. El backend valida el canal, la versión, el código Android, el tag, el archivo APK, el enlace de descarga, el SHA-256 y que el manifiesto indique `signed: true`.
4. El cliente valida nuevamente que la plataforma y el canal sean los esperados, que el número de versión no contradiga el instalado y que el enlace corresponda exactamente a `Registro-x.y.z.apk` dentro de los Releases de este repositorio. Rechaza respuestas incompletas, hashes inválidos y enlaces externos.
5. Si el `version_code` publicado es mayor al instalado, la aplicación muestra las notas y permite descargar el APK. La pantalla evita iniciar dos descargas a la vez y muestra los errores de permisos o descarga.
6. Android solicita confirmar la instalación. La app no instala silenciosamente.

El backend mantiene el último manifiesto válido en memoria durante cinco minutos para evitar consultar GitHub en cada solicitud. Si GitHub deja de responder temporalmente, puede continuar utilizando el último manifiesto válido en caché.

## Cómo publicar una nueva versión

1. Desde la raíz del repositorio, sincroniza las versiones:
   ```powershell
   node scripts/sync-version.mjs 0.1.3
   ```
   El script incrementa `versionCode` automáticamente. También puedes indicar un código explícito mayor con `--code`.

2. Confirma los archivos de versión y crea el tag:
   ```powershell
   git add package.json backend/package.json frontend/package.json frontend/android/app/build.gradle
   git commit -m "chore: release 0.1.3"
   git tag v0.1.3
   git push origin main --tags
   ```

3. GitHub Actions solo publica tags cuyo commit ya esté integrado en `main`; la ejecución manual también está limitada a esa rama. Antes de subir los archivos, comprueba que el APK contenga el identificador `ni.registro.app`, el mismo `versionName` y el `versionCode` esperado.

4. GitHub Actions compilará el APK y publicará estos tres archivos en el Release:
   - `Registro-0.1.3.apk`
   - `Registro-0.1.3.apk.sha256`
   - `latest-android.json`

5. Cuando el Release esté publicado, el backend lo detectará automáticamente. No hay que modificar las variables de versión en Render.

**Importante:** el backend ignora Releases que sigan como borrador (*Draft*). El Release debe estar publicado y contener el manifiesto, el APK y un SHA-256 válido. El tag debe corresponder a la versión del manifiesto (por ejemplo, tag `v0.1.3` y versión `0.1.3`).

## Configuración de política en Render

Solo se mantienen estas dos variables opcionales:

- `APP_ANDROID_MIN_VERSION_CODE`: código mínimo que todavía puede utilizarse. Si una app está por debajo de este valor y existe una versión más reciente, la actualización se vuelve obligatoria. Valor predeterminado: `1`.
- `APP_ANDROID_FORCE_UPDATE`: si es `true`, todas las actualizaciones nuevas se presentan como obligatorias. Valor predeterminado: `false`.

Las variables antiguas `APP_ANDROID_LATEST_VERSION`, `APP_ANDROID_LATEST_VERSION_CODE`, `APP_ANDROID_APK_URL`, `APP_ANDROID_APK_SHA256` y `APP_ANDROID_RELEASE_NOTES` ya no se utilizan.

## Firma Android

Las publicaciones solo se generan como APK de tipo release con un keystore estable. GitHub Actions comprueba el keystore, el alias, la huella SHA-256 autorizada y la firma real del APK. Si falta una credencial o la firma no coincide, el flujo falla y no publica el archivo.

Consulta la guía manual completa en [android-signing-setup.md](android-signing-setup.md). Incluye cómo generar el keystore una sola vez, obtener la huella, guardar los cuatro secretos y la variable de GitHub, probar una instalación y hacer copias de seguridad.

## Límites y comportamiento

- La consulta de GitHub es pública y no requiere token mientras el repositorio siga siendo público.
- Los Releases en borrador no se distribuyen.
- Un Release publicado incompleto, con manifiesto inválido o marcado como no firmado no se acepta.
- La caché del backend dura cinco minutos; después de ese período vuelve a consultar GitHub.
- La descarga del APK continúa realizándose desde GitHub Releases y la app verifica su hash antes de abrir el instalador Android.
