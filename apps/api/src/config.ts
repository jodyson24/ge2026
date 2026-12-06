import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { repoRoot, storageRoot } from './paths.js';

dotenv.config({ path: path.join(repoRoot, '.env') });

const boolish = z
  .union([z.boolean(), z.string()])
  .transform((value) => value === true || value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  LISTEN_HOST: z.string().optional().default(''),
  APP_URL: z.string().url().default('http://localhost:5173'),
  EVENT_TIMEZONE: z.string().min(1).default('Africa/Lagos'),
  EXPECTED_ATTENDANCE: z.coerce.number().int().min(0).max(10000).default(250),
  HARD_CAPACITY: z.string().optional().default(''),

  // --- PostgreSQL ---------------------------------------------------------
  POSTGRESQL_DATABASE_URL: z.string().optional().default(''),
  DATABASE_URL: z.string().optional().default(''),
  DATABASE_SCHEMA: z.string().optional().default(''),
  DATABASE_SSL: z.enum(['auto', 'require', 'disable']).default('auto'),
  DATABASE_SSL_CA: z.string().optional().default(''),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: boolish.default(false),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM_NAME: z.string().optional().default('Gift & Emmanuel 2026'),
  SMTP_FROM_EMAIL: z.string().optional().default(''),
  SMTP_REPLY_TO: z.string().optional().default(''),
  BREVO_API_KEY: z.string().optional().default(''),
  BREVO_MAIL_FROM: z.string().optional().default(''),
  BREVO_FROM_EMAIL: z.string().optional().default(''),
  BREVO_FROM_NAME: z.string().optional().default('Gift & Emmanuel 2026'),

  // --- Cloudflare R2 / S3-compatible object storage -----------------------
  // R2_ENDPOINT may include the bucket path, e.g. https://<account>.r2.cloudflarestorage.com/ge26
  R2_ENDPOINT: z.string().optional().default(''),
  R2_BUCKET: z.string().optional().default('ge26'),
  R2_ACCESS_KEY_ID: z.string().optional().default(''),
  R2_SECRET_ACCESS_KEY: z.string().optional().default(''),
  R2_PUBLIC_BASE_URL: z.string().optional().default(''),
  MEDIA_STORAGE_DRIVER: z.enum(['auto', 'local', 'r2']).default('auto'),
  // Serve published thumbnails/display images straight from R2's public URL.
  MEDIA_PUBLIC_URLS: boolish.default(false),

  MEDIA_STORAGE_PATH: z.string().optional().default('./storage/media'),
  MEDIA_QUOTA_MB: z.coerce.number().int().min(1).max(100000).default(2000),

  SESSION_SECRET: z.string().optional().default(''),
  OUTBOX_ENCRYPTION_KEY: z.string().optional().default(''),
  GUEST_UPLOADS_ENABLED: boolish.default(true),

  // --- Shared dashboard login --------------------------------------------
  DASHBOARD_USERNAME: z.string().optional().default('afolabi'),
  DASHBOARD_PASSWORD: z.string().optional().default('afolabi'),
  DASHBOARD_PASSWORD_FILE: z.string().optional().default(''),

  STAFF_SESSION_HOURS: z.coerce.number().min(0.1).max(168).default(12),
  TRUST_PROXY: z.string().optional().default('0'),
  MIGRATIONS_DIR: z.string().optional(),
  WEB_DIST_PATH: z.string().optional(),
});

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
}

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

export interface DatabaseConfig {
  url: string;
  schema: string | null;
  ssl: false | { rejectUnauthorized: boolean; ca?: string };
  poolMax: number;
}

export type MediaDriver = 'local' | 'r2';

export interface Config {
  env: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  listenHost: string;
  appUrl: string;
  appOrigin: string;
  eventTimezone: string;
  expectedAttendance: number;
  initialHardCapacity: number | null;
  smtp: SmtpConfig;
  brevo: { apiKey: string; fromEmail: string; fromName: string; replyTo: string } | null;
  emailConfigured: boolean;
  database: DatabaseConfig;
  mediaRoot: string;
  mediaDriver: MediaDriver;
  mediaPublicUrls: boolean;
  r2: R2Config | null;
  mediaQuotaBytes: number;
  sessionSecret: string;
  outboxKey: string;
  guestUploadsEnabled: boolean;
  dashboardUsername: string;
  dashboardPassword: string;
  staffSessionHours: number;
  trustProxy: boolean;
  migrationsDir: string;
  webDistPath: string;
  secureCookies: boolean;
  rateLimitsEnabled: boolean;
  devMailDir: string;
  backupDir: string;
  maxImageBytes: number;
  maxVideoBytes: number;
  maxUploadBatch: number;
}

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_UPLOAD_BATCH = 10;

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(repoRoot, p);
}

