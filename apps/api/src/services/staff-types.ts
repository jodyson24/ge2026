import type { StaffRole } from '@ge2026/shared';
import { all, type Db } from '../db.js';

export interface StaffActor {
  id: string;
  label: string;
  role: StaffRole;
}

export async function activeCompanionNames(db: Db, partyId: string): Promise<string[]> {
  const rows = await all<{ name: string }>(
    db,
    `SELECT name FROM attendees
     WHERE party_id = ? AND type = 'companion' AND approval_status = 'approved'
     ORDER BY created_at, id`,
    partyId,
  );
  return rows.map((row) => row.name);
}
