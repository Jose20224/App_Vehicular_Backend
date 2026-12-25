package ni.registro.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Local Capacitor plugin for safe direct-APK updates during testing/distribution.
 * Downloads only over HTTPS (including redirects), verifies optional SHA-256,
 * and hands the APK off to Android's native package installer via FileProvider.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int MAX_REDIRECTS = 5;
    private static final long MAX_APK_BYTES = 150L * 1024L * 1024L;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String packageName = getContext().getPackageName();
            PackageInfo info = pm.getPackageInfo(packageName, 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;

            JSObject result = new JSObject();
            result.put("appId", packageName);
            result.put("versionName", info.versionName != null ? info.versionName : "0.0.0");
            result.put("versionCode", versionCode);
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("No se pudo leer la versión instalada de la aplicación.", "APP_INFO_ERROR", e);
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        JSObject result = new JSObject();
        result.put("allowed", hasInstallPermission());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isHttpsUrl(rawUrl)) {
            call.reject("Solo se permiten enlaces HTTPS.", "INVALID_URL");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String expectedSha256 = call.getString("sha256", "");
        if (!isHttpsUrl(rawUrl)) {
            call.reject("La URL de actualización debe usar HTTPS.", "INVALID_URL");
            return;
        }
        String normalizedSha = expectedSha256 == null ? "" : expectedSha256.trim().toLowerCase(Locale.ROOT);
        if (!normalizedSha.isEmpty() && !normalizedSha.matches("^[a-f0-9]{64}$")) {
            call.reject("El hash SHA-256 de la actualización no es válido.", "INVALID_HASH");
            return;
        }
        if (!hasInstallPermission()) {
            call.reject(
                "Habilita el permiso para instalar aplicaciones desconocidas desde Registro S.A.",
                "PERMISSION_REQUIRED"
            );
            return;
        }

        executor.execute(() -> {
            File targetFile = null;
            HttpURLConnection connection = null;
            try {
                File updatesDir = new File(getContext().getCacheDir(), "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IOException("No se pudo crear el directorio temporal de actualizaciones.");
                }
                cleanOldApks(updatesDir);

                connection = openHttpsConnectionWithRedirects(rawUrl);
                long contentLength = connection.getContentLengthLong();
                if (contentLength > MAX_APK_BYTES) {
                    throw new IOException("El archivo de actualización excede el tamaño máximo permitido.");
                }

                targetFile = new File(updatesDir, "registro-update-" + System.currentTimeMillis() + ".apk");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long totalRead = 0;
                int lastPercent = -1;

                try (InputStream in = new BufferedInputStream(connection.getInputStream());
                     FileOutputStream out = new FileOutputStream(targetFile)) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        totalRead += read;
                        if (totalRead > MAX_APK_BYTES) {
                            throw new IOException("El archivo de actualización excede el tamaño máximo permitido.");
                        }
                        digest.update(buffer, 0, read);
                        out.write(buffer, 0, read);

                        if (contentLength > 0) {
                            int percent = (int) Math.min(100L, (totalRead * 100L) / contentLength);
                            if (percent != lastPercent && (percent == 100 || percent - lastPercent >= 2)) {
                                lastPercent = percent;
                                emitProgress(totalRead, contentLength, percent);
                            }
                        } else if (totalRead - lastPercent >= 262_144L) {
                            lastPercent = (int) totalRead;
                            emitProgress(totalRead, -1, -1);
                        }
                    }
                    out.flush();
                }

                String actualSha256 = toHex(digest.digest());
                if (!normalizedSha.isEmpty() && !normalizedSha.equals(actualSha256)) {
                    safeDelete(targetFile);
                    call.reject(
                        "La verificación de integridad SHA-256 falló. El archivo descargado fue eliminado.",
                        "HASH_MISMATCH"
                    );
                    return;
                }

                emitProgress(totalRead, totalRead, 100);
                launchInstaller(targetFile);

                JSObject result = new JSObject();
                result.put("started", true);
                result.put("sha256", actualSha256);
                result.put("bytes", totalRead);
                call.resolve(result);
            } catch (IOException | NoSuchAlgorithmException | SecurityException e) {
                if (targetFile != null) {
                    safeDelete(targetFile);
                }
                call.reject(
                    e.getMessage() != null ? e.getMessage() : "No se pudo descargar la actualización.",
                    "DOWNLOAD_FAILED",
                    e
                );
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        });
    }

    private boolean hasInstallPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private void emitProgress(long received, long total, int percent) {
        JSObject progress = new JSObject();
        progress.put("received", received);
        progress.put("total", total);
        progress.put("percent", percent);
        notifyListeners("downloadProgress", progress);
    }

    private HttpURLConnection openHttpsConnectionWithRedirects(String initialUrl) throws IOException {
        String currentUrl = initialUrl;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            if (!isHttpsUrl(currentUrl)) {
                throw new IOException("La redirección de descarga debe usar HTTPS.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
            conn.setRequestProperty("User-Agent", "RegistroAppUpdater/1.0");
            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_MOVED_PERM
                || status == HttpURLConnection.HTTP_MOVED_TEMP
                || status == HttpURLConnection.HTTP_SEE_OTHER
                || status == 307
                || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("La descarga devolvió una redirección vacía.");
                }
                currentUrl = new URL(new URL(currentUrl), location).toString();
                continue;
            }
            if (status < 200 || status >= 300) {
                conn.disconnect();
                throw new IOException("El servidor de descargas respondió con HTTP " + status + ".");
            }
            return conn;
        }
        throw new IOException("Demasiadas redirecciones al descargar la actualización.");
    }

    private void launchInstaller(File apkFile) {
        Uri apkUri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    private void cleanOldApks(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (file.getName().endsWith(".apk")) {
                safeDelete(file);
            }
        }
    }

    private void safeDelete(File file) {
        if (file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    private boolean isHttpsUrl(String value) {
        if (value == null || value.trim().isEmpty()) return false;
        try {
            URL parsed = new URL(value.trim());
            return "https".equalsIgnoreCase(parsed.getProtocol()) && parsed.getHost() != null && !parsed.getHost().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
