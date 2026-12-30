import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { prismaBytes } from '../../database/prisma-bytes';
import { FieldCryptoService } from '../../security/field-crypto.service';
import { StorageCleanupOutboxService } from '../../security/storage-cleanup-outbox.service';
import { generateUuidV7 } from '../../common/uuid-v7';
import type { PatchMeDto } from './dto/patch-me.dto';
import type { RegisterDeviceDto } from './dto/register-device.dto';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: FieldCryptoService,
    private readonly storageCleanup: StorageCleanupOutboxService,
  ) {}

  async getMe(userId: string): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findFirst({ where: { id: userId, status: 'active', deletedAt: null } });
    if (!user) throw new NotFoundException({
      code: 'USER_NOT_FOUND',
      message: 'No se encontró una cuenta activa.',
      details: {},
    });
    const phone = user.phoneCiphertext && user.phoneNonce && user.phoneTag && user.phoneEncryptedDek && user.phoneKeyVersion
      ? await this.crypto.decrypt({
          ciphertext: Buffer.from(user.phoneCiphertext),
          nonce: Buffer.from(user.phoneNonce),
          tag: Buffer.from(user.phoneTag),
          encryptedDek: Buffer.from(user.phoneEncryptedDek),
          keyVersion: user.phoneKeyVersion,
        }, 'users.phone')
      : null;
    const email = user.emailCiphertext && user.emailNonce && user.emailTag && user.emailEncryptedDek && user.emailKeyVersion
      ? await this.crypto.decrypt({
          ciphertext: Buffer.from(user.emailCiphertext),
          nonce: Buffer.from(user.emailNonce),
          tag: Buffer.from(user.emailTag),
          encryptedDek: Buffer.from(user.emailEncryptedDek),
          keyVersion: user.emailKeyVersion,
        }, 'users.email')
      : null;
    return {
      id: user.id,
      phone,
      display_name: user.displayName,
      email,
      role: user.role,
      status: user.status,
      phone_verified_at: user.phoneVerifiedAt,
      email_verified_at: user.emailVerifiedAt,
      created_at: user.createdAt,
      updated_at: user.updatedAt,
    };
  }

  async patchMe(userId: string, dto: PatchMeDto): Promise<Record<string, unknown>> {
    const data: Prisma.UserUpdateManyMutationInput = {};
    if (dto.display_name === undefined) {
      throw new BadRequestException({
        code: 'EMPTY_PROFILE_UPDATE',
        message: 'Debes indicar al menos un campo para actualizar.',
        details: {},
      });
    }
    if (dto.display_name !== undefined) data.displayName = dto.display_name.trim();
    data.updatedAt = new Date();
    try {
      // Condición de estado para evitar que un PATCH concurrente vuelva a escribir
      // datos personales después de que DELETE /me haya iniciado deletion_pending.
      const updated = await this.prisma.user.updateMany({
        where: { id: userId, status: 'active', deletedAt: null },
        data,
      });
      if (updated.count !== 1) throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'No se encontró una cuenta activa para actualizar.',
        details: {},
      });
    } catch (error) {
      throw error;
    }
    return this.getMe(userId);
  }

  async listDevices(userId: string, currentDeviceId: string): Promise<Record<string, unknown>> {
    const rows = await this.prisma.syncDevice.findMany({
      where: { userId, revokedAt: null, deletedAt: null },
      orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        platform: true,
        deviceLabel: true,
        clientVersion: true,
        lastSeenAt: true,
        createdAt: true,
      },
    });
    const items = rows.map((device) => ({
      id: device.id,
      platform: device.platform,
      device_label: device.deviceLabel,
      client_version: device.clientVersion,
      last_seen_at: device.lastSeenAt,
      created_at: device.createdAt,
      is_current: device.id === currentDeviceId,
    }));
    return { items, count: items.length };
  }

  async revokeDevice(userId: string, deviceId: string, currentDeviceId: string): Promise<Record<string, unknown>> {
    const now = new Date();
    const revoked = await this.prisma.$transaction(async (tx) => {
      const device = await tx.syncDevice.findFirst({
        where: { id: deviceId, userId, revokedAt: null, deletedAt: null },
        select: { id: true },
      });
      if (!device) return false;

      const updated = await tx.syncDevice.updateMany({
        where: { id: deviceId, userId, revokedAt: null, deletedAt: null },
        data: { revokedAt: now, updatedAt: now },
      });
      if (updated.count !== 1) return false;

      await tx.refreshToken.updateMany({
        where: { userId, deviceId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.deviceToken.updateMany({
        where: { userId, syncDeviceId: deviceId, status: 'active' },
        data: {
          status: 'revoked',
          tokenCiphertext: null,
          tokenNonce: null,
          tokenTag: null,
          tokenEncryptedDek: null,
          tokenKeyVersion: null,
          tokenAadVersion: null,
          tokenHash: null,
          tokenHmacKeyVersion: null,
          revokedAt: now,
          updatedAt: now,
        },
      });
      return true;
    });

    if (!revoked) throw new NotFoundException({
      code: 'DEVICE_NOT_FOUND',
      message: 'No se encontró un dispositivo activo de esta cuenta.',
      details: {},
    });
    return { device_id: deviceId, revoked: true, is_current: deviceId === currentDeviceId };
  }

  async registerDevice(user: AuthenticatedUser, dto: RegisterDeviceDto): Promise<Record<string, unknown>> {
    if (dto.device_id !== user.device_id) throw new ForbiddenException({
      code: 'DEVICE_MISMATCH',
      message: 'El dispositivo del registro debe coincidir con el dispositivo de la sesión.',
      details: {},
    });
    const tokenIndex = await this.crypto.blindIndex(dto.fcm_token, 'device_tokens.fcm_token');
    const now = new Date();

    const registration = await this.prisma.$transaction(async (tx) => {
      const device = await tx.syncDevice.findFirst({
        where: { id: dto.device_id, userId: user.id, revokedAt: null, deletedAt: null },
      });
      if (!device) throw new NotFoundException({
        code: 'DEVICE_NOT_FOUND',
        message: 'No se encontró un dispositivo activo de esta cuenta.',
        details: {},
      });
      if (device.platform !== dto.platform) throw new ConflictException({
        code: 'DEVICE_PLATFORM_MISMATCH',
        message: 'La plataforma no coincide con la registrada para este dispositivo.',
        details: {},
      });
      await tx.syncDevice.update({
        where: { id: device.id },
        data: {
          deviceLabel: dto.device_label ?? device.deviceLabel,
          clientVersion: dto.app_version ?? device.clientVersion,
          lastSeenAt: now,
          updatedAt: now,
        },
      });

      const existingToken = await tx.deviceToken.findFirst({ where: { tokenHash: prismaBytes(tokenIndex.digest) } });
      if (existingToken && existingToken.userId !== user.id) throw new ConflictException({
        code: 'FCM_TOKEN_ALREADY_REGISTERED',
        message: 'El token de notificaciones ya está asociado a otra cuenta.',
        details: {},
      });

      await tx.deviceToken.updateMany({
        where: { userId: user.id, syncDeviceId: dto.device_id, status: 'active', ...(existingToken ? { id: { not: existingToken.id } } : {}) },
        data: {
          status: 'revoked', tokenCiphertext: null, tokenNonce: null, tokenTag: null,
          tokenEncryptedDek: null, tokenKeyVersion: null, tokenAadVersion: null, tokenHash: null,
          tokenHmacKeyVersion: null, revokedAt: now, updatedAt: now,
        },
      });

      const tokenRecordId = existingToken?.id ?? generateUuidV7();
      const encryptedToken = await this.crypto.encrypt(dto.fcm_token, 'device_tokens.fcm_token', { userId: user.id, recordId: tokenRecordId });
      if (existingToken) {
        return tx.deviceToken.update({
          where: { id: existingToken.id },
          data: {
            syncDeviceId: dto.device_id,
            platform: dto.platform,
            tokenCiphertext: prismaBytes(encryptedToken.ciphertext),
            tokenNonce: prismaBytes(encryptedToken.nonce),
            tokenTag: prismaBytes(encryptedToken.tag),
            tokenEncryptedDek: prismaBytes(encryptedToken.encryptedDek),
            tokenKeyVersion: encryptedToken.keyVersion,
            tokenAadVersion: encryptedToken.aadVersion ?? 2,
            tokenHash: prismaBytes(tokenIndex.digest),
            tokenHmacKeyVersion: tokenIndex.keyVersion,
            status: 'active',
            revokedAt: null,
            updatedAt: now,
            lastSeenAt: now,
          },
        });
      }
      return tx.deviceToken.create({
        data: {
          id: tokenRecordId,
          userId: user.id,
          syncDeviceId: dto.device_id,
          platform: dto.platform,
          tokenCiphertext: prismaBytes(encryptedToken.ciphertext),
          tokenNonce: prismaBytes(encryptedToken.nonce),
          tokenTag: prismaBytes(encryptedToken.tag),
          tokenEncryptedDek: prismaBytes(encryptedToken.encryptedDek),
          tokenKeyVersion: encryptedToken.keyVersion,
          tokenAadVersion: encryptedToken.aadVersion ?? 2,
          tokenHash: prismaBytes(tokenIndex.digest),
          tokenHmacKeyVersion: tokenIndex.keyVersion,
          status: 'active',
          lastSeenAt: now,
        },
      });
    });

    return {
      device_id: dto.device_id,
      platform: registration.platform,
      registered_at: registration.createdAt,
      status: registration.status,
    };
  }

  async exportMe(userId: string): Promise<Record<string, unknown>> {
    const [profile, consents, devices, emergencyContacts, vehicles, documents, policies, notificationPreferences] = await Promise.all([
      this.getMe(userId),
      this.prisma.consentLog.findMany({
        where: { userId },
        orderBy: { receivedAt: 'asc' },
        select: {
          id: true,
          consentType: true,
          policyVersion: true,
          accepted: true,
          clientCapturedAt: true,
          receivedAt: true,
          source: true,
          appVersion: true,
          ipCiphertext: true,
          ipNonce: true,
          ipTag: true,
          ipEncryptedDek: true,
          ipKeyVersion: true,
          userAgentCiphertext: true,
          userAgentNonce: true,
          userAgentTag: true,
          userAgentEncryptedDek: true,
          userAgentKeyVersion: true,
        },
      }),
      this.prisma.syncDevice.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          platform: true,
          deviceLabel: true,
          clientVersion: true,
          lastSeenAt: true,
          revokedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.emergencyContact.findMany({
        where: { userId, deletedAt: null }, orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, relationshipLabel: true, isPrimary: true, phoneCiphertext: true, phoneNonce: true,
          phoneTag: true, phoneEncryptedDek: true, phoneKeyVersion: true, phoneAadVersion: true, createdAt: true },
      }),
      this.prisma.vehicle.findMany({
        where: { userId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, brandLabel: true, modelLabel: true, modelYear: true, vehicleType: true,
          nickname: true, color: true, mileageKm: true, photoStatus: true,
          plateCiphertext: true, plateNonce: true, plateTag: true, plateEncryptedDek: true, plateKeyVersion: true, plateAadVersion: true,
          vinCiphertext: true, vinNonce: true, vinTag: true, vinEncryptedDek: true, vinKeyVersion: true, vinAadVersion: true,
          createdAt: true, updatedAt: true,
        },
      }),
      this.prisma.vehicleDocument.findMany({
        where: { userId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, vehicleId: true, documentType: true, title: true, issuerName: true,
          validFrom: true, validUntil: true, fileStatus: true, originalFileName: true,
          fileContentType: true, fileSizeBytes: true, createdAt: true, updatedAt: true,
        },
      }),
      this.prisma.insurancePolicy.findMany({
        where: { userId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, vehicleId: true, insurerId: true, otherInsurerName: true,
          policyNumberCiphertext: true, policyNumberNonce: true, policyNumberTag: true,
          policyNumberEncryptedDek: true, policyNumberKeyVersion: true, policyNumberAadVersion: true,
          validFrom: true, validUntil: true, deductible: true, premium: true, currency: true,
          claimsPhoneCiphertext: true, claimsPhoneNonce: true, claimsPhoneTag: true,
          claimsPhoneEncryptedDek: true, claimsPhoneKeyVersion: true, claimsPhoneAadVersion: true,
          status: true, previousPolicyId: true, archivedAt: true, createdAt: true, updatedAt: true,
        },
      }),
      this.prisma.notificationPreference.findMany({
        where: { userId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, category: true, enabledOffsets: true, preferredTime: true,
          pushEnabled: true, localEnabled: true, inAppEnabled: true, timezone: true,
          createdAt: true, updatedAt: true,
        },
      }),
    ]);
    const exportedConsents = await Promise.all(consents.map(async (consent) => ({
      id: consent.id,
      consent_type: consent.consentType,
      policy_version: consent.policyVersion,
      accepted: consent.accepted,
      client_captured_at: consent.clientCapturedAt,
      received_at: consent.receivedAt,
      source: consent.source,
      app_version: consent.appVersion,
      ip_address: consent.ipCiphertext && consent.ipNonce && consent.ipTag && consent.ipEncryptedDek && consent.ipKeyVersion
        ? await this.crypto.decrypt({
            ciphertext: Buffer.from(consent.ipCiphertext), nonce: Buffer.from(consent.ipNonce),
            tag: Buffer.from(consent.ipTag), encryptedDek: Buffer.from(consent.ipEncryptedDek),
            keyVersion: consent.ipKeyVersion,
          }, 'consent_logs.ip_address')
        : null,
      user_agent: consent.userAgentCiphertext && consent.userAgentNonce && consent.userAgentTag && consent.userAgentEncryptedDek && consent.userAgentKeyVersion
        ? await this.crypto.decrypt({
            ciphertext: Buffer.from(consent.userAgentCiphertext), nonce: Buffer.from(consent.userAgentNonce),
            tag: Buffer.from(consent.userAgentTag), encryptedDek: Buffer.from(consent.userAgentEncryptedDek),
            keyVersion: consent.userAgentKeyVersion,
          }, 'consent_logs.user_agent')
        : null,
    })));
    const exportedEmergencyContacts = await Promise.all(emergencyContacts.map(async (contact) => ({
      id: contact.id, name: contact.name, relationship_label: contact.relationshipLabel, is_primary: contact.isPrimary,
      phone_e164: contact.phoneCiphertext && contact.phoneNonce && contact.phoneTag && contact.phoneEncryptedDek && contact.phoneKeyVersion
        ? await this.crypto.decrypt({
            ciphertext: Buffer.from(contact.phoneCiphertext), nonce: Buffer.from(contact.phoneNonce),
            tag: Buffer.from(contact.phoneTag), encryptedDek: Buffer.from(contact.phoneEncryptedDek),
            keyVersion: contact.phoneKeyVersion, aadVersion: contact.phoneAadVersion ?? 1,
          }, 'emergency_contacts.phone', (contact.phoneAadVersion ?? 1) >= 2 ? { userId, recordId: contact.id } : undefined)
        : null,
      created_at: contact.createdAt,
    })));
    const exportedVehicles = await Promise.all(vehicles.map(async (vehicle) => ({
      id: vehicle.id,
      plate: await this.crypto.decrypt({
        ciphertext: Buffer.from(vehicle.plateCiphertext), nonce: Buffer.from(vehicle.plateNonce),
        tag: Buffer.from(vehicle.plateTag), encryptedDek: Buffer.from(vehicle.plateEncryptedDek),
        keyVersion: vehicle.plateKeyVersion, aadVersion: vehicle.plateAadVersion ?? 1,
      }, 'vehicles.plate', (vehicle.plateAadVersion ?? 1) >= 2 ? { userId, recordId: vehicle.id } : undefined),
      vin: vehicle.vinCiphertext && vehicle.vinNonce && vehicle.vinTag && vehicle.vinEncryptedDek && vehicle.vinKeyVersion
        ? await this.crypto.decrypt({
            ciphertext: Buffer.from(vehicle.vinCiphertext), nonce: Buffer.from(vehicle.vinNonce),
            tag: Buffer.from(vehicle.vinTag), encryptedDek: Buffer.from(vehicle.vinEncryptedDek),
            keyVersion: vehicle.vinKeyVersion, aadVersion: vehicle.vinAadVersion ?? 1,
          }, 'vehicles.vin', (vehicle.vinAadVersion ?? 1) >= 2 ? { userId, recordId: vehicle.id } : undefined)
        : null,
      brand: vehicle.brandLabel,
      model: vehicle.modelLabel,
      model_year: vehicle.modelYear,
      vehicle_type: vehicle.vehicleType,
      alias: vehicle.nickname,
      color: vehicle.color,
      mileage_km: vehicle.mileageKm,
      photo_status: vehicle.photoStatus,
      created_at: vehicle.createdAt,
      updated_at: vehicle.updatedAt,
    })));
    const exportedDocuments = documents.map((doc) => ({
      id: doc.id,
      vehicle_id: doc.vehicleId,
      document_type: doc.documentType,
      title: doc.title,
      issuer_name: doc.issuerName,
      valid_from: doc.validFrom?.toISOString().slice(0, 10) ?? null,
      valid_until: doc.validUntil?.toISOString().slice(0, 10) ?? null,
      file_status: doc.fileStatus,
      original_file_name: doc.originalFileName,
      mime_type: doc.fileContentType,
      file_size_bytes: doc.fileSizeBytes?.toString() ?? null,
      created_at: doc.createdAt,
      updated_at: doc.updatedAt,
    }));
    const exportedPolicies = await Promise.all(policies.map(async (policy) => ({
      id: policy.id,
      vehicle_id: policy.vehicleId,
      insurer_id: policy.insurerId,
      other_insurer_name: policy.otherInsurerName,
      policy_number: await this.crypto.decrypt({
        ciphertext: Buffer.from(policy.policyNumberCiphertext), nonce: Buffer.from(policy.policyNumberNonce),
        tag: Buffer.from(policy.policyNumberTag), encryptedDek: Buffer.from(policy.policyNumberEncryptedDek),
        keyVersion: policy.policyNumberKeyVersion, aadVersion: policy.policyNumberAadVersion ?? 2,
      }, 'insurance_policies.policy_number', (policy.policyNumberAadVersion ?? 2) >= 2 ? { userId, recordId: policy.id } : undefined),
      claims_phone: policy.claimsPhoneCiphertext && policy.claimsPhoneNonce && policy.claimsPhoneTag && policy.claimsPhoneEncryptedDek && policy.claimsPhoneKeyVersion
        ? await this.crypto.decrypt({
            ciphertext: Buffer.from(policy.claimsPhoneCiphertext), nonce: Buffer.from(policy.claimsPhoneNonce),
            tag: Buffer.from(policy.claimsPhoneTag), encryptedDek: Buffer.from(policy.claimsPhoneEncryptedDek),
            keyVersion: policy.claimsPhoneKeyVersion, aadVersion: policy.claimsPhoneAadVersion ?? 2,
          }, 'insurance_policies.claims_phone', (policy.claimsPhoneAadVersion ?? 2) >= 2 ? { userId, recordId: policy.id } : undefined)
        : null,
      valid_from: policy.validFrom.toISOString().slice(0, 10),
      valid_until: policy.validUntil.toISOString().slice(0, 10),
      deductible: policy.deductible?.toString() ?? null,
      premium: policy.premium?.toString() ?? null,
      currency: policy.currency,
      status: policy.status,
      previous_policy_id: policy.previousPolicyId,
      archived_at: policy.archivedAt,
      created_at: policy.createdAt,
      updated_at: policy.updatedAt,
    })));
    return {
      format_version: '1.0',
      exported_at: new Date().toISOString(),
      included_domains: [
        'identity',
        'consent',
        'devices',
        'emergency_contacts',
        'vehicles',
        'documents',
        'policies',
        'notification_preferences',
      ],
      data: {
        profile,
        consents: exportedConsents,
        devices,
        emergency_contacts: exportedEmergencyContacts,
        vehicles: exportedVehicles,
        documents: exportedDocuments,
        policies: exportedPolicies,
        notification_preferences: notificationPreferences,
      },
    };
  }

  async deleteMe(userId: string): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status === 'deleted') throw this.localPurgeRequired();

    await this.prisma.$transaction(async (tx) => {
      if (user.status !== 'deletion_pending') {
        const pendingAt = new Date();
        await tx.reminder.updateMany({
          where: { userId, status: { in: ['scheduled', 'processing'] }, deletedAt: null },
          data: { status: 'cancelled', cancelledAt: pendingAt },
        });
        await tx.notificationPreference.updateMany({
          where: { userId, deletedAt: null },
          data: { deletedAt: pendingAt },
        });
        await tx.user.update({
          where: { id: userId },
          data: { status: 'deletion_pending', updatedAt: pendingAt },
        });
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: pendingAt },
        });
        await tx.deviceToken.updateMany({
          where: { userId, status: 'active' },
          data: {
            status: 'revoked',
            tokenCiphertext: null,
            tokenNonce: null,
            tokenTag: null,
            tokenEncryptedDek: null,
            tokenKeyVersion: null,
            tokenAadVersion: null,
            tokenHash: null,
            tokenHmacKeyVersion: null,
            revokedAt: pendingAt,
            updatedAt: pendingAt,
          },
        });
      }

      // Idempotently queue both private prefixes, including when retrying a legacy pending deletion.
      await this.storageCleanup.enqueueAccountPrefixes(tx, userId);
    });

    // Fast path for the user's request. If Storage is unavailable, the durable
    // tasks remain pending and the periodic worker will retry without user action.
    await this.storageCleanup.processPendingBatch(20, userId);
    return this.finalizePendingDeletion(userId);
  }

  async finalizePendingDeletion(userId: string): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw this.localPurgeRequired();
    if (user.status === 'deleted') {
      return { status: 'deleted', files_cleanup: 'deleted' };
    }
    if (user.status !== 'deletion_pending') {
      return { status: user.status, files_cleanup: 'not_required' };
    }

    const outstanding = await this.prisma.storageCleanupTask.count({
      where: { userId, reason: 'account_deletion', status: { not: 'completed' } },
    });
    if (outstanding > 0) {
      return {
        status: 'deletion_pending',
        files_cleanup: 'pending',
        local_cleanup_code: 'LOCAL_DATA_PURGE_REQUIRED',
        message: 'La cuenta está protegida. La limpieza de archivos se reintentará automáticamente.',
      };
    }

    const finalized = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (!current || current.status === 'deleted') return false;
      if (current.status !== 'deletion_pending') return false;

      // Recheck inside the transaction so a concurrently re-created cleanup task
      // cannot be skipped by finalization.
      const remaining = await tx.storageCleanupTask.count({
        where: { userId, reason: 'account_deletion', status: { not: 'completed' } },
      });
      if (remaining > 0) return false;

      const now = new Date();
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.deviceToken.updateMany({
        where: { userId },
        data: {
          status: 'revoked',
          tokenCiphertext: null,
          tokenNonce: null,
          tokenTag: null,
          tokenEncryptedDek: null,
          tokenKeyVersion: null,
          tokenAadVersion: null,
          tokenHash: null,
          tokenHmacKeyVersion: null,
          revokedAt: now,
          updatedAt: now,
        },
      });
      await tx.vehicleDocument.updateMany({
        where: { userId, deletedAt: null },
        data: {
          deletedAt: now,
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
      await tx.insurancePolicy.updateMany({
        where: { userId, deletedAt: null },
        data: { deletedAt: now, status: 'archived', archivedAt: now },
      });
      await tx.vehicle.updateMany({
        where: { userId, deletedAt: null },
        data: {
          deletedAt: now,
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
      await tx.emergencyContact.updateMany({
        where: { userId, deletedAt: null },
        data: {
          deletedAt: now, phoneCiphertext: null, phoneNonce: null, phoneTag: null,
          phoneEncryptedDek: null, phoneKeyVersion: null, phoneAadVersion: null,
          phoneHmac: null, phoneHmacKeyVersion: null,
        },
      });
      await tx.syncDevice.updateMany({
        where: { userId },
        data: {
          revokedAt: now,
          deletedAt: now,
          deviceLabel: null,
          clientVersion: null,
          lastSeenAt: null,
          lastCursor: null,
          updatedAt: now,
        },
      });
      // ConsentLog es append-only salvo esta operación autorizada de anonimización.
      await tx.authEmailToken.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.consentLog.updateMany({
        where: {
          userId,
          OR: [{ ipCiphertext: { not: null } }, { userAgentCiphertext: { not: null } }],
        },
        data: {
          ipCiphertext: null, ipNonce: null, ipTag: null, ipEncryptedDek: null, ipKeyVersion: null,
          userAgentCiphertext: null, userAgentNonce: null, userAgentTag: null,
          userAgentEncryptedDek: null, userAgentKeyVersion: null,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'deleted',
          deletedAt: now,
          updatedAt: now,
          passwordHash: null,
          emailVerifiedAt: null,
          emailVerificationPreviousStatus: null,
          phoneCiphertext: null,
          phoneNonce: null,
          phoneTag: null,
          phoneEncryptedDek: null,
          phoneKeyVersion: null,
          phoneHmac: null,
          phoneHmacKeyVersion: null,
          emailCiphertext: null,
          emailNonce: null,
          emailTag: null,
          emailEncryptedDek: null,
          emailKeyVersion: null,
          emailHmac: null,
          emailHmacKeyVersion: null,
          displayName: 'Cuenta eliminada',
          phoneVerifiedAt: null,
          lastLoginAt: null,
        },
      });
      return true;
    });

    if (!finalized) {
      return {
        status: 'deletion_pending',
        files_cleanup: 'pending',
        local_cleanup_code: 'LOCAL_DATA_PURGE_REQUIRED',
        message: 'La cuenta está protegida. La limpieza se reintentará automáticamente.',
      };
    }

    return {
      status: 'deleted',
      files_cleanup: 'deleted',
      local_cleanup_code: 'LOCAL_DATA_PURGE_REQUIRED',
      message: 'La cuenta fue eliminada y las sesiones y dispositivos quedaron invalidados. Borra los datos privados locales.',
    };
  }

  private localPurgeRequired(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'LOCAL_DATA_PURGE_REQUIRED',
      message: 'La cuenta fue eliminada. Borra todos los datos privados almacenados en este dispositivo.',
      details: { purge_local_data: true },
    });
  }
}
