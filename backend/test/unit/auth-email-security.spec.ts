import { jest } from '@jest/globals';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { TooManyRequestsException } from '../../src/common/exceptions/too-many-requests.exception';
import { scryptSync } from 'node:crypto';
import type { Request } from 'express';
import { AuthService } from '../../src/modules/auth/auth.service';
import type { AppConfigService } from '../../src/config/config.module';
import type { PrismaService } from '../../src/database/prisma.service';
import type { RedisService } from '../../src/redis/redis.service';
import type { FieldCryptoService } from '../../src/security/field-crypto.service';
import type { OtpProvider } from '../../src/modules/auth/providers/otp-provider.interface';
import type { JwtService } from '@nestjs/jwt';

const baseConfig = {
  value: {
    otpMode: 'mock',
    otpMockCode: '123456',
    otpCodeTtlSeconds: 300,
    otpMaxRequestsPerHour: 5,
    otpMaxFailedAttempts: 5,
    otpLockMinutes: 15,
    consentPolicyVersion: 'privacy-2026-11-v1',
    jwtAccessSecret: 'access-secret-for-unit-test-at-least-32-bytes',
    jwtRefreshSecret: 'refresh-secret-for-unit-test-at-least-32-bytes',
    jwtAccessTtlSeconds: 900,
    jwtRefreshTtlSeconds: 2592000,
    emailMode: 'mock',
    emailLoginMaxFailedAttempts: 5,
    emailLoginLockMinutes: 15,
    emailVerificationTtlSeconds: 86400,
    passwordResetTtlSeconds: 3600,
  },
} as AppConfigService;

function createRedisMock() {
  let attempts = 0;
  let locked = false;
  const client = {
    exists: jest.fn().mockImplementation(async () => locked ? 1 : 0),
    incr: jest.fn().mockImplementation(async () => ++attempts),
    eval: jest.fn().mockImplementation(async (
      _script: string,
      _keyCount: number,
      _attemptsKey: string,
      _lockKey: string,
      lockSeconds: string,
      maxAttempts: string,
    ) => {
      if (locked) return [0, Number(lockSeconds)];
      attempts += 1;
      if (attempts >= Number(maxAttempts)) {
        locked = true;
        attempts = 0;
        return [-1, Number(lockSeconds)];
      }
      return [attempts, Number(maxAttempts) - attempts];
    }),
    expire: jest.fn().mockResolvedValue(1),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    ttl: jest.fn().mockResolvedValue(900),
  };
  return { client } as unknown as RedisService & { client: typeof client };
}

function request(): Request {
  return {
    headers: { 'user-agent': 'unit-test' },
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as Request;
}

const deviceId = '018bcfe5-6800-7abc-8def-0123456789ab';
const email = 'persona@example.com';

describe('AuthService — seguridad de correo y contraseña', () => {
  it('registra cuentas sin activarlas ni emitir sesión antes de verificar el correo', async () => {
    const now = new Date();
    const tx = {
      user: {
        create: jest.fn().mockResolvedValue({ id: 'user-1', displayName: 'Persona' }),
      },
      consentLog: { create: jest.fn().mockResolvedValue({}) },
      authEmailToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    } as unknown as PrismaService;
    const crypto = {
      blindIndex: jest.fn().mockResolvedValue({ digest: Buffer.alloc(32, 1), keyVersion: 'test-hmac' }),
      encrypt: jest.fn().mockResolvedValue({
        ciphertext: Buffer.from('cipher'),
        nonce: Buffer.alloc(12),
        tag: Buffer.alloc(16),
        encryptedDek: Buffer.from('dek'),
        keyVersion: 'test-key',
      }),
    } as unknown as FieldCryptoService;
    const service = new AuthService(
      prisma, createRedisMock(), {} as JwtService, baseConfig, crypto, {} as OtpProvider,
    );

    const result = await service.registerEmail({
      email,
      password: 'UnaClaveSeguraDeDoce',
      display_name: 'Persona',
      device_id: deviceId,
      platform: 'android',
      app_version: '0.1.2',
      consent: { accepted: true, policy_version: 'privacy-2026-11-v1' },
    }, request());

    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'pending_verification',
        emailVerifiedAt: null,
        passwordHash: expect.any(String),
      }),
    }));
    expect(tx.authEmailToken.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ purpose: 'email_verification', tokenHash: expect.any(Buffer) }),
    }));
    expect(result).toMatchObject({ verification_required: true, email });
    expect(result).toHaveProperty('debug_link', expect.stringContaining('#/verificar-correo?token='));
    expect(result).not.toHaveProperty('tokens');
    expect(now.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('exige el consentimiento vigente en loginEmail cuando aún no está registrado', async () => {
    const salt = '00112233445566778899aabbccddeeff';
    const passwordHash = scryptSync('ClaveAnterior123', salt, 64).toString('hex');
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          passwordHash: salt + ':' + passwordHash,
          status: 'active',
          emailVerifiedAt: new Date(),
          role: 'user',
          displayName: 'Persona',
          createdAt: new Date(),
        }),
      },
      consentLog: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const crypto = {
      blindIndex: jest.fn().mockResolvedValue({ digest: Buffer.alloc(32, 1), keyVersion: 'test-hmac' }),
    } as unknown as FieldCryptoService;
    const redis = createRedisMock();
    const service = new AuthService(
      prisma, redis, {} as JwtService, baseConfig, crypto, {} as OtpProvider,
    );

    await expect(service.loginEmail({
      email, password: 'ClaveAnterior123', device_id: deviceId, platform: 'android',
    }, request())).rejects.toBeInstanceOf(ForbiddenException);
    expect(redis.client.del).toHaveBeenCalledWith(
      expect.stringContaining('auth:email:login:attempts:v1:'),
      expect.stringContaining('auth:email:login:lock:v1:'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('bloquea el inicio de sesión por correo al alcanzar el máximo de intentos', async () => {
    const redis = createRedisMock();
    const crypto = {
      blindIndex: jest.fn().mockResolvedValue({ digest: Buffer.alloc(32, 2), keyVersion: 'test-hmac' }),
    } as unknown as FieldCryptoService;
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const config = {
      value: { ...baseConfig.value, emailLoginMaxFailedAttempts: 2 },
    } as AppConfigService;
    const service = new AuthService(prisma, redis, {} as JwtService, config, crypto, {} as OtpProvider);
    const dto = { email, password: 'wrong-password', device_id: deviceId, platform: 'android' as const };

    await expect(service.loginEmail(dto, request())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.loginEmail(dto, request())).rejects.toBeInstanceOf(TooManyRequestsException);
    expect(redis.client.eval).toHaveBeenCalledTimes(2);
    expect(redis.client.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('SET', KEYS[2]"),
      2,
      expect.stringContaining('auth:email:login:attempts:v1:'),
      expect.stringContaining('auth:email:login:lock:v1:'),
      '900',
      '2',
    );
  });
});
