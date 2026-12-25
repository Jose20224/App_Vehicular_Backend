import { Injectable, InternalServerErrorException, Optional } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { AppConfigService } from '../config/config.module';
import { PrismaService } from '../database/prisma.service';

export interface EncryptedField {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
  encryptedDek: Buffer;
  keyVersion: string;
  aadVersion?: number;
}

export interface FieldBinding {
  userId: string;
  recordId: string;
}

@Injectable()
export class FieldCryptoService {
  private readonly contextBase: Record<string, string>;

  constructor(
    private readonly config: AppConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.contextBase = {
      application: 'vehicular-api',
      environment: config.value.nodeEnv,
    };
  }

  async encrypt(plaintext: string, purpose: string, binding?: FieldBinding): Promise<EncryptedField> {
    const aadVersion = binding ? 2 : 1;
    const context: Record<string, string> = {
      ...this.contextBase,
      purpose,
      ...(binding ? { user_id: binding.userId, record_id: binding.recordId } : {}),
    };
    const aad = aadVersion === 2
      ? Buffer.from(JSON.stringify(context), 'utf8')
      : Buffer.from(`${context.application}:${context.environment}:${purpose}`, 'utf8');
    let dataKey: Buffer;
    let encryptedDek: Buffer;
    let keyVersion: string;

    if (this.config.value.encryptionMode === 'supabase-vault') {
      const secretName = this.config.value.supabaseVaultDataKeyName;
      if (!secretName) {
        throw new InternalServerErrorException({
          code: 'ENCRYPTION_NOT_CONFIGURED',
          message: 'El cifrado de datos no está configurado correctamente.',
          details: {},
        });
      }
      dataKey = await this.readVaultKey(secretName);
      encryptedDek = Buffer.from('supabase-vault-v1', 'utf8');
      keyVersion = `supabase-vault:${secretName}`;
    } else {
      const rawKey = this.config.value.localDataKeyBase64;
      if (!rawKey) throw new Error('LOCAL_DATA_KEY_BASE64 no está disponible.');
      dataKey = Buffer.from(rawKey, 'base64');
      encryptedDek = Buffer.from('local-development-key-v1', 'utf8');
      keyVersion = 'local-v1';
    }

    try {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', dataKey, nonce);
      cipher.setAAD(aad);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return {
        ciphertext,
        nonce,
        tag: cipher.getAuthTag(),
        encryptedDek,
        keyVersion,
        aadVersion,
      };
    } finally {
      dataKey.fill(0);
    }
  }

  async decrypt(field: EncryptedField, purpose: string, binding?: FieldBinding): Promise<string> {
    const aadVersion = field.aadVersion ?? 1;
    if (aadVersion === 2 && !binding) throw new Error('El contexto de fila es obligatorio para descifrar este campo.');
    const context: Record<string, string> = {
      ...this.contextBase,
      purpose,
      ...(aadVersion === 2 && binding ? { user_id: binding.userId, record_id: binding.recordId } : {}),
    };
    const aad = aadVersion === 2
      ? Buffer.from(JSON.stringify(context), 'utf8')
      : Buffer.from(`${context.application}:${context.environment}:${purpose}`, 'utf8');
    let dataKey: Buffer;
    if (field.keyVersion === 'local-v1') {
      const rawKey = this.config.value.localDataKeyBase64;
      if (!rawKey || this.config.value.encryptionMode !== 'local') {
        throw new InternalServerErrorException({
          code: 'DECRYPTION_KEY_UNAVAILABLE',
          message: 'No está disponible la clave necesaria para leer el dato protegido.',
          details: {},
        });
      }
      dataKey = Buffer.from(rawKey, 'base64');
    } else if (field.keyVersion.startsWith('supabase-vault:')) {
      const secretName = field.keyVersion.slice('supabase-vault:'.length);
      dataKey = await this.readVaultKey(secretName);
    } else {
      throw new InternalServerErrorException({
        code: 'DECRYPTION_KEY_UNAVAILABLE',
        message: 'El formato de clave protegido no es compatible con Supabase Vault.',
        details: {},
      });
    }

    try {
      const decipher = createDecipheriv('aes-256-gcm', dataKey, field.nonce);
      decipher.setAAD(aad);
      decipher.setAuthTag(field.tag);
      return Buffer.concat([decipher.update(field.ciphertext), decipher.final()]).toString('utf8');
    } finally {
      dataKey.fill(0);
    }
  }

  async blindIndex(value: string, purpose: string): Promise<{ digest: Buffer; keyVersion: string }> {
    const message = Buffer.from(`${purpose}\u0000${value}`, 'utf8');
    if (this.config.value.encryptionMode === 'supabase-vault') {
      const secretName = this.config.value.supabaseVaultBlindIndexKeyName;
      if (!secretName) {
        throw new InternalServerErrorException({
          code: 'BLIND_INDEX_NOT_CONFIGURED',
          message: 'El índice protegido no está configurado correctamente.',
          details: {},
        });
      }
      return {
        digest: createHmac('sha256', await this.readVaultKey(secretName)).update(message).digest(),
        keyVersion: `supabase-vault-hmac:${secretName}`,
      };
    }

    const rawKey = this.config.value.localBlindIndexKeyBase64;
    if (!rawKey) throw new Error('LOCAL_BLIND_INDEX_KEY_BASE64 no está disponible.');
    return {
      digest: createHmac('sha256', Buffer.from(rawKey, 'base64')).update(message).digest(),
      keyVersion: 'local-hmac-v1',
    };
  }

  private async readVaultKey(secretName: string): Promise<Buffer> {
    if (!this.prisma) {
      throw new InternalServerErrorException({
        code: 'VAULT_SECRET_UNAVAILABLE',
        message: 'No está disponible la conexión necesaria para leer Supabase Vault.',
        details: {},
      });
    }
    const rows = await this.prisma.$queryRaw<Array<{ secret: string | null }>>(Prisma.sql`
      SELECT public.get_supabase_vault_secret(${secretName}) AS secret
    `);
    const rawSecret = rows[0]?.secret;
    if (!rawSecret) {
      throw new InternalServerErrorException({
        code: 'VAULT_SECRET_NOT_FOUND',
        message: 'No se encontró la clave protegida configurada en Supabase Vault.',
        details: {},
      });
    }
    const key = Buffer.from(rawSecret, 'base64');
    if (key.length !== 32 || key.toString('base64') !== rawSecret) {
      throw new InternalServerErrorException({
        code: 'VAULT_SECRET_INVALID',
        message: 'La clave de Supabase Vault debe contener exactamente 32 bytes en Base64.',
        details: {},
      });
    }
    return key;
  }
}
