import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canInstallPackages,
  checkForAppUpdate,
  dismissUpdate,
  downloadAndInstallApk,
  isAndroidNative,
  isUpdateDismissed,
  openExternalUpdateUrl,
  openInstallSettings,
  type AppVersionResponse,
  type DownloadProgress,
  type InstalledAppInfo,
} from '../updater';

interface UpdateState {
  installed: InstalledAppInfo;
  remote: AppVersionResponse;
}

export function AppUpdatePrompt({
  autoCheck = true,
  manualCheckTrigger = 0,
  onManualResult,
}: {
  autoCheck?: boolean;
  manualCheckTrigger?: number;
  onManualResult?: (message: string) => void;
}) {
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [permissionAllowed, setPermissionAllowed] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installerOpened, setInstallerOpened] = useState(false);
  const downloadLock = useRef(false);

  const runCheck = useCallback(
    async (manual: boolean) => {
      const result = await checkForAppUpdate();
      if (!result) {
        if (manual) onManualResult?.('No se pudo verificar actualizaciones. Revisa tu conexión.');
        return;
      }
      if (!result.remote.configured || !result.remote.update_available || !result.remote.apk_url) {
        if (manual) {
          onManualResult?.(
            result.remote.configured
              ? `Tienes la versión más reciente (${result.installed.versionName}).`
              : 'No hay nuevas versiones publicadas todavía.',
          );
        }
        return;
      }
      const nextCode = result.remote.latest_version_code ?? 0;
      if (!manual && !result.remote.force_update && nextCode > 0 && isUpdateDismissed(nextCode)) {
        return;
      }
      if (isAndroidNative()) {
        try {
          setPermissionAllowed(await canInstallPackages());
        } catch {
          setPermissionAllowed(false);
        }
      }
      setError(null);
      setInstallerOpened(false);
      setProgress(null);
      setUpdate(result);
    },
    [onManualResult],
  );

  useEffect(() => {
    if (!autoCheck) return;
    void runCheck(false);
    const onOnline = () => void runCheck(false);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [autoCheck, runCheck]);

  useEffect(() => {
    if (manualCheckTrigger > 0) {
      void runCheck(true);
    }
  }, [manualCheckTrigger, runCheck]);

  useEffect(() => {
    if (!update || !isAndroidNative()) return;
    const refreshPermission = () => {
      if (document.visibilityState === 'visible') {
        void canInstallPackages().then(setPermissionAllowed).catch(() => setPermissionAllowed(false));
      }
    };
    document.addEventListener('visibilitychange', refreshPermission);
    window.addEventListener('focus', refreshPermission);
    return () => {
      document.removeEventListener('visibilitychange', refreshPermission);
      window.removeEventListener('focus', refreshPermission);
    };
  }, [update]);

  if (!update || !update.remote.apk_url) return null;

  const { installed, remote } = update;
  const isNative = isAndroidNative();
  const isForced = remote.force_update;
  const targetLabel = `${remote.latest_version ?? ''}${
    remote.latest_version_code ? ` (${remote.latest_version_code})` : ''
  }`;
  const currentLabel = `${installed.versionName}${
    installed.versionCode > 0 ? ` (${installed.versionCode})` : ''
  }`;

  const handleClose = () => {
    if (isForced || downloading) return;
    if (remote.latest_version_code) {
      dismissUpdate(remote.latest_version_code);
    }
    setUpdate(null);
  };

  const handleInstall = async () => {
    if (!remote.apk_url) return;
    setError(null);
    if (isNative && !permissionAllowed) {
      try {
        await openInstallSettings();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudieron abrir los ajustes de instalación.');
      }
      return;
    }
    if (!isNative) {
      try {
        await openExternalUpdateUrl(remote.apk_url);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo abrir la descarga.');
      }
      return;
    }

    if (downloadLock.current) return;
    downloadLock.current = true;
    setDownloading(true);
    setProgress({ received: 0, total: 0, percent: 0 });
    try {
      await downloadAndInstallApk(remote.apk_url, remote.apk_sha256, (next) => {
        setProgress(next);
      });
      setInstallerOpened(true);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo descargar la actualización.';
      if (/permiso/i.test(message)) {
        setPermissionAllowed(false);
      }
      setError(message);
    } finally {
      downloadLock.current = false;
      setDownloading(false);
    }
  };

  const handleBrowserFallback = async () => {
    if (!remote.apk_url) return;
    try {
      await openExternalUpdateUrl(remote.apk_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo abrir el enlace.');
    }
  };

  return (
    <div
      className="modal-backdrop"
      onKeyDown={(e) => {
        if (e.key === 'Escape') handleClose();
      }}
    >
      <section
        role={isForced ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="update-dialog-title"
        className="modal update-modal"
      >
        <div className="update-badge">
          {isForced ? 'Actualización obligatoria' : 'Nueva versión disponible'}
        </div>
        <h2 id="update-dialog-title">Versión {targetLabel}</h2>
        <p className="fine">Instalada: {currentLabel}</p>
        {remote.release_notes && <p className="update-notes">{remote.release_notes}</p>}
        <p className="fine">
          Al completar la instalación la app se reiniciará y es posible que debas iniciar sesión
          nuevamente.
        </p>

        {isNative && !permissionAllowed && (
          <p role="status" className="notice">
            Para instalar actualizaciones dentro de la app, permite «Instalar apps desconocidas»
            para Registro S.A. en los ajustes de Android.
          </p>
        )}

        {downloading && (
          <div className="update-progress" aria-live="polite">
            <div className="update-progress-track">
              <div
                className="update-progress-bar"
                style={{ width: `${Math.max(4, progress?.percent ?? 0)}%` }}
              />
            </div>
            <p className="fine">
              {progress && progress.percent >= 0
                ? `Descargando actualización… ${progress.percent}%`
                : 'Descargando actualización…'}
            </p>
          </div>
        )}

        {installerOpened && (
          <p role="status" className="notice success">
            Descarga verificada. Confirma «Actualizar» o «Instalar» en la ventana de Android.
          </p>
        )}

        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}

        <div className="stack">
          <button className="button full" disabled={downloading} onClick={() => void handleInstall()}>
            {downloading
              ? 'Descargando…'
              : isNative && !permissionAllowed
                ? 'Permitir instalación'
                : isNative
                  ? 'Descargar e instalar'
                  : 'Descargar actualización'}
          </button>

          {isNative && error && (
            <button
              className="button secondary full"
              disabled={downloading}
              onClick={() => void handleBrowserFallback()}
            >
              Abrir descarga en el navegador
            </button>
          )}

          {!isForced && (
            <button
              className="button secondary full"
              disabled={downloading}
              onClick={handleClose}
            >
              Más tarde
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
