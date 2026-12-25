import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppConfigService } from '../config/config.module';

export interface SignedUpload {
  url: string;
  expiresInSeconds: number;
  requiredHeaders: Record<string, string>;
  simulated: boolean;
}

export interface StoredObjectMetadata {
  contentLength?: number;
  contentType?: string;
}

@Injectable()
export class ObjectStorageService {
  private readonly logger = new Logger(ObjectStorageService.name);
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

  async createUploadUrl(
    key: string,
    contentType: string,
    contentLength: number,
  ): Promise<SignedUpload> {
    const expiresInSeconds = this.config.value.supabaseStorageUploadTtlSeconds;
    const requiredHeaders = { 'Content-Type': contentType, 'Content-Length': String(contentLength) };
    if (!this.supabase) {
      return {
        url: `https://storage.mock.invalid/upload/${encodeURIComponent(key)}?expires_in=${expiresInSeconds}`,
        expiresInSeconds,
        requiredHeaders,
        simulated: true,
      };
    }

    try {
      const bucket = this.storageBucket();
      const { data, error } = await bucket.createSignedUploadUrl(key);
      if (error || !data) throw error ?? new Error('Supabase no devolvió una URL de subida.');
      return { url: data.signedUrl, expiresInSeconds, requiredHeaders, simulated: false };
    } catch (error) {
      this.logger.error(`No fue posible generar una URL de subida firmada: ${this.errorMessage(error)}`);
      throw new ServiceUnavailableException({
        code: 'STORAGE_SIGNING_UNAVAILABLE',
        message: 'El almacenamiento de archivos no está disponible temporalmente.',
        details: {},
      });
    }
  }

  async createDownloadUrl(key: string): Promise<{ url: string; expiresInSeconds: number; simulated: boolean }> {
    const expiresInSeconds = this.config.value.supabaseStorageDownloadTtlSeconds;
    if (!this.supabase) {
      return {
        url: `https://storage.mock.invalid/download/${encodeURIComponent(key)}?expires_in=${expiresInSeconds}`,
        expiresInSeconds,
        simulated: true,
      };
    }
    try {
      const { data, error } = await this.storageBucket().createSignedUrl(key, expiresInSeconds);
      if (error || !data) throw error ?? new Error('Supabase no devolvió una URL de descarga.');
      return { url: data.signedUrl, expiresInSeconds, simulated: false };
    } catch (error) {
      this.logger.error(`No fue posible generar una URL de descarga firmada: ${this.errorMessage(error)}`);
      throw new ServiceUnavailableException({
        code: 'STORAGE_SIGNING_UNAVAILABLE',
        message: 'El almacenamiento de archivos no está disponible temporalmente.',
        details: {},
      });
    }
  }

  async headObject(key: string): Promise<StoredObjectMetadata> {
    if (!this.supabase) return {};
    try {
      const { data, error } = await this.storageBucket().info(key);
      if (error || !data) throw error ?? new Error('Supabase no devolvió metadata.');
      return { contentLength: data.size, contentType: data.contentType };
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'status' in error
        ? (error as { status?: number }).status
        : undefined;
      const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
        ? (error as { statusCode?: string }).statusCode
        : undefined;
      if (status === 404 || statusCode === '404' || statusCode === 'NoSuchKey') {
        throw new ConflictException({
          code: 'STORAGE_OBJECT_NOT_FOUND',
          message: 'Todavía no se encuentra el archivo en el almacenamiento. Completa la subida y vuelve a confirmar.',
          details: {},
        });
      }
      throw new ServiceUnavailableException({
        code: 'STORAGE_OBJECT_NOT_VERIFIED',
        message: 'No fue posible verificar el archivo cargado. Confirma nuevamente cuando haya conexión.',
        details: {},
      });
    }
  }

  async getObjectPrefix(key: string, maxBytes = 32): Promise<Buffer | null> {
    if (!this.supabase) return null;
    try {
      const signed = await this.createDownloadUrl(key);
      const response = await fetch(signed.url, {
        headers: { Range: `bytes=0-${maxBytes - 1}` },
      });
      if (!response.ok) throw new Error(`Supabase devolvió HTTP ${response.status}.`);
      return Buffer.from(await response.arrayBuffer()).subarray(0, maxBytes);
    } catch (error) {
      this.logger.error(`No fue posible inspeccionar el archivo: ${this.errorMessage(error)}`);
      throw new ServiceUnavailableException({
        code: 'DOCUMENT_FILE_INSPECTION_FAILED',
        message: 'No fue posible verificar el contenido real del archivo. Intenta confirmar la subida nuevamente.',
        details: {},
      });
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.supabase) return;
    try {
      const { error } = await this.storageBucket().remove([key]);
      if (error) throw error;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: 'storage_cleanup_failed_not_queued',
        reason: this.errorMessage(error),
      }));
    }
  }

  private storageBucket() {
    const bucket = this.config.value.supabaseStorageBucket;
    if (!this.supabase || !bucket) throw new Error('Supabase Storage no está inicializado.');
    return this.supabase.storage.from(bucket);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Error desconocido';
  }
}