function trimmed(value: string | undefined): string {
  return (value ?? '').trim();
}

/**
 * Splits a Cloudflare R2 endpoint such as
 * https://<account>.r2.cloudflarestorage.com/ge26 into origin + bucket so the
 * S3 SDK receives a bare endpoint and an explicit bucket name.
 */
export function normaliseR2Endpoint(
  endpointRaw: string,
  bucketRaw: string,
): { endpoint: string; bucket: string } | null {
  const raw = endpointRaw.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('R2_ENDPOINT must be a valid https URL.');
  }
  const pathBucket = url.pathname.replace(/^\/+|\/+$/g, '');
  const bucket = trimmed(bucketRaw) || pathBucket;
  const endpoint = `${url.protocol}//${url.host}`;
  return { endpoint, bucket };
}

function resolveDatabase(env: z.infer<typeof envSchema>): DatabaseConfig {
  const raw = trimmed(env.POSTGRESQL_DATABASE_URL) || trimmed(env.DATABASE_URL);
  if (!raw) {
    throw new Error(
      'POSTGRESQL_DATABASE_URL is required. PostgreSQL is the only supported database.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('POSTGRESQL_DATABASE_URL is not a valid PostgreSQL connection URL.');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error('POSTGRESQL_DATABASE_URL must start with postgres:// or postgresql://');
  }

  const sslMode = url.searchParams.get('sslmode');
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  const scheme: DatabaseConfig['ssl'] =
    env.DATABASE_SSL === 'disable'
      ? false
      : env.DATABASE_SSL === 'require' ||
          ['require', 'prefer', 'verify-ca', 'verify-full'].includes(sslMode ?? '')
        ? { rejectUnauthorized: Boolean(trimmed(env.DATABASE_SSL_CA)) }
        : isLocal
          ? false
          : { rejectUnauthorized: Boolean(trimmed(env.DATABASE_SSL_CA)) };

  if (scheme !== false && trimmed(env.DATABASE_SSL_CA)) {
    const caRaw = trimmed(env.DATABASE_SSL_CA);
    const pem = caRaw.includes('BEGIN CERTIFICATE')
      ? caRaw.replace(/\\n/g, '\n')
      : fs.readFileSync(resolveFromRoot(caRaw), 'utf8');
    scheme.ca = pem;
  }

  // Let pg build TLS from the explicit ssl object; an sslmode query parameter
  // would otherwise force certificate verification we cannot satisfy without
  // the Aiven CA bundle.
  url.searchParams.delete('sslmode');

  return {
    url: url.toString(),
    schema: trimmed(env.DATABASE_SCHEMA) || null,
    ssl: scheme,
    poolMax: env.DATABASE_POOL_MAX,
  };
}

export function loadConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  const parsed = envSchema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${detail}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';

  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    if (isProduction) throw new Error('SESSION_SECRET is required in production.');
    sessionSecret = 'development-only-session-secret-do-not-use-in-production';
  }
  if (isProduction && sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters in production.');
  }

  let outboxKey = env.OUTBOX_ENCRYPTION_KEY;
  if (!outboxKey) {
    if (isProduction) throw new Error('OUTBOX_ENCRYPTION_KEY is required in production.');
    outboxKey = 'development-only-outbox-key-do-not-use-in-production';
  }
  if (isProduction && outboxKey.length < 32) {
    throw new Error('OUTBOX_ENCRYPTION_KEY must be at least 32 characters in production.');
  }

  const hardRaw = env.HARD_CAPACITY.trim();
  let initialHardCapacity: number | null = null;
  if (hardRaw !== '') {
    const value = Number(hardRaw);
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('HARD_CAPACITY must be an empty value or a non-negative integer.');
    }
    initialHardCapacity = value > 0 ? value : null;
  }

  const appUrl = env.APP_URL.replace(/\/+$/, '');
  const database = resolveDatabase(env);

  const r2Endpoint = normaliseR2Endpoint(env.R2_ENDPOINT, env.R2_BUCKET);
  const r2Credentials = Boolean(
    trimmed(env.R2_ACCESS_KEY_ID) && trimmed(env.R2_SECRET_ACCESS_KEY),
  );
  const r2: R2Config | null =
    r2Endpoint && r2Credentials
      ? {
          endpoint: r2Endpoint.endpoint,
          bucket: r2Endpoint.bucket,
          accessKeyId: trimmed(env.R2_ACCESS_KEY_ID),
          secretAccessKey: trimmed(env.R2_SECRET_ACCESS_KEY),
          publicBaseUrl: trimmed(env.R2_PUBLIC_BASE_URL).replace(/\/+$/, ''),
        }
      : null;

  let mediaDriver: MediaDriver;
  if (env.MEDIA_STORAGE_DRIVER === 'r2') {
    if (!r2) {
      throw new Error(
        'MEDIA_STORAGE_DRIVER=r2 requires R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.',
      );
    }
    mediaDriver = 'r2';
  } else if (env.MEDIA_STORAGE_DRIVER === 'local') {
    mediaDriver = 'local';
  } else {
    mediaDriver = r2 ? 'r2' : 'local';
  }

  const dashboardUsername = trimmed(env.DASHBOARD_USERNAME);
  const passwordFile = trimmed(env.DASHBOARD_PASSWORD_FILE);
  const dashboardPassword = passwordFile
    ? fs.readFileSync(resolveFromRoot(passwordFile), 'utf8').trim()
    : env.DASHBOARD_PASSWORD ?? '';
  if (!dashboardUsername || !dashboardPassword) {
    throw new Error('DASHBOARD_USERNAME and DASHBOARD_PASSWORD are required.');
  }
  if (isProduction && dashboardPassword === 'afolabi') {
    throw new Error('Change DASHBOARD_PASSWORD from the default before production.');
  }

  return {
    env: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    listenHost: trimmed(env.LISTEN_HOST) || (isProduction ? '127.0.0.1' : '0.0.0.0'),
    appUrl,
    appOrigin: new URL(appUrl).origin,
    eventTimezone: env.EVENT_TIMEZONE,
    expectedAttendance: env.EXPECTED_ATTENDANCE,
    initialHardCapacity,
    smtp: {
      host: env.SMTP_HOST ?? '',
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER ?? '',
      pass: env.SMTP_PASS ?? '',
      fromName: env.SMTP_FROM_NAME ?? 'Gift & Emmanuel 2026',
      fromEmail: env.SMTP_FROM_EMAIL ?? '',
      replyTo: env.SMTP_REPLY_TO ?? '',
    },
    brevo: env.BREVO_API_KEY && (env.BREVO_MAIL_FROM || env.BREVO_FROM_EMAIL)
      ? { apiKey: env.BREVO_API_KEY, fromEmail: env.BREVO_MAIL_FROM || env.BREVO_FROM_EMAIL.replace(/^.*<([^<>]+)>.*$/, '$1'), fromName: env.BREVO_FROM_NAME, replyTo: env.SMTP_REPLY_TO }
      : null,
    emailConfigured: Boolean((env.BREVO_API_KEY && (env.BREVO_MAIL_FROM || env.BREVO_FROM_EMAIL)) || (env.SMTP_HOST && env.SMTP_FROM_EMAIL)),
    database,
    mediaRoot: resolveFromRoot(env.MEDIA_STORAGE_PATH ?? './storage/media'),
    mediaDriver,
    mediaPublicUrls: env.MEDIA_PUBLIC_URLS && Boolean(r2?.publicBaseUrl),
    r2,
    mediaQuotaBytes: env.MEDIA_QUOTA_MB * 1024 * 1024,
    sessionSecret,
    outboxKey,
    guestUploadsEnabled: env.GUEST_UPLOADS_ENABLED,
    dashboardUsername,
    dashboardPassword,
    staffSessionHours: env.STAFF_SESSION_HOURS,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    migrationsDir: env.MIGRATIONS_DIR
      ? resolveFromRoot(env.MIGRATIONS_DIR)
      : path.join(repoRoot, 'migrations'),
    webDistPath: env.WEB_DIST_PATH
      ? resolveFromRoot(env.WEB_DIST_PATH)
      : path.join(repoRoot, 'apps', 'web', 'dist'),
    // Secure cookies require HTTPS, which is only guaranteed in production.
    // Keeping them non-Secure in development lets the Vite proxy on
    // http://localhost:5173 (and LAN phone testing) hold a session.
    secureCookies: isProduction && appUrl.startsWith('https://'),
    rateLimitsEnabled: env.NODE_ENV !== 'test',
    devMailDir: path.join(storageRoot, 'dev-mail'),
    backupDir: path.join(storageRoot, 'backups'),
    maxImageBytes: MAX_IMAGE_BYTES,
    maxVideoBytes: MAX_VIDEO_BYTES,
    maxUploadBatch: MAX_UPLOAD_BATCH,
  };
}

/** Local scratch directories. Object storage is used for durable media. */
export function ensureStorageDirs(config: Config): void {
  const dirs = [
    config.mediaRoot,
    path.join(config.mediaRoot, 'quarantine'),
    config.devMailDir,
    config.backupDir,
    storageRoot,
  ];
  if (config.mediaDriver === 'local') {
    dirs.push(
      path.join(config.mediaRoot, 'originals'),
      path.join(config.mediaRoot, 'variants'),
      path.join(config.mediaRoot, 'rejected'),
      path.join(config.mediaRoot, 'processing'),
    );
  }
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
