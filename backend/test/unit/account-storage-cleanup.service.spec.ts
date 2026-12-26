import { jest } from '@jest/globals';
import { AccountStorageCleanupService } from '../../src/security/account-storage-cleanup.service';
import type { AppConfigService } from '../../src/config/config.module';

describe('AccountStorageCleanupService — Supabase Storage', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('devuelve simulated en STORAGE_MODE=mock sin llamar a red', async () => {
    const config = { value: { storageMode: 'mock' } } as AppConfigService;
    const service = new AccountStorageCleanupService(config);
    await expect(service.deleteUserObjects('user-1')).resolves.toBe('simulated');
  });

  it('elimina archivos de forma recursiva sin omitir elementos tras borrar', async () => {
    const stored = new Set(['users/u1/docs/circulacion.pdf', 'users/u1/avatar.jpg']);
    const deletedPaths: string[] = [];

    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/object/list/')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { prefix?: string };
        const prefix = (body.prefix ?? '').replace(/\/+$/, '');
        const items: Array<{ name: string; id: string | null }> = [];
        const folders = new Set<string>();
        for (const path of stored) {
          if (!path.startsWith(`${prefix}/`)) continue;
          const rest = path.slice(prefix.length + 1);
          const slash = rest.indexOf('/');
          if (slash >= 0) {
            folders.add(rest.slice(0, slash));
          } else {
            items.push({ name: rest, id: `id-${rest}` });
          }
        }
        for (const folder of folders) items.unshift({ name: folder, id: null });
        return new Response(JSON.stringify(items), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'DELETE') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { prefixes?: string[] };
        for (const key of payload.prefixes ?? []) {
          stored.delete(key);
          deletedPaths.push(key);
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    global.fetch = fetchMock as typeof fetch;

    const config = {
      value: {
        storageMode: 'supabase',
        supabaseUrl: 'https://project.supabase.co',
        supabaseServiceRoleKey: 'service-role-key-000000000000000000000000',
        supabaseStorageBucket: 'vehicular-private',
      },
    } as AppConfigService;
    const service = new AccountStorageCleanupService(config);

    await expect(service.deleteUserObjects('u1')).resolves.toBe('deleted');
    expect(stored.size).toBe(0);
    expect(deletedPaths).toContain('users/u1/docs/circulacion.pdf');
    expect(deletedPaths).toContain('users/u1/avatar.jpg');
  });
});
