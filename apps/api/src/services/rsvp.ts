import {
  normalisePhone,
  type AttendanceStatus,
  type RsvpInput,
  type RsvpResult,
} from '@ge2026/shared';
import type { Config } from '../config.js';
import { all, get, isUniqueViolation, nowIso, run, tx, txAdmissions, type Db } from '../db.js';
import { errors } from '../http/errors.js';
import { newId } from '../lib/tokens.js';
import { activePassForParty, decryptPassToken, issuePass, type PartyRow } from './passes.js';
import { queueNotification } from './outbox.js';
import { admissionHeadcount, readSettings } from './settings.js';
import { audit } from './audit.js';

export interface InvitationRow {
  id: string;
  label: string;
  email_norm: string | null;
  phone_norm: string | null;
  allowance: number;
  status: 'active' | 'inactive';
}

export async function findInvitationFor(
  db: Db,
  emailNorm: string | null,
  phoneNorm: string | null,
): Promise<InvitationRow | undefined> {
  return get<InvitationRow>(
    db,
    `SELECT * FROM invitations
     WHERE status = 'active'
       AND (
         (email_norm IS NOT NULL AND email_norm = ?)
         OR (phone_norm IS NOT NULL AND phone_norm = ?)
       )
     ORDER BY allowance DESC LIMIT 1`,
    emailNorm,
    phoneNorm,
  );
}

export async function companionAllowanceFor(
  db: Db,
  emailRaw?: string,
  phoneRaw?: string,
): Promise<{ allowance: number; maxRequest: number }> {
  const settings = await readSettings(db);
  const emailNorm = emailRaw ? emailRaw.trim().toLowerCase() : null;
  let phoneNorm: string | null = null;
  if (phoneRaw) {
    const parsed = normalisePhone(phoneRaw);
    if (parsed.ok) phoneNorm = parsed.e164;
  }
  if (!emailNorm && !phoneNorm) return { allowance: 0, maxRequest: settings.companionMaxRequest };
  const invitation = await findInvitationFor(db, emailNorm, phoneNorm);
  return { allowance: invitation?.allowance ?? 0, maxRequest: settings.companionMaxRequest };
}

function companionNames(raw: string[], count: number): string[] {
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const name = raw[i]?.trim();
    names.push(name && name.length > 0 ? name : `Companion ${i + 1}`);
  }
  return names;
}

const RSVP_EXISTS_MESSAGE =
  'An RSVP already exists for this contact. Check your email for your pass link, or use the resend option.';

export interface CreateRsvpOutcome {
  result: RsvpResult;
  partyId: string;
}

