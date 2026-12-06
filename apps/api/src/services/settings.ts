import type { StaffSettings, WalkinMode } from '@ge2026/shared';
import { all, get, nowIso, run, type Db } from '../db.js';

export async function getSetting(db: Db, key: string): Promise<string | null> {
  const row = await get<{ value: string }>(db, 'SELECT value FROM event_settings WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setSetting(db: Db, key: string, value: string): Promise<void> {
  await run(
    db,
    `INSERT INTO event_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    value,
    nowIso(),
  );
}

export async function readSettings(db: Db): Promise<StaffSettings> {
  const rows = await all<{ key: string; value: string }>(
    db,
    'SELECT key, value FROM event_settings',
  );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const expected = Number(map.get('expected_attendance') ?? '250');
  const hardRaw = (map.get('hard_capacity') ?? '').trim();
  const hard = hardRaw === '' ? null : Number(hardRaw);
  return {
    hardCapacity: hard === null || Number.isNaN(hard) || hard <= 0 ? null : hard,
    warnThreshold: Number(map.get('warn_threshold') ?? String(expected)),
    expectedAttendance: Number.isFinite(expected) ? expected : 250,
    walkinMode: (map.get('walkin_mode') ?? 'organiser') as WalkinMode,
    rsvpOpen: (map.get('rsvp_open') ?? 'true') === 'true',
    companionMaxRequest: Number(map.get('companion_max_request') ?? '5'),
    reportAutoUnpublish: (map.get('report_auto_unpublish') ?? 'false') === 'true',
  };
}

/** Confirmed individuals for invited parties (primary + approved companions). */
export async function confirmedHeadcount(db: Db): Promise<number> {
  const row = await get<{ n: number }>(
    db,
    `SELECT COALESCE(SUM(1 + approved_companions), 0) AS n
     FROM parties WHERE kind = 'guest' AND attendance_status = 'confirmed'`,
  );
  return Number(row?.n ?? 0);
}

/** Approved walk-in individuals (already inside the capacity envelope). */
export async function approvedWalkinHeadcount(db: Db): Promise<number> {
  const row = await get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM attendees WHERE type = 'walkin' AND approval_status = 'approved'`,
  );
  return Number(row?.n ?? 0);
}

export async function admissionHeadcount(db: Db): Promise<number> {
  return (await confirmedHeadcount(db)) + (await approvedWalkinHeadcount(db));
}
