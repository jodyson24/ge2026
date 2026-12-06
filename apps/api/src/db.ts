import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import type { DatabaseConfig } from './config.js';

const { Pool } = pg;

/** Parameters accepted by the query helpers. */
export type SqlParam = string | number | boolean | null | Buffer | Date | undefined;

export interface Db {
  pool: pg.Pool;
  schema: string | null;
}

export interface RunResult {
  /** Number of rows affected (kept name-compatible with the previous driver). */
  changes: number;
  rowCount: number;
}

const txStore = new AsyncLocalStorage<pg.PoolClient>();

// PostgreSQL returns bigint/numeric as strings to avoid precision loss. Every
// bigint we read here is a COUNT or SUM of a small integer column, so mapping
// them to numbers keeps the existing DTO contracts intact.
pg.types.setTypeParser(20, (value: string) => Number(value));
pg.types.setTypeParser(1700, (value: string) => Number(value));

/** Converts `?` placeholders into PostgreSQL `$n` placeholders. */
export function toPgPlaceholders(sql: string): string {
  let out = '';
  let index = 0;
  let counter = 0;
  let inSingle = false;
  let inDouble = false;
  while (index < sql.length) {
    const ch = sql[index] as string;
    if (inSingle) {
      out += ch;
      if (ch === "'") {
        if (sql[index + 1] === "'") {
          out += "'";
          index += 2;
          continue;
        }
        inSingle = false;
      }
      index += 1;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      index += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      index += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      index += 1;
      continue;
    }
    if (ch === '?') {
      counter += 1;
      out += `$${counter}`;
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

function clientFor(db: Db): pg.Pool | pg.PoolClient {
  return txStore.getStore() ?? db.pool;
}

export async function connectDatabase(config: DatabaseConfig): Promise<Db> {
  const pool = new Pool({
    connectionString: config.url,
    max: config.poolMax,
    ssl: config.ssl,
    application_name: 'ge2026',
    options: config.schema ? `-c search_path=${config.schema}` : undefined,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  // Surface authentication/TLS problems at startup rather than on first request.
  const probe = await pool.connect();
  probe.release();
  return { pool, schema: config.schema };
}

export async function closeDatabase(db: Db): Promise<void> {
  await db.pool.end();
}

export async function all<T>(db: Db, sql: string, ...params: SqlParam[]): Promise<T[]> {
  const result = await clientFor(db).query(
    toPgPlaceholders(sql),
    params.length > 0 ? (params as unknown[]) : undefined,
  );
  return result.rows as unknown as T[];
}

export async function get<T>(db: Db, sql: string, ...params: SqlParam[]): Promise<T | undefined> {
  const rows = await all<T>(db, sql, ...params);
  return rows[0];
}

export async function run(db: Db, sql: string, ...params: SqlParam[]): Promise<RunResult> {
  const result = await clientFor(db).query(
    toPgPlaceholders(sql),
    params.length > 0 ? (params as unknown[]) : undefined,
  );
  const changes = result.rowCount ?? 0;
  return { changes, rowCount: changes };
}

/** Executes a (possibly multi-statement) SQL script without parameters. */
export async function exec(db: Db, sql: string): Promise<void> {
  await clientFor(db).query(sql);
}

export interface TxOptions {
  /** Take a transaction-scoped advisory lock, serialising capacity/check-in writes. */
  lock?: 'admissions' | 'media';
}

const LOCK_KEYS: Record<NonNullable<TxOptions['lock']>, number> = {
  admissions: 72_269_001,
  media: 72_269_002,
};

export async function tx<T>(
  db: Db,
  fn: () => Promise<T> | T,
  options: TxOptions = {},
): Promise<T> {
  // Nested calls join the surrounding transaction instead of opening a second one.
  if (txStore.getStore()) return fn();

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    if (options.lock) {
      await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEYS[options.lock]]);
    }
    const value = await txStore.run(client, async () => fn());
    await client.query('COMMIT');
    return value;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Connection already unusable; the pool will discard it.
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Alias used by capacity-sensitive writes (RSVP, check-in, walk-ins). */
export function txAdmissions<T>(db: Db, fn: () => Promise<T> | T): Promise<T> {
  return tx(db, fn, { lock: 'admissions' });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function addMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

export function addHours(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString();
}

/** PostgreSQL unique-violation / foreign-key helpers. */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

export function isForeignKeyViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23503';
}

export async function migrate(db: Db, migrationsDir: string): Promise<string[]> {
  await exec(
    db,
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL
     )`,
  );
  const applied = new Set(
    (await all<{ name: string }>(db, 'SELECT name FROM schema_migrations')).map((row) => row.name),
  );
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await tx(db, async () => {
      await exec(db, sql);
      await run(db, 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', file, nowIso());
    });
    newlyApplied.push(file);
  }
  return newlyApplied;
}
