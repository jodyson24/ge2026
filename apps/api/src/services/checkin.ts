import {
  normalisePhone,
  type CheckinInput,
  type CheckinOutcome,
  type CheckinResult,
  type WalkinInput,
  type WalkinResult,
} from '@ge2026/shared';
import { all, get, nowIso, run, txAdmissions, type Db } from '../db.js';
import { ApiError, errors } from '../http/errors.js';
import { newId } from '../lib/tokens.js';
import { audit } from './audit.js';
import { loadParty, partyAttendees, partyDetail } from './parties.js';
import { admissionHeadcount, readSettings } from './settings.js';
import type { StaffActor } from './staff-types.js';

export interface CheckinEventRow {
  id: string;
  attendee_id: string;
  party_id: string;
  action: 'check_in' | 'reverse';
  staff_id: string;
  staff_label: string | null;
  idempotency_key: string | null;
  reason: string | null;
  created_at: string;
}

async function checkinCounts(
  db: Db,
  partyId: string,
): Promise<{ partySize: number; checkedIn: number }> {
  const size = await get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM attendees WHERE party_id = ? AND approval_status = 'approved'`,
    partyId,
  );
  const checked = await get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM current_admissions WHERE party_id = ?',
    partyId,
  );
  return { partySize: Number(size?.n ?? 0), checkedIn: Number(checked?.n ?? 0) };
}

async function buildResult(
  db: Db,
  partyId: string,
  results: CheckinOutcome[],
): Promise<CheckinResult> {
  const counts = await checkinCounts(db, partyId);
  return {
    partyId,
    results,
    checkedInCount: counts.checkedIn,
    partySize: counts.partySize,
    remaining: Math.max(0, counts.partySize - counts.checkedIn),
  };
}

export async function checkInParty(
  db: Db,
  input: CheckinInput,
  actor: StaffActor,
): Promise<CheckinResult> {
  return txAdmissions(db, async () => {
    const party = await loadParty(db, input.partyId);
    if (party.attendance_status !== 'confirmed') {
      throw errors.partyNotConfirmed();
    }

    if (input.idempotencyKey) {
      const prior = await get<{ id: string }>(
        db,
        `SELECT id FROM checkin_events WHERE idempotency_key = ? AND action = 'check_in'`,
        input.idempotencyKey,
      );
      if (prior) {
        const results: CheckinOutcome[] = [];
        for (const attendeeId of input.attendeeIds) {
          const attendee = await get<{ name: string }>(
            db,
            'SELECT name FROM attendees WHERE id = ? AND party_id = ?',
            attendeeId,
            party.id,
          );
          if (!attendee) throw errors.validation('Some selected attendees do not belong to this party.');
          const admission = await get<{ checked_in_at: string }>(
            db,
            'SELECT checked_in_at FROM current_admissions WHERE attendee_id = ?',
            attendeeId,
          );
          results.push({
            attendeeId,
            name: attendee.name,
            outcome: 'checked_in',
            admittedAt: admission?.checked_in_at ?? nowIso(),
          });
        }
        return buildResult(db, party.id, results);
      }
    }

    const attendees = await partyAttendees(db, party.id);
    const byId = new Map(attendees.map((attendee) => [attendee.id, attendee]));
    const selected = input.attendeeIds.map((id) => byId.get(id));
    if (selected.some((attendee) => !attendee)) {
      throw errors.validation('Some selected attendees do not belong to this party.');
    }

    const pending = selected.filter(
      (attendee) => attendee && attendee.approval_status !== 'approved',
    );
    if (pending.length > 0) {
      throw new ApiError(
        409,
        'ATTENDEE_NOT_ADMISSIBLE',
        'Some selected attendees are not approved for admission.',
        { names: pending.map((attendee) => attendee?.name) },
      );
    }

    const now = nowIso();
    const results: CheckinOutcome[] = [];
    for (const [index, attendee] of selected.entries()) {
      if (!attendee) continue;
      const admission = await get<{ checked_in_at: string }>(
        db,
        'SELECT checked_in_at FROM current_admissions WHERE attendee_id = ?',
        attendee.id,
      );
      if (admission) {
        results.push({
          attendeeId: attendee.id,
          name: attendee.name,
          outcome: 'already_admitted',
          admittedAt: admission.checked_in_at,
        });
        continue;
      }
      const eventId = newId();
      const key = index === 0 ? (input.idempotencyKey ?? null) : null;
      await run(
        db,
        `INSERT INTO checkin_events
           (id, attendee_id, party_id, action, staff_id, staff_label, idempotency_key, reason, created_at)
         VALUES (?, ?, ?, 'check_in', ?, ?, ?, ?, ?)`,
        eventId,
        attendee.id,
        party.id,
        actor.id,
        actor.label,
        key,
        input.note ?? null,
        now,
      );
      await run(
        db,
        `INSERT INTO current_admissions (attendee_id, party_id, checkin_event_id, checked_in_at)
         VALUES (?, ?, ?, ?)`,
        attendee.id,
        party.id,
        eventId,
        now,
      );
      results.push({
        attendeeId: attendee.id,
        name: attendee.name,
        outcome: 'checked_in',
        admittedAt: now,
      });
    }

    await audit(db, {
      actorType: 'staff',
      actorId: actor.id,
      action: 'checkin.commit',
      targetType: 'party',
      targetId: party.id,
      detail: {
        staffLabel: actor.label,
        attendees: results.map((result) => ({ id: result.attendeeId, outcome: result.outcome })),
        note: input.note ?? null,
      },
    });

    return buildResult(db, party.id, results);
  });
}

export async function reverseCheckin(
  db: Db,
  eventId: string,
  reason: string,
  actor: StaffActor,
): Promise<Awaited<ReturnType<typeof partyDetail>>> {
  return txAdmissions(db, async () => {
    const event = await get<CheckinEventRow>(
      db,
      `SELECT * FROM checkin_events WHERE id = ? AND action = 'check_in'`,
      eventId,
    );
    if (!event) throw errors.notFound('Check-in not found.');

    const admission = await get<{ checkin_event_id: string }>(
      db,
      'SELECT checkin_event_id FROM current_admissions WHERE attendee_id = ?',
      event.attendee_id,
    );
    if (!admission || admission.checkin_event_id !== event.id) {
      throw errors.conflict('NOT_ADMITTED', 'This attendee is not currently checked in.');
    }

    await run(db, 'DELETE FROM current_admissions WHERE attendee_id = ?', event.attendee_id);
    await run(
      db,
      `INSERT INTO checkin_events
         (id, attendee_id, party_id, action, staff_id, staff_label, idempotency_key, reason, created_at)
       VALUES (?, ?, ?, 'reverse', ?, ?, NULL, ?, ?)`,
      newId(),
      event.attendee_id,
      event.party_id,
      actor.id,
      actor.label,
      reason,
      nowIso(),
    );

    await audit(db, {
      actorType: 'staff',
      actorId: actor.id,
      action: 'checkin.reverse',
      targetType: 'party',
      targetId: event.party_id,
      detail: { attendeeId: event.attendee_id, reason, staffLabel: actor.label },
    });

    return partyDetail(db, event.party_id);
  });
}

export async function createWalkin(
  db: Db,
  input: WalkinInput,
  actor: StaffActor,
): Promise<WalkinResult> {
  const settings = await readSettings(db);
  if (settings.walkinMode === 'disabled') {
    throw errors.forbidden('Walk-in registration is disabled.');
  }
  if (settings.walkinMode === 'organiser' && actor.role !== 'organiser') {
    throw errors.forbidden(
      'Only an organiser can register walk-ins. Ask the organiser, or have them change the walk-in policy.',
    );
  }

  let phoneNorm: string | null = null;
  if (input.phone && input.phone.trim()) {
    const parsed = normalisePhone(input.phone);
    if (!parsed.ok) throw errors.validation(parsed.reason, { field: 'phone' });
    phoneNorm = parsed.e164;
  }

  return txAdmissions(db, async () => {
    const live = await readSettings(db);
    const head = await admissionHeadcount(db);
    if (live.hardCapacity !== null && head + 1 > live.hardCapacity) {
      throw errors.conflict(
        'CAPACITY_REACHED',
        `The event is at its hard capacity of ${live.hardCapacity}. Increase capacity explicitly before admitting walk-ins.`,
      );
    }

    const now = nowIso();
    const partyId = newId();
    const attendeeId = newId();

    await run(
      db,
      `INSERT INTO parties
         (id, kind, invitation_id, name, email, email_norm, phone, phone_norm, attendance_status,
          requested_companions, approved_companions, companion_names, privacy_ack_at,
          whatsapp_consent_at, email_verified_at, notes, walkin_reason, created_at, updated_at)
       VALUES (?, 'walkin', NULL, ?, NULL, NULL, ?, ?, 'confirmed', 0, 0, '[]', ?, NULL, NULL, NULL, ?, ?, ?)`,
      partyId,
      input.fullName.trim(),
      input.phone?.trim() || null,
      phoneNorm,
      now,
      input.reason.trim(),
      now,
      now,
    );
    await run(
      db,
      `INSERT INTO attendees (id, party_id, name, type, approval_status, created_at)
       VALUES (?, ?, ?, 'walkin', 'approved', ?)`,
      attendeeId,
      partyId,
      input.fullName.trim(),
      now,
    );

    let checkin: CheckinResult | null = null;
    if (input.checkIn) {
      const eventId = newId();
      await run(
        db,
        `INSERT INTO checkin_events
           (id, attendee_id, party_id, action, staff_id, staff_label, idempotency_key, reason, created_at)
         VALUES (?, ?, ?, 'check_in', ?, ?, NULL, ?, ?)`,
        eventId,
        attendeeId,
        partyId,
        actor.id,
        actor.label,
        `walk-in: ${input.reason.trim()}`,
        now,
      );
      await run(
        db,
        `INSERT INTO current_admissions (attendee_id, party_id, checkin_event_id, checked_in_at)
         VALUES (?, ?, ?, ?)`,
        attendeeId,
        partyId,
        eventId,
        now,
      );
      checkin = await buildResult(db, partyId, [
        { attendeeId, name: input.fullName.trim(), outcome: 'checked_in', admittedAt: now },
      ]);
    }

    await audit(db, {
      actorType: 'staff',
      actorId: actor.id,
      action: 'walkin.create',
      targetType: 'party',
      targetId: partyId,
      detail: {
        staffLabel: actor.label,
        reason: input.reason.trim(),
        checkedIn: input.checkIn,
      },
    });

    return { party: await partyDetail(db, partyId), checkin };
  });
}

export async function listRecentCheckins(
  db: Db,
  limit = 20,
): Promise<
  Array<{
    id: string;
    partyId: string;
    partyName: string;
    attendeeName: string;
    action: string;
    at: string;
    staffLabel: string | null;
  }>
> {
  const rows = await all<{
    id: string;
    party_id: string;
    party_name: string;
    attendee_name: string;
    action: string;
    created_at: string;
    staff_label: string | null;
  }>(
    db,
    `SELECT ce.id, ce.party_id, p.name AS party_name, a.name AS attendee_name, ce.action, ce.created_at, ce.staff_label
     FROM checkin_events ce
     JOIN parties p ON p.id = ce.party_id
     JOIN attendees a ON a.id = ce.attendee_id
     ORDER BY ce.created_at DESC LIMIT ?`,
    limit,
  );
  return rows.map((row) => ({
    id: row.id,
    partyId: row.party_id,
    partyName: row.party_name,
    attendeeName: row.attendee_name,
    action: row.action,
    at: row.created_at,
    staffLabel: row.staff_label,
  }));
}
