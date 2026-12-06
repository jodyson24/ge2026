import {
  maskEmail,
  maskPhone,
  type AttendeeView,
  type PartyDetail,
  type PatchPartyInput,
  type StaffGuestRow,
} from '@ge2026/shared';
import type { Config } from '../config.js';
import {
  all,
  get,
  nowIso,
  run,
  txAdmissions,
  type Db,
  type SqlParam,
} from '../db.js';
import { errors } from '../http/errors.js';
import { audit } from './audit.js';
import { queueNotification } from './outbox.js';
import {
  activePassForParty,
  decryptPassToken,
  issuePass,
  partyRef,
  revokePassesForParty,
  type PartyRow,
} from './passes.js';
import { approvedWalkinHeadcount, confirmedHeadcount, readSettings } from './settings.js';
import { activeCompanionNames, type StaffActor } from './staff-types.js';

export interface AttendeeRow {
  id: string;
  party_id: string;
  name: string;
  type: 'primary' | 'companion' | 'walkin';
  approval_status: 'approved' | 'pending' | 'rejected' | 'cancelled';
  created_at: string;
  checked_in_at: string | null;
}

export async function loadParty(db: Db, partyId: string): Promise<PartyRow> {
  const party = await get<PartyRow>(db, 'SELECT * FROM parties WHERE id = ?', partyId);
  if (!party) throw errors.notFound('Guest not found.');
  return party;
}

export async function partyAttendees(db: Db, partyId: string): Promise<AttendeeRow[]> {
  return all<AttendeeRow>(
    db,
    `SELECT a.*, ca.checked_in_at
     FROM attendees a
     LEFT JOIN current_admissions ca ON ca.attendee_id = a.id
     WHERE a.party_id = ?
     ORDER BY CASE a.type WHEN 'primary' THEN 0 WHEN 'companion' THEN 1 ELSE 2 END, a.created_at`,
    partyId,
  );
}

export async function partyDetail(db: Db, partyId: string): Promise<PartyDetail> {
  const party = await loadParty(db, partyId);
  const attendees = await partyAttendees(db, partyId);
  const pass = await get<{
    id: string;
    created_at: string;
    revoked_at: string | null;
    expires_at: string | null;
  }>(
    db,
    'SELECT id, created_at, revoked_at, expires_at FROM passes WHERE party_id = ? ORDER BY created_at DESC LIMIT 1',
    partyId,
  );

  const views: AttendeeView[] = attendees.map((attendee) => ({
    id: attendee.id,
    name: attendee.name,
    type: attendee.type,
    approvalStatus: attendee.approval_status,
    admitted: attendee.checked_in_at !== null,
    admittedAt: attendee.checked_in_at,
  }));

  return {
    id: party.id,
    ref: partyRef(party.id),
    kind: party.kind,
    name: party.name,
    emailMasked: maskEmail(party.email_norm),
    phoneMasked: maskPhone(party.phone_norm),
    attendanceStatus: party.attendance_status,
    requestedCompanions: party.requested_companions,
    approvedCompanions: party.approved_companions,
    attendees: views,
    pass: pass
      ? {
          id: pass.id,
          createdAt: pass.created_at,
          revokedAt: pass.revoked_at,
          expiresAt: pass.expires_at,
        }
      : null,
    checkedInCount: views.filter((attendee) => attendee.admitted).length,
    createdAt: party.created_at,
    notes: party.notes,
    walkinReason: party.walkin_reason,
  };
}

interface GuestListRow {
  id: string;
  kind: 'guest' | 'walkin';
  name: string;
  attendance_status: PartyDetail['attendanceStatus'];
  requested_companions: number;
  approved_companions: number;
  created_at: string;
  email_norm: string | null;
  phone_norm: string | null;
  approved_count: number;
  checked_in_count: number;
  latest_pass_revoked_at: string | null;
  latest_pass_id: string | null;
}

const GUEST_SELECT = `
  SELECT p.id, p.kind, p.name, p.attendance_status, p.requested_companions, p.approved_companions,
         p.created_at, p.email_norm, p.phone_norm,
         (SELECT COUNT(*) FROM attendees a WHERE a.party_id = p.id AND a.approval_status = 'approved') AS approved_count,
         (SELECT COUNT(*) FROM current_admissions ca WHERE ca.party_id = p.id) AS checked_in_count,
         (SELECT revoked_at FROM passes ps WHERE ps.party_id = p.id ORDER BY created_at DESC LIMIT 1) AS latest_pass_revoked_at,
         (SELECT id FROM passes ps WHERE ps.party_id = p.id ORDER BY created_at DESC LIMIT 1) AS latest_pass_id
  FROM parties p
`;

