import { EVENT, type SummaryMetrics } from '@ge2026/shared';
import { get, nowIso, type Db } from '../db.js';
import {
  approvedWalkinHeadcount,
  confirmedHeadcount,
  readSettings,
} from './settings.js';

async function count(
  db: Db,
  sql: string,
  ...params: Array<string | number | null>
): Promise<number> {
  const row = await get<{ n: number }>(db, sql, ...params);
  return Number(row?.n ?? 0);
}

export async function staffSummary(db: Db): Promise<SummaryMetrics> {
  const settings = await readSettings(db);
  const confirmedIndividuals = await confirmedHeadcount(db);
  const walkIns = await approvedWalkinHeadcount(db);
  const checkedInInvited = await count(
    db,
    `SELECT COUNT(*) AS n FROM current_admissions ca
     JOIN attendees a ON a.id = ca.attendee_id
     WHERE a.type IN ('primary', 'companion')`,
  );
  const checkedInWalkIns = await count(
    db,
    `SELECT COUNT(*) AS n FROM current_admissions ca
     JOIN attendees a ON a.id = ca.attendee_id
     WHERE a.type = 'walkin'`,
  );
  const checkedInIndividuals = checkedInInvited + checkedInWalkIns;
  const head = confirmedIndividuals + walkIns;
  const pendingCompanionRequests = await count(
    db,
    `SELECT COUNT(*) AS n FROM attendees a
     JOIN parties p ON p.id = a.party_id
     WHERE a.type = 'companion' AND a.approval_status = 'pending'
       AND p.attendance_status IN ('confirmed', 'capacity_waitlisted')`,
  );

  return {
    invitedParties: await count(
      db,
      `SELECT COUNT(*) AS n FROM parties WHERE kind = 'guest' AND attendance_status = 'confirmed'`,
    ),
    confirmedIndividuals,
    approvedCompanions: await count(
      db,
      `SELECT COALESCE(SUM(approved_companions), 0) AS n FROM parties
       WHERE kind = 'guest' AND attendance_status = 'confirmed'`,
    ),
    checkedInIndividuals,
    checkedInInvited,
    checkedInWalkIns,
    remainingIndividuals: Math.max(0, head - checkedInIndividuals),
    pendingCompanionRequests,
    walkIns,
    declined: await count(
      db,
      `SELECT COUNT(*) AS n FROM parties WHERE kind = 'guest' AND attendance_status = 'declined'`,
    ),
    waitlisted: await count(
      db,
      `SELECT COUNT(*) AS n FROM parties WHERE kind = 'guest' AND attendance_status = 'capacity_waitlisted'`,
    ),
    hardCapacity: settings.hardCapacity,
    warnThreshold: settings.warnThreshold,
    expectedAttendance: settings.expectedAttendance,
    capacityReached: settings.hardCapacity !== null && head >= settings.hardCapacity,
    capacityWarning: settings.warnThreshold > 0 && head >= settings.warnThreshold,
    generatedAt: nowIso(),
  };
}

export async function publicCapacityState(db: Db): Promise<{
  accepting: 'confirmed' | 'waitlist';
  rsvpOpen: boolean;
}> {
  const settings = await readSettings(db);
  const head = (await confirmedHeadcount(db)) + (await approvedWalkinHeadcount(db));
  return {
    accepting:
      settings.hardCapacity !== null && head >= settings.hardCapacity ? 'waitlist' : 'confirmed',
    rsvpOpen: settings.rsvpOpen,
  };
}

export const EVENT_GALLERY_CONSENT = EVENT.gallery.consent;
