import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import pg from 'pg';
import request from 'supertest';
import type { RsvpInput } from '@ge2026/shared';
import { createApp } from '../src/app.js';
import { ensureStorageDirs, loadConfig, type Config } from '../src/config.js';
import { connectDatabase, migrate, nowIso, run, tx, type Db } from '../src/db.js';
import { newId } from '../src/lib/tokens.js';
import { repoRoot } from '../src/paths.js';

export interface TestContext {
  app: Express;
  db: Db;
  config: Config;
  dir: string;
  close: () => Promise<void>;
}

let schemaCounter = 0;

/**
 * Tests run against a real PostgreSQL server using a throwaway schema. Set
 * TEST_DATABASE_URL to point at a disposable database; otherwise the configured
 * POSTGRESQL_DATABASE_URL is used and only the random test schema is touched.
 * No Docker is involved.
 */
export function testDatabaseUrl(): string {
  const url = (
    process.env.TEST_DATABASE_URL ||
    process.env.POSTGRESQL_DATABASE_URL ||
    process.env.DATABASE_URL ||
    ''
  ).trim();
  if (!url) {
    throw new Error(
      'Tests need PostgreSQL. Set TEST_DATABASE_URL to a disposable database, or POSTGRESQL_DATABASE_URL to a server where the suite may create and drop a random schema.',
    );
  }
  return url;
}

