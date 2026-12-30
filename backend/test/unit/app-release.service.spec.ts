import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppReleaseService } from '../../src/modules/app-release/app-release.service';
import type { AppConfigService } from '../../src/config/config.module';
import { validateEnvironment, type AppEnvironment } from '../../src/config/environment';

const GITHUB_REPOSITORY = 'Jose20224/App_Vehicular_Backend';
const originalFetch = globalThis.fetch;

function makeConfig(overrides: Partial<AppEnvironment> = {}): AppConfigService {
  return {
    value: {
      appAndroidMinVersionCode: 1,
      appAndroidForceUpdate: false,
      ...overrides,
    } as AppEnvironment,
  } as AppConfigService;
}

const VALID_BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_PORT: '3000',
  API_PREFIX: 'api/v1',
  APP_TIMEZONE: 'America/Managua',
  DATABASE_URL: 'postgresql://app_runtime:pass@127.0.0.1:5432/db',
  DATABASE_POOL_MAX: '5',
  DATABASE_POOL_TIMEOUT_SECONDS: '10',
  DATABASE_SSL_MODE: 'disable',
  REDIS_URL: 'redis://:pass@127.0.0.1:6379/0',
  REDIS_TLS_REQUIRED: 'false',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_TTL_MS: '60000',
  RATE_LIMIT_MAX_REQUESTS: '120',
  STORAGE_MODE: 'mock',
  SUPABASE_STORAGE_DOWNLOAD_TTL_SECONDS: '600',
  CONSENT_POLICY_VERSION: 'privacy-v1',
  OTP_CODE_TTL_SECONDS: '300',
  OTP_MAX_REQUESTS_PER_HOUR: '5',
  OTP_MAX_FAILED_ATTEMPTS: '5',
  OTP_LOCK_MINUTES: '15',
  ENCRYPTION_MODE: 'local',
  LOCAL_DATA_KEY_BASE64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  LOCAL_BLIND_INDEX_KEY_BASE64: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
  OTP_MODE: 'mock',
  OTP_MOCK_CODE: '123456',
  JWT_ACCESS_SECRET: 'secret-access-000000000000000000000000000000',
  JWT_REFRESH_SECRET: 'secret-refresh-000000000000000000000000000000',
  JWT_ACCESS_TTL_SECONDS: '900',
  JWT_REFRESH_TTL_SECONDS: '2592000',
};

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function makeRelease(version = '0.2.0', versionCode = 2, overrides: Record<string, unknown> = {}) {
  const tagName = `v${version}`;
  const apkName = `Registro-${version}.apk`;
  const apkUrl = `https://github.com/${GITHUB_REPOSITORY}/releases/download/${tagName}/${apkName}`;
  const manifestUrl = `https://github.com/${GITHUB_REPOSITORY}/releases/download/${tagName}/latest-android.json`;
  const manifest = {
    platform: 'android',
    channel: 'stable',
    version,
    version_code: versionCode,
    signed: true,
    apk_url: apkUrl,
    apk_sha256: 'a'.repeat(64),
    release_notes: 'Mejoras generales.',
    ...overrides,
  };
  const release = {
    draft: false,
    prerelease: false,
    tag_name: tagName,
    published_at: '2026-12-29T12:00:00Z',
    assets: [
      { name: 'latest-android.json', browser_download_url: manifestUrl },
      { name: apkName, browser_download_url: apkUrl },
      {
        name: `${apkName}.sha256`,
        browser_download_url: `https://github.com/${GITHUB_REPOSITORY}/releases/download/${tagName}/${apkName}.sha256`,
      },
    ],
  };
  return { release, manifest, apkUrl };
}

function mockPublishedRelease(
  fetchMock: ReturnType<typeof jest.fn>,
  version = '0.2.0',
  versionCode = 2,
  overrides: Record<string, unknown> = {},
) {
  const fixture = makeRelease(version, versionCode, overrides);
  fetchMock
    .mockResolvedValueOnce(jsonResponse([fixture.release]))
    .mockResolvedValueOnce(jsonResponse(fixture.manifest));
  return fixture;
}