export async function createRsvp(
  db: Db,
  config: Config,
  input: RsvpInput,
): Promise<CreateRsvpOutcome> {
  const settings = await readSettings(db);
  if (!settings.rsvpOpen) {
    throw errors.conflict('RSVP_CLOSED', 'RSVP is currently closed. Please contact the family directly.');
  }

  const phone = normalisePhone(input.phone);
  if (!phone.ok) throw errors.validation(phone.reason, { field: 'phone' });
  if (input.companionCount > settings.companionMaxRequest) {
    throw errors.validation(
      `You can request up to ${settings.companionMaxRequest} companion places.`,
      { field: 'companionCount' },
    );
  }

  const emailNorm = input.email.trim().toLowerCase();
  const names = companionNames(input.companionNames, input.companionCount);

  try {
    return await txAdmissions(db, async () => {
      const existing = await get<PartyRow>(
        db,
        `SELECT * FROM parties
         WHERE kind = 'guest' AND (email_norm = ? OR phone_norm = ?)
         ORDER BY created_at LIMIT 1`,
        emailNorm,
        phone.e164,
      );
      if (existing && existing.attendance_status !== 'cancelled') {
        throw errors.conflict('RSVP_EXISTS', RSVP_EXISTS_MESSAGE);
      }

      const invitation = await findInvitationFor(db, emailNorm, phone.e164);
      const allowance = invitation?.allowance ?? 0;
      const requested = input.attending ? input.companionCount : 0;
      const approvable = input.attending ? Math.min(requested, allowance) : 0;

      const nowSettings = await readSettings(db);
      const headcount = await admissionHeadcount(db);
      let status: AttendanceStatus;
      if (!input.attending) {
        status = 'declined';
      } else if (
        nowSettings.hardCapacity !== null &&
        headcount + 1 + approvable > nowSettings.hardCapacity
      ) {
        status = 'capacity_waitlisted';
      } else {
        status = 'confirmed';
      }

      const approvedCompanions = status === 'confirmed' ? approvable : 0;
      const pendingCompanions = input.attending ? requested - approvedCompanions : 0;
      const now = nowIso();
      const partyId = existing?.id ?? newId();

      if (existing) {
        await run(
          db,
          `UPDATE parties SET
             invitation_id = ?, name = ?, email = ?, email_norm = ?, phone = ?, phone_norm = ?,
             attendance_status = ?, requested_companions = ?, approved_companions = ?,
             companion_names = ?, privacy_ack_at = ?, whatsapp_consent_at = ?, updated_at = ?
           WHERE id = ?`,
          invitation?.id ?? null,
          input.fullName.trim(),
          input.email.trim(),
          emailNorm,
          phone.e164,
          phone.e164,
          status,
          requested,
          approvedCompanions,
          JSON.stringify(names),
          now,
          input.whatsappConsent ? now : null,
          now,
          partyId,
        );
        await run(db, 'DELETE FROM attendees WHERE party_id = ?', partyId);
        await run(
          db,
          `UPDATE passes SET revoked_at = ? WHERE party_id = ? AND revoked_at IS NULL`,
          now,
          partyId,
        );
      } else {
        await run(
          db,
          `INSERT INTO parties
             (id, kind, invitation_id, name, email, email_norm, phone, phone_norm, attendance_status,
              requested_companions, approved_companions, companion_names, privacy_ack_at,
              whatsapp_consent_at, email_verified_at, notes, walkin_reason, created_at, updated_at)
           VALUES (?, 'guest', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
          partyId,
          invitation?.id ?? null,
          input.fullName.trim(),
          input.email.trim(),
          emailNorm,
          phone.e164,
          phone.e164,
          status,
          requested,
          approvedCompanions,
          JSON.stringify(names),
          now,
          input.whatsappConsent ? now : null,
          now,
          now,
        );
      }

      if (input.attending) {
        const primaryApproval = status === 'confirmed' ? 'approved' : 'pending';
        await run(
          db,
          `INSERT INTO attendees (id, party_id, name, type, approval_status, created_at)
           VALUES (?, ?, ?, 'primary', ?, ?)`,
          newId(),
          partyId,
          input.fullName.trim(),
          primaryApproval,
          now,
        );
        for (let i = 0; i < requested; i += 1) {
          const approved = status === 'confirmed' && i < approvedCompanions;
          await run(
            db,
            `INSERT INTO attendees (id, party_id, name, type, approval_status, created_at)
             VALUES (?, ?, ?, 'companion', ?, ?)`,
            newId(),
            partyId,
            names[i] ?? `Companion ${i + 1}`,
            approved ? 'approved' : 'pending',
            now,
          );
        }
      }

      let passToken: string | null = null;
      if (status === 'confirmed') {
        passToken = (await issuePass(db, config, partyId)).token;
      }

      const passUrl = passToken ? `${config.appUrl}/pass/${passToken}` : undefined;
      if (status === 'confirmed' && passUrl) {
        await queueNotification(db, config, {
          kind: 'rsvp_confirmed',
          partyId,
          toEmail: input.email.trim(),
          data: {
            name: input.fullName.trim(),
            passUrl,
            partySize: 1 + approvedCompanions,
            companions: names.slice(0, approvedCompanions),
          },
        });
      } else if (status === 'capacity_waitlisted') {
        await queueNotification(db, config, {
          kind: 'rsvp_waitlisted',
          partyId,
          toEmail: input.email.trim(),
          data: { name: input.fullName.trim() },
        });
      } else {
        await queueNotification(db, config, {
          kind: 'rsvp_declined',
          partyId,
          toEmail: input.email.trim(),
          data: { name: input.fullName.trim() },
        });
      }

      await audit(db, {
        actorType: 'guest',
        actorId: partyId,
        action: 'rsvp.create',
        targetType: 'party',
        targetId: partyId,
        detail: { status, requested, approvedCompanions, pendingCompanions },
      });

      const result: RsvpResult = {
        status,
        partyRef: partyId.replace(/-/g, '').slice(0, 8).toUpperCase(),
        passUrl: passUrl ?? null,
        approvedCompanions,
        pendingCompanions,
        emailConfigured: config.emailConfigured,
      };
      return { result, partyId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw errors.conflict('RSVP_EXISTS', RSVP_EXISTS_MESSAGE);
    }
    throw error;
  }
}

export async function resendPassEmail(
  db: Db,
  config: Config,
  emailRaw: string,
): Promise<boolean> {
  const emailNorm = emailRaw.trim().toLowerCase();
  const party = await get<PartyRow>(
    db,
    `SELECT * FROM parties WHERE kind = 'guest' AND email_norm = ? AND attendance_status = 'confirmed'`,
    emailNorm,
  );
  if (!party) return false;
  return resendPassForParty(db, config, party.id);
}

export async function resendPassForParty(
  db: Db,
  config: Config,
  partyId: string,
): Promise<boolean> {
  const party = await get<PartyRow>(
    db,
    `SELECT * FROM parties WHERE id = ? AND kind = 'guest'`,
    partyId,
  );
  if (!party || party.attendance_status !== 'confirmed' || !party.email) return false;
  const pass = await activePassForParty(db, party.id);
  if (!pass) return false;

  const token = decryptPassToken(config, pass);
  const approved = await all<{ name: string }>(
    db,
    `SELECT name FROM attendees WHERE party_id = ? AND approval_status = 'approved' ORDER BY type = 'primary' DESC, created_at`,
    party.id,
  );
  const passUrl = `${config.appUrl}/pass/${token}`;
  await tx(db, async () => {
    await queueNotification(db, config, {
      kind: 'pass_resend',
      partyId: party.id,
      toEmail: party.email ?? '',
      data: {
        name: party.name,
        passUrl,
        partySize: approved.length,
        companions: approved.filter((a) => a.name !== party.name).map((a) => a.name),
      },
    });
    await audit(db, {
      actorType: 'guest',
      actorId: party.id,
      action: 'pass.resend',
      targetType: 'party',
      targetId: party.id,
    });
  });
  return true;
}

export async function publicRsvpState(db: Db): Promise<{
  open: boolean;
  accepting: 'confirmed' | 'waitlist';
  companionMaxRequest: number;
  expectedAttendance: number;
}> {
  const settings = await readSettings(db);
  const headcount = await admissionHeadcount(db);
  const accepting =
    settings.hardCapacity !== null && headcount >= settings.hardCapacity ? 'waitlist' : 'confirmed';
  return {
    open: settings.rsvpOpen,
    accepting,
    companionMaxRequest: settings.companionMaxRequest,
    expectedAttendance: settings.expectedAttendance,
  };
}
