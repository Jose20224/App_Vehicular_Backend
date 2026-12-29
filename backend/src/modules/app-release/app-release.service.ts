import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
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

interface GithubReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface GithubRelease {
  draft: boolean;
  tag_name: string;
  published_at: string | null;
  assets: GithubReleaseAsset[];
}

interface AndroidReleaseManifest {
  platform: 'android';
  channel: string;
  version: string;
  version_code: number;
  apk_url: string;
  apk_sha256: string;
  release_notes: string | null;
}

const GITHUB_REPOSITORY = 'Jose20224/App_Vehicular_Backend';
const GITHUB_RELEASES_API_URL =
  `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases?per_page=20`;
const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
const GITHUB_REQUEST_TIMEOUT_MS = 8_000;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function isExpectedReleaseAssetUrl(
  value: string,
  tagName: string,
  assetName: string,
): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.username === '' &&
      url.password === '' &&
      url.pathname ===
        `/${GITHUB_REPOSITORY}/releases/download/${tagName}/${assetName}`
    );
  } catch {
    return false;
  }
}

@Injectable()
export class AppReleaseService {
  private manifestCache: {
    manifest: AndroidReleaseManifest | null;
    expiresAt: number;
  } | null = null;

  private manifestRequest: Promise<AndroidReleaseManifest | null> | null = null;

  constructor(private readonly config: AppConfigService) {}

  async checkVersion(query: AppVersionQuery): Promise<AppVersionResponse> {
    const platform = (query.platform || 'android').trim().toLowerCase();
    const channel = (query.channel || 'stable').trim().toLowerCase();
    const minVersionCode = this.config.value.appAndroidMinVersionCode;

    if (platform !== 'android') {
      return this.emptyResponse(platform, channel, 1);
    }

    const manifest = await this.getLatestManifest();
    if (!manifest || manifest.channel !== channel) {
      return this.emptyResponse(platform, channel, minVersionCode);
    }

    const currentCode =
      typeof query.versionCode === 'number' &&
      Number.isSafeInteger(query.versionCode) &&
      query.versionCode > 0
        ? query.versionCode
        : null;
    const currentVersion = query.currentVersion?.trim() || null;

    let updateAvailable = false;
    if (currentCode !== null) {
      updateAvailable = manifest.version_code > currentCode;
    } else if (currentVersion) {
      updateAvailable = compareSemver(manifest.version, currentVersion) > 0;
    }

    const belowMinimum = currentCode !== null && currentCode < minVersionCode;
    const forceUpdate =
      updateAvailable && (this.config.value.appAndroidForceUpdate || belowMinimum);

    return {
      platform,
      channel,
      configured: true,
      update_available: updateAvailable,
      force_update: forceUpdate,
      latest_version: manifest.version,
      latest_version_code: manifest.version_code,
      min_supported_version_code: minVersionCode,
      apk_url: manifest.apk_url,
      apk_sha256: manifest.apk_sha256,
      release_notes: manifest.release_notes,
    };
  }

  private emptyResponse(
    platform: string,
    channel: string,
    minSupportedVersionCode: number,
  ): AppVersionResponse {
    return {
      platform,
      channel,
      configured: false,
      update_available: false,
      force_update: false,
      latest_version: null,
      latest_version_code: null,
      min_supported_version_code: minSupportedVersionCode,
      apk_url: null,
      apk_sha256: null,
      release_notes: null,
    };
  }

  private async getLatestManifest(): Promise<AndroidReleaseManifest | null> {
    if (this.manifestCache && Date.now() < this.manifestCache.expiresAt) {
      return this.manifestCache.manifest;
    }

    if (this.manifestRequest) {
      return this.manifestRequest;
    }

    this.manifestRequest = this.loadLatestManifest()
      .then((manifest) => {
        this.manifestCache = {
          manifest,
          expiresAt: Date.now() + RELEASE_CACHE_TTL_MS,
        };
        return manifest;
      })
      .catch((error: unknown) => {
        // Keep serving the last known valid release if GitHub is temporarily unavailable.
        if (this.manifestCache) {
          return this.manifestCache.manifest;
        }
        if (error instanceof BadGatewayException) {
          throw error;
        }
        throw new ServiceUnavailableException(
          'No fue posible consultar GitHub Releases para verificar actualizaciones.',
        );
      })
      .finally(() => {
        this.manifestRequest = null;
      });

    return this.manifestRequest;
  }