describe('AppReleaseService', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    globalThis.fetch = originalFetch;
  });

  it('devuelve configured=false cuando no hay ningún Release publicado', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(jsonResponse([]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const result = await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(result.configured).toBe(false);
    expect(result.update_available).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ignora los Releases que siguen como borrador', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(jsonResponse([
      {
        draft: true,
        prerelease: false,
        tag_name: 'v0.3.0',
        published_at: null,
        assets: [],
      },
    ]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const result = await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(result.configured).toBe(false);
  });

  it('detecta actualización usando el manifiesto y los assets del Release publicado', async () => {
    const fetchMock = jest.fn();
    const fixture = mockPublishedRelease(fetchMock);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const result = await service.checkVersion({
      platform: 'android',
      currentVersion: '0.1.0',
      versionCode: 1,
    });

    expect(result).toMatchObject({
      configured: true,
      update_available: true,
      force_update: false,
      latest_version: '0.2.0',
      latest_version_code: 2,
      apk_url: fixture.apkUrl,
      apk_sha256: 'a'.repeat(64),
      release_notes: 'Mejoras generales.',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases?per_page=100`,
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      `https://github.com/${GITHUB_REPOSITORY}/releases/download/v0.2.0/latest-android.json`,
    );
  });

  it('busca el Release estable más reciente que tenga manifiesto del canal solicitado', async () => {
    const fetchMock = jest.fn();
    const fixture = makeRelease('0.2.0', 2);
    const newerPrerelease = {
      ...makeRelease('0.4.0', 4).release,
      prerelease: true,
    };
    const newerStableWithoutManifest = {
      ...makeRelease('0.3.0', 3).release,
      assets: [],
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse([
        newerPrerelease,
        newerStableWithoutManifest,
        fixture.release,
      ]))
      .mockResolvedValueOnce(jsonResponse(fixture.manifest));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const result = await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(result).toMatchObject({
      configured: true,
      latest_version: '0.2.0',
      latest_version_code: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `https://github.com/${GITHUB_REPOSITORY}/releases/download/v0.2.0/latest-android.json`,
    );
  });

  it('envía token opcional solo a la API de GitHub Releases', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(
      makeConfig({ githubReleasesToken: 'test-only-github-token' }),
    );

    await service.checkVersion({ platform: 'android', versionCode: 1 });

    const apiRequest = fetchMock.mock.calls[0][1] as RequestInit;
    const manifestRequest = fetchMock.mock.calls[1][1] as RequestInit;
    expect(new Headers(apiRequest.headers).get('authorization')).toBe(
      'Bearer test-only-github-token',
    );
    expect(new Headers(manifestRequest.headers).has('authorization')).toBe(false);
  });

  it('mantiene caché independiente por canal', async () => {
    const stable = makeRelease('0.2.0', 2);
    const beta = makeRelease('0.3.0-beta.1', 3, { channel: 'beta' });
    beta.release.prerelease = true;
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse([stable.release, beta.release]))
      .mockResolvedValueOnce(jsonResponse(stable.manifest))
      .mockResolvedValueOnce(jsonResponse([stable.release, beta.release]))
      .mockResolvedValueOnce(jsonResponse(beta.manifest));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const stableResult = await service.checkVersion({
      platform: 'android', channel: 'stable', versionCode: 1,
    });
    const betaResult = await service.checkVersion({
      platform: 'android', channel: 'beta', versionCode: 1,
    });

    expect(stableResult.latest_version).toBe('0.2.0');
    expect(betaResult).toMatchObject({
      configured: true,
      channel: 'beta',
      latest_version: '0.3.0-beta.1',
      latest_version_code: 3,
    });
  });

  it('usa caché para no consultar GitHub en cada solicitud del cliente', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await service.checkVersion({ platform: 'android', versionCode: 1 });
    await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('marca force_update cuando la app está por debajo de la versión mínima soportada', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.3.0', 3);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig({ appAndroidMinVersionCode: 2 }));

    const result = await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(result.update_available).toBe(true);
    expect(result.force_update).toBe(true);
  });

  it('permite forzar la actualización mediante la política del servidor', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig({ appAndroidForceUpdate: true }));

    const result = await service.checkVersion({ platform: 'android', versionCode: 1 });

    expect(result.force_update).toBe(true);
  });

  it('no ofrece actualización ni downgrade cuando el dispositivo está al día o adelante', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig({ appAndroidForceUpdate: true }));

    const current = await service.checkVersion({ platform: 'android', versionCode: 2 });
    const ahead = await service.checkVersion({ platform: 'android', versionCode: 5 });

    expect(current).toMatchObject({ update_available: false, force_update: false });
    expect(ahead).toMatchObject({ update_available: false, force_update: false });
  });

  it('usa SemVer cuando no se envía version_code', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.3.3', 4);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const older = await service.checkVersion({
      platform: 'android',
      currentVersion: '0.3.2',
    });
    const same = await service.checkVersion({
      platform: 'android',
      currentVersion: '0.3.3',
    });

    expect(older.update_available).toBe(true);
    expect(same.update_available).toBe(false);
  });

  it('no ofrece una versión de otro canal', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2, { channel: 'beta' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    const result = await service.checkVersion({
      platform: 'android',
      channel: 'stable',
      versionCode: 1,
    });

    expect(result.configured).toBe(false);
    expect(result.update_available).toBe(false);
  });

  it('rechaza un manifiesto marcado como no firmado', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2, { signed: false });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await expect(
      service.checkVersion({ platform: 'android', versionCode: 1 }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('rechaza un manifiesto que no incluya un SHA-256 válido', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2, { apk_sha256: '' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await expect(
      service.checkVersion({ platform: 'android', versionCode: 1 }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('rechaza un manifiesto cuyo tag no coincide con la versión', async () => {
    const fetchMock = jest.fn();
    const fixture = makeRelease('0.2.0', 2);
    fixture.release.tag_name = 'v0.1.9';
    const manifestAsset = fixture.release.assets.find((asset) => asset.name === 'latest-android.json');
    if (manifestAsset) {
      manifestAsset.browser_download_url =
        `https://github.com/${GITHUB_REPOSITORY}/releases/download/v0.1.9/latest-android.json`;
    }
    fetchMock
      .mockResolvedValueOnce(jsonResponse([fixture.release]))
      .mockResolvedValueOnce(jsonResponse(fixture.manifest));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await expect(
      service.checkVersion({ platform: 'android', versionCode: 1 }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('rechaza URLs del APK que no pertenecen al asset del Release consultado', async () => {
    const fetchMock = jest.fn();
    mockPublishedRelease(fetchMock, '0.2.0', 2, {
      apk_url: 'https://example.com/Registro-0.2.0.apk',
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await expect(
      service.checkVersion({ platform: 'android', versionCode: 1 }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('devuelve un error de servicio si GitHub no responde y no existe una caché válida', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('network unavailable'));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const service = new AppReleaseService(makeConfig());

    await expect(
      service.checkVersion({ platform: 'android', versionCode: 1 }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('mantiene la política de versión mínima y fuerza opcional sin variables por Release', () => {
    const invalid = {
      ...VALID_BASE_ENV,
      APP_ANDROID_MIN_VERSION_CODE: '0',
    };
    expect(() => validateEnvironment(invalid)).toThrow(/APP_ANDROID_MIN_VERSION_CODE/);

    const valid = validateEnvironment({
      ...VALID_BASE_ENV,
      APP_ANDROID_MIN_VERSION_CODE: '2',
      APP_ANDROID_FORCE_UPDATE: 'false',
      // Old per-release variables are ignored; GitHub is now the source of truth.
      APP_ANDROID_LATEST_VERSION: 'invalid-old-value',
      APP_ANDROID_LATEST_VERSION_CODE: 'not-a-number',
      APP_ANDROID_APK_URL: 'http://obsolete.example/app.apk',
      APP_ANDROID_APK_SHA256: 'obsolete',
    });
    expect(valid.appAndroidMinVersionCode).toBe(2);
    expect(valid.appAndroidForceUpdate).toBe(false);
    expect(valid.githubReleasesToken).toBeUndefined();

    const authenticated = validateEnvironment({
      ...VALID_BASE_ENV,
      GITHUB_RELEASES_TOKEN: '  test-only-github-token  ',
    });
    expect(authenticated.githubReleasesToken).toBe('test-only-github-token');
  });
});
