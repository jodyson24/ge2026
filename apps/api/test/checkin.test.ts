import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get, run } from '../src/db.js';
import { admissionHeadcount } from '../src/services/settings.js';
import {
  createTestContext,
  insertInvitation,
  login,
  passTokenFrom,
  rsvpBody,
  type LoginResult,
  type TestContext,
} from './helpers.js';

interface ConfirmedParty {
  token: string;
  partyId: string;
  ref: string;
  primary: { id: string; name: string };
  companions: Array<{ id: string; name: string }>;
}

async function createConfirmedParty(
  ctx: TestContext,
  organiser: LoginResult,
  options: { name: string; email: string; phone: string; companions: number },
): Promise<ConfirmedParty> {
  if (options.companions > 0) {
    await insertInvitation(ctx.db, {
      label: `${options.name} household`,
      email: options.email,
      allowance: options.companions,
    });
  }
  const res = await request(ctx.app)
    .post('/api/v1/rsvp')
    .send(
      rsvpBody({
        fullName: options.name,
        email: options.email,
        phone: options.phone,
        companionCount: options.companions,
        companionNames: Array.from({ length: options.companions }, (_, i) => `${options.name} Plus ${i + 1}`),
      }),
    )
    .expect(201);
  const token = passTokenFrom(res.body.passUrl);
  const resolved = await organiser.agent
    .post('/api/v1/staff/passes/resolve')
    .set('x-csrf-token', organiser.csrf)
    .send({ token })
    .expect(200);
  expect(resolved.body.state).toBe('valid');
  const party = resolved.body.party;
  return {
    token,
    partyId: party.id,
    ref: party.ref,
    primary: party.attendees.find((attendee: { type: string }) => attendee.type === 'primary'),
    companions: party.attendees.filter((attendee: { type: string }) => attendee.type === 'companion'),
  };
}

