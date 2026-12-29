import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveApiBase } from './api';
import {
  checkForAppUpdate,
  dismissUpdate,
  isUpdateDismissed,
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
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.restoreAllMocks();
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

  it('consulta el endpoint /app/version y devuelve la respuesta', async () => {
    const payload = {
      platform: 'android',
      channel: 'stable',
      configured: true,
      update_available: true,
      force_update: false,
      latest_version: '0.2.0',
      latest_version_code: 2,
      min_supported_version_code: 1,
      apk_url: 'https://github.com/org/repo/releases/download/v0.2.0/app.apk',
      apk_sha256: null,
      release_notes: 'Notas',
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkForAppUpdate();
    expect(result?.remote).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/app/version?platform=android&channel=stable&current_version='),
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
  });

  it('rechaza URLs de descarga que no sean HTTPS', async () => {
    await expect(openExternalUpdateUrl('http://insecure.example/app.apk')).rejects.toThrow(/HTTPS/);
  });
});
