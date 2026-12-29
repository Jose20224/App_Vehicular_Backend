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
const ANDROID_APPLICATION_ID = 'ni.registro.app';
const GITHUB_REPOSITORY = 'Jose20224/App_Vehicular_Backend';
const VERSION_PATTERN = /^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTrustedReleaseApkUrl(value: string, expectedVersion?: string): boolean {
  try {
    const url = new URL(value);
    const match = url.pathname.match(
      new RegExp(`^/${GITHUB_REPOSITORY}/releases/download/v(\\\\d+\\\\.\\\\d+\\\\.\\\\d+(?:-[0-9A-Za-z.-]+)?)/Registro-\\\\1\\\\.apkimport { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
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
),
    );
    return (
      url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      Boolean(match) &&
      (!expectedVersion || match?.[1] === expectedVersion)
    );
  } catch {
    return false;
  }
}

function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .split('-')[0]
      .split('+')[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function isValidAppVersionResponse(
  value: unknown,
  installed: InstalledAppInfo,
): value is AppVersionResponse {
  if (!isRecord(value)) return false;

  const requestedPlatform = installed.platform === 'web' ? 'android' : installed.platform;
  if (
    value.platform !== requestedPlatform ||
    value.channel !== 'stable' ||
    typeof value.configured !== 'boolean' ||
    typeof value.update_available !== 'boolean' ||
    typeof value.force_update !== 'boolean' ||
    !Number.isSafeInteger(value.min_supported_version_code) ||
    Number(value.min_supported_version_code) < 1
  ) {
    return false;
  }

  if (!value.configured) {
    return (
      !value.update_available &&
      !value.force_update &&
      value.latest_version === null &&
      value.latest_version_code === null &&
      value.apk_url === null &&
      value.apk_sha256 === null
    );
  }

  if (
    typeof value.latest_version !== 'string' ||
    !VERSION_PATTERN.test(value.latest_version) ||
    typeof value.latest_version_code !== 'number' ||
    !Number.isSafeInteger(value.latest_version_code) ||
    value.latest_version_code < 1 ||
    typeof value.apk_url !== 'string' ||
    !isTrustedReleaseApkUrl(value.apk_url, value.latest_version) ||
    typeof value.apk_sha256 !== 'string' ||
    !SHA256_PATTERN.test(value.apk_sha256) ||
    (value.release_notes !== null && typeof value.release_notes !== 'string') ||
    (typeof value.release_notes === 'string' && value.release_notes.length > 1000) ||
    (value.force_update && !value.update_available)
  ) {
    return false;
  }

  if (value.update_available) {
    if (
      installed.versionCode > 0 &&
      value.latest_version_code <= installed.versionCode
    ) {
      return false;
    }
    if (
      installed.versionCode <= 0 &&
      compareVersions(value.latest_version, installed.versionName) <= 0
    ) {
      return false;
    }
  } else if (
    installed.versionCode > 0 &&
    value.latest_version_code > installed.versionCode
  ) {
    return false;
  } else if (
    installed.versionCode <= 0 &&
    compareVersions(value.latest_version, installed.versionName) > 0
  ) {
    return false;
  }

  return true;
}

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
  if (installed.platform === 'android' && installed.appId !== ANDROID_APPLICATION_ID) {
    return null;
  }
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
    const remote: unknown = await response.json();
    if (!isValidAppVersionResponse(remote, installed)) return null;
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
  if (!isTrustedReleaseApkUrl(url)) {
    throw new Error('El APK no pertenece a un Release oficial del repositorio.');
  }
  if (!sha256 || !SHA256_PATTERN.test(sha256.trim())) {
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