function mapGuestRow(row: GuestListRow): StaffGuestRow {
  return {
    id: row.id,
    ref: partyRef(row.id),
    name: row.name,
    attendanceStatus: row.attendance_status,
    approvedCompanions: row.approved_companions,
    requestedCompanions: row.requested_companions,
    checkedIn: row.checked_in_count,
    partySize: row.approved_count,
    phoneMasked: maskPhone(row.phone_norm),
    emailMasked: maskEmail(row.email_norm),
    passRevoked: row.latest_pass_id !== null && row.latest_pass_revoked_at !== null,
    createdAt: row.created_at,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export async function searchParties(
  db: Db,
  query: string,
  limit = 40,
): Promise<StaffGuestRow[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const text = `%${escapeLike(trimmed)}%`;
  const digits = trimmed.replace(/\D/g, '');
  const ref = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

  const params: SqlParam[] = [text];
  let where = `p.name ILIKE ? ESCAPE '\\'`;
  if (digits.length >= 3) {
    where += ` OR p.phone_norm LIKE ?`;
    params.push(`%${digits}`);
  }
  if (ref.length >= 4) {
    where += ` OR upper(substr(replace(p.id, '-', ''), 1, 8)) = ?`;
    params.push(ref);
  }
  params.push(limit);

  const rows = await all<GuestListRow>(
    db,
    `${GUEST_SELECT} WHERE ${where} ORDER BY lower(p.name) LIMIT ?`,
    ...params,
  );
  return rows.map(mapGuestRow);
}

export async function listParties(
  db: Db,
  options: { status?: string | null; query?: string | null; page?: number; pageSize?: number },
): Promise<{ rows: StaffGuestRow[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 50));
  const params: SqlParam[] = [];
  const clauses: string[] = [];

  if (options.status && options.status !== 'all') {
    clauses.push('p.attendance_status = ?');
    params.push(options.status);
  }
  if (options.query && options.query.trim().length >= 2) {
    const text = `%${escapeLike(options.query.trim())}%`;
    const digits = options.query.replace(/\D/g, '');
    let search = `(p.name ILIKE ? ESCAPE '\\'`;
    params.push(text);
    if (digits.length >= 3) {
      search += ` OR p.phone_norm LIKE ?`;
      params.push(`%${digits}`);
    }
    search += ')';
    clauses.push(search);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const totalRow = await get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM parties p ${where}`,
    ...params,
  );
  const rows = await all<GuestListRow>(
    db,
    `${GUEST_SELECT} ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  );
  return { rows: rows.map(mapGuestRow), total: Number(totalRow?.n ?? 0), page, pageSize };
}

function companionNamesFrom(party: PartyRow): string[] {
  try {
    const parsed = JSON.parse(party.companion_names);
    return Array.isArray(parsed) ? parsed.map((value) => String(value)) : [];
  } catch {
    return [];
  }
}

export interface PatchResult {
  party: PartyDetail;
  passUrl: string | null;
}

export async function patchParty(
  db: Db,
  config: Config,
  partyId: string,
  patch: PatchPartyInput,
  actor: StaffActor,
): Promise<PatchResult> {
  return txAdmissions(db, async () => {
    const party = await loadParty(db, partyId);
    if (party.kind !== 'guest') {
      throw errors.validation('Walk-ins are managed from the walk-in tool.');
    }
    const settings = await readSettings(db);
    const newStatus = patch.attendanceStatus ?? party.attendance_status;

    if (
      patch.approvedCompanions !== undefined &&
      patch.approvedCompanions > party.requested_companions
    ) {
      throw errors.validation('Approved companions cannot exceed the number requested.');
    }

    const approved =
      newStatus === 'confirmed'
        ? Math.min(
            patch.approvedCompanions ?? party.approved_companions,
            party.requested_companions,
          )
        : 0;

    const admissions = await all<{ attendee_id: string }>(
      db,
      'SELECT attendee_id FROM current_admissions WHERE party_id = ?',
      partyId,
    );
    const admitted = new Set(admissions.map((row) => row.attendee_id));

    if (newStatus === 'confirmed') {
      const otherHead =
        (await confirmedHeadcount(db)) -
        (party.attendance_status === 'confirmed' ? 1 + party.approved_companions : 0) +
        (await approvedWalkinHeadcount(db));
      if (
        settings.hardCapacity !== null &&
        otherHead + 1 + approved > settings.hardCapacity &&
        patch.overrideCapacity !== true
      ) {
        throw errors.conflict(
          'CAPACITY_REACHED',
          `Confirming this party would exceed the hard capacity of ${settings.hardCapacity}. Increase capacity explicitly or use an override.`,
        );
      }
    }

    const attendees = await partyAttendees(db, partyId);
    const primary = attendees.find((attendee) => attendee.type === 'primary');
    let companions = attendees.filter((attendee) => attendee.type === 'companion');

    if (newStatus !== 'confirmed' && approved < party.approved_companions) {
      const alreadyApproved = companions.filter((c) => c.approval_status === 'approved');
      const wouldRemove = alreadyApproved.slice(approved);
      if (wouldRemove.some((c) => admitted.has(c.id))) {
        throw errors.conflict(
          'ALREADY_ADMITTED',
          'A companion who would lose approval has already been checked in. Reverse that check-in first.',
        );
      }
    }

    const now = nowIso();
    if (!primary && newStatus !== 'declined') {
      await run(
        db,
        `INSERT INTO attendees (id, party_id, name, type, approval_status, created_at)
         VALUES (?, ?, ?, 'primary', ?, ?)`,
        globalThis.crypto.randomUUID(),
        partyId,
        party.name,
        newStatus === 'confirmed' ? 'approved' : 'pending',
        now,
      );
    } else if (primary) {
      const approval =
        newStatus === 'confirmed' ? 'approved' : newStatus === 'capacity_waitlisted' ? 'pending' : 'cancelled';
      await run(db, 'UPDATE attendees SET approval_status = ? WHERE id = ?', approval, primary.id);
    }

    const names = companionNamesFrom(party);
    if (companions.length < party.requested_companions) {
      const toCreate = party.requested_companions - companions.length;
      for (let i = 0; i < toCreate; i += 1) {
        const slot = companions.length + i;
        await run(
          db,
          `INSERT INTO attendees (id, party_id, name, type, approval_status, created_at)
           VALUES (?, ?, ?, 'companion', 'pending', ?)`,
          globalThis.crypto.randomUUID(),
          partyId,
          names[slot] ?? `Companion ${slot + 1}`,
          now,
        );
      }
      companions = await all<AttendeeRow>(
        db,
        `SELECT a.*, ca.checked_in_at FROM attendees a
         LEFT JOIN current_admissions ca ON ca.attendee_id = a.id
         WHERE a.party_id = ? AND a.type = 'companion' ORDER BY a.created_at, a.id`,
        partyId,
      );
    }

    for (const [index, companion] of companions.entries()) {
      const approval =
        newStatus === 'confirmed'
          ? index < approved
            ? 'approved'
            : 'pending'
          : newStatus === 'capacity_waitlisted'
            ? 'pending'
            : 'cancelled';
      if (companion.approval_status !== approval) {
        await run(db, 'UPDATE attendees SET approval_status = ? WHERE id = ?', approval, companion.id);
      }
    }

    await run(
      db,
      `UPDATE parties SET attendance_status = ?, approved_companions = ?, notes = COALESCE(?, notes),
       updated_at = ? WHERE id = ?`,
      newStatus,
      newStatus === 'confirmed' ? approved : party.approved_companions,
      patch.notes ?? null,
      now,
      partyId,
    );

    let passUrl: string | null = null;
    if (newStatus === 'confirmed') {
      const active = await activePassForParty(db, partyId);
      const token = active
        ? decryptPassToken(config, active)
        : (await issuePass(db, config, partyId)).token;
      passUrl = `${config.appUrl}/pass/${token}`;
    } else {
      await revokePassesForParty(db, partyId);
    }

    const becameConfirmed =
      newStatus === 'confirmed' && party.attendance_status !== 'confirmed';
    const companionsIncreased =
      newStatus === 'confirmed' && approved > party.approved_companions;
    const becameWaitlisted =
      newStatus === 'capacity_waitlisted' && party.attendance_status !== 'capacity_waitlisted';

    if (party.email && passUrl) {
      const approvedNames = await activeCompanionNames(db, partyId);
      if (becameConfirmed) {
        await queueNotification(db, config, {
          kind: 'rsvp_confirmed',
          partyId,
          toEmail: party.email,
          data: {
            name: party.name,
            passUrl,
            partySize: 1 + approved,
            companions: approvedNames,
          },
        });
      } else if (companionsIncreased) {
        await queueNotification(db, config, {
          kind: 'companion_updated',
          partyId,
          toEmail: party.email,
          data: {
            name: party.name,
            passUrl,
            partySize: 1 + approved,
            companions: approvedNames,
            approvedCompanions: approved,
            pendingCompanions: Math.max(0, party.requested_companions - approved),
          },
        });
      }
    } else if (becameWaitlisted && party.email) {
      await queueNotification(db, config, {
        kind: 'rsvp_waitlisted',
        partyId,
        toEmail: party.email,
        data: { name: party.name },
      });
    }

    await audit(db, {
      actorType: 'staff',
      actorId: actor.id,
      action: 'party.update',
      targetType: 'party',
      targetId: partyId,
      detail: {
        before: {
          status: party.attendance_status,
          approved: party.approved_companions,
          notes: party.notes,
        },
        after: { status: newStatus, approved, notes: patch.notes ?? party.notes },
        overrideCapacity: patch.overrideCapacity === true,
        staffLabel: actor.label,
      },
    });

    return { party: await partyDetail(db, partyId), passUrl };
  });
}
