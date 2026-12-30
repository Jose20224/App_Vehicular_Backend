import { existsSync } from 'node:fs';
export type NodeEnvironment = 'development' | 'test' | 'production';
export type EncryptionMode = 'local' | 'supabase-vault';
export type StorageMode = 'mock' | 'supabase';
export type OtpMode = 'mock' | 'twilio';
export type DatabaseSslMode = 'disable' | 'require' | 'verify-full';
export type FcmMode = 'mock' | 'firebase';
export type AssistanceNotificationMode = 'mock' | 'twilio';
export type EmailMode = 'mock' | 'smtp';

export interface AppEnvironment {
  nodeEnv: NodeEnvironment;
  appPort: number;
  apiPrefix: string;
  appTimezone: 'America/Managua';
  logLevel: string;
  databaseUrl: string;
  databasePoolMax: number;
  databasePoolTimeoutSeconds: number;
  databaseSslMode: DatabaseSslMode;
  databaseCaCertPath?: string;
  redisUrl: string;
  redisTlsRequired: boolean;
  corsOrigins: string[];
  monetizationEnabled: boolean;
  rateLimitTtlMs: number;
  rateLimitMaxRequests: number;
  storageMode: StorageMode;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseStorageBucket?: string;
  supabaseStorageUploadTtlSeconds: number;
  supabaseStorageDownloadTtlSeconds: number;
  encryptionMode: EncryptionMode;
  localDataKeyBase64?: string;
  localBlindIndexKeyBase64?: string;
  supabaseVaultDataKeyName?: string;
  supabaseVaultBlindIndexKeyName?: string;
  otpMode: OtpMode;
  otpMockCode?: string;
  otpCodeTtlSeconds: number;
  otpMaxRequestsPerHour: number;
  otpMaxFailedAttempts: 5;
  otpLockMinutes: number;
  consentPolicyVersion: string;
  emailMode: EmailMode;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpAppPassword?: string;
  publicAppUrl: string;
  emailVerificationTtlSeconds: number;
  passwordResetTtlSeconds: number;
  emailLoginMaxFailedAttempts: number;
  emailLoginLockMinutes: number;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioVerifyServiceSid?: string;
  assistanceNotificationMode: AssistanceNotificationMode;
  twilioSmsFrom?: string;
  twilioWhatsappFrom?: string;
  publicApiBaseUrl?: string;
  assistanceActionTokenTtlSeconds: number;
  assistanceRequestMaxPerHour: number;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  maxVehiclesPerUser: number;
  vehiclePhotoMaxBytes: number;
  documentExpiringSoonDays: number;
  fcmMode: FcmMode;
  firebaseServiceAccountBase64?: string;
  firebaseProjectId?: string;
  appAndroidMinVersionCode: number;
  appAndroidForceUpdate: boolean;
  githubReleasesToken?: string;
  trustProxyHops: number;
}

const REQUIRED_ENVIRONMENT_VARIABLES = [
  'NODE_ENV',
  'API_PREFIX',
  'APP_TIMEZONE',
  'DATABASE_URL',
  'DATABASE_POOL_MAX',
  'DATABASE_POOL_TIMEOUT_SECONDS',
  'DATABASE_SSL_MODE',
  'REDIS_URL',
  'REDIS_TLS_REQUIRED',
  'CORS_ORIGINS',
  'RATE_LIMIT_TTL_MS',
  'RATE_LIMIT_MAX_REQUESTS',
  'STORAGE_MODE',
  'SUPABASE_STORAGE_DOWNLOAD_TTL_SECONDS',
  'CONSENT_POLICY_VERSION',
  'OTP_CODE_TTL_SECONDS',
  'OTP_MAX_REQUESTS_PER_HOUR',
  'OTP_MAX_FAILED_ATTEMPTS',
  'OTP_LOCK_MINUTES',
  'ENCRYPTION_MODE',
  'OTP_MODE',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'JWT_ACCESS_TTL_SECONDS',
  'JWT_REFRESH_TTL_SECONDS',
] as const;

function required(source: NodeJS.ProcessEnv, key: string, errors: string[]): string {
  const value = source[key]?.trim();
  if (!value) {
    errors.push(`Falta la variable obligatoria ${key}.`);
    return '';
  }
  return value;
}