  private async loadLatestManifest(): Promise<AndroidReleaseManifest | null> {
    const releasesResponse = await fetch(GITHUB_RELEASES_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Registro-SA-App-Updater',
      },
      signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
    });

    if (!releasesResponse.ok) {
      throw new Error(`GitHub Releases respondió HTTP ${releasesResponse.status}.`);
    }

    const releasesPayload: unknown = await releasesResponse.json();
    if (!Array.isArray(releasesPayload)) {
      throw new BadGatewayException('GitHub devolvió una lista de Releases no válida.');
    }

    // GitHub returns releases newest first. Drafts are never eligible for distribution.
    const latestPublished = releasesPayload.find(
      (release): release is Record<string, unknown> =>
        isRecord(release) &&
        release.draft === false &&
        typeof release.tag_name === 'string' &&
        typeof release.published_at === 'string',
    );

    if (!latestPublished) {
      return null;
    }

    const tagName = latestPublished.tag_name as string;
    const assets = latestPublished.assets;
    if (!Array.isArray(assets)) {
      throw new BadGatewayException('El Release publicado no contiene una lista de archivos válida.');
    }

    const manifestAsset = assets.find(
      (asset): asset is Record<string, unknown> =>
        isRecord(asset) && asset.name === 'latest-android.json',
    );
    if (
      !manifestAsset ||
      typeof manifestAsset.browser_download_url !== 'string' ||
      !isExpectedReleaseAssetUrl(
        manifestAsset.browser_download_url,
        tagName,
        'latest-android.json',
      )
    ) {
      throw new BadGatewayException(
        'El último Release publicado no contiene un manifiesto Android válido.',
      );
    }

    const manifestResponse = await fetch(manifestAsset.browser_download_url as string, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Registro-SA-App-Updater',
      },
      signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
    });

    if (!manifestResponse.ok) {
      throw new Error(
        `No se pudo descargar el manifiesto de GitHub (HTTP ${manifestResponse.status}).`,
      );
    }

    const manifestPayload: unknown = await manifestResponse.json();
    if (!isRecord(manifestPayload)) {
      throw new BadGatewayException('El manifiesto del Release no contiene un objeto válido.');
    }

    const version = manifestPayload.version;
    const versionCode = manifestPayload.version_code;
    const channel = manifestPayload.channel;
    const apkUrl = manifestPayload.apk_url;
    const apkSha256 =
      typeof manifestPayload.apk_sha256 === 'string'
        ? manifestPayload.apk_sha256.toLowerCase()
        : '';
    const releaseNotes =
      typeof manifestPayload.release_notes === 'string'
        ? manifestPayload.release_notes.trim().slice(0, 1000)
        : null;

    if (
      manifestPayload.platform !== 'android' ||
      typeof version !== 'string' ||
      !SEMVER_PATTERN.test(version) ||
      tagName !== `v${version}` ||
      typeof versionCode !== 'number' ||
      !Number.isSafeInteger(versionCode) ||
      versionCode < 1 ||
      typeof channel !== 'string' ||
      !/^[a-z][a-z0-9-]{0,19}$/.test(channel) ||
      typeof apkUrl !== 'string' ||
      !SHA256_PATTERN.test(apkSha256)
    ) {
      throw new BadGatewayException(
        'El manifiesto del Release contiene datos de versión, canal, descarga o SHA-256 no válidos.',
      );
    }

    const apkName = `Registro-${version}.apk`;
    const apkAsset = assets.find(
      (asset): asset is Record<string, unknown> =>
        isRecord(asset) && asset.name === apkName,
    );
    if (
      !apkAsset ||
      typeof apkAsset.browser_download_url !== 'string' ||
      !isExpectedReleaseAssetUrl(apkAsset.browser_download_url, tagName, apkName) ||
      apkUrl !== apkAsset.browser_download_url
    ) {
      throw new BadGatewayException(
        'El APK indicado por el manifiesto no coincide con los archivos del Release.',
      );
    }

    return {
      platform: 'android',
      channel,
      version,
      version_code: versionCode,
      apk_url: apkAsset.browser_download_url,
      apk_sha256: apkSha256,
      release_notes: releaseNotes || null,
    };
  }
}
