import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get } from '../src/db.js';
import { setSetting } from '../src/services/settings.js';
import {
  createTestContext,
  insertInvitation,
  passTokenFrom,
  rsvpBody,
  type TestContext,
} from './helpers.js';

describe('public event and RSVP', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('serves the confirmed event facts without private contacts', async () => {
    const res = await request(ctx.app).get('/api/v1/event').expect(200);
    expect(res.body.couple.displayName).toBe('Gift & Emmanuel');
    expect(res.body.wedding.dateISO).toBe('2026-12-12');
    expect(res.body.wedding.timezone).toBe('Africa/Lagos');
    expect(res.body.venue.name).toBe('Chatkrum Garden & Hotel');
    expect(res.body.families.names).toContain('Pastor & Mrs Samson Osarbhiemen');
    expect(res.body.policy.invitation).toMatch(/strictly by invitation/i);
    expect(res.body.rsvp).toMatchObject({ open: true, accepting: 'confirmed' });
    expect(res.body.contacts).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('909 858 8766');
  });

  it('confirms a valid RSVP, issues a pass and keeps guest PII off the pass response', async () => {
    const create = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Ada Obi', email: 'ada@example.test', phone: '0803 111 2222' }))
      .expect(201);

    expect(create.body).toMatchObject({
      status: 'confirmed',
      approvedCompanions: 0,
      pendingCompanions: 0,
      emailConfigured: false,
    });
    expect(create.body.passUrl).toContain('/pass/');

    const token = passTokenFrom(create.body.passUrl);
    const pass = await request(ctx.app).get(`/api/v1/passes/${token}`).expect(200);
    expect(pass.body.primaryName).toBe('Ada Obi');
    expect(pass.body.partySize).toBe(1);
    expect(pass.body.attendeeNames).toEqual(['Ada Obi']);
    expect(pass.headers['cache-control']).toBe('no-store');
    expect(pass.headers['x-robots-tag']).toContain('noindex');
    expect(JSON.stringify(pass.body)).not.toContain('ada@example.test');
    expect(JSON.stringify(pass.body)).not.toContain('+2348031112222');

    const queued = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM notification_outbox WHERE kind = 'rsvp_confirmed'",
    );
    expect(Number(queued?.n)).toBe(1);
  });

  it('refuses duplicate RSVPs matched on email or phone', async () => {
    await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Ada Obi', email: 'ada@example.test', phone: '0803 111 2222' }))
      .expect(201);

    const sameEmail = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Ada Again', email: 'ada@example.test', phone: '0803 999 0000' }))
      .expect(409);
    expect(sameEmail.body.error.code).toBe('RSVP_EXISTS');

    const samePhone = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Ada Elsewhere', email: 'other@example.test', phone: '0803 111 2222' }))
      .expect(409);
    expect(samePhone.body.error.code).toBe('RSVP_EXISTS');

    const parties = await get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM parties WHERE kind = 'guest'");
    expect(Number(parties?.n)).toBe(1);
  });

  it('acknowledges a decline without issuing a pass', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Declining Guest', email: 'declined@example.test', attending: false }))
      .expect(201);
    expect(res.body.status).toBe('declined');
    expect(res.body.passUrl).toBeNull();
    const passes = await get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM passes');
    expect(Number(passes?.n)).toBe(0);
  });

  it('applies invitation allowance and keeps excess companions pending', async () => {
    await insertInvitation(ctx.db, { label: 'Obi household', email: 'family@example.test', allowance: 2 });

    const lookup = await request(ctx.app)
      .post('/api/v1/rsvp/validate')
      .send({ email: 'family@example.test' })
      .expect(200);
    expect(lookup.body).toEqual({ allowance: 2, maxRequest: 5 });

    const res = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(
        rsvpBody({
          fullName: 'Family Guest',
          email: 'family@example.test',
          companionCount: 4,
          companionNames: ['One', 'Two', 'Three', 'Four'],
        }),
      )
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'confirmed',
      approvedCompanions: 2,
      pendingCompanions: 2,
    });

    const token = passTokenFrom(res.body.passUrl);
    const pass = await request(ctx.app).get(`/api/v1/passes/${token}`).expect(200);
    expect(pass.body.partySize).toBe(3);

    const approved = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM attendees WHERE type = 'companion' AND approval_status = 'approved'",
    );
    const pending = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM attendees WHERE type = 'companion' AND approval_status = 'pending'",
    );
    expect(Number(approved?.n)).toBe(2);
    expect(Number(pending?.n)).toBe(2);
  });

  it('rejects companion requests above the configured maximum', async () => {
    await setSetting(ctx.db, 'companion_max_request', '2');
    const res = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ companionCount: 3, companionNames: ['A', 'B', 'C'] }))
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('validates phone, privacy acknowledgement and honeypot server-side', async () => {
    const badPhone = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ phone: 'not-a-phone' }))
      .expect(400);
    expect(badPhone.body.error.code).toBe('VALIDATION_ERROR');

    const noPrivacy = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ privacyAck: false as unknown as true }))
      .expect(400);
    expect(noPrivacy.body.error.code).toBe('VALIDATION_ERROR');

    const honey = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send({ ...rsvpBody(), website: 'https://spam.example' })
      .expect(400);
    expect(honey.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('waitlists new RSVPs once the hard capacity would be exceeded', async () => {
    await setSetting(ctx.db, 'hard_capacity', '1');

    await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'First Guest', email: 'first@example.test', phone: '0803 000 0001' }))
      .expect(201);

    const second = await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Second Guest', email: 'second@example.test', phone: '0803 000 0002' }))
      .expect(201);
    expect(second.body.status).toBe('capacity_waitlisted');
    expect(second.body.passUrl).toBeNull();

    const event = await request(ctx.app).get('/api/v1/event').expect(200);
    expect(event.body.rsvp.accepting).toBe('waitlist');
  });

  it('replays a double-submitted RSVP through the Idempotency-Key', async () => {
    const key = randomUUID();
    const body = rsvpBody({ fullName: 'Idem Guest', email: 'idem@example.test', phone: '0803 000 0003' });
    const first = await request(ctx.app)
      .post('/api/v1/rsvp')
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    const second = await request(ctx.app)
      .post('/api/v1/rsvp')
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    expect(second.body.passUrl).toBe(first.body.passUrl);
    const parties = await get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM parties');
    const passes = await get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM passes');
    expect(Number(parties?.n)).toBe(1);
    expect(Number(passes?.n)).toBe(1);
  });

  it('resends a pass without issuing a second pass', async () => {
    await request(ctx.app)
      .post('/api/v1/rsvp')
      .send(rsvpBody({ fullName: 'Resend Guest', email: 'resend@example.test', phone: '0803 000 0004' }))
      .expect(201);

    await request(ctx.app)
      .post('/api/v1/rsvp/resend')
      .send({ email: 'resend@example.test' })
      .expect(202);

    const passes = await get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM passes');
    const resends = await get<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM notification_outbox WHERE kind = 'pass_resend'",
    );
    expect(Number(passes?.n)).toBe(1);
    expect(Number(resends?.n)).toBe(1);
  });

  it('answers unknown resend and pass-token requests generically', async () => {
    await request(ctx.app)
      .post('/api/v1/rsvp/resend')
      .send({ email: 'nobody@example.test' })
      .expect(202);

    const missing = await request(ctx.app).get('/api/v1/passes/not-a-real-token').expect(404);
    expect(missing.body.error.code).toBe('PASS_NOT_FOUND');
  });
});
