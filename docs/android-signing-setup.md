# Configuración de la firma Android para GitHub Actions

Esta configuración permite publicar APK de Registro S.A. firmados siempre con el mismo certificado. No requiere una cuenta de Google Play ni una operación manual en cada publicación.

> **Regla principal:** conserva el mismo archivo keystore, alias y contraseñas para todas las versiones. Android compara el certificado del APK nuevo con el de la app instalada para aceptar una actualización.

## 1. Antes de generar una clave

Primero confirma si ya hay una instalación en el teléfono y con qué certificado fue firmada. Con Android Platform Tools instalado, habilita la depuración USB, conecta el teléfono y ejecuta desde PowerShell:

~~~powershell
adb devices
$remoteApk = (adb shell pm path ni.registro.app | Select-Object -First 1).Trim() -replace '^package:', ''
adb pull $remoteApk .\registro-instalado.apk
$apksigner = Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\build-tools" -Recurse -Filter apksigner.bat |
  Sort-Object FullName -Descending | Select-Object -First 1
& $apksigner.FullName verify --print-certs .\registro-instalado.apk
~~~

El resultado mostrará la huella SHA-256 del certificado que firma la app instalada. Si tienes el archivo keystore original que produjo esa huella, conserva y usa esa misma clave. La huella por sí sola no permite reconstruir la clave privada. Si no tienes el keystore correspondiente, no generes otra clave esperando que sea compatible: el primer APK firmado con una clave nueva requerirá desinstalar la versión anterior. Haz primero una sincronización o respaldo de la información que solo exista en el teléfono.

Primero confirma que no exista una clave de firma anterior que se haya usado para distribuir la app. Busca archivos JKS, keystore o copias de seguridad en el equipo donde se prepararon APK anteriores.

- Si ya existe una clave utilizada para distribuir una versión que los testers tienen instalada, recupera y reutiliza esa misma clave.
- Si las versiones anteriores eran APK de depuración generados por GitHub Actions, esta configuración introduce una nueva firma estable. En ese caso, cada tester deberá desinstalar una sola vez la versión anterior e instalar el primer APK firmado. Desinstalar puede borrar datos guardados solo en el teléfono; primero sincroniza o respalda lo que necesites conservar.
- No generes una clave nueva cada vez que publiques una versión.

El identificador de paquete actual es **ni.registro.app**. No lo cambies para una actualización normal.

## 2. Instalar o localizar keytool

keytool viene incluido con el JDK. En este proyecto se usa JDK 21 para compilar Android. Puedes abrir **PowerShell** y ejecutar:

~~~powershell
keytool -help
~~~

Si Windows indica que no reconoce el comando, abre la terminal de Android Studio o agrega al PATH la carpeta bin del JDK 21 instalado.

## 3. Generar el keystore (solo una vez)

Desde la carpeta raíz del repositorio, ejecuta:

~~~powershell
keytool -genkeypair -v -keystore .\registro-release.jks -storetype JKS -alias registro-release -keyalg RSA -keysize 2048 -validity 10000
~~~

keytool solicitará:
1. Una contraseña para el almacén (keystore password).
2. Los datos del certificado.
3. Una contraseña para la clave (key password). Puedes usar la misma contraseña del almacén, pero guárdala como dato separado.

No escribas las contraseñas directamente en el comando: introdúcelas cuando keytool las solicite. Para un uso prolongado, utiliza contraseñas robustas y guárdalas en un gestor de contraseñas.

El archivo generado será **registro-release.jks**. **No lo subas al repositorio, no lo adjuntes a conversaciones ni lo compartas por correo.**

## 4. Obtener la huella SHA-256 del certificado

Ejecuta:

~~~powershell
keytool -list -v -keystore .\registro-release.jks -alias registro-release
~~~

Introduce la contraseña del almacén. Busca la línea que empieza con SHA256: y copia la huella completa.

Ejemplo de formato (es ilustrativo, no uses estos caracteres):

~~~text
SHA256: AA:BB:CC:... (64 caracteres hexadecimales en total)
~~~

Para guardarla en GitHub, elimina los dos puntos y espacios. Debe quedar una cadena de **64 caracteres hexadecimales**. No necesitas compartir la huella conmigo; es un dato público del certificado.

## 5. Convertir el keystore a Base64 en Windows

En PowerShell, desde la raíz del repositorio:

~~~powershell
$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path ".\registro-release.jks"))
$base64 = [Convert]::ToBase64String($bytes)
Set-Clipboard -Value $base64
~~~

