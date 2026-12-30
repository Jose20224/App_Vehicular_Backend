import { describe, expect, it, jest } from '@jest/globals';
import { StorageCleanupOutboxService } from '../../src/security/storage-cleanup-outbox.service';
import type { PrismaService } from '../../src/database/prisma.service';
import type { AppConfigService } from '../../src/config/config.module';
import type { AccountStorageCleanupService } from '../../src/security/account-storage-cleanup.service';

const USER_ID = '018bcfe5-6800-7abc-8def-0123456789ab';
const OBJECT_KEY = `users/${USER_ID}/vehicles/018bcfe5-6800-7abc-8def-0123456789ac/photos/file.webp';

function config(storageMode: 'mock' | 'supabase' = 'supabase') {
  return {
    value: { storageMode, supabaseStorageBucket: 'vehicular-private' },
  } as AppConfigService;
}

describe('StorageCleanupOutboxService', () => {
  it('persiste una tarea de objeto dentro de la carpeta privada del propietario', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { storageCleanupTask: { createMany } };
    const service = new StorageCleanupOutboxService(
      {} as PrismaService,
      config(),
      {} as AccountStorageCleanupService,
    );

    await service.enqueueObject(tx as never, USER_ID, OBJECT_KEY, 'document_deleted');

    expect(createMany).toHaveBeenCalledWith({
      data: [{
        userId: USER_ID,
        bucketName: 'vehicular-private',
        objectKey: OBJECT_KEY,
        isPrefix: false,
        reason: 'document_deleted',
        status: 'pending',
        nextAttemptAt: expect.any(Date),
      }],
      skipDuplicates: true,
    });
  });

  it('rechaza rutas de Storage que no pertenecen al usuario', async () => {
    const createMany = jest.fn();
    const service = new StorageCleanupOutboxService(
      {} as PrismaService,
      config(),
      {} as AccountStorageCleanupService,
    );

    await expect(
      service.enqueueObject(
        { storageCleanupTask: { createMany } } as never,
        USER_ID,
        'users/other-user/private/file.webp',
        'document_deleted',
      ),
    ).rejects.toThrow(/no pertenece al usuario/);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('registra los dos prefijos de una cuenta para eliminación idempotente', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new StorageCleanupOutboxService(
      {} as PrismaService,
      config(),
      {} as AccountStorageCleanupService,
    );

    await service.enqueueAccountPrefixes(
      { storageCleanupTask: { createMany } } as never,
      USER_ID,
    );

    expect(createMany).toHaveBeenCalledTimes(2);
    const first = createMany.mock.calls[0]?.[0] as {
      data: Array<{ objectKey: string; isPrefix: boolean; reason: string }>;
      skipDuplicates: boolean;
    };
    const second = createMany.mock.calls[1]?.[0] as {
      data: Array<{ objectKey: string; isPrefix: boolean; reason: string }>;
      skipDuplicates: boolean;
    };
    expect(first.data[0]?.objectKey).toBe(`users/${USER_ID}`);
    expect(first.data[0]?.isPrefix).toBe(true);
    expect(first.data[0]?.reason).toBe('account_deletion');
    expect(first.skipDuplicates).toBe(true);
    expect(second.data[0]?.objectKey).toBe(`exports/${USER_ID}`);
    expect(second.data[0]?.isPrefix).toBe(true);
    expect(second.data[0]?.reason).toBe('account_deletion');
    expect(second.skipDuplicates).toBe(true);
  });

  it('marca tareas completadas y devuelve las cuentas que pueden finalizarse', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{
        id: 'task-1',
        user_id: USER_ID,
        bucket_name: 'vehicular-private',
        object_key: `users/${USER_ID}`,
        is_prefix: true,
        reason: 'account_deletion',
        attempt_count: 1,
      }]),
      storageCleanupTask: { update: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    const storage = { deletePath: jest.fn().mockResolvedValue('deleted') };
    const service = new StorageCleanupOutboxService(
      prisma,
      config(),
      storage as unknown as AccountStorageCleanupService,
    );

    const result = await service.processPendingBatch(10);

    expect(storage.deletePath).toHaveBeenCalledWith(
      `users/${USER_ID}`,
      true,
      'vehicular-private',
    );
    expect(prisma.storageCleanupTask.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'task-1' },
      data: expect.objectContaining({ status: 'completed', completedAt: expect.any(Date) }),
    }));
    expect(result).toEqual({
      claimed: 1,
      completed: 1,
      failed: 0,
      accountDeletionUserIds: [USER_ID],
    });
  });

  it('guarda el fallo sin PII y programa un reintento con backoff', async () => {
    const updateTask = jest.fn().mockResolvedValue({});
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{
        id: 'task-2',
        user_id: USER_ID,
        bucket_name: 'vehicular-private',
        object_key: OBJECT_KEY,
        is_prefix: false,
        reason: 'vehicle_photo_replaced',
        attempt_count: 2,
      }]),
      storageCleanupTask: { update: updateTask },
    } as unknown as PrismaService;
    const storage = { deletePath: jest.fn().mockRejectedValue(new Error('secret provider response')) };
    const service = new StorageCleanupOutboxService(
      prisma,
      config(),
      storage as unknown as AccountStorageCleanupService,
    );
    const before = Date.now();

    const result = await service.processPendingBatch(1);

    const update = updateTask.mock.calls[0]?.[0] as { data: { status: string; lastError: string; nextAttemptAt: Date } };
    expect(update.data.status).toBe('failed');
    expect(update.data.lastError).toBe('STORAGE_DELETE_FAILED');
    expect(update.data.nextAttemptAt.getTime()).toBeGreaterThan(before);
    expect(JSON.stringify(update)).not.toContain('secret provider response');
    expect(result).toMatchObject({ claimed: 1, completed: 0, failed: 1 });
  });
});
