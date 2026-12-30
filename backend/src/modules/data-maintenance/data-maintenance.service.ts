import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AppConfigService } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { StorageCleanupOutboxService } from '../../security/storage-cleanup-outbox.service';
import { UsersService } from '../users/users.service';

const IDEMPOTENCY_RETENTION_DAYS = 180;
const COMPLETED_OUTBOX_RETENTION_DAYS = 90;
const DEFAULT_BATCH_SIZE = 100;

@Injectable()
export class DataMaintenanceService {
  private readonly logger = new Logger(DataMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cleanupOutbox: StorageCleanupOutboxService,
    private readonly users: UsersService,
    private readonly config: AppConfigService,
  ) {}

  async run(): Promise<Record<string, number>> {
    const pendingDeletionUsers = await this.enqueuePendingAccountDeletions();
    const abandonedDocuments = await this.enqueueAbandonedDocumentUploads();
    const abandonedPhotos = await this.enqueueAbandonedVehiclePhotos();
    const deletedDocuments = await this.reconcileDeletedDocuments();
    const deletedVehicles = await this.reconcileDeletedVehicles();

    const cleanup = await this.cleanupOutbox.processPendingBatch(DEFAULT_BATCH_SIZE);
    const accountDeletionUsers = new Set([
      ...pendingDeletionUsers,
      ...cleanup.accountDeletionUserIds,
    ]);
    let finalizedAccounts = 0;
    for (const userId of accountDeletionUsers) {
      const result = await this.users.finalizePendingDeletion(userId);
      if (result.status === 'deleted') finalizedAccounts += 1;
    }

    const expiredBootstraps = await this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM public.sync_bootstraps
      WHERE ctid IN (
        SELECT ctid
        FROM public.sync_bootstraps
        WHERE expires_at <= clock_timestamp()
        ORDER BY expires_at ASC
        LIMIT ${DEFAULT_BATCH_SIZE}
      )
    `);
    const expiredMutations = await this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM public.processed_mutations
      WHERE ctid IN (
        SELECT ctid
        FROM public.processed_mutations
        WHERE processed_at < clock_timestamp() - make_interval(days => ${IDEMPOTENCY_RETENTION_DAYS})
        ORDER BY processed_at ASC
        LIMIT ${DEFAULT_BATCH_SIZE}
      )
    `);
    const oldCompletedTasks = await this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM public.storage_cleanup_tasks
      WHERE ctid IN (
        SELECT ctid
        FROM public.storage_cleanup_tasks
        WHERE status = 'completed'
          AND completed_at < clock_timestamp() - make_interval(days => ${COMPLETED_OUTBOX_RETENTION_DAYS})
        ORDER BY completed_at ASC
        LIMIT ${DEFAULT_BATCH_SIZE}
      )
    `);

    const result = {
      pending_deletion_accounts_checked: pendingDeletionUsers.length,
      abandoned_document_uploads: abandonedDocuments,
      abandoned_vehicle_photos: abandonedPhotos,
      deleted_document_tombstones_reconciled: deletedDocuments,
      deleted_vehicle_tombstones_reconciled: deletedVehicles,
      storage_tasks_claimed: cleanup.claimed,
      storage_tasks_completed: cleanup.completed,
      storage_tasks_failed: cleanup.failed,
      accounts_finalized: finalizedAccounts,
      expired_sync_bootstraps_purged: expiredBootstraps,
      processed_mutations_purged: expiredMutations,
      completed_storage_tasks_purged: oldCompletedTasks,
    };
    this.logger.log(JSON.stringify({ event: 'data_maintenance_completed', ...result }));
    return result;
  }

  private async enqueuePendingAccountDeletions(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { status: 'deletion_pending', deletedAt: null },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
      take: DEFAULT_BATCH_SIZE,
    });
    for (const row of rows) {
      await this.prisma.$transaction((tx) => this.cleanupOutbox.enqueueAccountPrefixes(tx, row.id));
    }
    return rows.map((row) => row.id);
  }

  private async enqueueAbandonedDocumentUploads(): Promise<number> {
    const cutoff = new Date(
      Date.now() - this.configuredUploadTtlMs() - 5 * 60 * 1000,
    );
    const rows = await this.prisma.vehicleDocument.findMany({
      where: {
        deletedAt: null,
        pendingObjectKey: { not: null },
        pendingUrlIssuedAt: { lte: cutoff },
      },
      select: { id: true, userId: true, pendingObjectKey: true },
      orderBy: { pendingUrlIssuedAt: 'asc' },
      take: DEFAULT_BATCH_SIZE,
    });
    let count = 0;
    for (const row of rows) {
      if (!row.pendingObjectKey) continue;
      const queued = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.vehicleDocument.updateMany({
          where: {
            id: row.id,
            userId: row.userId,
            deletedAt: null,
            pendingObjectKey: row.pendingObjectKey,
            pendingUrlIssuedAt: { lte: cutoff },
          },
          data: {
            pendingObjectKey: null,
            pendingContentType: null,
            pendingSizeBytes: null,
            pendingUrlIssuedAt: null,
            pendingOriginalFileName: null,
          },
        });
        if (changed.count === 1) {
          await this.cleanupOutbox.enqueueObject(
            tx,
            row.userId,
            row.pendingObjectKey,
            'abandoned_upload',
          );
        }
        return changed;
      });
      count += queued.count;
    }
    return count;
  }

  private async enqueueAbandonedVehiclePhotos(): Promise<number> {
    const cutoff = new Date(
      Date.now() - this.configuredUploadTtlMs() - 5 * 60 * 1000,
    );
    const rows = await this.prisma.vehicle.findMany({
      where: {
        deletedAt: null,
        photoPendingObjectKey: { not: null },
        photoPendingUrlIssuedAt: { lte: cutoff },
      },
      select: {
        id: true,
        userId: true,
        photoPendingObjectKey: true,
        photoObjectKey: true,
      },
      orderBy: { photoPendingUrlIssuedAt: 'asc' },
      take: DEFAULT_BATCH_SIZE,
    });
    let count = 0;
    for (const row of rows) {
      if (!row.photoPendingObjectKey) continue;
      const queued = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.vehicle.updateMany({
          where: {
            id: row.id,
            userId: row.userId,
            deletedAt: null,
            photoPendingObjectKey: row.photoPendingObjectKey,
            photoPendingUrlIssuedAt: { lte: cutoff },
          },
          data: {
            photoStatus: row.photoObjectKey ? 'available' : 'none',
            photoPendingObjectKey: null,
            photoPendingMimeType: null,
            photoPendingSizeBytes: null,
            photoPendingUrlIssuedAt: null,
          },
        });
        if (changed.count === 1) {
          await this.cleanupOutbox.enqueueObject(
            tx,
            row.userId,
            row.photoPendingObjectKey,
            'abandoned_upload',
          );
        }
        return changed;
      });
      count += queued.count;
    }
    return count;
  }

  private async reconcileDeletedDocuments(): Promise<number> {
    const rows = await this.prisma.vehicleDocument.findMany({
      where: {
        deletedAt: { not: null },
        OR: [
          { fileObjectKey: { not: null } },
          { pendingObjectKey: { not: null } },
        ],
      },
      select: {
        id: true,
        userId: true,
        fileObjectKey: true,
        pendingObjectKey: true,
      },
      orderBy: { deletedAt: 'asc' },
      take: DEFAULT_BATCH_SIZE,
    });
    let count = 0;
    for (const row of rows) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.vehicleDocument.updateMany({
          where: {
            id: row.id,
            userId: row.userId,
            deletedAt: { not: null },
            fileObjectKey: row.fileObjectKey,
            pendingObjectKey: row.pendingObjectKey,
          },
          data: {
            fileObjectKey: null,
            pendingObjectKey: null,
            pendingContentType: null,
            pendingSizeBytes: null,
            pendingUrlIssuedAt: null,
            pendingOriginalFileName: null,
            fileContentType: null,
            fileSizeBytes: null,
          },
        });
        if (changed.count === 1) {
          await this.cleanupOutbox.enqueueObject(tx, row.userId, row.fileObjectKey, 'document_deleted');
          if (row.pendingObjectKey !== row.fileObjectKey) {
            await this.cleanupOutbox.enqueueObject(tx, row.userId, row.pendingObjectKey, 'document_deleted');
          }
        }
        return changed;
      });
      count += updated.count;
    }
    return count;
  }

  private async reconcileDeletedVehicles(): Promise<number> {
    const rows = await this.prisma.vehicle.findMany({
      where: {
        deletedAt: { not: null },
        OR: [
          { photoObjectKey: { not: null } },
          { photoPendingObjectKey: { not: null } },
        ],
      },
      select: {
        id: true,
        userId: true,
        photoObjectKey: true,
        photoPendingObjectKey: true,
      },
      orderBy: { deletedAt: 'asc' },
      take: DEFAULT_BATCH_SIZE,
    });
    let count = 0;
    for (const row of rows) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.vehicle.updateMany({
          where: {
            id: row.id,
            userId: row.userId,
            deletedAt: { not: null },
            photoObjectKey: row.photoObjectKey,
            photoPendingObjectKey: row.photoPendingObjectKey,
          },
          data: {
            photoObjectKey: null,
            photoPendingObjectKey: null,
            photoPendingMimeType: null,
            photoPendingSizeBytes: null,
            photoPendingUrlIssuedAt: null,
            photoMimeType: null,
            photoSizeBytes: null,
            photoStatus: 'none',
          },
        });
        if (changed.count === 1) {
          await this.cleanupOutbox.enqueueObject(tx, row.userId, row.photoObjectKey, 'vehicle_deleted');
          if (row.photoPendingObjectKey !== row.photoObjectKey) {
            await this.cleanupOutbox.enqueueObject(tx, row.userId, row.photoPendingObjectKey, 'vehicle_deleted');
          }
        }
        return changed;
      });
      count += updated.count;
    }
    return count;
  }

  private configuredUploadTtlMs(): number {
    return this.config.value.supabaseStorageUploadTtlSeconds * 1000;
  }
}
