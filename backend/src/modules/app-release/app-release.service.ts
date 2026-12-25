import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../config/config.module';

export interface AppVersionQuery {
  platform?: string;
  channel?: string;
  currentVersion?: string;
  versionCode?: number;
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

function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .split('-')[0]
      .split('+')[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

@Injectable()
export class AppReleaseService {
  constructor(private readonly config: AppConfigService) {}

  checkVersion(query: AppVersionQuery): AppVersionResponse {
    const platform = (query.platform || 'android').trim().toLowerCase();
    const channel = (query.channel || 'stable').trim().toLowerCase();
    const env = this.config.value;

    if (platform !== 'android') {
      return {
        platform,
        channel,
        configured: false,
        update_available: false,
        force_update: false,
        latest_version: null,
        latest_version_code: null,
        min_supported_version_code: 1,
        apk_url: null,
        apk_sha256: null,
        release_notes: null,
      };
    }

    const latestVersion = env.appAndroidLatestVersion ?? null;
    const latestVersionCode = env.appAndroidLatestVersionCode ?? null;
    const apkUrl = env.appAndroidApkUrl ?? null;
    const configured = Boolean(latestVersion && latestVersionCode && apkUrl);

    if (!configured || !latestVersion || !latestVersionCode) {
      return {
        platform,
        channel,
        configured: false,
        update_available: false,
        force_update: false,
        latest_version: null,
        latest_version_code: null,
        min_supported_version_code: env.appAndroidMinVersionCode,
        apk_url: null,
        apk_sha256: null,
        release_notes: null,
      };
    }

    const currentCode =
      typeof query.versionCode === 'number' && Number.isSafeInteger(query.versionCode) && query.versionCode > 0
        ? query.versionCode
        : null;
    const currentVersion = query.currentVersion?.trim() || null;

    let updateAvailable = false;
    if (currentCode !== null) {
      updateAvailable = latestVersionCode > currentCode;
    } else if (currentVersion) {
      updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
    }

    const belowMinimum = currentCode !== null && currentCode < env.appAndroidMinVersionCode;
    const forceUpdate = updateAvailable && (env.appAndroidForceUpdate || belowMinimum);

    return {
      platform,
      channel,
      configured: true,
      update_available: updateAvailable,
      force_update: forceUpdate,
      latest_version: latestVersion,
      latest_version_code: latestVersionCode,
      min_supported_version_code: env.appAndroidMinVersionCode,
      apk_url: apkUrl,
      apk_sha256: env.appAndroidApkSha256 ?? null,
      release_notes: env.appAndroidReleaseNotes ?? null,
    };
  }
}
