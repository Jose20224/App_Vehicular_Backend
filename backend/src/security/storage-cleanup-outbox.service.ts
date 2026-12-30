import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AppConfigService } from '../config/config.module';
import { PrismaService } from '../database/prisma.service';
import { AccountStorageCleanupService } from './account-storage-cleanup.service';

export type StorageCleanupReason =
  | 'document_deleted'
  | 'document_upload_superseded'
  | 'document_file_replaced'
  | 'vehicle_deleted'
  | 'vehicle_photo_upload_superseded'
  | 'vehicle_photo_replaced'
  | 'abandoned_upload'
  | 'account_deletion';

type CleanupTaskRow = {
  id: string;
  user_id: string;
  bucket_name: string;
  object_key: string;
  is_prefix: boolean;
  reason: StorageCleanupReason;
  attempt_count: number;
};

export type StorageCleanupBatchResult = {
  claimed: number;
  completed: number;
  failed: number;
  accountDeletionUserIds: string[];
};

@Injectable()
export class StorageCleanupOutboxService {
  private readonly logger = new Logger(StorageCleanupOutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly storage: AccountStorageCleanupService,
  ) {}

  async enqueueObject(
    tx: Prisma.TransactionClient,
    userId: string,
    objectKey: string | null | undefined,
    reason: Exclude<StorageCleanupReason, 'account_deletion'>,
  ): Promise<void> {
    if (!objectKey || this.config.value.storageMode === 'mock') return;
    this.assertOwnedObjectKey(userId, objectKey);
    await this.insertTask(tx, userId, objectKey, false, reason);
  }

  async enqueueAccountPrefixes(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<void> {
    if (this.config.value.storageMode === 'mock') return;
    const prefixes = [`users/${userId}`, `exports/${userId}`];
    for (const prefix of prefixes) {
      await this.insertTask(tx, userId, prefix, true, 'account_deletion');
    }
  }

  private async insertTask(
    tx: Prisma.TransactionClient,
    userId: string,
    objectKey: string,
    isPrefix: boolean,
    reason: StorageCleanupReason,
  ): Promise<void> {
    const bucketName = this.config.value.supabaseStorageBucket;
    if (!bucketName) throw new Error('SUPABASE_STORAGE_BUCKET no está configurado.');
    if (
      objectKey.length < 1 ||
      objectKey.length > 700 ||
      objectKey.startsWith('/') ||
      objectKey.includes('//') ||
      objectKey.includes('..')
    ) {
      throw new Error('La ruta de almacenamiento no es válida para el outbox.');
    }
    if (
      isPrefix
        ? objectKey !== `users/${userId}` && objectKey !== `exports/${userId}`
        : !objectKey.startsWith(`users/${userId}/`)
    ) {
      throw new Error('La ruta de Storage no está dentro de los prefijos autorizados para el usuario.');
    }
    await tx.storageCleanupTask.createMany({
      data: [{
        userId,
        bucketName,
        objectKey,
        isPrefix,
        reason,
        status: 'pending',
        nextAttemptAt: new Date(),
      }],
      skipDuplicates: true,
    });
  }

  private assertOwnedObjectKey(userId: string, objectKey: string): void {
    if (
      !objectKey.startsWith(`users/${userId}/`) ||
      objectKey.length > 700 ||
      objectKey.startsWith('/') ||
      objectKey.includes('//') ||
      objectKey.includes('..')
    ) {
      throw new Error('El objeto de Storage no pertenece al usuario que origina la limpieza.');
    }
  }

  async processPendingBatch(batchSize = 50, userId?: string): Promise<StorageCleanupBatchResult> {
    if (this.config.value.storageMode === 'mock') {
      return { claimed: 0, completed: 0, failed: 0, accountDeletionUserIds: [] };
    }
    const safeBatchSize = Math.min(Math.max(Math.trunc(batchSize), 1), 250);
    const ownerFilter = userId
      ? Prisma.sql`AND user_id = ${userId}::uuid`
      : Prisma.empty;
    const tasks = await this.prisma.$queryRaw<CleanupTaskRow[]>(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM public.storage_cleanup_tasks
        WHERE (
          (status IN ('pending', 'failed') AND next_attempt_at <= clock_timestamp())
          OR (status = 'processing' AND locked_at < clock_timestamp() - interval '15 minutes')
        )
        ${ownerFilter}
        ORDER BY next_attempt_at ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${safeBatchSize}
      ),
      claimed AS (
        UPDATE public.storage_cleanup_tasks AS task
        SET status = 'processing',
            attempt_count = task.attempt_count + 1,
            locked_at = clock_timestamp(),
            updated_at = clock_timestamp()
        FROM candidates
        WHERE task.id = candidates.id
        RETURNING task.id, task.user_id, task.bucket_name, task.object_key,
                  task.is_prefix, task.reason, task.attempt_count
      )
      SELECT id::text, user_id::text, bucket_name, object_key, is_prefix,
             reason, attempt_count
      FROM claimed
    `);

    let completed = 0;
    let failed = 0;
    const accountDeletionUserIds = new Set<string>();
    for (const task of tasks) {
      try {
        await this.storage.deletePath(task.object_key, task.is_prefix, task.bucket_name);
        await this.prisma.storageCleanupTask.update({
          where: { id: task.id },
          data: {
            status: 'completed',
            lockedAt: null,
            lastError: null,
            completedAt: new Date(),
            updatedAt: new Date(),
          },
        });
        completed += 1;
        if (task.reason === 'account_deletion') accountDeletionUserIds.add(task.user_id);
      } catch (error) {
        const exponent = Math.min(Math.max(task.attempt_count - 1, 0), 8);
        const delayMs = Math.min(6 * 60 * 60 * 1000, 60_000 * (2 ** exponent));
        await this.prisma.storageCleanupTask.update({
          where: { id: task.id },
          data: {
            status: 'failed',
            lockedAt: null,
            lastError: 'STORAGE_DELETE_FAILED',
            nextAttemptAt: new Date(Date.now() + delayMs),
            updatedAt: new Date(),
          },
        });
        failed += 1;
        this.logger.warn(JSON.stringify({
          event: 'storage_cleanup_task_failed',
          task_id: task.id,
          reason: task.reason,
          attempt: task.attempt_count,
        }));
      }
    }

    return {
      claimed: tasks.length,
      completed,
      failed,
      accountDeletionUserIds: [...accountDeletionUserIds],
    };
  }
}
