import { AppReleaseService } from '../../src/modules/app-release/app-release.service';
import type { AppConfigService } from '../../src/config/config.module';
import { validateEnvironment, type AppEnvironment } from '../../src/config/environment';

function makeConfig(overrides: Partial<AppEnvironment>): AppConfigService {
  return {
    value: {
      appAndroidLatestVersion: undefined,
      appAndroidLatestVersionCode: undefined,
      appAndroidMinVersionCode: 1,
      appAndroidApkUrl: undefined,
      appAndroidApkSha256: undefined,
      appAndroidReleaseNotes: undefined,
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

describe('AppReleaseService', () => {
  const sha = 'a'.repeat(64);
  const apkUrl = 'https://github.com/org/repo/releases/download/v0.2.0/Registro-0.2.0.apk';

  it('devuelve configured=false cuando no hay release publicado', () => {
    const service = new AppReleaseService(makeConfig({}));
    const result = service.checkVersion({ platform: 'android', versionCode: 1 });
    expect(result.configured).toBe(false);
    expect(result.update_available).toBe(false);
  });

  it('detecta actualización opcional cuando version_code es menor', () => {
    const service = new AppReleaseService(makeConfig({
      appAndroidLatestVersion: '0.2.0',
      appAndroidLatestVersionCode: 2,
      appAndroidMinVersionCode: 1,
      appAndroidApkUrl: apkUrl,
      appAndroidApkSha256: sha,
      appAndroidReleaseNotes: 'Mejoras generales.',
    }));
    const result = service.checkVersion({ platform: 'android', currentVersion: '0.1.0', versionCode: 1 });
    expect(result).toMatchObject({
      configured: true,
      update_available: true,
      force_update: false,
      latest_version: '0.2.0',
      latest_version_code: 2,
      apk_url: apkUrl,
      apk_sha256: sha,
      release_notes: 'Mejoras generales.',
    });
  });

  it('marca force_update cuando la app está por debajo del mínimo soportado', () => {
    const service = new AppReleaseService(makeConfig({
      appAndroidLatestVersion: '0.3.0',
      appAndroidLatestVersionCode: 3,
      appAndroidMinVersionCode: 2,
      appAndroidApkUrl: apkUrl,
    }));
    const result = service.checkVersion({ platform: 'android', versionCode: 1 });
    expect(result.update_available).toBe(true);
    expect(result.force_update).toBe(true);
  });

  it('no ofrece actualización ni downgrade cuando el dispositivo está al día o adelante', () => {
    const service = new AppReleaseService(makeConfig({
      appAndroidLatestVersion: '0.2.0',
      appAndroidLatestVersionCode: 2,
      appAndroidMinVersionCode: 1,
      appAndroidApkUrl: apkUrl,
      appAndroidForceUpdate: true,
    }));
    expect(service.checkVersion({ platform: 'android', versionCode: 2 })).toMatchObject({
      update_available: false,
      force_update: false,
    });
    expect(service.checkVersion({ platform: 'android', versionCode: 5 })).toMatchObject({
      update_available: false,
      force_update: false,
    });
  });

  it('usa SemVer cuando no se envía version_code', () => {
    const service = new AppReleaseService(makeConfig({
      appAndroidLatestVersion: '0.3.3',
      appAndroidLatestVersionCode: 4,
      appAndroidApkUrl: apkUrl,
    }));
    expect(service.checkVersion({ platform: 'android', currentVersion: '0.3.2' }).update_available).toBe(true);
    expect(service.checkVersion({ platform: 'android', currentVersion: '0.3.3' }).update_available).toBe(false);
  });

  it('valida variables APP_ANDROID_* en validateEnvironment', () => {
    expect(() =>
      validateEnvironment({
        ...VALID_BASE_ENV,
        APP_ANDROID_APK_URL: 'http://insecure.example/app.apk',
      }),
    ).toThrow(/APP_ANDROID_APK_URL/);

    expect(() =>
      validateEnvironment({
        ...VALID_BASE_ENV,
        APP_ANDROID_APK_SHA256: 'not-a-hash',
      }),
    ).toThrow(/APP_ANDROID_APK_SHA256/);

    expect(() =>
      validateEnvironment({
        ...VALID_BASE_ENV,
        APP_ANDROID_LATEST_VERSION_CODE: '2',
        APP_ANDROID_MIN_VERSION_CODE: '3',
      }),
    ).toThrow(/APP_ANDROID_MIN_VERSION_CODE/);

    const valid = validateEnvironment({
      ...VALID_BASE_ENV,
      APP_ANDROID_LATEST_VERSION: '0.2.0',
      APP_ANDROID_LATEST_VERSION_CODE: '2',
      APP_ANDROID_MIN_VERSION_CODE: '1',
      APP_ANDROID_APK_URL: apkUrl,
      APP_ANDROID_APK_SHA256: sha.toUpperCase(),
      APP_ANDROID_FORCE_UPDATE: 'false',
    });
    expect(valid.appAndroidApkSha256).toBe(sha);
  });
});
