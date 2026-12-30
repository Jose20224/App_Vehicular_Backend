import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { TooManyRequestsException } from '../../common/exceptions/too-many-requests.exception';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { Prisma } from '../../generated/prisma/client';
import { AppConfigService } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { prismaBytes } from '../../database/prisma-bytes';
import { RedisService } from '../../redis/redis.service';
import { FieldCryptoService } from '../../security/field-crypto.service';
import { generateUuidV7 } from '../../common/uuid-v7';
import { OTP_PROVIDER, type OtpProvider } from './providers/otp-provider.interface';
import { Inject } from '@nestjs/common';
import type { Request } from 'express';
import type { VerifyOtpDto } from './dto/verify-otp.dto';
import type { RequestOtpDto } from './dto/request-otp.dto';
import type { RefreshTokenDto } from './dto/refresh-token.dto';
import type {
  ChangeEmailPasswordDto,
  EmailActionTokenDto,
  EmailAddressDto,
  LoginEmailDto,
  PasswordResetConfirmDto,
  RegisterEmailDto,
} from './dto/email-login.dto';

const OTP_REQUEST_COUNTER_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return current
`;

const EMAIL_LOGIN_FAILURE_SCRIPT = `
local lockTtl = redis.call('TTL', KEYS[2])
if lockTtl >= 0 or redis.call('EXISTS', KEYS[2]) == 1 then
  return {0, math.max(lockTtl, 1)}
end

local attempts = redis.call('INCR', KEYS[1])
if attempts == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end

if attempts >= tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[1])
  redis.call('DEL', KEYS[1])
  return {-1, tonumber(ARGV[1])}
end