describe('gate operations and admissions', () => {
  let ctx: TestContext;
  let organiser: LoginResult;

  beforeEach(async () => {
    ctx = await createTestContext();
    organiser = await login(ctx);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('resolves valid, invalid, revoked, rotated and expired pass states', async () => {
    const party = await createConfirmedParty(ctx, organiser, {
      name: 'Ada Obi',
      email: 'ada@example.test',
      phone: '0803 300 0001',
      companions: 0,
    });

    const invalid = await organiser.agent
      .post('/api/v1/staff/passes/resolve')
      .set('x-csrf-token', organiser.csrf)
      .send({ token: 'definitely-not-a-pass' })
      .expect(200);
    expect(invalid.body.state).toBe('invalid');

    await organiser.agent
      .post(`/api/v1/staff/passes/${party.partyId}/revoke`)
      .set('x-csrf-token', organiser.csrf)
      .expect(204);
    const revoked = await organiser.agent
      .post('/api/v1/staff/passes/resolve')
      .set('x-csrf-token', organiser.csrf)
      .send({ token: party.token })
      .expect(200);
    expect(revoked.body.state).toBe('revoked');
    const revokedPage = await request(ctx.app).get(`/api/v1/passes/${party.token}`).expect(410);
    expect(revokedPage.body.error.code).toBe('PASS_REVOKED');

    const rotated = await organiser.agent
      .post(`/api/v1/staff/passes/${party.partyId}/rotate`)
      .set('x-csrf-token', organiser.csrf)
      .expect(200);
    const newToken = passTokenFrom(rotated.body.passUrl);
    expect(newToken).not.toBe(party.token);
    const rotatedState = await organiser.agent
      .post('/api/v1/staff/passes/resolve')
      .set('x-csrf-token', organiser.csrf)
      .send({ token: newToken })
      .expect(200);
    expect(rotatedState.body.state).toBe('valid');

    await run(
      ctx.db,
      'UPDATE passes SET expires_at = ? WHERE party_id = ?',
      new Date(Date.now() - 60_000).toISOString(),
      party.partyId,
    );
    const expired = await organiser.agent
      .post('/api/v1/staff/passes/resolve')
      .set('x-csrf-token', organiser.csrf)
      .send({ token: newToken })
      .expect(200);
    expect(expired.body.state).toBe('expired');
    const expiredPage = await request(ctx.app).get(`/api/v1/passes/${newToken}`).expect(410);
    expect(expiredPage.body.error.code).toBe('PASS_EXPIRED');
  });

  it('revokes the pass and refuses admission when a party declines', async () => {
    const party = await createConfirmedParty(ctx, organiser, {
      name: 'Waity Guest',
      email: 'waity@example.test',
      phone: '0803 300 0002',
      companions: 0,
    });
    await organiser.agent
      .patch(`/api/v1/staff/rsvps/${party.partyId}`)
      .set('x-csrf-token', organiser.csrf)
      .send({ attendanceStatus: 'declined' })
      .expect(200);

    const resolved = await organiser.agent
      .post('/api/v1/staff/passes/resolve')
      .set('x-csrf-token', organiser.csrf)
      .send({ token: party.token })
      .expect(200);
    // Declining revokes the pass first, so the resolver reports `revoked`.
    expect(resolved.body.state).toBe('revoked');

    const checkin = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ partyId: party.partyId, attendeeIds: [party.primary.id] })
      .expect(409);
    expect(checkin.body.error.code).toBe('PARTY_NOT_CONFIRMED');
  });

  it('admits a party partially and never double-counts a repeat scan', async () => {
    const party = await createConfirmedParty(ctx, organiser, {
      name: 'Partial Guest',
      email: 'partial@example.test',
      phone: '0803 300 0003',
      companions: 1,
    });

    const first = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ partyId: party.partyId, attendeeIds: [party.primary.id] })
      .expect(201);
    expect(first.body).toMatchObject({ checkedInCount: 1, partySize: 2, remaining: 1 });
    expect(first.body.results[0].outcome).toBe('checked_in');

    const repeat = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ partyId: party.partyId, attendeeIds: [party.primary.id] })
      .expect(201);
    expect(repeat.body.results[0].outcome).toBe('already_admitted');
    expect(repeat.body.checkedInCount).toBe(1);

    const companion = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ partyId: party.partyId, attendeeIds: [party.companions[0]!.id] })
      .expect(201);
    expect(companion.body).toMatchObject({ checkedInCount: 2, remaining: 0 });

    const admissions = await get<{ n: number }>(
      ctx.db,
      'SELECT COUNT(*) AS n FROM current_admissions WHERE party_id = ?',
      party.partyId,
    );
    expect(Number(admissions?.n)).toBe(2);
    const events = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM checkin_events WHERE party_id = ? AND action = 'check_in'",
      party.partyId,
    );
    expect(Number(events?.n)).toBe(2);
  });

  it('replays an idempotent check-in without admitting anyone twice', async () => {
    const party = await createConfirmedParty(ctx, organiser, {
      name: 'Idem Guest',
      email: 'idem@example.test',
      phone: '0803 300 0004',
      companions: 1,
    });
    const ids = [party.primary.id, party.companions[0]!.id];
    const body = { partyId: party.partyId, attendeeIds: ids, idempotencyKey: 'gate-device-1-scan-001' };

    const first = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send(body)
      .expect(201);
    expect(first.body.checkedInCount).toBe(2);
    expect(first.body.results.map((item: { outcome: string }) => item.outcome)).toEqual([
      'checked_in',
      'checked_in',
    ]);

    const replay = await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send(body)
      .expect(201);
    expect(replay.body.checkedInCount).toBe(2);
    expect(replay.body.results.map((item: { outcome: string }) => item.outcome)).toEqual([
      'checked_in',
      'checked_in',
    ]);

    const admissions = await get<{ n: number }>(
      ctx.db,
      'SELECT COUNT(*) AS n FROM current_admissions WHERE party_id = ?',
      party.partyId,
    );
    const events = await get<{ n: number }>(
      ctx.db,
      'SELECT COUNT(*) AS n FROM checkin_events WHERE party_id = ?',
      party.partyId,
    );
    expect(Number(admissions?.n)).toBe(2);
    expect(Number(events?.n)).toBe(2);
  });

  it('reverses a check-in with an audit trail', async () => {
    const party = await createConfirmedParty(ctx, organiser, {
      name: 'Reverse Guest',
      email: 'reverse@example.test',
      phone: '0803 300 0005',
      companions: 1,
    });
    await organiser.agent
      .post('/api/v1/staff/checkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ partyId: party.partyId, attendeeIds: [party.primary.id, party.companions[0]!.id] })
      .expect(201);

    const recent = await organiser.agent.get('/api/v1/staff/checkins/recent').expect(200);
    const target = recent.body.items.find(
      (item: { attendeeName: string; action: string }) =>
        item.attendeeName === party.companions[0]!.name && item.action === 'check_in',
    );
    expect(target).toBeDefined();

    const reversed = await organiser.agent
      .post(`/api/v1/staff/checkins/${target.id}/reverse`)
      .set('x-csrf-token', organiser.csrf)
      .send({ reason: 'Companion left the venue' })
      .expect(200);
    const companionView = reversed.body.attendees.find(
      (attendee: { id: string }) => attendee.id === party.companions[0]!.id,
    );
    expect(companionView.admitted).toBe(false);
    expect(reversed.body.checkedInCount).toBe(1);

    const audit = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'checkin.reverse'",
    );
    expect(Number(audit?.n)).toBe(1);
    const admission = await get<{ n: number }>(
      ctx.db,
      'SELECT COUNT(*) AS n FROM current_admissions WHERE party_id = ?',
      party.partyId,
    );
    expect(Number(admission?.n)).toBe(1);
  });

  it('gates walk-in registration by policy and hard capacity', async () => {
    const created = await organiser.agent
      .post('/api/v1/staff/walkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ fullName: 'Walk In Guest', reason: 'Bride’s colleague, arrived late', checkIn: true })
      .expect(201);
    expect(created.body.party.kind).toBe('walkin');
    expect(created.body.checkin.results[0].outcome).toBe('checked_in');

    const summary = await organiser.agent.get('/api/v1/staff/summary').expect(200);
    expect(summary.body.walkIns).toBe(1);
    expect(summary.body.checkedInWalkIns).toBe(1);

    await organiser.agent
      .patch('/api/v1/staff/settings')
      .set('x-csrf-token', organiser.csrf)
      .send({ walkinMode: 'disabled' })
      .expect(200);
    await organiser.agent
      .post('/api/v1/staff/walkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ fullName: 'Blocked Walk In', reason: 'Should be refused' })
      .expect(403);

    await organiser.agent
      .patch('/api/v1/staff/settings')
      .set('x-csrf-token', organiser.csrf)
      .send({ walkinMode: 'organiser', hardCapacity: await admissionHeadcount(ctx.db) })
      .expect(200);

    const atCapacity = await organiser.agent
      .post('/api/v1/staff/walkins')
      .set('x-csrf-token', organiser.csrf)
      .send({ fullName: 'Over Capacity', reason: 'Should be refused' })
      .expect(409);
    expect(atCapacity.body.error.code).toBe('CAPACITY_REACHED');
  });

  it('computes summary metrics without double counting', async () => {
    await createConfirmedParty(ctx, organiser, {
      name: 'Count Guest',
      email: 'count@example.test',
      phone: '0803 300 0006',
      companions: 1,
    });
    const declined = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(
        rsvpBody({
          fullName: 'Declined Guest',
          email: 'declined@example.test',
          phone: '0803 300 0007',
          attending: false,
        }),
      )
      .expect(201);
    expect(declined.body.status).toBe('declined');

    const summary = await organiser.agent.get('/api/v1/staff/summary').expect(200);
    expect(summary.body).toMatchObject({
      invitedParties: 1,
      confirmedIndividuals: 2,
      approvedCompanions: 1,
      checkedInIndividuals: 0,
      checkedInInvited: 0,
      remainingIndividuals: 2,
      pendingCompanionRequests: 0,
      walkIns: 0,
      declined: 1,
      waitlisted: 0,
      warnThreshold: 250,
      capacityWarning: false,
    });
  });

  it('searches duplicate names with masked contacts', async () => {
    const first = await createConfirmedParty(ctx, organiser, {
      name: 'Ada Obi',
      email: 'ada.one@example.test',
      phone: '0803 300 0008',
      companions: 0,
    });
    await createConfirmedParty(ctx, organiser, {
      name: 'Ada Obi',
      email: 'ada.two@example.test',
      phone: '0803 300 0009',
      companions: 0,
    });

    const search = await organiser.agent.get('/api/v1/staff/search').query({ q: 'Ada' }).expect(200);
    expect(search.body.results).toHaveLength(2);
    for (const result of search.body.results) {
      expect(result.name).toBe('Ada Obi');
      expect(result.phoneMasked).toMatch(/^\+234 80•/);
    }
    const masks = new Set(search.body.results.map((result: { phoneMasked: string }) => result.phoneMasked));
    expect(masks.size).toBe(2);

    const short = await organiser.agent.get('/api/v1/staff/search').query({ q: 'A' }).expect(200);
    expect(short.body.results).toEqual([]);

    const byRef = await organiser.agent
      .get('/api/v1/staff/search')
      .query({ q: first.ref })
      .expect(200);
    expect(byRef.body.results.some((result: { id: string }) => result.id === first.partyId)).toBe(true);
  });

  it('exports CSV with formula-injection guards and masked emergency register', async () => {
    await createConfirmedParty(ctx, organiser, {
      name: '=SUM(1,2)',
      email: 'formula@example.test',
      phone: '0803 300 0010',
      companions: 0,
    });

    const guests = await organiser.agent.get('/api/v1/staff/exports').query({ type: 'guests' }).expect(200);
    expect(guests.headers['content-type']).toContain('text/csv');
    expect(guests.headers['content-disposition']).toContain('ge2026-guests-');
    expect(guests.text.startsWith('\uFEFF')).toBe(true);
    expect(guests.text).toContain('"\'=SUM(1,2)"');
    expect(guests.text).toContain('"\'+2348033000010"');

    const attendance = await organiser.agent
      .get('/api/v1/staff/exports')
      .query({ type: 'attendance' })
      .expect(200);
    expect(attendance.text).toContain('Checked in at');

    const register = await organiser.agent
      .get('/api/v1/staff/exports')
      .query({ type: 'register' })
      .expect(200);
    expect(register.text).toContain('+234 80••');
    expect(register.text).not.toContain('+2348033000010');

    await organiser.agent.get('/api/v1/staff/exports').query({ type: 'other' }).expect(400);
  });
});
