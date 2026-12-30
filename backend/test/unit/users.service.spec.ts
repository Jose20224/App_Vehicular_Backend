import { jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UsersService } from '../../src/modules/users/users.service';
import type { PrismaService } from '../../src/database/prisma.service';
import type { FieldCryptoService } from '../../src/security/field-crypto.service';
import type { StorageCleanupOutboxService } from '../../src/security/storage-cleanup-outbox.service';

describe('UsersService — perfil y eliminación B1', () => {
  it('rechaza PATCH /me vacío', async () => {
    const service = new UsersService({} as PrismaService, {} as FieldCryptoService, {} as StorageCleanupOutboxService);
    await expect(service.patchMe('user-1', {})).rejects.toBeInstanceOf(BadRequestException);
  });



  it('registra el token FCM cifrado y actualiza los metadatos del dispositivo', async () => {
    const tokenHash = Buffer.alloc(32, 7);
    const encrypted = {
      ciphertext: Buffer.from('cipher'), nonce: Buffer.alloc(12), tag: Buffer.alloc(16),
      encryptedDek: Buffer.from('dek'), keyVersion: 'local-v1',
    };
    const now = new Date();
    const tx = {
      syncDevice: {
        findFirst: jest.fn().mockResolvedValue({
          id: '018bcfe5-6800-7abc-8def-0123456789ab', userId: 'user-1', platform: 'android',
          deviceLabel: null, clientVersion: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      deviceToken: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ createdAt: now, status: 'active', platform: 'android' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const crypto = {
      blindIndex: jest.fn().mockResolvedValue({ digest: tokenHash, keyVersion: 'local-hmac-v1' }),
      encrypt: jest.fn().mockResolvedValue(encrypted),
    } as unknown as FieldCryptoService;
    const service = new UsersService(prisma, crypto, {} as StorageCleanupOutboxService);

    const result = await service.registerDevice({
      id: 'user-1', role: 'user', device_id: '018bcfe5-6800-7abc-8def-0123456789ab',
    }, {
      device_id: '018bcfe5-6800-7abc-8def-0123456789ab', platform: 'android',
      fcm_token: 'fcm-token-example-long-enough-to-pass', device_label: 'Pixel', app_version: '1.2.0',
    });

    expect(tx.syncDevice.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ deviceLabel: 'Pixel', clientVersion: '1.2.0', lastSeenAt: expect.any(Date) }),
    }));
    expect(tx.deviceToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ tokenCiphertext: encrypted.ciphertext, tokenHash }),
    }));
    expect(result).toMatchObject({ device_id: '018bcfe5-6800-7abc-8def-0123456789ab', status: 'active' });
  });

  it('usa un update condicional para no reescribir el perfil durante deletion_pending', async () => {
    const prisma = {
      user: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as unknown as PrismaService;
    const service = new UsersService(prisma, {} as FieldCryptoService, {} as StorageCleanupOutboxService);

    await expect(service.patchMe('user-1', { display_name: 'Nuevo nombre' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'user-1', status: 'active', deletedAt: null },
    }));
  });

  it('lista únicamente dispositivos activos e identifica el dispositivo actual', async () => {
    const prisma = {
      syncDevice: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'device-current',
            platform: 'web',
            deviceLabel: 'Chrome',
            clientVersion: '0.1.2',
            lastSeenAt: new Date('2026-12-30T10:00:00Z'),
            createdAt: new Date('2026-12-20T10:00:00Z'),
          },
        ]),
      },
    } as unknown as PrismaService;
    const service = new UsersService(prisma, {} as FieldCryptoService, {} as StorageCleanupOutboxService);

    const result = await service.listDevices('user-1', 'device-current');

    expect(result).toMatchObject({
      count: 1,
      items: [{ id: 'device-current', platform: 'web', is_current: true, device_label: 'Chrome' }],
    });
    expect(prisma.syncDevice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', revokedAt: null, deletedAt: null },
    }));
  });

  it('revoca refresh tokens y credenciales FCM al retirar un dispositivo', async () => {
    const tx = {
      syncDevice: {
        findFirst: jest.fn().mockResolvedValue({ id: 'device-old' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      deviceToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const service = new UsersService(prisma, {} as FieldCryptoService, {} as StorageCleanupOutboxService);

    const result = await service.revokeDevice('user-1', 'device-old', 'device-current');

    expect(result).toEqual({ device_id: 'device-old', revoked: true, is_current: false });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', deviceId: 'device-old', revokedAt: null },
    }));
    expect(tx.deviceToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', syncDeviceId: 'device-old', status: 'active' },
      data: expect.objectContaining({ status: 'revoked', tokenCiphertext: null, tokenHash: null }),
    }));
  });

  it('elimina la identidad solo después de que el outbox confirme los archivos', async () => {
    const tx = {
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      reminder: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      notificationPreference: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      deviceToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      syncDevice: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      authEmailToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      consentLog: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      vehicleDocument: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      insurancePolicy: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      vehicle: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      emergencyContact: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({ status: 'deletion_pending' }),
        update: jest.fn().mockResolvedValue({}),
      },
      storageCleanupTask: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const prisma = {
      user: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ id: 'user-1', status: 'active' })
          .mockResolvedValueOnce({ id: 'user-1', status: 'deletion_pending' }),
      },
      storageCleanupTask: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const outbox = {
      enqueueAccountPrefixes: jest.fn().mockResolvedValue(undefined),
      processPendingBatch: jest.fn().mockResolvedValue({
        claimed: 2, completed: 2, failed: 0, accountDeletionUserIds: ['user-1'],
      }),
    } as unknown as StorageCleanupOutboxService;
    const service = new UsersService(prisma, {} as FieldCryptoService, outbox);

    const result = await service.deleteMe('user-1');

    expect(outbox.enqueueAccountPrefixes).toHaveBeenCalled();
    expect(outbox.processPendingBatch).toHaveBeenCalledWith(20, 'user-1');
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'user-1' },
      data: { status: 'deletion_pending', updatedAt: expect.any(Date) },
    }));
    expect(tx.refreshToken.updateMany).toHaveBeenCalled();
    expect(tx.deviceToken.updateMany).toHaveBeenCalled();
    expect(tx.syncDevice.updateMany).toHaveBeenCalled();
    expect(tx.authEmailToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', consumedAt: null },
      data: expect.objectContaining({ consumedAt: expect.any(Date) }),
    }));
    expect(tx.consentLog.updateMany).toHaveBeenCalled();
    expect(tx.vehicleDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ deletedAt: expect.any(Date), fileObjectKey: null }),
    }));
    expect(tx.insurancePolicy.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ deletedAt: expect.any(Date) }),
    }));
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ deletedAt: expect.any(Date), photoObjectKey: null }),
    }));
    expect(tx.emergencyContact.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ phoneCiphertext: null, phoneHmac: null, deletedAt: expect.any(Date) }),
    }));
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'user-1' },
      data: expect.objectContaining({
        status: 'deleted',
        passwordHash: null,
        emailVerifiedAt: null,
        phoneCiphertext: null,
        deletedAt: expect.any(Date),
      }),
    }));
    expect(result).toMatchObject({
      status: 'deleted',
      files_cleanup: 'deleted',
      local_cleanup_code: 'LOCAL_DATA_PURGE_REQUIRED',
    });
  });

  it('mantiene deletion_pending y programa reintento cuando falla Storage', async () => {
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      reminder: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      notificationPreference: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      deviceToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      storageCleanupTask: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = {
      user: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ id: 'user-1', status: 'active' })
          .mockResolvedValueOnce({ id: 'user-1', status: 'deletion_pending' }),
      },
      storageCleanupTask: { count: jest.fn().mockResolvedValue(2) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const outbox = {
      enqueueAccountPrefixes: jest.fn().mockResolvedValue(undefined),
      processPendingBatch: jest.fn().mockResolvedValue({
        claimed: 2, completed: 0, failed: 2, accountDeletionUserIds: [],
      }),
    } as unknown as StorageCleanupOutboxService;
    const service = new UsersService(prisma, {} as FieldCryptoService, outbox);

    const result = await service.deleteMe('user-1');

    expect(result).toMatchObject({
      status: 'deletion_pending',
      files_cleanup: 'pending',
      local_cleanup_code: 'LOCAL_DATA_PURGE_REQUIRED',
    });
    expect(outbox.enqueueAccountPrefixes).toHaveBeenCalled();
    expect(outbox.processPendingBatch).toHaveBeenCalledWith(20, 'user-1');
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: 'deletion_pending', updatedAt: expect.any(Date) },
    }));
  });
});