function integer(
  source: NodeJS.ProcessEnv,
  key: string,
  errors: string[],
  minimum: number,
  maximum: number,
): number {
  const raw = required(source, key, errors);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    errors.push(`${key} debe ser un entero entre ${minimum} y ${maximum}.`);
    return minimum;
  }
  return value;
}

function boolean(source: NodeJS.ProcessEnv, key: string, errors: string[]): boolean {
  const value = required(source, key, errors).toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  errors.push(`${key} solo acepta true o false.`);
  return false;
}

function isUrl(value: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isValidBase64Key(value: string | undefined): boolean {
  if (!value) return false;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 32 && decoded.toString('base64') === value;
}

export function validateEnvironment(source: NodeJS.ProcessEnv): AppEnvironment {
  const normalizedSource: NodeJS.ProcessEnv = {
    ...source,
    APP_PORT: source.APP_PORT?.trim() || source.PORT?.trim(),
  };
  const errors: string[] = [];
  for (const key of REQUIRED_ENVIRONMENT_VARIABLES) {
    if (!normalizedSource[key]?.trim()) errors.push(`Falta la variable obligatoria ${key}.`);
  }
  if (!normalizedSource.APP_PORT?.trim()) errors.push('Falta la variable obligatoria APP_PORT o PORT.');

  const nodeEnv = required(normalizedSource, 'NODE_ENV', errors);
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    errors.push('NODE_ENV debe ser development, test o production.');
  }

  const appTimezone = required(normalizedSource, 'APP_TIMEZONE', errors);
  if (appTimezone !== 'America/Managua') {
    errors.push('APP_TIMEZONE debe ser America/Managua para este despliegue.');
  }

  const databaseUrl = required(normalizedSource, 'DATABASE_URL', errors);
  if (!isUrl(databaseUrl, ['postgres:', 'postgresql:'])) {
    errors.push('DATABASE_URL debe ser una URL PostgreSQL válida.');
  }

  if (isUrl(databaseUrl, ['postgres:', 'postgresql:'])) {
    const username = decodeURIComponent(new URL(databaseUrl).username);
    const isRuntimeRole = username === 'app_runtime' || /^app_runtime\.[a-z0-9-]+$/i.test(username);
    if (!isRuntimeRole) {
      errors.push('DATABASE_URL debe utilizar el rol app_runtime, nunca el rol de migraciones.');
    }
  }

  const databaseCaCertPath = normalizedSource.DATABASE_CA_CERT_PATH?.trim() || undefined;
  if (databaseCaCertPath && !existsSync(databaseCaCertPath)) {
    errors.push('DATABASE_CA_CERT_PATH apunta a un archivo que no existe o no está montado.');
  }

  const databaseSslMode = required(normalizedSource, 'DATABASE_SSL_MODE', errors);
  if (!['disable', 'require', 'verify-full'].includes(databaseSslMode)) {
    errors.push('DATABASE_SSL_MODE debe ser disable, require o verify-full.');
  }

  const redisUrl = required(normalizedSource, 'REDIS_URL', errors);
  if (!isUrl(redisUrl, ['redis:', 'rediss:'])) {
    errors.push('REDIS_URL debe ser una URL Redis válida.');
  }
  const redisTlsRequired = boolean(normalizedSource, 'REDIS_TLS_REQUIRED', errors);
  if (redisTlsRequired && !redisUrl.startsWith('rediss://')) {
    errors.push('REDIS_TLS_REQUIRED=true exige que REDIS_URL use rediss://.');
  }
  // Render's internal Key Value endpoint uses redis:// on its private network.
  // Permit it only for Render's internal red-* host; external Redis still requires TLS.
  let renderPrivateRedis = false;
  if (normalizedSource.RENDER?.trim().toLowerCase() === 'true' && redisUrl.startsWith('redis://')) {
    try {
      renderPrivateRedis = /^red-[a-z0-9-]+$/i.test(new URL(redisUrl).hostname);
    } catch {
      renderPrivateRedis = false;
    }
  }

  const corsOriginsRaw = required(normalizedSource, 'CORS_ORIGINS', errors);
  const corsOrigins = corsOriginsRaw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.length === 0 || corsOrigins.includes('*')) {
    errors.push('CORS_ORIGINS debe contener orígenes explícitos; no se permite * .');
  }
  for (const origin of corsOrigins) {
    if (!isUrl(origin, ['http:', 'https:', 'capacitor:'])) {
      errors.push('Cada origen de CORS debe ser una URL HTTP o HTTPS válida.');
    }
  }

  const encryptionMode = required(normalizedSource, 'ENCRYPTION_MODE', errors);
  if (!['local', 'supabase-vault'].includes(encryptionMode)) {
    errors.push('ENCRYPTION_MODE debe ser local o supabase-vault.');
  }
  const otpMode = required(normalizedSource, 'OTP_MODE', errors);
  if (!['mock', 'twilio'].includes(otpMode)) {
    errors.push('OTP_MODE debe ser mock o twilio.');
  }
  const consentPolicyVersion = required(normalizedSource, 'CONSENT_POLICY_VERSION', errors);
  if (consentPolicyVersion.length > 40 || !/^[A-Za-z0-9._-]+$/.test(consentPolicyVersion)) {
    errors.push('CONSENT_POLICY_VERSION debe tener hasta 40 caracteres alfanuméricos, punto, guion o guion bajo.');
  }
  const otpMockCode = normalizedSource.OTP_MOCK_CODE?.trim() || undefined;
  if (otpMode === 'mock' && (!otpMockCode || !/^\d{6}$/.test(otpMockCode))) {
    errors.push('OTP_MODE=mock exige OTP_MOCK_CODE de exactamente 6 dígitos.');
  }
  if (otpMode === 'twilio') {
    if (!source.TWILIO_ACCOUNT_SID?.trim()) errors.push('OTP_MODE=twilio exige TWILIO_ACCOUNT_SID.');
    if (!source.TWILIO_AUTH_TOKEN?.trim()) errors.push('OTP_MODE=twilio exige TWILIO_AUTH_TOKEN.');
    if (!source.TWILIO_VERIFY_SERVICE_SID?.trim()) errors.push('OTP_MODE=twilio exige TWILIO_VERIFY_SERVICE_SID.');
  }

  const emailMode = (normalizedSource.EMAIL_MODE?.trim() || (nodeEnv === 'production' ? 'smtp' : 'mock')) as EmailMode;
  if (!['mock', 'smtp'].includes(emailMode)) errors.push('EMAIL_MODE debe ser mock o smtp.');
  const smtpHost = normalizedSource.SMTP_HOST?.trim() || 'smtp.gmail.com';
  if (!/^[a-z0-9.-]+$/i.test(smtpHost) || smtpHost.startsWith('.') || smtpHost.endsWith('.')) {
    errors.push('SMTP_HOST debe ser un nombre de host válido.');
  }
  const smtpPort = normalizedSource.SMTP_PORT?.trim()
    ? integer(normalizedSource, 'SMTP_PORT', errors, 1, 65535)
    : 587;
  const smtpSecureRaw = normalizedSource.SMTP_SECURE?.trim().toLowerCase();
  if (smtpSecureRaw && !['true', 'false'].includes(smtpSecureRaw)) {
    errors.push('SMTP_SECURE solo acepta true o false.');
  }
  const smtpSecure = smtpSecureRaw ? smtpSecureRaw === 'true' : smtpPort === 465;
  if (smtpPort === 465 && !smtpSecure) errors.push('SMTP_PORT=465 exige SMTP_SECURE=true.');
  if (smtpPort === 587 && smtpSecure) errors.push('SMTP_PORT=587 exige SMTP_SECURE=false para usar STARTTLS.');
  const smtpUser = normalizedSource.SMTP_USER?.trim().toLowerCase() || undefined;
  const smtpAppPassword = normalizedSource.SMTP_APP_PASSWORD?.replace(/\s+/g, '') || undefined;
  const publicAppUrl = normalizedSource.PUBLIC_APP_URL?.trim() || 'http://localhost:5173';
  if (!isUrl(publicAppUrl, ['http:', 'https:'])) errors.push('PUBLIC_APP_URL debe ser una URL HTTP/HTTPS válida.');
  if (emailMode === 'smtp') {
    if (!smtpUser || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(smtpUser)) {
      errors.push('EMAIL_MODE=smtp exige SMTP_USER con una dirección de correo válida.');
    }
    if (!smtpAppPassword || smtpAppPassword.length !== 16) {
      errors.push('EMAIL_MODE=smtp exige SMTP_APP_PASSWORD con la contraseña de aplicación de 16 caracteres.');
    }
  }
  if (nodeEnv === 'production') {
    if (emailMode !== 'smtp') errors.push('Producción exige EMAIL_MODE=smtp.');
    if (!publicAppUrl.startsWith('https://')) errors.push('Producción exige PUBLIC_APP_URL HTTPS.');
  }

  const jwtAccessSecret = required(normalizedSource, 'JWT_ACCESS_SECRET', errors);
  const jwtRefreshSecret = required(normalizedSource, 'JWT_REFRESH_SECRET', errors);
  if (jwtAccessSecret.length < 32) errors.push('JWT_ACCESS_SECRET debe tener al menos 32 caracteres.');
  if (jwtRefreshSecret.length < 32) errors.push('JWT_REFRESH_SECRET debe tener al menos 32 caracteres.');
  if (jwtAccessSecret === jwtRefreshSecret) errors.push('Los secretos JWT access y refresh deben ser distintos.');

  const localDataKeyBase64 = normalizedSource.LOCAL_DATA_KEY_BASE64?.trim() || undefined;
  const localBlindIndexKeyBase64 = normalizedSource.LOCAL_BLIND_INDEX_KEY_BASE64?.trim() || undefined;
  const supabaseVaultDataKeyName = normalizedSource.SUPABASE_VAULT_DATA_KEY_NAME?.trim() || undefined;
  const supabaseVaultBlindIndexKeyName = normalizedSource.SUPABASE_VAULT_BLIND_INDEX_KEY_NAME?.trim() || undefined;
  if (encryptionMode === 'local') {
    if (!isValidBase64Key(localDataKeyBase64)) {
      errors.push('LOCAL_DATA_KEY_BASE64 debe codificar exactamente 32 bytes en Base64.');
    }
    if (!isValidBase64Key(localBlindIndexKeyBase64)) {
      errors.push('LOCAL_BLIND_INDEX_KEY_BASE64 debe codificar exactamente 32 bytes en Base64.');
    }
    if (localDataKeyBase64 && localDataKeyBase64 === localBlindIndexKeyBase64) {
      errors.push('LOCAL_DATA_KEY_BASE64 y LOCAL_BLIND_INDEX_KEY_BASE64 deben ser claves distintas.');
    }
  }
  if (encryptionMode === 'supabase-vault') {
    if (!supabaseVaultDataKeyName) errors.push('ENCRYPTION_MODE=supabase-vault exige SUPABASE_VAULT_DATA_KEY_NAME.');
    if (!supabaseVaultBlindIndexKeyName) errors.push('ENCRYPTION_MODE=supabase-vault exige SUPABASE_VAULT_BLIND_INDEX_KEY_NAME.');
    if (supabaseVaultDataKeyName && supabaseVaultBlindIndexKeyName && supabaseVaultDataKeyName === supabaseVaultBlindIndexKeyName) {
      errors.push('SUPABASE_VAULT_DATA_KEY_NAME y SUPABASE_VAULT_BLIND_INDEX_KEY_NAME deben ser nombres distintos.');
    }
  }

  const storageMode = required(normalizedSource, 'STORAGE_MODE', errors);
  if (!['mock', 'supabase'].includes(storageMode)) {
    errors.push('STORAGE_MODE debe ser mock o supabase.');
  }
  const supabaseUrl = normalizedSource.SUPABASE_URL?.trim() || undefined;
  const supabaseServiceRoleKey = normalizedSource.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
  const supabaseStorageBucket = normalizedSource.SUPABASE_STORAGE_BUCKET?.trim() || undefined;
  if (storageMode === 'supabase') {
    if (!supabaseUrl || !isUrl(supabaseUrl, ['https:', 'http:'])) {
      errors.push('STORAGE_MODE=supabase exige SUPABASE_URL HTTP/HTTPS válida.');
    }
    if (!supabaseServiceRoleKey || supabaseServiceRoleKey.length < 32) {
      errors.push('STORAGE_MODE=supabase exige SUPABASE_SERVICE_ROLE_KEY con al menos 32 caracteres.');
    }
    if (!supabaseStorageBucket || !/^[A-Za-z0-9._-]+$/.test(supabaseStorageBucket)) {
      errors.push('STORAGE_MODE=supabase exige SUPABASE_STORAGE_BUCKET válido.');
    }
  }

  if (nodeEnv === 'production') {
    if (databaseSslMode !== 'verify-full') {
      errors.push('Producción exige DATABASE_SSL_MODE=verify-full.');
    }
    if (encryptionMode !== 'supabase-vault') {
      errors.push('Producción exige ENCRYPTION_MODE=supabase-vault; el cifrado local está prohibido.');
    }
    if (otpMode !== 'twilio') errors.push('Producción exige OTP_MODE=twilio.');
    if (otpMockCode) errors.push('Producción no puede definir OTP_MOCK_CODE.');
    if (storageMode !== 'supabase') errors.push('Producción exige STORAGE_MODE=supabase.');
    if (!supabaseUrl?.startsWith('https://')) errors.push('Producción exige SUPABASE_URL HTTPS.');
    if (!redisTlsRequired && !renderPrivateRedis) errors.push('Producción exige Redis con TLS salvo el endpoint interno privado de Render.');
    if (localDataKeyBase64 || localBlindIndexKeyBase64) {
      errors.push('Producción no puede contener claves locales de cifrado.');
    }
    if (!source.TWILIO_ACCOUNT_SID?.trim()) errors.push('Producción exige TWILIO_ACCOUNT_SID.');
    if (!source.TWILIO_AUTH_TOKEN?.trim()) errors.push('Producción exige TWILIO_AUTH_TOKEN.');
    if (!source.TWILIO_VERIFY_SERVICE_SID?.trim()) errors.push('Producción exige TWILIO_VERIFY_SERVICE_SID.');
  }

  const trustProxyHopsRaw = normalizedSource.TRUST_PROXY_HOPS?.trim();
  const trustProxyHops = trustProxyHopsRaw ? Number(trustProxyHopsRaw) : 0;
  if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
    errors.push('TRUST_PROXY_HOPS debe ser un entero entre 0 y 5.');
  }

  const appPort = integer(normalizedSource, 'APP_PORT', errors, 1, 65535);
  const apiPrefix = required(normalizedSource, 'API_PREFIX', errors).replace(/^\/+|\/+$/g, '');
  if (!apiPrefix || !/^[A-Za-z0-9/_-]+$/.test(apiPrefix)) {
    errors.push('API_PREFIX debe ser una ruta simple, por ejemplo api/v1.');
  }
  const databasePoolMax = integer(normalizedSource, 'DATABASE_POOL_MAX', errors, 1, 100);
  const databasePoolTimeoutSeconds = integer(normalizedSource, 'DATABASE_POOL_TIMEOUT_SECONDS', errors, 1, 120);
  const rateLimitTtlMs = integer(normalizedSource, 'RATE_LIMIT_TTL_MS', errors, 1000, 3600000);
  const rateLimitMaxRequests = integer(normalizedSource, 'RATE_LIMIT_MAX_REQUESTS', errors, 1, 100000);
  const supabaseStorageDownloadTtlSeconds = integer(normalizedSource, 'SUPABASE_STORAGE_DOWNLOAD_TTL_SECONDS', errors, 30, 604800);
  const jwtAccessTtlSeconds = integer(normalizedSource, 'JWT_ACCESS_TTL_SECONDS', errors, 60, 86400);
  const jwtRefreshTtlSeconds = integer(normalizedSource, 'JWT_REFRESH_TTL_SECONDS', errors, 3600, 7776000);
  const otpCodeTtlSeconds = integer(normalizedSource, 'OTP_CODE_TTL_SECONDS', errors, 60, 900);
  const otpMaxRequestsPerHour = integer(normalizedSource, 'OTP_MAX_REQUESTS_PER_HOUR', errors, 1, 20);
  const otpMaxFailedAttemptsRaw = integer(normalizedSource, 'OTP_MAX_FAILED_ATTEMPTS', errors, 5, 5);
  const assistanceNotificationMode = (source.ASSISTANCE_NOTIFICATION_MODE?.trim() || (nodeEnv === 'production' ? 'twilio' : 'mock')) as AssistanceNotificationMode;
  if (!['mock', 'twilio'].includes(assistanceNotificationMode)) errors.push('ASSISTANCE_NOTIFICATION_MODE debe ser mock o twilio.');
  const assistanceActionTokenTtlSeconds = source.ASSISTANCE_ACTION_TOKEN_TTL_SECONDS?.trim()
    ? integer(source, 'ASSISTANCE_ACTION_TOKEN_TTL_SECONDS', errors, 60, 86400) : 86400;
  const assistanceRequestMaxPerHour = source.ASSISTANCE_REQUEST_MAX_PER_HOUR?.trim()
    ? integer(source, 'ASSISTANCE_REQUEST_MAX_PER_HOUR', errors, 1, 20) : 3;
  const twilioSmsFrom = source.TWILIO_SMS_FROM?.trim() || undefined;
  const twilioWhatsappFrom = source.TWILIO_WHATSAPP_FROM?.trim() || undefined;
  const publicApiBaseUrl = source.PUBLIC_API_BASE_URL?.trim() || undefined;
  if (twilioSmsFrom && !/^\+[1-9]\d{7,14}$/.test(twilioSmsFrom)) errors.push('TWILIO_SMS_FROM debe tener formato E.164.');
  if (twilioWhatsappFrom && !/^\+[1-9]\d{7,14}$/.test(twilioWhatsappFrom)) errors.push('TWILIO_WHATSAPP_FROM debe tener formato E.164.');
  if (assistanceNotificationMode === 'twilio') {
    if (!source.TWILIO_ACCOUNT_SID?.trim() || !source.TWILIO_AUTH_TOKEN?.trim()) errors.push('ASSISTANCE_NOTIFICATION_MODE=twilio exige TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN.');
    if (!twilioSmsFrom) errors.push('ASSISTANCE_NOTIFICATION_MODE=twilio exige TWILIO_SMS_FROM en formato E.164 para el canal SMS de respaldo.');
  }
  if (publicApiBaseUrl && !isUrl(publicApiBaseUrl, ['https:', 'http:'])) errors.push('PUBLIC_API_BASE_URL debe ser una URL HTTP/HTTPS válida.');
  if (nodeEnv === 'production' && assistanceNotificationMode !== 'twilio') errors.push('Producción exige ASSISTANCE_NOTIFICATION_MODE=twilio.');
  if (nodeEnv === 'production' && (!publicApiBaseUrl || !publicApiBaseUrl.startsWith('https://'))) errors.push('Producción exige PUBLIC_API_BASE_URL HTTPS para enlaces seguros de proveedor.');
  const otpLockMinutes = integer(source, 'OTP_LOCK_MINUTES', errors, 1, 60);
  const emailVerificationTtlSeconds = source.EMAIL_VERIFICATION_TTL_SECONDS?.trim()
    ? integer(source, 'EMAIL_VERIFICATION_TTL_SECONDS', errors, 300, 604800) : 86400;
  const passwordResetTtlSeconds = source.PASSWORD_RESET_TTL_SECONDS?.trim()
    ? integer(source, 'PASSWORD_RESET_TTL_SECONDS', errors, 300, 86400) : 3600;
  const emailLoginMaxFailedAttempts = source.EMAIL_LOGIN_MAX_FAILED_ATTEMPTS?.trim()
    ? integer(source, 'EMAIL_LOGIN_MAX_FAILED_ATTEMPTS', errors, 3, 10) : 5;
  const emailLoginLockMinutes = source.EMAIL_LOGIN_LOCK_MINUTES?.trim()
    ? integer(source, 'EMAIL_LOGIN_LOCK_MINUTES', errors, 1, 60) : 15;
  const maxVehiclesPerUser = source.MAX_VEHICLES_PER_USER?.trim()
    ? integer(source, 'MAX_VEHICLES_PER_USER', errors, 1, 100)
    : 10;
  const vehiclePhotoMaxBytes = source.VEHICLE_PHOTO_MAX_BYTES?.trim()
    ? integer(source, 'VEHICLE_PHOTO_MAX_BYTES', errors, 1024, 20 * 1024 * 1024)
    : 5 * 1024 * 1024;
  const documentExpiringSoonDays = source.DOCUMENT_EXPIRING_SOON_DAYS?.trim()
    ? integer(source, 'DOCUMENT_EXPIRING_SOON_DAYS', errors, 1, 365)
    : 30;
  const fcmMode = (source.FCM_MODE?.trim() || (nodeEnv === 'production' ? 'firebase' : 'mock')) as FcmMode;
  if (!['mock', 'firebase'].includes(fcmMode)) errors.push('FCM_MODE debe ser mock o firebase.');
  const firebaseServiceAccountBase64 = source.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim() || undefined;
  const firebaseProjectId = source.FIREBASE_PROJECT_ID?.trim() || undefined;
  if (fcmMode === 'firebase') {
    if (!firebaseServiceAccountBase64) errors.push('FCM_MODE=firebase exige FIREBASE_SERVICE_ACCOUNT_BASE64.');
    else { try { JSON.parse(Buffer.from(firebaseServiceAccountBase64, 'base64').toString('utf8')); } catch { errors.push('FIREBASE_SERVICE_ACCOUNT_BASE64 debe contener una cuenta de servicio JSON válida en Base64.'); } }
    if (!firebaseProjectId) errors.push('FCM_MODE=firebase exige FIREBASE_PROJECT_ID.');
  }
  // Release metadata and APK URLs are sourced from the published GitHub Release.
  // Only these two values remain operational policy controlled by the server.
  const appAndroidMinVersionCode = source.APP_ANDROID_MIN_VERSION_CODE?.trim()
    ? integer(source, 'APP_ANDROID_MIN_VERSION_CODE', errors, 1, 2_147_483_647)
    : 1;
  const appAndroidForceUpdateRaw = source.APP_ANDROID_FORCE_UPDATE?.trim().toLowerCase();
  if (appAndroidForceUpdateRaw && !['true', 'false'].includes(appAndroidForceUpdateRaw)) {
    errors.push('APP_ANDROID_FORCE_UPDATE solo acepta true o false.');
  }
  const appAndroidForceUpdate = appAndroidForceUpdateRaw === 'true';
  const githubReleasesToken = source.GITHUB_RELEASES_TOKEN?.trim() || undefined;

  // La monetización permanece deshabilitada hasta que se apruebe esa etapa del producto.
  const monetizationEnabledRaw = normalizedSource.MONETIZATION_ENABLED?.trim().toLowerCase();
  if (monetizationEnabledRaw && !['true', 'false'].includes(monetizationEnabledRaw)) {
    errors.push('MONETIZATION_ENABLED solo acepta true o false.');
  }
  const monetizationEnabled = monetizationEnabledRaw === 'true';

  if (errors.length > 0) {
    throw new Error(`Configuración inválida. La aplicación no puede iniciar:\n- ${[...new Set(errors)].join('\n- ')}`);
  }

  return {
    nodeEnv: nodeEnv as NodeEnvironment,
    appPort,
    apiPrefix,
    appTimezone: 'America/Managua',
    logLevel: source.LOG_LEVEL?.trim() || 'info',
    databaseUrl,
    databasePoolMax,
    databasePoolTimeoutSeconds,
    databaseSslMode: databaseSslMode as DatabaseSslMode,
    databaseCaCertPath,
    redisUrl,
    redisTlsRequired,
    corsOrigins,
    monetizationEnabled,
    rateLimitTtlMs,
    rateLimitMaxRequests,
    storageMode: storageMode as StorageMode,
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseStorageBucket,
    supabaseStorageUploadTtlSeconds: 7200,
    supabaseStorageDownloadTtlSeconds,
    encryptionMode: encryptionMode as EncryptionMode,
    localDataKeyBase64,
    localBlindIndexKeyBase64,
    supabaseVaultDataKeyName,
    supabaseVaultBlindIndexKeyName,
    otpMode: otpMode as OtpMode,
    otpMockCode,
    otpCodeTtlSeconds,
    otpMaxRequestsPerHour,
    otpMaxFailedAttempts: otpMaxFailedAttemptsRaw as 5,
    otpLockMinutes,
    consentPolicyVersion,
    emailMode,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpAppPassword,
    publicAppUrl,
    emailVerificationTtlSeconds,
    passwordResetTtlSeconds,
    emailLoginMaxFailedAttempts,
    emailLoginLockMinutes,
    twilioAccountSid: source.TWILIO_ACCOUNT_SID?.trim() || undefined,
    twilioAuthToken: source.TWILIO_AUTH_TOKEN?.trim() || undefined,
    twilioVerifyServiceSid: source.TWILIO_VERIFY_SERVICE_SID?.trim() || undefined,
    assistanceNotificationMode, twilioSmsFrom, twilioWhatsappFrom, publicApiBaseUrl,
    assistanceActionTokenTtlSeconds, assistanceRequestMaxPerHour,
    jwtAccessSecret,
    jwtRefreshSecret,
    jwtAccessTtlSeconds,
    jwtRefreshTtlSeconds,
    maxVehiclesPerUser,
    vehiclePhotoMaxBytes,
    documentExpiringSoonDays,
    fcmMode,
    firebaseServiceAccountBase64,
    firebaseProjectId,
    appAndroidMinVersionCode,
    appAndroidForceUpdate,
    githubReleasesToken,
    trustProxyHops,
  };
}
