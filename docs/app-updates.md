# Control de versiones y actualizaciones Android (fase de pruebas)

Esta guía describe cómo publicar nuevas versiones de prueba del APK de **Registro S.A.** usando **GitHub Releases** (gratis, HTTPS e inmutable) y **Render** como API de consulta de versión.

## Cómo funciona para el tester

1. Al abrir la app con conexión a Internet (o al pulsar **Buscar actualizaciones** en **Mi cuenta**), el cliente consulta:
   `GET /api/v1/app/version?platform=android&channel=stable&current_version=<versionName>&version_code=<versionCode>`
2. Si existe un `version_code` mayor al instalado:
   - Se muestra un aviso claro con la versión instalada, la nueva versión y las notas de cambios.
   - Si `force_update` es `true` (o el `version_code` instalado es menor que `APP_ANDROID_MIN_VERSION_CODE`), el aviso es obligatorio.
   - Si es opcional, el tester puede pulsar **Más tarde** (no se repetirá para esa misma versión, pero seguirá disponible en **Mi cuenta → Buscar actualizaciones**).
3. Al pulsar **Descargar e instalar**:
   - En Android se verifica el permiso **Instalar apps desconocidas**. Si falta, se abre el ajuste exacto de Android para habilitarlo.
   - El APK se descarga únicamente por **HTTPS** (incluyendo redirecciones de GitHub Releases) hacia `cache/updates/`.
   - Se verifica el hash **SHA-256** antes de abrir el instalador nativo de Android (si no coincide, se borra el archivo).
   - Android muestra el botón final **Actualizar / Instalar** (la instalación silenciosa sin confirmación solo existe en Google Play Store o MDM).
   - Como los tokens de sesión se guardan en memoria, al reiniciarse la app el tester podría tener que iniciar sesión nuevamente con OTP.

## Cómo publicar una nueva versión (paso a paso)

1. **Sincronizar versión** en `package.json`, `backend/package.json`, `frontend/package.json` y `frontend/android/app/build.gradle`:
   ```powershell
   node scripts/sync-version.mjs 0.1.1
   ```
   *(El `versionCode` aumenta automáticamente de 1 en 1; también puedes indicar `--code 2`.)*

2. **Confirmar y crear tag Git**:
   ```powershell
   git add package.json backend/package.json frontend/package.json frontend/android/app/build.gradle
   git commit -m "chore: release 0.1.1"
   git tag v0.1.1
   git push origin main --tags
   ```

3. **GitHub Actions (`.github/workflows/release-android.yml`)** compilará automáticamente el APK y publicará en **GitHub Releases**:
   - `Registro-0.1.1.apk`
   - `Registro-0.1.1.apk.sha256`
   - `latest-android.json` (incluye `apk_url` y `apk_sha256`).

4. **Actualizar variables en Render** (en el servicio `vehicular-api-test` → *Environment*):
   - `APP_ANDROID_LATEST_VERSION`: `0.1.1`
   - `APP_ANDROID_LATEST_VERSION_CODE`: `2`
   - `APP_ANDROID_MIN_VERSION_CODE`: `1` *(súbelo a `2` solo si quieres obligar a todos los testers a actualizar)*
   - `APP_ANDROID_APK_URL`: URL HTTPS de `Registro-0.1.1.apk` en GitHub Releases
   - `APP_ANDROID_APK_SHA256`: hash de 64 caracteres de `latest-android.json`
   - `APP_ANDROID_RELEASE_NOTES`: breve resumen para los testers
   - `APP_ANDROID_FORCE_UPDATE`: `false` *(o `true` para actualización forzada)*

## Variables y secretos de GitHub recomendados

- **Repository Variables:**
  - `VITE_API_URL`: URL pública HTTPS de la API en Render (ej. `https://vehicular-api-test.onrender.com/api/v1`)
  - `VITE_CONSENT_POLICY_VERSION`: debe coincidir con `CONSENT_POLICY_VERSION` en Render.
- **Repository Secrets (firma estable de release):**
  - `ANDROID_KEYSTORE_BASE64`: keystore `.jks` codificado en Base64.
  - `ANDROID_KEYSTORE_PASSWORD`
  - `ANDROID_KEY_ALIAS`
  - `ANDROID_KEY_PASSWORD`

> **Importante:** Android **no permite actualizar** una app sobre otra si están firmadas con distinto keystore. Respalda tu `.jks` fuera del repositorio y úsalo siempre en todas las versiones para testers. Si los secrets aún no están definidos, el workflow compila un APK `debug` de prueba con aviso explícito.

## Migración futura a AWS S3 / CloudFront

Cuando se pase de GitHub Releases a S3 + CloudFront, solo cambia `APP_ANDROID_APK_URL` y `APP_ANDROID_APK_SHA256` en Render (o una futura tabla `app_releases`). No requiere cambios en la app instalada en el teléfono.
