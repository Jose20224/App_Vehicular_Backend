import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveApiBase } from './api';
import {
  checkForAppUpdate,
  dismissUpdate,
  isUpdateDismissed,
  isTrustedReleaseApkUrl,
  isValidAppVersionResponse,
  openExternalUpdateUrl,
} from './updater';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('API base URL', () => {
  it('agrega /api/v1 cuando VITE_API_URL contiene solo el dominio', () => {
    expect(resolveApiBase('https://app-vehicular-backend.onrender.com')).toBe(
      'https://app-vehicular-backend.onrender.com/api/v1',
    );
  });

  it('no duplica /api/v1 cuando ya está configurado', () => {
    expect(resolveApiBase('https://app-vehicular-backend.onrender.com/api/v1/')).toBe(
      'https://app-vehicular-backend.onrender.com/api/v1',
    );
  });

  it('usa /api/v1 como valor local predeterminado', () => {
    expect(resolveApiBase()).toBe('/api/v1');
  });
});

describe('updater', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  it('persiste y consulta la versión pospuesta', () => {
    expect(isUpdateDismissed(2)).toBe(false);
    dismissUpdate(2);
    expect(isUpdateDismissed(2)).toBe(true);
    expect(isUpdateDismissed(3)).toBe(false);
  });

  it('devuelve null sin lanzar error cuando falla la red', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(checkForAppUpdate()).resolves.toBeNull();
  });

  const installed = {
    appId: 'ni.registro.app',
    versionName: '0.1.2',
    versionCode: 0,
    platform: 'web' as const,
  };

  const validUpdatePayload = {
    platform: 'android',
    channel: 'stable',
    configured: true,
    update_available: true,
    force_update: false,
    latest_version: '0.2.0',
    latest_version_code: 2,
    min_supported_version_code: 1,
    apk_url:
      'https://github.com/Jose20224/App_Vehicular_Backend/releases/download/v0.2.0/Registro-0.2.0.apk',
    apk_sha256: 'a'.repeat(64),
    release_notes: 'Notas',
  };

  it('acepta solo un manifiesto coherente y un APK del Release esperado', () => {
    expect(isValidAppVersionResponse(validUpdatePayload, installed)).toBe(true);
    expect(
      isTrustedReleaseApkUrl(validUpdatePayload.apk_url, validUpdatePayload.latest_version),
    ).toBe(true);
  });

  it('rechaza URLs externas, nombres de APK incorrectos y hashes ausentes', () => {
    expect(
      isTrustedReleaseApkUrl('https://example.com/Registro-0.2.0.apk'),
    ).toBe(false);
    expect(
      isTrustedReleaseApkUrl(
        'https://github.com/Jose20224/App_Vehicular_Backend/releases/download/v0.2.0/app.apk',
      ),
    ).toBe(false);
    expect(
      isValidAppVersionResponse(
        { ...validUpdatePayload, apk_sha256: null },
        installed,
      ),
    ).toBe(false);
  });

  it('rechaza una respuesta que anuncie una actualización inferior o contradictoria', () => {
    expect(
      isValidAppVersionResponse(
        { ...validUpdatePayload, latest_version_code: 1 },
        { ...installed, versionCode: 2 },
      ),
    ).toBe(false);
    expect(
      isValidAppVersionResponse(
        { ...validUpdatePayload, force_update: true, update_available: false },
        installed,
      ),
    ).toBe(false);
  });

  it('devuelve null si el servidor responde con un manifiesto inválido', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ...validUpdatePayload, apk_sha256: null }),
      }),
    );

    await expect(checkForAppUpdate()).resolves.toBeNull();
  });

  it('consulta el endpoint /app/version y devuelve una respuesta válida', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => validUpdatePayload,
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkForAppUpdate();
    expect(result?.remote).toEqual(validUpdatePayload);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/app/version?platform=android&channel=stable&current_version='),
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
  });

  it('rechaza enlaces HTTPS que no correspondan al APK del repositorio', async () => {
    await expect(
      openExternalUpdateUrl('https://example.com/app.apk'),
    ).rejects.toThrow(/GitHub Releases/);
    await expect(openExternalUpdateUrl('http://github.com/app.apk')).rejects.toThrow(/GitHub Releases/);
  });
});
