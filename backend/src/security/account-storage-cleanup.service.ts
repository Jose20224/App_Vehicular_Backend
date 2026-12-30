import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppConfigService } from '../config/config.module';

@Injectable()
export class AccountStorageCleanupService {
  private readonly logger = new Logger(AccountStorageCleanupService.name);
  private readonly supabase?: SupabaseClient;

  constructor(private readonly config: AppConfigService) {
    if (config.value.storageMode === 'supabase') {
      if (!config.value.supabaseUrl || !config.value.supabaseServiceRoleKey) {
        throw new Error('La configuración de Supabase Storage está incompleta.');
      }
      this.supabase = createClient(config.value.supabaseUrl, config.value.supabaseServiceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
  }

  async deleteUserObjects(userId: string): Promise<'deleted' | 'simulated'> {
    if (this.config.value.storageMode === 'mock') return 'simulated';
    if (!this.supabase) throw new Error('Cliente Supabase Storage no inicializado.');

    const prefixes = [`users/${userId}/`, `exports/${userId}/`];
    try {
      for (const prefix of prefixes) await this.deletePrefix(prefix);
      return 'deleted';
    } catch (error) {
      this.logger.error(JSON.stringify({
        event: 'account_storage_cleanup_failed',
        reason: error instanceof Error ? error.message : 'Error desconocido',
      }));
      throw new ServiceUnavailableException({
        code: 'ACCOUNT_DELETION_PENDING',
        message: 'La cuenta quedó protegida y la eliminación de archivos está pendiente. Repite la solicitud para completar el proceso.',
        details: {},
      });
    }
  }
 

  async deletePath(
    objectKey: string,
    isPrefix: boolean,
    bucketName?: string,
  ): Promise<'deleted' | 'simulated'> {
    if (this.config.value.storageMode === 'mock') return 'simulated';
    const bucket = this.storageBucket(bucketName);
    if (isPrefix) {
      await this.deletePrefix(objectKey, bucket);
      return 'deleted';
    }

    const { error } = await bucket.remove([objectKey]);
    if (error) throw error;
    return 'deleted';
  }

  private async deletePrefix(prefix: string, bucket = this.storageBucket()): Promise<void> {
    const normalized = prefix.replace(/\/+$/, '');
    const visitedFolders = new Set<string>();
    let offset = 0;

    while (true) {
      const { data, error } = await bucket.list(normalized, {
        limit: 1000,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      if (error || !data) throw error ?? new Error('Supabase no devolvió el listado de objetos.');
      if (data.length === 0) break;

      const files: string[] = [];
      let newFolders = 0;
      for (const item of data) {
        const objectPath = `${normalized}/${item.name}`;
        if (item.id === null) {
          if (!visitedFolders.has(objectPath)) {
            visitedFolders.add(objectPath);
            newFolders += 1;
            await this.deletePrefix(objectPath, bucket);
          }
        } else {
          files.push(objectPath);
        }
      }

      if (files.length > 0) {
        const { error: removeError } = await bucket.remove(files);
        if (removeError) throw removeError;
        // Files were removed from the listing, so restart pagination for remaining items.
        if (data.length < 1000 && newFolders === 0) break;
        offset = 0;
        continue;
      }

      if (data.length < 1000) break;
      offset += data.length;
    }
  }

  private storageBucket(bucketName?: string) {
    const bucket = bucketName ?? this.config.value.supabaseStorageBucket;
    if (!this.supabase || !bucket) throw new Error('Supabase Storage no está inicializado.');
    return this.supabase.storage.from(bucket);
  }
}
