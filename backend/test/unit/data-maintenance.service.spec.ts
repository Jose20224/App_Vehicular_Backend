import { describe, expect, it, jest } from '@jest/globals';
import { DataMaintenanceService } from '../../src/modules/data-maintenance/data-maintenance.service';
import type { PrismaService } from '../../src/database/prisma.service';
import type { StorageCleanupOutboxService } from '../../src/security/storage-cleanup-outbox.service';
import type { UsersService } from '../../src/modules/users/users.service';
import type { AppConfigService } from '../../src/config/config.module';

function makeConfig(): AppConfigService {
  return { value: { supabaseStorageUploadTtlSeconds: 7200 } } as AppConfigService;
}

describe('DataMaintenanceService', () => {
  it('purga bootstrap expirados, resultados idempotentes vencidos y tareas completadas antiguas', async () => {
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(0),
    } as unknown as PrismaService;
    const outbox = {
      processPendingBatch: jest.fn().mockResolvedValue({
        claimed: 0, completed: 0, failed: 0, accountDeletionUserIds: [],
      }),
    } as unknown as StorageCleanupOutboxService;
    const users = { finalizePendingDeletion: jest.fn() } as unknown as UsersService;
    const service = new DataMaintenanceService(prisma, outbox, users, makeConfig());

    const result = await service.run();

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
    expect(outbox.processPendingBatch).toHaveBeenCalledWith(100);
    expect(users.finalizePendingDeletion).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      expired_sync_bootstraps_purged: 0,
      processed_mutations_purged: 0,
      completed_storage_tasks_purged: 0,
    });
  });

  it('reintenta los prefijos de cuentas pendientes y finaliza solo las completadas', async () => {
    const tx = {};
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'user-pending' }]) },
      vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (callback: (transaction: typeof tx) => Promise<void>) => callback(tx)),
      $executeRaw: jest.fn().mockResolvedValue(0),
    } as unknown as PrismaService;
    const outbox = {
      enqueueAccountPrefixes: jest.fn().mockResolvedValue(undefined),
      processPendingBatch: jest.fn().mockResolvedValue({
        claimed: 2, completed: 2, failed: 0, accountDeletionUserIds: ['user-pending'],
      }),
    } as unknown as StorageCleanupOutboxService;
    const users = {
      finalizePendingDeletion: jest.fn().mockResolvedValue({ status: 'deleted' }),
    } as unknown as UsersService;
    const service = new DataMaintenanceService(prisma, outbox, users, makeConfig());

    const result = await service.run();

    expect(outbox.enqueueAccountPrefixes).toHaveBeenCalledWith(tx, 'user-pending');
    expect(outbox.processPendingBatch).toHaveBeenCalledWith(100);
    expect(users.finalizePendingDeletion).toHaveBeenCalledWith('user-pending');
    expect(result).toMatchObject({
      pending_deletion_accounts_checked: 1,
      storage_tasks_completed: 2,
      accounts_finalized: 1,
    });
  });
});
