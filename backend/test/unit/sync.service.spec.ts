import { jest } from '@jest/globals';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SyncService } from '../../src/modules/sync/sync.service';
import type { AppConfigService } from '../../src/config/config.module';
import type { PrismaService } from '../../src/database/prisma.service';
import type { FieldCryptoService } from '../../src/security/field-crypto.service';
import type { RemindersService } from '../../src/modules/reminders/reminders.service';
import type { AuthenticatedUser } from '../../src/common/decorators/current-user.decorator';
import type { SyncStatusQueryDto } from '../../src/modules/sync/dto/sync-query.dto';
import type { PushSyncDto } from '../../src/modules/sync/dto/push-sync.dto';

const userId = '018bcfe5-6800-7abc-8def-012345678901';
const deviceId = '018bcfe5-6800-7abc-8def-0123456789ab';
const config = {
  value: { jwtAccessSecret: 'sync-test-secret-at-least-32-bytes-long' },
} as AppConfigService;

function authenticatedUser(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: userId,
    role: 'user',
    device_id: deviceId,
    ...overrides,
  } as AuthenticatedUser;
}

function createFixture() {
  const device = {
    id: deviceId,
    userId,
    platform: 'android',
    clientVersion: '0.1.2',
    lastCursor: null,
    revokedAt: null,
    deletedAt: null,
  };
  const prisma = {
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: userId }),
    },
    syncDevice: {
      findFirst: jest.fn().mockResolvedValue(device),
      findFirstOrThrow: jest.fn().mockResolvedValue(device),
      update: jest.fn().mockResolvedValue({}),
    },
    syncChannelState: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const service = new SyncService(
    prisma as unknown as PrismaService,
    {} as FieldCryptoService,
    {} as RemindersService,
    config,
  );
  return { service, prisma, device };
}

describe('SyncService — autorización y contrato de sincronización', () => {
  it('negocia el protocolo, publica los canales y actualiza la versión del cliente', async () => {
    const { service, prisma } = createFixture();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ minimum_valid_cursor: '10' }])
      .mockResolvedValueOnce([{ version: '27' }]);

    const result = await service.status(authenticatedUser(), {
      device_id: deviceId,
      platform: 'android',
      client_version: '0.1.3',
    } as SyncStatusQueryDto);

    expect(result).toMatchObject({
      protocol_version: 1,
      supported: true,
      device_id: deviceId,
      platform: 'android',
      client_version: '0.1.3',
      current_sync_version: '27',
      minimum_valid_cursor: '10',
      has_local_cursor: false,
      resync_required: false,
      channels: expect.arrayContaining(['all', 'profile', 'vehicles', 'documents', 'policies']),
    });
    expect(prisma.syncDevice.update).toHaveBeenCalledWith({
      where: { id: deviceId },
      data: expect.objectContaining({ clientVersion: '0.1.3' }),
    });
  });

  it('bloquea la sincronización de roles distintos al conductor', async () => {
    const { service, prisma } = createFixture();

    await expect(service.status(authenticatedUser({ role: 'provider' }), {
      device_id: deviceId,
    } as SyncStatusQueryDto)).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.syncDevice.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('exige purgar los datos locales cuando el dispositivo fue revocado', async () => {
    const { service, prisma } = createFixture();
    prisma.syncDevice.findFirst.mockResolvedValue({
      id: deviceId,
      userId,
      platform: 'android',
      clientVersion: '0.1.2',
      lastCursor: null,
      revokedAt: new Date(),
      deletedAt: null,
    });

    let thrown: unknown;
    try {
      await service.status(authenticatedUser(), { device_id: deviceId } as SyncStatusQueryDto);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(UnauthorizedException);
    expect((thrown as UnauthorizedException).getResponse()).toMatchObject({
      code: 'LOCAL_DATA_PURGE_REQUIRED',
    });
    expect(prisma.syncDevice.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('rechaza cursores alterados antes de consultar cambios de sincronización', async () => {
    const { service, prisma } = createFixture();
    prisma.$queryRaw.mockResolvedValueOnce([{ minimum_valid_cursor: '0' }]);

    await expect(service.pull(authenticatedUser(), {
      device_id: deviceId,
      channel: 'all',
      cursor: 'payload.altered-signature',
      limit: 25,
    } as never)).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.syncChannelState.findUnique).toHaveBeenCalledWith({
      where: { deviceId_channel: { deviceId, channel: 'all' } },
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rechaza identificadores de mutación duplicados en un mismo lote', async () => {
    const { service, prisma } = createFixture();
    const mutation = {
      mutation_id: 'mutation-duplicate',
      entity: 'vehicle',
      operation: 'upsert',
      id: '018bcfe5-6800-7abc-8def-012345678902',
      client_updated_at: new Date().toISOString(),
      data: {},
    };
    const body = {
      device_id: deviceId,
      mutations: [mutation, { ...mutation }],
    } as unknown as PushSyncDto;

    await expect(service.push(authenticatedUser(), body)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.syncDevice.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});
