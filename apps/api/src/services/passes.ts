import { EVENT } from '@ge2026/shared';
import type { Config } from '../config.js';
import { all, get, nowIso, run, tx, type Db } from '../db.js';
import { decryptPayload, encryptPayload } from '../lib/crypto.js';
import { newId, newToken, sha256 } from '../lib/tokens.js';
import { ApiError, errors } from '../http/errors.js';

export interface PassRow {
  id: string;
  party_id: string;
  token_hash: string;
  token_enc: string;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface PartyRow {
  id: string;
  kind: 'guest' | 'walkin';
  invitation_id: string | null;
  name: string;
  email: string | null;
  email_norm: string | null;
  phone: string | null;
  phone_norm: string | null;
  attendance_status: 'confirmed' | 'declined' | 'cancelled' | 'capacity_waitlisted';
  requested_companions: number;
  approved_companions: number;
  companion_names: string;
  privacy_ack_at: string;
  whatsapp_consent_at: string | null;
  email_verified_at: string | null;
  notes: string | null;
  walkin_reason: string | null;
  created_at: string;
  updated_at: string;
}

export function partyRef(id: string): string {
  return id.replace(/-/g, '').slice(0, 8).toUpperCase();
}

export async function issuePass(
  db: Db,
  config: Config,
  partyId: string,
): Promise<{ passId: string; token: string }> {
  const token = newToken(32);
  const passId = newId();
  await run(
    db,
    `INSERT INTO passes (id, party_id, token_hash, token_enc, expires_at, revoked_at, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    passId,
    partyId,
    sha256(token),
    encryptPayload(config.outboxKey, token),
    nowIso(),
  );
  return { passId, token };
}

export async function findPassByTokenHash(db: Db, tokenHash: string): Promise<PassRow | undefined> {
  return get<PassRow>(db, 'SELECT * FROM passes WHERE token_hash = ?', tokenHash);
}

export async function passesForParty(db: Db, partyId: string): Promise<PassRow[]> {
  return all<PassRow>(db, 'SELECT * FROM passes WHERE party_id = ? ORDER BY created_at DESC', partyId);
}

export async function activePassForParty(db: Db, partyId: string): Promise<PassRow | undefined> {
  return get<PassRow>(
    db,
    `SELECT * FROM passes WHERE party_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    partyId,
  );
}

export function decryptPassToken(config: Config, pass: PassRow): string {
  return decryptPayload(config.outboxKey, pass.token_enc);
}

export async function revokePassesForParty(db: Db, partyId: string): Promise<void> {
  await run(
    db,
    `UPDATE passes SET revoked_at = ? WHERE party_id = ? AND revoked_at IS NULL`,
    nowIso(),
    partyId,
  );
}

export async function rotatePartyPass(
  db: Db,
  config: Config,
  partyId: string,
): Promise<{ passId: string; token: string }> {
  return tx(db, async () => {
    await revokePassesForParty(db, partyId);
    return issuePass(db, config, partyId);
  });
}

export function assertPassUsable(pass: PassRow): void {
  if (pass.revoked_at) throw errors.passRevoked();
  if (pass.expires_at && new Date(pass.expires_at).getTime() <= Date.now()) {
    throw new ApiError(410, 'PASS_EXPIRED', 'This pass has expired.');
  }
}

export async function passViewForToken(db: Db, rawToken: string) {
  const pass = await findPassByTokenHash(db, sha256(rawToken));
  if (!pass) throw errors.passNotFound();
  assertPassUsable(pass);
  const party = await get<PartyRow>(db, 'SELECT * FROM parties WHERE id = ?', pass.party_id);
  if (!party || party.kind !== 'guest' || party.attendance_status !== 'confirmed') {
    throw new ApiError(410, 'PASS_INACTIVE', 'This pass is no longer active.');
  }
  const attendees = await all<{ name: string; type: string }>(
    db,
    `SELECT name, type FROM attendees WHERE party_id = ? AND approval_status = 'approved' ORDER BY type = 'primary' DESC, created_at`,
    party.id,
  );
  return {
    primaryName: party.name,
    partySize: attendees.length,
    attendeeNames: attendees.map((a) => a.name),
    issuedAt: pass.created_at,
    event: {
      dateLabel: EVENT.wedding.dateLabel,
      ceremonyTime: EVENT.wedding.ceremonyTime,
      receptionTime: EVENT.wedding.receptionTime,
      venueName: EVENT.venue.name,
      venueAddress: EVENT.venue.addressLines.join(', '),
      timezoneLabel: EVENT.wedding.timezoneLabel,
    },
  };
}
