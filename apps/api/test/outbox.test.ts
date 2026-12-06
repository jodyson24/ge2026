import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MailNotConfigured,
  type Mailer,
  type MailMessage,
} from '../src/services/mailer.js';
import {
  OutboxProcessor,
  getNotification,
  queueNotification,
  retryNotification,
} from '../src/services/outbox.js';
import { createTestContext, login, type TestContext } from './helpers.js';

function recordingMailer(): Mailer & { messages: MailMessage[] } {
  const messages: MailMessage[] = [];
  return {
    configured: true,
    messages,
    async send(message) {
      messages.push(message);
    },
  };
}

describe('notification outbox', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('marks queued mail as not configured when SMTP is absent, then retries', async () => {
    const id = await queueNotification(ctx.db, ctx.config, {
      kind: 'rsvp_declined',
      partyId: null,
      toEmail: 'guest@example.test',
      data: { name: 'Guest' },
    });
    const mailer: Mailer = {
      configured: false,
      async send() {
        throw new MailNotConfigured('SMTP is not configured.');
      },
    };
    const processor = new OutboxProcessor(ctx.db, ctx.config, mailer);

    const outcome = await processor.tick();
    expect(outcome.notConfigured).toBe(1);
    expect((await getNotification(ctx.db, id))?.status).toBe('not_configured');

    const organiser = await login(ctx);
    await organiser.agent
      .post(`/api/v1/staff/notifications/${id}/retry`)
      .set('x-csrf-token', organiser.csrf)
      .expect(200);
    expect((await getNotification(ctx.db, id))?.status).toBe('queued');

    await processor.tick();
    expect((await getNotification(ctx.db, id))?.status).toBe('not_configured');
  });

  it('sends queued mail and purges the encrypted payload afterwards', async () => {
    const id = await queueNotification(ctx.db, ctx.config, {
      kind: 'rsvp_declined',
      partyId: null,
      toEmail: 'guest@example.test',
      data: { name: 'Grace Adeyemi' },
    });
    expect((await getNotification(ctx.db, id))?.payload_encrypted).not.toBeNull();

    const mailer = recordingMailer();
    const processor = new OutboxProcessor(ctx.db, ctx.config, mailer);
    const outcome = await processor.tick();
    expect(outcome.sent).toBe(1);

    const row = await getNotification(ctx.db, id);
    expect(row?.status).toBe('sent');
    expect(row?.payload_encrypted).toBeNull();
    expect(mailer.messages).toHaveLength(1);
    expect(mailer.messages[0]?.to).toBe('guest@example.test');
    expect(mailer.messages[0]?.subject).toContain('Gift & Emmanuel');
    expect(mailer.messages[0]?.text).toContain('Grace Adeyemi');
  });

  it('backs off, caps attempts, then succeeds after an explicit retry', async () => {
    const id = await queueNotification(ctx.db, ctx.config, {
      kind: 'rsvp_declined',
      partyId: null,
      toEmail: 'flaky@example.test',
      data: { name: 'Flaky Guest' },
    });

    let now = new Date();
    const clock = () => now;
    const failing: Mailer = {
      configured: true,
      async send() {
        throw new Error('smtp connection reset');
      },
    };
    const processor = new OutboxProcessor(ctx.db, ctx.config, failing, clock);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await processor.tick();
      now = new Date(now.getTime() + 61 * 60_000);
    }

    let row = await getNotification(ctx.db, id);
    expect(row?.status).toBe('failed');
    expect(row?.attempts).toBe(6);
    expect(row?.last_error).toContain('smtp connection reset');
    expect(row?.payload_encrypted).not.toBeNull();

    expect(await retryNotification(ctx.db, id)).toBe(true);
    const recovering = new OutboxProcessor(ctx.db, ctx.config, recordingMailer(), clock);
    const outcome = await recovering.tick();
    expect(outcome.sent).toBe(1);
    row = await getNotification(ctx.db, id);
    expect(row?.status).toBe('sent');
    expect(row?.payload_encrypted).toBeNull();
  });

  it('refuses to retry notifications that are not failed', async () => {
    const id = await queueNotification(ctx.db, ctx.config, {
      kind: 'rsvp_declined',
      partyId: null,
      toEmail: 'queued@example.test',
      data: { name: 'Queued Guest' },
    });
    const organiser = await login(ctx);
    const res = await organiser.agent
      .post(`/api/v1/staff/notifications/${id}/retry`)
      .set('x-csrf-token', organiser.csrf)
      .expect(409);
    expect(res.body.error.code).toBe('NOT_RETRYABLE');
  });

  it('keeps the outbox list private to signed-in staff', async () => {
    const organiser = await login(ctx);
    await organiser.agent.get('/api/v1/staff/notifications').expect(200);
    const denied = await request(ctx.app).get('/api/v1/staff/notifications').expect(401);
    expect(denied.body.error.code).toBe('UNAUTHORISED');
  });
});
