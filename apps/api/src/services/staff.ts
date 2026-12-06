import crypto from 'node:crypto';
import type { Config } from '../config.js';
import { addHours, get, nowIso, run, type Db } from '../db.js';
import { errors } from '../http/errors.js';
import { newId, newToken, sha256 } from '../lib/tokens.js';

export const STAFF_COOKIE = 'ge_staff';
export const CSRF_COOKIE = 'ge_csrf';

export interface StaffSessionRow {
  id: string;
  token_hash: string;
  username: string;
  label: string;
  role: 'organiser' | 'gate';
  csrf_secret: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string | null;
}

function digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time comparison that does not leak the length of either value. */
function safeCompare(a: string, b: string): boolean {
  return crypto.timingSafeEqual(digest(a), digest(b));
}

/**
 * The couple, planner and gate team share one dashboard login. The password is
 * read from the server environment only; nothing is stored in the database.
 */
export function verifyDashboardCredentials(
  config: Config,
  usernameRaw: string,
  passwordRaw: string,
): boolean {
  const username = usernameRaw.trim();
  if (!username || !passwordRaw) return false;
  const userOk = safeCompare(username.toLowerCase(), config.dashboardUsername.toLowerCase());
  const passOk = safeCompare(passwordRaw, config.dashboardPassword);
  return userOk && passOk;
}

export async function createStaffSession(
  db: Db,
  config: Config,
  username: string,
): Promise<{ sessionToken: string; csrf: string; session: StaffSessionRow }> {
  const sessionToken = newToken(32);
  const csrf = newToken(24);
  const now = nowIso();
  const expiresAt = addHours(now, config.staffSessionHours);
  const sessionId = newId();
  const label = username.trim() || config.dashboardUsername;

  await run(
    db,
    `INSERT INTO staff_sessions
       (id, token_hash, username, label, role, csrf_secret, expires_at, revoked_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, 'organiser', ?, ?, NULL, ?, ?)`,
    sessionId,
    sha256(sessionToken),
    label,
    label,
    csrf,
    expiresAt,
    now,
    now,
  );
  const session = await get<StaffSessionRow>(
    db,
    'SELECT * FROM staff_sessions WHERE id = ?',
    sessionId,
  );
  if (!session) throw errors.internal();
  return { sessionToken, csrf, session };
}

export async function findStaffSession(
  db: Db,
  rawToken: string,
): Promise<StaffSessionRow | undefined> {
  const session = await get<StaffSessionRow>(
    db,
    'SELECT * FROM staff_sessions WHERE token_hash = ?',
    sha256(rawToken),
  );
  if (!session) return undefined;
  if (session.revoked_at) return undefined;
  if (new Date(session.expires_at).getTime() <= Date.now()) return undefined;
  return session;
}

export async function touchStaffSession(db: Db, sessionId: string): Promise<void> {
  await run(db, 'UPDATE staff_sessions SET last_seen_at = ? WHERE id = ?', nowIso(), sessionId);
}

export async function revokeStaffSession(db: Db, sessionId: string): Promise<boolean> {
  const result = await run(
    db,
    'UPDATE staff_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
    nowIso(),
    sessionId,
  );
  return result.changes > 0;
}

export function expiryFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}