export async function createTestContext(
  overrides: NodeJS.ProcessEnv = {},
): Promise<TestContext> {
  const baseUrl = testDatabaseUrl();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge2026-test-'));
  schemaCounter += 1;
  const schema = `ge2026_test_${process.pid}_${schemaCounter}_${Date.now().toString(36)}`;

  // Resolve TLS (and strip sslmode) exactly as the app would, so the admin
  // connection can create the schema on a hosted PostgreSQL server.
  const baseConfig = loadConfig({
    NODE_ENV: 'test',
    POSTGRESQL_DATABASE_URL: baseUrl,
    DATABASE_URL: '',
  });
  const admin = new pg.Pool({
    connectionString: baseConfig.database.url,
    ssl: baseConfig.database.ssl,
    max: 2,
  });
  await admin.query(`CREATE SCHEMA "${schema}"`);

  const config = loadConfig({
    NODE_ENV: 'test',
    APP_URL: 'http://localhost:4000',
    POSTGRESQL_DATABASE_URL: baseUrl,
    DATABASE_URL: '',
    DATABASE_SCHEMA: schema,
    MEDIA_STORAGE_DRIVER: 'local',
    MEDIA_STORAGE_PATH: path.join(dir, 'media'),
    R2_ENDPOINT: '',
    R2_ACCESS_KEY_ID: '',
    R2_SECRET_ACCESS_KEY: '',
    BREVO_API_KEY: '',
    BREVO_MAIL_FROM: '',
    BREVO_FROM_EMAIL: '',
    GUEST_UPLOADS_ENABLED: 'true',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    OUTBOX_ENCRYPTION_KEY: 'test-outbox-key-0123456789abcdef',
    DASHBOARD_USERNAME: 'afolabi',
    DASHBOARD_PASSWORD: 'afolabi',
    MIGRATIONS_DIR: path.join(repoRoot, 'migrations'),
    WEB_DIST_PATH: path.join(dir, 'missing-web-dist'),
    ...overrides,
  });
  ensureStorageDirs(config);
  const db = await connectDatabase(config.database);
  await migrate(db, config.migrationsDir);

  return {
    app: createApp(db, config),
    db,
    config,
    dir,
    async close() {
      await db.pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface LoginResult {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  sessionId: string;
}

export async function login(
  ctx: TestContext,
  credentials: { username?: string; password?: string } = {},
): Promise<LoginResult> {
  const agent = request.agent(ctx.app);
  const res = await agent
    .post('/api/v1/staff/session')
    .send({
      username: credentials.username ?? ctx.config.dashboardUsername,
      password: credentials.password ?? ctx.config.dashboardPassword,
    })
    .expect(201);
  const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  const csrfCookie = cookies.find((cookie) => cookie.startsWith('ge_csrf='));
  if (!csrfCookie) throw new Error('CSRF cookie was not set by the session exchange.');
  const csrf = decodeURIComponent(csrfCookie.split(';')[0]!.slice('ge_csrf='.length));
  const latest = await ctx.db.pool.query(
    'SELECT id FROM staff_sessions ORDER BY created_at DESC LIMIT 1',
  );
  const sessionId = latest.rows[0]?.id as string | undefined;
  if (!sessionId) throw new Error('Staff session was not persisted.');
  return { agent, csrf, sessionId };
}

export function rsvpBody(overrides: Partial<RsvpInput> = {}): RsvpInput {
  return {
    fullName: 'Test Guest',
    email: 'test.guest@example.test',
    phone: '0803 555 0100',
    attending: true,
    companionCount: 0,
    companionNames: [],
    privacyAck: true,
    whatsappConsent: false,
    ...overrides,
  };
}

export function passTokenFrom(passUrl: string | null | undefined): string {
  if (!passUrl) throw new Error('Expected a pass URL.');
  const token = passUrl.split('/pass/')[1];
  if (!token) throw new Error(`Unexpected pass URL: ${passUrl}`);
  return token;
}

export async function insertInvitation(
  db: Db,
  args: { label: string; email?: string | null; phone?: string | null; allowance: number },
): Promise<string> {
  const id = newId();
  const now = nowIso();
  await run(
    db,
    `INSERT INTO invitations (id, label, email_norm, phone_norm, allowance, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    id,
    args.label,
    args.email ? args.email.trim().toLowerCase() : null,
    args.phone ?? null,
    args.allowance,
    now,
    now,
  );
  return id;
}

/**
 * Bulk fixture used for volume testing. Creates confirmed parties whose
 * approved headcount (primary + companions) sums to `target`.
 */
export async function seedParties(
  db: Db,
  options: { parties: number; target: number },
): Promise<number> {
  const { parties, target } = options;
  const base = Math.floor(target / parties);
  const remainder = target % parties;
  let total = 0;

  // Batch the inserts: hosted PostgreSQL can be ~200 ms away per statement, so
  // 350 individual inserts would dominate the test runtime.
  const partyRows: SqlParam[][] = [];
  const attendeeRows: SqlParam[][] = [];
  for (let i = 0; i < parties; i += 1) {
    const size = base + (i < remainder ? 1 : 0);
    const companions = Math.max(0, size - 1);
    const now = nowIso();
    const partyId = newId();
    const email = `bulk.guest${i}@example.test`;
    const phone = `+234811${String(i).padStart(7, '0')}`;
    partyRows.push([
      partyId,
      'guest',
      null,
      `Bulk Guest ${i + 1}`,
      email,
      email,
      phone,
      phone,
      'confirmed',
      companions,
      companions,
      JSON.stringify(Array.from({ length: companions }, (_, n) => `Companion ${n + 1}`)),
      now,
      null,
      null,
      null,
      null,
      now,
      now,
    ]);
    attendeeRows.push([newId(), partyId, `Bulk Guest ${i + 1}`, 'primary', 'approved', now]);
    for (let n = 0; n < companions; n += 1) {
      attendeeRows.push([newId(), partyId, `Companion ${n + 1}`, 'companion', 'approved', now]);
    }
    total += size;
  }

  await tx(db, async () => {
    await insertRows(
      db,
      'parties',
      [
        'id',
        'kind',
        'invitation_id',
        'name',
        'email',
        'email_norm',
        'phone',
        'phone_norm',
        'attendance_status',
        'requested_companions',
        'approved_companions',
        'companion_names',
        'privacy_ack_at',
        'whatsapp_consent_at',
        'email_verified_at',
        'notes',
        'walkin_reason',
        'created_at',
        'updated_at',
      ],
      partyRows,
    );
    await insertRows(
      db,
      'attendees',
      ['id', 'party_id', 'name', 'type', 'approval_status', 'created_at'],
      attendeeRows,
    );
  });
  return total;
}

/** Inserts rows in batches to keep hosted-database round trips low. */
async function insertRows(
  db: Db,
  table: string,
  columns: string[],
  rows: SqlParam[][],
  batchSize = 50,
): Promise<void> {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const tuple = `(${columns.map(() => '?').join(', ')})`;
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${batch
      .map(() => tuple)
      .join(', ')}`;
    await run(db, sql, ...batch.flat());
  }
}