El contenido Base64 queda en el portapapeles para pegarlo en GitHub. No lo guardes en un archivo que pueda terminar dentro de un commit.

## 6. Guardar los cuatro secretos en GitHub

1. Abre el repositorio Jose20224/App_Vehicular_Backend en GitHub.
2. Entra en **Settings**.
3. En el menú lateral abre **Secrets and variables → Actions**.
4. En la pestaña **Secrets**, pulsa **New repository secret**.
5. Crea estos cuatro secretos, respetando exactamente los nombres:

| Nombre del secreto | Valor |
|---|---|
| ANDROID_KEYSTORE_BASE64 | Pega el contenido Base64 copiado en el paso anterior. |
| ANDROID_KEYSTORE_PASSWORD | La contraseña del almacén. |
| ANDROID_KEY_ALIAS | registro-release (o el alias que hayas creado). |
| ANDROID_KEY_PASSWORD | La contraseña de la clave. |

No publiques los valores en archivos, logs, commits ni mensajes. GitHub Actions los inyecta al flujo solo porque el workflow los solicita expresamente.

## 7. Guardar la huella como variable de GitHub

En la misma pantalla **Settings → Secrets and variables → Actions**:

1. Abre la pestaña **Variables**.
2. Pulsa **New repository variable**.
3. Nombre: **ANDROID_SIGNING_CERT_SHA256**.
4. Valor: pega la huella SHA-256 del certificado, sin el prefijo SHA256:, sin dos puntos y sin espacios.

Esta huella es pública. El workflow la compara con el certificado dentro del keystore y vuelve a comprobar que el APK resultante tenga exactamente el mismo certificado.

## 8. Qué hará automáticamente GitHub

Cuando publiques una etiqueta de versión, el flujo:

1. Comprueba que existan los cuatro secretos y la variable de huella.
2. Decodifica el keystore y valida contraseña, alias y certificado.
3. Compila únicamente la variante assembleRelease; ya no hay alternativa de APK de depuración.
4. Ejecuta apksigner verify y compara el certificado del APK con la huella autorizada.
5. Calcula el SHA-256 del archivo APK.
6. Publica Registro-x.y.z.apk, su archivo SHA-256 y latest-android.json, con signed: true.

Si falta un dato, la contraseña es incorrecta, el alias no existe, la huella no coincide o el APK no se puede verificar, la publicación se detiene. El backend también rechaza manifiestos cuyo campo signed no sea true. La aplicación exige un SHA-256 válido y elimina la descarga si el hash del APK no coincide.

## 9. Prueba inicial y publicaciones siguientes

Una vez que los cambios de esta rama estén integrados y hayas configurado los secretos y la variable:

1. Comprueba que el workflow de publicación esté disponible en la rama principal.
2. Sincroniza la versión y el versionCode con el script del repositorio.
3. Crea y sube una etiqueta que coincida con la versión, por ejemplo v0.1.3.
4. Revisa **Actions → Release Android APK**. Debe terminar correctamente y verificar el certificado.
5. Revisa **Releases** y confirma que estén los tres archivos indicados.
6. Instala el APK firmado en un dispositivo de prueba.
7. Para la siguiente versión, aumenta la versión y el versionCode, publica otro tag y prueba **Mi cuenta → Buscar actualizaciones**. Android debería ofrecer la actualización sin desinstalar la app.

No cambies la clave ni la huella entre versiones. Para generar una versión manual desde Windows también puedes ejecutar .\gradlew.bat assembleRelease después de definir las cuatro variables ANDROID_KEYSTORE_* en la terminal; el propio Gradle rechazará una compilación Release si falta la firma.

## 10. Copias de seguridad y recuperación

- Conserva al menos dos copias cifradas del archivo JKS en ubicaciones seguras e independientes.
- Guarda las dos contraseñas y el alias en un gestor de contraseñas.
- Mantén la huella SHA-256 en la documentación o en el gestor de contraseñas; no es privada.
- Si se pierde la clave privada o sus contraseñas, no se podrá firmar una actualización compatible con las instalaciones que usan ese certificado. No borres la única copia y no la sustituyas por una clave recién creada.
- Si sospechas que la clave fue expuesta, detén las publicaciones. Cambiarla sin un plan de migración impediría actualizar las instalaciones existentes.

Este flujo distribuye APK directamente desde GitHub Releases. No utiliza Google Play App Signing ni necesita que configures Play Console.