return {attempts, math.max(tonumber(ARGV[2]) - attempts, 0)}
`;

interface OtpMetadata {
  channel: 'sms' | 'whatsapp';
  requested_at: string;
}

interface RefreshPayload {
  sub: string;
  token_use: 'refresh';
  family_id: string;
  device_id: string;
  exp?: number;
}

interface LockedRefreshToken {
  id: string;
  user_id: string;
  family_id: string;
  device_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_id: string | null;
}

interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_expires_in: number;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly issuer = 'vehicular-api';
  private readonly audience = 'vehicular-mobile';

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly crypto: FieldCryptoService,
    @Inject(OTP_PROVIDER) private readonly otpProvider: OtpProvider,
  ) {}

  async requestOtp(dto: RequestOtpDto): Promise<Record<string, unknown>> {
    const phone = dto.phone.trim();
    // La huella HMAC evita que un volcado de Redis permita enumerar números +505.
    const phoneKey = (await this.crypto.blindIndex(phone, 'auth.otp.rate_limit')).digest.toString('hex');
    const lockKey = `auth:otp:lock:v1:${phoneKey}`;
    const requestKey = `auth:otp:requests:v1:${phoneKey}`;

    if (await this.redis.client.exists(lockKey)) throw this.otpLocked();

    const requests = Number(await this.redis.client.eval(
      OTP_REQUEST_COUNTER_SCRIPT,
      1,
      requestKey,
      '3600',
    ));
    if (requests > this.config.value.otpMaxRequestsPerHour) {
      const retryAfter = Math.max(await this.redis.client.ttl(requestKey), 1);
      throw new TooManyRequestsException({
        code: 'OTP_REQUEST_LIMIT_EXCEEDED',
        message: 'Alcanzaste el límite de solicitudes de códigos para este número. Inténtalo más tarde.',
        details: { retry_after_seconds: retryAfter },
      });
    }

    try {
      await this.otpProvider.request(phone, dto.channel);
      const metadata: OtpMetadata = { channel: dto.channel, requested_at: new Date().toISOString() };
      await this.redis.client.set(
        `auth:otp:challenge:v1:${phoneKey}`,
        JSON.stringify(metadata),
        'EX',
        this.config.value.otpCodeTtlSeconds,
      );
      // Los reenvíos no reinician el contador: evita obtener 5 intentos nuevos
      // cada vez que se solicita otro código. La ventana se mantiene por una hora.
      await this.redis.client.set(
        `auth:otp:attempts:v1:${phoneKey}`,
        '0',
        'EX',
        3600,
        'NX',
      );
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'OTP_REQUEST_UNAVAILABLE',
        message: 'No fue posible iniciar la verificación. Inténtalo nuevamente.',
        details: {},
      });
    }

    return {
      message: `Si el número puede recibir mensajes, se enviará un código por ${dto.channel}.`,
      channel: dto.channel,
      expires_in_seconds: this.config.value.otpCodeTtlSeconds,
      ...(this.config.value.otpMode === 'mock'
        ? { debug_code: this.config.value.otpMockCode }
        : {}),
    };
  }

  async verifyOtp(dto: VerifyOtpDto, request: Request): Promise<Record<string, unknown>> {
    const phone = dto.phone.trim();
    // La misma huella pseudónima se usa en lock/challenge/attempts; el teléfono
    // permanece fuera de las claves Redis incluso en los entornos compartidos.
    const phoneKey = (await this.crypto.blindIndex(phone, 'auth.otp.rate_limit')).digest.toString('hex');
    const lockKey = `auth:otp:lock:v1:${phoneKey}`;
    const challengeKey = `auth:otp:challenge:v1:${phoneKey}`;
    const attemptsKey = `auth:otp:attempts:v1:${phoneKey}`;

    if (await this.redis.client.exists(lockKey)) throw this.otpLocked();
    const rawMetadata = await this.redis.client.get(challengeKey);
    if (!rawMetadata) throw new UnauthorizedException({
      code: 'OTP_EXPIRED',
      message: 'El código venció o no existe una solicitud activa. Solicita uno nuevo.',
      details: {},
    });
    const metadata = JSON.parse(rawMetadata) as OtpMetadata;
    const requestedAt = new Date(metadata.requested_at).getTime();
    if (!Number.isFinite(requestedAt) || Date.now() - requestedAt > this.config.value.otpCodeTtlSeconds * 1000) {
      await this.clearOtpChallengeKey(phoneKey);
      throw new UnauthorizedException({
        code: 'OTP_EXPIRED',
        message: 'El código venció. Solicita uno nuevo.',
        details: {},
      });
    }

    const phoneIndex = await this.crypto.blindIndex(phone, 'users.phone');
    const existing = await this.prisma.user.findFirst({
      where: { phoneHmac: prismaBytes(phoneIndex.digest), deletedAt: null },
      select: { id: true, status: true },
    });
    const currentConsent = existing
      ? await this.prisma.consentLog.findFirst({
          where: {
            userId: existing.id,
            consentType: 'privacy_policy',
            policyVersion: this.config.value.consentPolicyVersion,
            accepted: true,
          },
          select: { id: true },
        })
      : null;
    if ((!existing || !currentConsent) && (
      !dto.consent?.accepted || dto.consent.policy_version !== this.config.value.consentPolicyVersion
    )) {
      throw new ForbiddenException({
        code: dto.consent?.policy_version && dto.consent.policy_version !== this.config.value.consentPolicyVersion
          ? 'CONSENT_VERSION_MISMATCH'
          : 'CONSENT_REQUIRED',
        message: 'Debes aceptar la versión vigente de la política de privacidad antes de crear o activar la cuenta.',
        details: { required_policy_version: this.config.value.consentPolicyVersion },
      });
    }

    const approved = await this.otpProvider.verify(phone, dto.code);
    if (!approved) {
      const attempts = await this.redis.client.incr(attemptsKey);
      if (attempts === 1) await this.redis.client.expire(attemptsKey, this.config.value.otpCodeTtlSeconds);
      const remaining = Math.max(this.config.value.otpMaxFailedAttempts - attempts, 0);
      if (attempts >= this.config.value.otpMaxFailedAttempts) {
        await this.redis.client.set(lockKey, '1', 'EX', this.config.value.otpLockMinutes * 60);
        await this.clearOtpKeysBestEffort(phoneKey);
        throw this.otpLocked();
      }
      throw new UnauthorizedException({
        code: 'OTP_INVALID',
        message: 'El código ingresado no es correcto.',
        details: { attempts_remaining: remaining },
      });
    }

    const encryptedPhone = existing ? null : await this.crypto.encrypt(phone, 'users.phone');
    const shouldRecordConsent = !existing || !currentConsent;
    const now = new Date();
    const userAgent = shouldRecordConsent
      ? String(request.headers['user-agent'] ?? '').slice(0, 512) || null
      : null;
    const ipAddress = shouldRecordConsent
      ? (request.ip ?? request.socket.remoteAddress ?? null)?.slice(0, 64) ?? null
      : null;
    const encryptedIp = ipAddress ? await this.crypto.encrypt(ipAddress, 'consent_logs.ip_address') : null;
    const encryptedUserAgent = userAgent ? await this.crypto.encrypt(userAgent, 'consent_logs.user_agent') : null;

    const result = await this.prisma.$transaction(async (tx) => {
      let user = await tx.user.findFirst({ where: { phoneHmac: prismaBytes(phoneIndex.digest), deletedAt: null } });
      let isNewUser = false;
      if (!user) {
        if (!encryptedPhone) throw new Error('No se preparó el cifrado del teléfono.');
        try {
          user = await tx.user.create({
            data: {
              id: generateUuidV7(),
              phoneCiphertext: prismaBytes(encryptedPhone.ciphertext),
              phoneNonce: prismaBytes(encryptedPhone.nonce),
              phoneTag: prismaBytes(encryptedPhone.tag),
              phoneEncryptedDek: prismaBytes(encryptedPhone.encryptedDek),
              phoneKeyVersion: encryptedPhone.keyVersion,
              phoneHmac: prismaBytes(phoneIndex.digest),
              phoneHmacKeyVersion: phoneIndex.keyVersion,
              displayName: dto.display_name?.trim() || 'Usuario',
              role: 'user',
              status: 'active',
              phoneVerifiedAt: now,
              lastLoginAt: now,
            },
          });
          isNewUser = true;
        } catch (error) {
          if (this.isUniqueViolation(error)) throw new ConflictException({
            code: 'PHONE_ALREADY_REGISTERED',
            message: 'El número ya está asociado a una cuenta. Solicita un nuevo código e inténtalo otra vez.',
            details: {},
          });
          throw error;
        }
      } else {
        if (user.status === 'deletion_pending' || user.status === 'deleted') {
          throw new ConflictException({
            code: 'ACCOUNT_DELETION_PENDING',
            message: 'La cuenta está en proceso de eliminación y no puede iniciar sesión.',
            details: {},
          });
        }
        if (user.status === 'suspended') throw new ForbiddenException({
          code: 'ACCOUNT_SUSPENDED',
          message: 'La cuenta está suspendida. Contacta con soporte.',
          details: {},
        });
        user = await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now, phoneVerifiedAt: now, updatedAt: now } });
      }

      const existingDevice = await tx.syncDevice.findUnique({ where: { id: dto.device_id } });
      if (existingDevice && existingDevice.userId !== user.id) {
        throw new ConflictException({
          code: 'DEVICE_ID_IN_USE',
          message: 'El identificador del dispositivo ya pertenece a otra cuenta.',
          details: {},
        });
      }
      if (existingDevice) {
        await tx.syncDevice.update({
          where: { id: dto.device_id },
          data: {
            platform: dto.platform,
            deviceLabel: dto.device_label,
            clientVersion: dto.app_version,
            lastSeenAt: now,
            revokedAt: null,
            deletedAt: null,
            updatedAt: now,
          },
        });
      } else {
        await tx.syncDevice.create({
          data: {
            id: dto.device_id,
            userId: user.id,
            platform: dto.platform,
            deviceLabel: dto.device_label,
            clientVersion: dto.app_version,
            lastSeenAt: now,
          },
        });
      }

      if (!currentConsent || isNewUser) {
        await tx.consentLog.create({
          data: {
            id: generateUuidV7(),
            userId: user.id,
            consentType: 'privacy_policy',
            policyVersion: this.config.value.consentPolicyVersion,
            accepted: true,
            // El servidor no afirma conocer el instante del consentimiento en el dispositivo.
            // receivedAt registra el momento confiable de recepción.
            clientCapturedAt: null,
            receivedAt: now,
            source: 'mobile',
            appVersion: dto.app_version,
            ipCiphertext: encryptedIp ? prismaBytes(encryptedIp.ciphertext) : undefined,
            ipNonce: encryptedIp ? prismaBytes(encryptedIp.nonce) : undefined,
            ipTag: encryptedIp ? prismaBytes(encryptedIp.tag) : undefined,
            ipEncryptedDek: encryptedIp ? prismaBytes(encryptedIp.encryptedDek) : undefined,
            ipKeyVersion: encryptedIp?.keyVersion,
            userAgentCiphertext: encryptedUserAgent ? prismaBytes(encryptedUserAgent.ciphertext) : undefined,
            userAgentNonce: encryptedUserAgent ? prismaBytes(encryptedUserAgent.nonce) : undefined,
            userAgentTag: encryptedUserAgent ? prismaBytes(encryptedUserAgent.tag) : undefined,
            userAgentEncryptedDek: encryptedUserAgent ? prismaBytes(encryptedUserAgent.encryptedDek) : undefined,
            userAgentKeyVersion: encryptedUserAgent?.keyVersion,
          },
        });
      }

      const tokens = await this.createTokenPair(tx, user.id, user.role, dto.device_id);
      return {
        tokens,
        is_new_user: isNewUser,
        user: {
          id: user.id,
          phone,
          display_name: user.displayName,
          role: user.role,
          created_at: user.createdAt,
        },
      };
    });

    // La sesión ya quedó confirmada en PostgreSQL. Un fallo transitorio al
    // limpiar Redis no debe convertir un alta exitosa en una respuesta fallida.
    await this.clearOtpKeysBestEffort(phoneKey);
    return result;
  }

  async refresh(dto: RefreshTokenDto): Promise<TokenPair> {
    let payload: RefreshPayload;
    try {
      // Verifica la firma aunque el JWT haya expirado, para poder reconocer una
      // cuenta/dispositivo revocado y emitir LOCAL_DATA_PURGE_REQUIRED cuando
      // el cliente vuelva a conectarse después de una eliminación remota.
      payload = await this.jwt.verifyAsync<RefreshPayload>(dto.refresh_token, {
        secret: this.config.value.jwtRefreshSecret,
        algorithms: ['HS256'],
        issuer: this.issuer,
        audience: this.audience,
        ignoreExpiration: true,
      });
    } catch {
      throw this.authRequired();
    }
    if (payload.token_use !== 'refresh' || !payload.sub || !payload.family_id || !payload.device_id || !Number.isFinite(payload.exp)) {
      throw this.authRequired();
    }
    const jwtExpired = (payload.exp as number) <= Math.floor(Date.now() / 1000);

    const hash = createHash('sha256').update(dto.refresh_token).digest();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedRefreshToken[]>(Prisma.sql`
        SELECT id, user_id, family_id, device_id, expires_at, revoked_at, replaced_by_id
        FROM public.refresh_tokens
        WHERE token_hash = ${hash}
        FOR UPDATE
      `);
      const stored = rows[0];
      if (!stored) {
        const user = await tx.user.findUnique({ where: { id: payload.sub }, select: { status: true } });
        return user?.status === 'deleted' || user?.status === 'deletion_pending'
          ? { kind: 'purge' as const }
          : { kind: 'invalid' as const };
      }

      if (stored.revoked_at || stored.replaced_by_id) {
        const now = new Date();
        await tx.refreshToken.updateMany({ where: { familyId: stored.family_id }, data: { revokedAt: now } });
        await tx.deviceToken.updateMany({
          where: { syncDeviceId: stored.device_id, userId: stored.user_id, status: 'active' },
          data: {
            status: 'revoked', tokenCiphertext: null, tokenNonce: null, tokenTag: null,
            tokenEncryptedDek: null, tokenKeyVersion: null, tokenHash: null,
            tokenHmacKeyVersion: null, revokedAt: now, updatedAt: now,
          },
        });
        await tx.syncDevice.updateMany({
          where: { id: stored.device_id, userId: stored.user_id, revokedAt: null },
          data: { revokedAt: now, updatedAt: now },
        });
        return { kind: 'reuse' as const };
      }
      if (stored.user_id !== payload.sub || stored.family_id !== payload.family_id || stored.device_id !== payload.device_id) {
        return { kind: 'invalid' as const };
      }

      const user = await tx.user.findUnique({ where: { id: stored.user_id } });
      if (!user || user.status === 'deleted' || user.status === 'deletion_pending') return { kind: 'purge' as const };
      const device = await tx.syncDevice.findFirst({
        where: { id: stored.device_id, userId: user.id },
        select: { id: true, revokedAt: true, deletedAt: true },
      });
      if (!device || device.revokedAt || device.deletedAt) return { kind: 'purge' as const };
      if (new Date(stored.expires_at).getTime() <= Date.now() || jwtExpired) return { kind: 'invalid' as const };
      if (user.status !== 'active') return { kind: 'suspended' as const };

      const tokens = await this.createTokenPair(tx, user.id, user.role, device.id, stored.family_id);
      const replacement = await tx.refreshToken.findFirst({
        where: { tokenHash: createHash('sha256').update(tokens.refresh_token).digest() },
        select: { id: true },
      });
      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date(), replacedById: replacement?.id, lastUsedAt: new Date() },
      });
      return { kind: 'rotated' as const, tokens };
    });

    if (outcome.kind === 'purge' || outcome.kind === 'reuse') throw this.localPurgeRequired();
    if (outcome.kind === 'suspended') throw new ForbiddenException({
      code: 'ACCOUNT_SUSPENDED',
      message: 'La cuenta está suspendida. Contacta con soporte.',
      details: {},
    });
    if (outcome.kind !== 'rotated') throw this.authRequired();
    return outcome.tokens;
  }

  async logout(dto: RefreshTokenDto): Promise<void> {
    const hash = createHash('sha256').update(dto.refresh_token).digest();
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedRefreshToken[]>(Prisma.sql`
        SELECT id, user_id, family_id, device_id, expires_at, revoked_at, replaced_by_id
        FROM public.refresh_tokens WHERE token_hash = ${hash} FOR UPDATE
      `);
      const stored = rows[0];
      if (!stored) return;
      const now = new Date();
      await tx.refreshToken.updateMany({ where: { familyId: stored.family_id }, data: { revokedAt: now } });
      await tx.deviceToken.updateMany({
        where: { syncDeviceId: stored.device_id, userId: stored.user_id, status: 'active' },
        data: {
          status: 'revoked', tokenCiphertext: null, tokenNonce: null, tokenTag: null,
          tokenEncryptedDek: null, tokenKeyVersion: null, tokenHash: null,
          tokenHmacKeyVersion: null, revokedAt: now, updatedAt: now,
        },
      });
      await tx.syncDevice.updateMany({
        where: { id: stored.device_id, userId: stored.user_id, revokedAt: null },
        data: { revokedAt: now, updatedAt: now },
      });
    });
  }

  private async createTokenPair(
    tx: Prisma.TransactionClient,
    userId: string,
    role: string,
    deviceId: string,
    existingFamilyId?: string,
  ): Promise<TokenPair> {
    const now = new Date();
    const familyId = existingFamilyId ?? generateUuidV7();
    const refreshToken = await this.jwt.signAsync({
      sub: userId,
      token_use: 'refresh',
      family_id: familyId,
      device_id: deviceId,
    }, {
      secret: this.config.value.jwtRefreshSecret,
      algorithm: 'HS256',
      expiresIn: this.config.value.jwtRefreshTtlSeconds,
      issuer: this.issuer,
      audience: this.audience,
      jwtid: generateUuidV7(),
    });
    const accessToken = await this.jwt.signAsync({
      sub: userId,
      role,
      token_use: 'access',
      device_id: deviceId,
    }, {
      secret: this.config.value.jwtAccessSecret,
      algorithm: 'HS256',
      expiresIn: this.config.value.jwtAccessTtlSeconds,
      issuer: this.issuer,
      audience: this.audience,
      jwtid: generateUuidV7(),
    });

    await tx.refreshToken.create({
      data: {
        userId,
        tokenHash: createHash('sha256').update(refreshToken).digest(),
        familyId,
        deviceId,
        expiresAt: new Date(now.getTime() + this.config.value.jwtRefreshTtlSeconds * 1000),
      },
    });
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: this.config.value.jwtAccessTtlSeconds,
      refresh_expires_in: this.config.value.jwtRefreshTtlSeconds,
    };
  }

  private hashPassword(password: string): string {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
  }

  private verifyPassword(password: string, stored: string): boolean {
    const [salt, storedHash] = stored.split(':');
    if (!salt || !/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(storedHash ?? '')) {
      return false;
    }
    const hash = scryptSync(password, salt, 64).toString('hex');
    return timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(hash, 'hex'));
  }


  private async createEmailActionToken(
    tx: Prisma.TransactionClient,
    userId: string,
    purpose: 'email_verification' | 'password_reset',
    now: Date,
  ): Promise<string> {
    const rawToken = randomBytes(32).toString('base64url');
    const ttl = purpose === 'email_verification'
      ? (this.config.value.emailVerificationTtlSeconds ?? 86400)
      : (this.config.value.passwordResetTtlSeconds ?? 3600);
    await tx.authEmailToken.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: now },
    });
    await tx.authEmailToken.create({
      data: {
        id: generateUuidV7(),
        userId,
        purpose,
        tokenHash: createHash('sha256').update(rawToken).digest(),
        expiresAt: new Date(now.getTime() + ttl * 1000),
      },
    });
    return rawToken;
  }

  private emailActionLink(path: string, token: string): string {
    const url = new URL(this.config.value.publicAppUrl ?? 'http://localhost:5173');
    const route = path.startsWith('/') ? path : `/${path}`;
    // La app web usa HashRouter; el destino debe vivir dentro del fragmento
    // para que el hosting estático no intente resolver una ruta del servidor.
    url.hash = `#${route}?token=${encodeURIComponent(token)}`;
    return url.toString();
  }

  private escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  private async sendAuthEmail(
    to: string,
    subject: string,
    title: string,
    description: string,
    buttonLabel: string,
    link: string,
  ): Promise<string | undefined> {
    if ((this.config.value.emailMode ?? 'mock') === 'mock') {
      return this.config.value.nodeEnv === 'production' ? undefined : link;
    }

    const { smtpHost, smtpPort, smtpSecure, smtpUser, smtpAppPassword } = this.config.value;
    if (!smtpUser || !smtpAppPassword) throw new ServiceUnavailableException({
      code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
      message: 'El servicio de correo no está configurado. Inténtalo nuevamente más tarde.',
      details: {},
    });

    const safeTitle = this.escapeHtml(title);
    const safeDescription = this.escapeHtml(description);
    const safeLabel = this.escapeHtml(buttonLabel);
    const safeLink = this.escapeHtml(link);
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      // En el puerto 587 exige STARTTLS antes de autenticar.
      requireTLS: !smtpSecure,
      auth: { user: smtpUser, pass: smtpAppPassword },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      logger: false,
      debug: false,
    });

    try {
      await transporter.sendMail({
        from: { name: 'Registro Vehicular', address: smtpUser },
        to,
        subject,
        text: `${title}\\n\\n${description}\\n\\n${buttonLabel}: ${link}\\n\\nSi no solicitaste esta operación, ignora este mensaje.`,
        html: `<!doctype html><html lang="es"><body style="font-family:Arial,sans-serif;color:#182230;line-height:1.5"><h1>${safeTitle}</h1><p>${safeDescription}</p><p><a href="${safeLink}" style="display:inline-block;padding:12px 18px;background:#e87524;color:#fff;text-decoration:none;border-radius:8px">${safeLabel}</a></p><p>Si no solicitaste esta operación, puedes ignorar este mensaje.</p></body></html>`,
      });
      return undefined;
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code ?? 'SMTP_ERROR')
        : 'SMTP_ERROR';
      this.logger.error(`No fue posible enviar el correo por SMTP (código ${code}).`);
      throw new ServiceUnavailableException({
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
        message: 'No fue posible enviar el correo. Verifica la configuración o inténtalo nuevamente más tarde.',
        details: {},
      });
    } finally {
      transporter.close();
    }
  }

  private invalidEmailActionToken(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'EMAIL_ACTION_TOKEN_INVALID',
      message: 'El enlace no es válido, ya fue utilizado o venció. Solicita uno nuevo.',
      details: {},
    });
  }

  private async invalidateRefreshSessions(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<void> {
    // Expirar es preferible a marcar revoked: la app recibe AUTH_REQUIRED y no
    // confunde un cambio de contraseña legítimo con reutilización y purga local.
    await tx.refreshToken.updateMany({
      where: { userId, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
  }

  async registerEmail(dto: RegisterEmailDto, request: Request): Promise<Record<string, unknown>> {
    if (!dto.consent?.accepted) throw new ForbiddenException({
      code: 'CONSENT_REQUIRED',
      message: 'Debes aceptar la política de privacidad antes de crear la cuenta.',
      details: { required_policy_version: this.config.value.consentPolicyVersion },
    });
    if (dto.consent.policy_version !== this.config.value.consentPolicyVersion) throw new ForbiddenException({
      code: 'CONSENT_VERSION_MISMATCH',
      message: 'La política de privacidad cambió. Actualiza la aplicación y revisa la versión vigente antes de continuar.',
      details: { required_policy_version: this.config.value.consentPolicyVersion },
    });

    const email = dto.email.trim().toLowerCase();
    const emailIndex = await this.crypto.blindIndex(email, 'users.email');
    const existing = await this.prisma.user.findFirst({
      where: { emailHmac: prismaBytes(emailIndex.digest), deletedAt: null },
      select: { id: true },
    });
    if (existing) throw new ConflictException({
      code: 'EMAIL_ALREADY_REGISTERED',
      message: 'Este correo ya está asociado a una cuenta. Inicia sesión o solicita un nuevo enlace de verificación.',
      details: {},
    });

    const encryptedEmail = await this.crypto.encrypt(email, 'users.email');
    const passwordHash = this.hashPassword(dto.password);
    const now = new Date();
    const userAgent = String(request.headers['user-agent'] ?? '').slice(0, 512) || null;
    const ipAddress = (request.ip ?? request.socket.remoteAddress ?? null)?.slice(0, 64) ?? null;
    const encryptedIp = ipAddress ? await this.crypto.encrypt(ipAddress, 'consent_logs.ip_address') : null;
    const encryptedUserAgent = userAgent ? await this.crypto.encrypt(userAgent, 'consent_logs.user_agent') : null;

    let created: { email: string; displayName: string; verificationToken: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            id: generateUuidV7(),
            emailCiphertext: prismaBytes(encryptedEmail.ciphertext),
            emailNonce: prismaBytes(encryptedEmail.nonce),
            emailTag: prismaBytes(encryptedEmail.tag),
            emailEncryptedDek: prismaBytes(encryptedEmail.encryptedDek),
            emailKeyVersion: encryptedEmail.keyVersion,
            emailHmac: prismaBytes(emailIndex.digest),
            emailHmacKeyVersion: emailIndex.keyVersion,
            passwordHash,
            displayName: dto.display_name.trim(),
            role: 'user',
            status: 'pending_verification',
            emailVerifiedAt: null,
            lastLoginAt: null,
          },
          select: { id: true, displayName: true },
        });
        await tx.consentLog.create({
          data: {
            id: generateUuidV7(),
            userId: user.id,
            consentType: 'privacy_policy',
            policyVersion: dto.consent.policy_version,
            accepted: true,
            clientCapturedAt: null,
            receivedAt: now,
            source: 'mobile',
            appVersion: dto.app_version,
            ipCiphertext: encryptedIp ? prismaBytes(encryptedIp.ciphertext) : undefined,
            ipNonce: encryptedIp ? prismaBytes(encryptedIp.nonce) : undefined,
            ipTag: encryptedIp ? prismaBytes(encryptedIp.tag) : undefined,
            ipEncryptedDek: encryptedIp ? prismaBytes(encryptedIp.encryptedDek) : undefined,
            ipKeyVersion: encryptedIp?.keyVersion,
            userAgentCiphertext: encryptedUserAgent ? prismaBytes(encryptedUserAgent.ciphertext) : undefined,
            userAgentNonce: encryptedUserAgent ? prismaBytes(encryptedUserAgent.nonce) : undefined,
            userAgentTag: encryptedUserAgent ? prismaBytes(encryptedUserAgent.tag) : undefined,
            userAgentEncryptedDek: encryptedUserAgent ? prismaBytes(encryptedUserAgent.encryptedDek) : undefined,
            userAgentKeyVersion: encryptedUserAgent?.keyVersion,
          },
        });
        const verificationToken = await this.createEmailActionToken(tx, user.id, 'email_verification', now);
        return { email, displayName: user.displayName, verificationToken };
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'Este correo ya está asociado a una cuenta. Inicia sesión o solicita un nuevo enlace de verificación.',
        details: {},
      });
      throw error;
    }

    const link = this.emailActionLink('/verificar-correo', created.verificationToken);
    const debugLink = await this.sendAuthEmail(
      created.email,
      'Verifica tu correo electrónico',
      `Hola, ${created.displayName}`,
      'Confirma que esta dirección de correo te pertenece para activar tu cuenta.',
      'Verificar correo',
      link,
    );
    return {
      verification_required: true,
      email: created.email,
      message: 'Tu cuenta fue creada. Revisa tu correo y confirma la dirección antes de iniciar sesión.',
      ...(debugLink ? { debug_link: debugLink } : {}),
    };
  }

  async requestEmailVerification(dto: EmailAddressDto): Promise<Record<string, unknown>> {
    const email = dto.email.trim().toLowerCase();
    const emailIndex = await this.crypto.blindIndex(email, 'users.email');
    const user = await this.prisma.user.findFirst({
      where: { emailHmac: prismaBytes(emailIndex.digest), deletedAt: null },
      select: { id: true, emailVerifiedAt: true, status: true, displayName: true },
    });
    let debugLink: string | undefined;
    if (user && !user.emailVerifiedAt && !['deletion_pending', 'deleted'].includes(user.status)) {
      const now = new Date();
      const token = await this.prisma.$transaction(tx =>
        this.createEmailActionToken(tx, user.id, 'email_verification', now),
      );
      debugLink = await this.sendAuthEmail(
        email,
        'Verifica tu correo electrónico',
        `Hola, ${user.displayName}`,
        'Confirma que esta dirección de correo te pertenece para activar o vincular el acceso por correo.',
        'Verificar correo',
        this.emailActionLink('/verificar-correo', token),
      );
    }
    return {
      message: 'Si existe una cuenta pendiente de verificación para esa dirección, enviaremos un nuevo enlace.',
      ...(debugLink ? { debug_link: debugLink } : {}),
    };
  }

  async verifyEmail(dto: EmailActionTokenDto): Promise<Record<string, unknown>> {
    const now = new Date();
    const tokenHash = createHash('sha256').update(dto.token).digest();
    const user = await this.prisma.$transaction(async tx => {
      const token = await tx.authEmailToken.findFirst({
        where: { tokenHash, purpose: 'email_verification', consumedAt: null, expiresAt: { gt: now } },
        include: { user: true },
      });
      if (!token || !token.user || ['deleted', 'deletion_pending'].includes(token.user.status)) {
        throw this.invalidEmailActionToken();
      }
      const consumed = await tx.authEmailToken.updateMany({
        where: { id: token.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw this.invalidEmailActionToken();
      await tx.authEmailToken.updateMany({
        where: { userId: token.userId, purpose: 'email_verification', consumedAt: null },
        data: { consumedAt: now },
      });
      const restoredStatus = token.user.emailVerificationPreviousStatus ?? 'active';
      const status = token.user.status === 'pending_verification' ? restoredStatus : token.user.status;
      return tx.user.update({
        where: { id: token.userId },
        data: {
          emailVerifiedAt: now,
          status,
          emailVerificationPreviousStatus: null,
          updatedAt: now,
        },
        select: { status: true },
      });
    });
    return {
      verified: true,
      status: user.status,
      message: user.status === 'suspended'
        ? 'El correo fue verificado, pero la cuenta continúa suspendida.'
        : 'Tu correo fue verificado. Ya puedes iniciar sesión.',
    };
  }

  async requestPasswordReset(dto: EmailAddressDto): Promise<Record<string, unknown>> {
    const email = dto.email.trim().toLowerCase();
    const emailIndex = await this.crypto.blindIndex(email, 'users.email');
    const user = await this.prisma.user.findFirst({
      where: {
        emailHmac: prismaBytes(emailIndex.digest),
        emailVerifiedAt: { not: null },
        status: 'active',
        deletedAt: null,
      },
      select: { id: true, displayName: true },
    });
    let debugLink: string | undefined;
    if (user) {
      const now = new Date();
      const token = await this.prisma.$transaction(tx =>
        this.createEmailActionToken(tx, user.id, 'password_reset', now),
      );
      debugLink = await this.sendAuthEmail(
        email,
        'Restablece tu contraseña',
        `Hola, ${user.displayName}`,
        'Recibimos una solicitud para restablecer la contraseña de tu cuenta. El enlace es de un solo uso y vence automáticamente.',
        'Restablecer contraseña',
        this.emailActionLink('/restablecer-contrasena', token),
      );
    }
    return {
      message: 'Si existe una cuenta activa y verificada con esa dirección, recibirás instrucciones para restablecer la contraseña.',
      ...(debugLink ? { debug_link: debugLink } : {}),
    };
  }

  async confirmPasswordReset(dto: PasswordResetConfirmDto): Promise<Record<string, unknown>> {
    const now = new Date();
    const tokenHash = createHash('sha256').update(dto.token).digest();
    const passwordHash = this.hashPassword(dto.new_password);
    await this.prisma.$transaction(async tx => {
      const token = await tx.authEmailToken.findFirst({
        where: { tokenHash, purpose: 'password_reset', consumedAt: null, expiresAt: { gt: now } },
        select: { id: true, userId: true },
      });
      if (!token) throw this.invalidEmailActionToken();
      const consumed = await tx.authEmailToken.updateMany({
        where: { id: token.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw this.invalidEmailActionToken();
      const user = await tx.user.findUnique({
        where: { id: token.userId },
        select: { id: true, status: true, emailVerifiedAt: true },
      });
      if (!user || user.status !== 'active' || !user.emailVerifiedAt) throw this.invalidEmailActionToken();
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, updatedAt: now },
      });
      await this.invalidateRefreshSessions(tx, user.id, now);
      await tx.authEmailToken.updateMany({
        where: { userId: user.id, purpose: 'password_reset', consumedAt: null },
        data: { consumedAt: now },
      });
    });
    return {
      password_reset: true,
      sessions_invalidated: true,
      message: 'La contraseña fue restablecida. Inicia sesión nuevamente con tu nueva contraseña.',
    };
  }

  async changeEmailPassword(userId: string, dto: ChangeEmailPasswordDto): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, status: true },
    });
    if (!user || !user.passwordHash) throw new ConflictException({
      code: 'EMAIL_PASSWORD_NOT_CONFIGURED',
      message: 'Esta cuenta todavía no tiene una contraseña de correo configurada.',
      details: {},
    });
    if (user.status !== 'active') throw new ForbiddenException({
      code: 'ACCOUNT_NOT_ACTIVE',
      message: 'La cuenta no está habilitada para cambiar la contraseña.',
      details: {},
    });
    if (!this.verifyPassword(dto.current_password, user.passwordHash)) throw new UnauthorizedException({
      code: 'CURRENT_PASSWORD_INVALID',
      message: 'La contraseña actual no es correcta.',
      details: {},
    });
    const now = new Date();
    await this.prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: this.hashPassword(dto.new_password), updatedAt: now },
      });
      await this.invalidateRefreshSessions(tx, user.id, now);
    });
    return {
      password_changed: true,
      sessions_invalidated: true,
      message: 'La contraseña fue cambiada. Inicia sesión nuevamente para renovar tus sesiones.',
    };
  }

  private emailLoginLocked(retryAfterSeconds: number): TooManyRequestsException {
    return new TooManyRequestsException({
      code: 'EMAIL_LOGIN_TEMPORARILY_BLOCKED',
      message: 'Se bloquearon temporalmente los intentos de inicio de sesión para esta cuenta.',
      details: { retry_after_seconds: Math.max(retryAfterSeconds, 1) },
    });
  }

  private async rejectEmailLogin(emailKey: string): Promise<never> {
    const attemptsKey = `auth:email:login:attempts:v1:${emailKey}`;
    const lockKey = `auth:email:login:lock:v1:${emailKey}`;
    const maxAttempts = this.config.value.emailLoginMaxFailedAttempts ?? 5;
    const lockSeconds = (this.config.value.emailLoginLockMinutes ?? 15) * 60;

    try {
      // Incremento, expiración y activación del bloqueo ocurren en un solo
      // script Lua para que intentos simultáneos no superen el máximo.
      const result = await this.redis.client.eval(
        EMAIL_LOGIN_FAILURE_SCRIPT,
        2,
        attemptsKey,
        lockKey,
        String(lockSeconds),
        String(maxAttempts),
      ) as [number, number];
      const outcome = Number(result[0]);
      const remaining = Number(result[1]);
      if (outcome <= 0) throw this.emailLoginLocked(remaining);
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Correo electrónico o contraseña incorrectos.',
        details: { attempts_remaining: remaining },
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_STORE_UNAVAILABLE',
        message: 'No fue posible comprobar los intentos de acceso temporalmente. Inténtalo más tarde.',
        details: {},
      });
    }
  }

  private async checkEmailLoginLock(emailKey: string): Promise<void> {
    const lockKey = `auth:email:login:lock:v1:${emailKey}`;
    try {
      if (await this.redis.client.exists(lockKey)) {
        throw this.emailLoginLocked(await this.redis.client.ttl(lockKey));
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_STORE_UNAVAILABLE',
        message: 'No fue posible comprobar los intentos de acceso temporalmente. Inténtalo más tarde.',
        details: {},
      });
    }
  }

  private async clearEmailLoginFailures(emailKey: string): Promise<void> {
    try {
      await this.redis.client.del(
        `auth:email:login:attempts:v1:${emailKey}`,
        `auth:email:login:lock:v1:${emailKey}`,
      );
    } catch {
      this.logger.warn('No fue posible limpiar el contador de intentos de inicio de sesión por correo.');
    }
  }

  async loginEmail(dto: LoginEmailDto, request: Request): Promise<Record<string, unknown>> {
    const email = dto.email.trim().toLowerCase();
    const emailIndex = await this.crypto.blindIndex(email, 'users.email');
    const rateIndex = await this.crypto.blindIndex(email, 'auth.email.login.rate_limit');
    const emailKey = rateIndex.digest.toString('hex');
    await this.checkEmailLoginLock(emailKey);

    const user = await this.prisma.user.findFirst({
      where: { emailHmac: prismaBytes(emailIndex.digest), deletedAt: null },
    });
    if (!user || !user.passwordHash || !this.verifyPassword(dto.password, user.passwordHash)) {
      return this.rejectEmailLogin(emailKey);
    }
    await this.clearEmailLoginFailures(emailKey);

    if (user.status === 'deletion_pending' || user.status === 'deleted') throw new ConflictException({
      code: 'ACCOUNT_DELETION_PENDING',
      message: 'La cuenta está en proceso de eliminación.',
      details: {},
    });
    if (user.status === 'suspended') throw new ForbiddenException({
      code: 'ACCOUNT_SUSPENDED',
      message: 'La cuenta está suspendida. Contacta con soporte.',
      details: {},
    });
    if (user.status === 'pending_verification' || !user.emailVerifiedAt) throw new ForbiddenException({
      code: 'EMAIL_NOT_VERIFIED',
      message: 'Debes verificar tu correo electrónico antes de iniciar sesión. Solicita un nuevo enlace de verificación.',
      details: {},
    });

    const currentConsent = await this.prisma.consentLog.findFirst({
      where: {
        userId: user.id,
        consentType: 'privacy_policy',
        policyVersion: this.config.value.consentPolicyVersion,
        accepted: true,
      },
      select: { id: true },
    });
    if (!currentConsent) {
      if (dto.consent?.policy_version && dto.consent.policy_version !== this.config.value.consentPolicyVersion) {
        throw new ForbiddenException({
          code: 'CONSENT_VERSION_MISMATCH',
          message: 'La política de privacidad cambió. Revisa y acepta la versión vigente antes de continuar.',
          details: { required_policy_version: this.config.value.consentPolicyVersion },
        });
      }
      if (!dto.consent?.accepted) throw new ForbiddenException({
        code: 'CONSENT_REQUIRED',
        message: 'Debes aceptar la versión vigente de la política de privacidad antes de iniciar sesión.',
        details: { required_policy_version: this.config.value.consentPolicyVersion },
      });
      if (dto.consent.policy_version !== this.config.value.consentPolicyVersion) throw new ForbiddenException({
        code: 'CONSENT_VERSION_MISMATCH',
        message: 'La política de privacidad cambió. Revisa y acepta la versión vigente antes de continuar.',
        details: { required_policy_version: this.config.value.consentPolicyVersion },
      });
    }

    const now = new Date();
    const userAgent = !currentConsent ? String(request.headers['user-agent'] ?? '').slice(0, 512) || null : null;
    const ipAddress = !currentConsent ? (request.ip ?? request.socket.remoteAddress ?? null)?.slice(0, 64) ?? null : null;
    const encryptedIp = ipAddress ? await this.crypto.encrypt(ipAddress, 'consent_logs.ip_address') : null;
    const encryptedUserAgent = userAgent ? await this.crypto.encrypt(userAgent, 'consent_logs.user_agent') : null;
    const result = await this.prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: now, updatedAt: now },
      });
      const existingDevice = await tx.syncDevice.findUnique({ where: { id: dto.device_id } });
      if (existingDevice && existingDevice.userId !== user.id) throw new ConflictException({
        code: 'DEVICE_ID_IN_USE',
        message: 'El identificador del dispositivo ya pertenece a otra cuenta.',
        details: {},
      });
      if (existingDevice) {
        await tx.syncDevice.update({
          where: { id: dto.device_id },
          data: {
            platform: dto.platform, clientVersion: dto.app_version, lastSeenAt: now,
            revokedAt: null, deletedAt: null, updatedAt: now,
          },
        });
      } else {
        await tx.syncDevice.create({
          data: {
            id: dto.device_id, userId: user.id, platform: dto.platform,
            clientVersion: dto.app_version, lastSeenAt: now,
          },
        });
      }
      if (!currentConsent) {
        await tx.consentLog.create({
          data: {
            id: generateUuidV7(), userId: user.id, consentType: 'privacy_policy',
            policyVersion: this.config.value.consentPolicyVersion, accepted: true,
            clientCapturedAt: null, receivedAt: now, source: 'mobile', appVersion: dto.app_version,
            ipCiphertext: encryptedIp ? prismaBytes(encryptedIp.ciphertext) : undefined,
            ipNonce: encryptedIp ? prismaBytes(encryptedIp.nonce) : undefined,
            ipTag: encryptedIp ? prismaBytes(encryptedIp.tag) : undefined,
            ipEncryptedDek: encryptedIp ? prismaBytes(encryptedIp.encryptedDek) : undefined,
            ipKeyVersion: encryptedIp?.keyVersion,
            userAgentCiphertext: encryptedUserAgent ? prismaBytes(encryptedUserAgent.ciphertext) : undefined,
            userAgentNonce: encryptedUserAgent ? prismaBytes(encryptedUserAgent.nonce) : undefined,
            userAgentTag: encryptedUserAgent ? prismaBytes(encryptedUserAgent.tag) : undefined,
            userAgentEncryptedDek: encryptedUserAgent ? prismaBytes(encryptedUserAgent.encryptedDek) : undefined,
            userAgentKeyVersion: encryptedUserAgent?.keyVersion,
          },
        });
      }
      const tokens = await this.createTokenPair(tx, user.id, user.role, dto.device_id);
      return {
        tokens,
        is_new_user: false,
        user: { id: user.id, email, display_name: user.displayName, role: user.role, created_at: user.createdAt },
      };
    });
    return result;
  }

  private async clearOtpChallengeKey(phoneKey: string): Promise<void> {
    await this.redis.client.del(`auth:otp:challenge:v1:${phoneKey}`);
  }

  private async clearOtpKeysBestEffort(phoneKey: string): Promise<void> {
    try {
      await this.redis.client.del(
        `auth:otp:challenge:v1:${phoneKey}`,
        `auth:otp:attempts:v1:${phoneKey}`,
      );
    } catch {
      // Twilio invalida una verificación aprobada; el proveedor mock también es
      // de un solo uso. El TTL del challenge evita que el registro quede vivo
      // indefinidamente si Redis está degradado.
      this.logger.warn('No fue posible limpiar el challenge OTP después de autenticar.');
    }
  }

  private otpLocked(): TooManyRequestsException {
    return new TooManyRequestsException({
      code: 'OTP_TEMPORARILY_BLOCKED',
      message: 'Se bloquearon temporalmente los intentos de verificación. Inténtalo más tarde.',
      details: { lock_minutes: this.config.value.otpLockMinutes },
    });
  }

  private authRequired(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'AUTH_REQUIRED',
      message: 'El token no es válido o venció. Inicia sesión nuevamente.',
      details: {},
    });
  }

  private localPurgeRequired(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'LOCAL_DATA_PURGE_REQUIRED',
      message: 'La sesión o el dispositivo fue revocado. Borra todos los datos privados almacenados en este dispositivo.',
      details: { purge_local_data: true },
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
