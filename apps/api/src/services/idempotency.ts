import { get, nowIso, run, type Db } from '../db.js';

/**
 * Replays the stored response for a repeated Idempotency-Key within a scope.
 * Mutations must be safe to re-run only through this guard.
 */
export async function withIdempotency<T>(
  db: Db,
  scope: string,
  key: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const trimmed = key?.trim();
  if (!trimmed) return fn();
  const fullKey = `${scope}:${trimmed}`;
  const existing = await get<{ response_json: string }>(
    db,
    'SELECT response_json FROM idempotency_keys WHERE key = ?',
    fullKey,
  );
  if (existing) return JSON.parse(existing.response_json) as T;

  const result = await fn();
  await run(
    db,
    `INSERT INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO NOTHING`,
    fullKey,
    scope,
    JSON.stringify(result),
    nowIso(),
  );
  return result;
}
