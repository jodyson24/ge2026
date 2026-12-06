import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/db.js';
import { createTestContext, login, rsvpBody, type TestContext } from './helpers.js';

describe('dashboard login', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('rejects unauthenticated staff requests', async () => {
    const res = await request(ctx.app).get('/api/v1/staff/summary').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORISED');
  });

  it('rejects a wrong username or password', async () => {
    const wrongPassword = await request(ctx.app)
      .post('/api/v1/staff/session')
      .send({ username: ctx.config.dashboardUsername, password: 'not-the-password' })
      .expect(401);
    expect(wrongPassword.body.error.code).toBe('UNAUTHORISED');

    const wrongUser = await request(ctx.app)
      .post('/api/v1/staff/session')
      .send({ username: 'someone-else', password: ctx.config.dashboardPassword })
      .expect(401);
    expect(wrongUser.body.error.code).toBe('UNAUTHORISED');

    const empty = await request(ctx.app)
      .post('/api/v1/staff/session')
      .send({ username: '', password: '' })
      .expect(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('signs in with the shared dashboard credentials and sets secure cookies', async () => {
    const agent = request.agent(ctx.app);
    const res = await agent
      .post('/api/v1/staff/session')
      .send({ username: ctx.config.dashboardUsername, password: ctx.config.dashboardPassword })
      .expect(201);
    expect(res.body).toMatchObject({ role: 'organiser' });

    const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
    expect(cookies.some((cookie) => cookie.startsWith('ge_staff='))).toBe(true);
    expect(cookies.some((cookie) => cookie.includes('HttpOnly'))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith('ge_csrf='))).toBe(true);

    const session = await agent.get('/api/v1/staff/session').expect(200);
    expect(session.body.role).toBe('organiser');
    expect(typeof session.body.expiresAt).toBe('string');
    await agent.get('/api/v1/staff/summary').expect(200);
  });

  it('accepts the username case-insensitively', async () => {
    await request(ctx.app)
      .post('/api/v1/staff/session')
      .send({
        username: ctx.config.dashboardUsername.toUpperCase(),
        password: ctx.config.dashboardPassword,
      })
      .expect(201);
  });

  it('enforces CSRF on every staff mutation', async () => {
    const organiser = await login(ctx);
    const missing = await organiser.agent
      .patch('/api/v1/staff/settings')
      .send({ warnThreshold: 240 })
      .expect(403);
    expect(missing.body.error.code).toBe('CSRF_INVALID');

    const wrong = await organiser.agent
      .patch('/api/v1/staff/settings')
      .set('x-csrf-token', 'not-the-token')
      .send({ warnThreshold: 240 })
      .expect(403);
    expect(wrong.body.error.code).toBe('CSRF_INVALID');

    const ok = await organiser.agent
      .patch('/api/v1/staff/settings')
      .set('x-csrf-token', organiser.csrf)
      .send({ warnThreshold: 240 })
      .expect(200);
    expect(ok.body.warnThreshold).toBe(240);
  });

  it('rejects cross-origin mutations but allows same-origin ones', async () => {
    const blocked = await request(ctx.app)
      .post('/api/v1/rsvp')
      .set('Origin', 'https://evil.example')
      .send(rsvpBody({ email: 'origin@example.test', phone: '0803 222 0001' }))
      .expect(403);
    expect(blocked.body.error.code).toBe('ORIGIN_REJECTED');

    await request(ctx.app)
      .post('/api/v1/rsvp')
      .set('Origin', 'http://localhost:4000')
      .send(rsvpBody({ email: 'origin@example.test', phone: '0803 222 0001' }))
      .expect(201);
  });

  it('stops accepting a session once it has expired', async () => {
    const organiser = await login(ctx);
    await organiser.agent.get('/api/v1/staff/summary').expect(200);

    await run(
      ctx.db,
      'UPDATE staff_sessions SET expires_at = ? WHERE id = ?',
      new Date(Date.now() - 60_000).toISOString(),
      organiser.sessionId,
    );
    const res = await organiser.agent.get('/api/v1/staff/summary').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORISED');
  });

  it('signs out and revokes the session server-side', async () => {
    const organiser = await login(ctx);
    await organiser.agent
      .delete('/api/v1/staff/session')
      .set('x-csrf-token', organiser.csrf)
      .expect(204);
    await organiser.agent.get('/api/v1/staff/summary').expect(401);
  });

  it('has no staff-link endpoints any more', async () => {
    const organiser = await login(ctx);
    await organiser.agent.get('/api/v1/staff/links').expect(404);
    await organiser.agent
      .post('/api/v1/staff/links')
      .set('x-csrf-token', organiser.csrf)
      .send({ role: 'gate', label: 'Gate crew', hours: 6 })
      .expect(404);
  });
});
