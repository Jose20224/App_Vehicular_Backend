import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { API_BASE } from './api';

export interface InstalledAppInfo {
  appId: string;
  versionName: string;
  versionCode: number;
  platform: 'android' | 'ios' | 'web';
}

export interface AppVersionResponse {
  platform: string;
  channel: string;
  configured: boolean;
  update_available: boolean;
  force_update: boolean;
  latest_version: string | null;
  latest_version_code: number | null;
  min_supported_version_code: number;
  apk_url: string | null;
  apk_sha256: string | null;
  release_notes: string | null;
}

export interface DownloadProgress {
  received: number;
  total: number;
  percent: number;
}

interface NativeAppUpdaterPlugin {
  getAppInfo(): Promise<{ appId: string; versionName: string; versionCode: number }>;
  canInstallPackages(): Promise<{ allowed: boolean }>;
  openInstallSettings(): Promise<void>;
  openExternalUrl(options: { url: string }): Promise<void>;
  downloadAndInstall(options: {
    url: string;
    sha256: string;
  }): Promise<{ started: boolean; sha256: string; bytes: number }>;
  addListener(
    eventName: 'downloadProgress',
    listener: (progress: DownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const nativeUpdater = registerPlugin<NativeAppUpdaterPlugin>('AppUpdater');
const DISMISSED_KEY = 'registro.update.dismissed.v1';

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getInstalledAppInfo(): Promise<InstalledAppInfo> {
  if (isAndroidNative()) {
    const info = await nativeUpdater.getAppInfo();
    return {
      appId: info.appId,
      versionName: info.versionName,
      versionCode: Number(info.versionCode) || 1,
      platform: 'android',
    };
  }
  const fallbackVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0';
  return {
    appId: 'ni.registro.app',
    versionName: fallbackVersion,
    versionCode: 0,
    platform: Capacitor.getPlatform() === 'ios' ? 'ios' : 'web',
  };
}

export async function checkForAppUpdate(signal?: AbortSignal): Promise<{
  installed: InstalledAppInfo;
  remote: AppVersionResponse;
} | null> {
  const installed = await getInstalledAppInfo();
  const params = new URLSearchParams({
    platform: installed.platform === 'web' ? 'android' : installed.platform,
    channel: 'stable',
    current_version: installed.versionName,
  });
  if (installed.versionCode > 0) {
    params.set('version_code', String(installed.versionCode));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const response = await fetch(`${API_BASE}/app/version?${params.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const remote = (await response.json()) as AppVersionResponse;
    return { installed, remote };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function isUpdateDismissed(versionCode: number): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === String(versionCode);
  } catch {
    return false;
  }
}

export function dismissUpdate(versionCode: number): void {
  try {
    localStorage.setItem(DISMISSED_KEY, String(versionCode));
  } catch {
    // Ignore storage errors (e.g. private browsing).
  }
}

export async function canInstallPackages(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  const result = await nativeUpdater.canInstallPackages();
  return Boolean(result.allowed);
}

export async function openInstallSettings(): Promise<void> {
  if (!isAndroidNative()) return;
  await nativeUpdater.openInstallSettings();
}

export async function openExternalUpdateUrl(url: string): Promise<void> {
  if (!/^https:\/\//i.test(url)) {
    throw new Error('La URL de descarga debe usar HTTPS.');
  }
  if (isAndroidNative()) {
    await nativeUpdater.openExternalUrl({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function downloadAndInstallApk(
  url: string,
  sha256: string | null,
  onProgress: (progress: DownloadProgress) => void,
): Promise<void> {
  if (!sha256 || !/^[a-f0-9]{64}$/i.test(sha256.trim())) {
    throw new Error('No se puede instalar una actualización sin un SHA-256 válido.');
  }
  if (!isAndroidNative()) {
    await openExternalUpdateUrl(url);
    return;
  }
  const listener = await nativeUpdater.addListener('downloadProgress', onProgress);
  try {
    await nativeUpdater.downloadAndInstall({
      url,
      sha256: sha256 ?? undefined,
    });
  } finally {
    await listener.remove();
  }
}
