import { jest } from '@jest/globals';
import { ObjectStorageService } from '../../src/storage/object-storage.service';
import type { AppConfigService } from '../../src/config/config.module';

describe('ObjectStorageService — Supabase Storage', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('crea una URL de subida firmada sin exponer la service role key', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({
      url: '/object/upload/sign/vehicular-private/users/user/document?token=signed-upload-token',
      token: 'signed-upload-token',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    const config = {
      value: {
        storageMode: 'supabase',
        supabaseUrl: 'https://project.supabase.co',
        supabaseServiceRoleKey: 'service-role-key-000000000000000000000000',
        supabaseStorageBucket: 'vehicular-private',
        supabaseStorageUploadTtlSeconds: 7200,
        supabaseStorageDownloadTtlSeconds: 600,
      },
    } as AppConfigService;

    const service = new ObjectStorageService(config);
    const upload = await service.createUploadUrl('users/user/document', 'application/pdf', 1024);

    expect(upload.simulated).toBe(false);
    expect(upload.url).toContain('token=signed-upload-token');
    expect(upload.expiresInSeconds).toBe(7200);
    expect(upload.requiredHeaders).toMatchObject({
      'Content-Type': 'application/pdf',
      'Content-Length': '1024',
    });
  });

  it('mantiene el modo simulado cuando Storage no está configurado', async () => {
    const config = {
      value: {
        storageMode: 'mock',
        supabaseStorageUploadTtlSeconds: 7200,
        supabaseStorageDownloadTtlSeconds: 600,
      },
    } as AppConfigService;

    const service = new ObjectStorageService(config);
    const upload = await service.createUploadUrl('users/user/document', 'application/pdf', 1024);

    expect(upload.simulated).toBe(true);
    expect(upload.url).toContain('storage.mock.invalid');
  });
});
