import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, login, seedParties, type LoginResult, type TestContext } from './helpers.js';

describe('volume fixture', () => {
  let ctx: TestContext;
  let organiser: LoginResult;

  beforeEach(async () => {
    ctx = await createTestContext();
    organiser = await login(ctx);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('summarises, paginates and exports 250 synthetic confirmed attendees', async () => {
    const total = await seedParties(ctx.db, { parties: 100, target: 250 });
    expect(total).toBe(250);

    const summary = await organiser.agent.get('/api/v1/staff/summary').expect(200);
    expect(summary.body).toMatchObject({
      invitedParties: 100,
      confirmedIndividuals: 250,
      remainingIndividuals: 250,
      capacityWarning: true,
      capacityReached: false,
    });

    const page1 = await organiser.agent
      .get('/api/v1/staff/guests')
      .query({ page: 1, pageSize: 50 })
      .expect(200);
    expect(page1.body.total).toBe(100);
    expect(page1.body.rows).toHaveLength(50);

    const page2 = await organiser.agent
      .get('/api/v1/staff/guests')
      .query({ page: 2, pageSize: 50 })
      .expect(200);
    expect(page2.body.rows).toHaveLength(50);

    const confirmedOnly = await organiser.agent
      .get('/api/v1/staff/guests')
      .query({ status: 'confirmed', pageSize: 100 })
      .expect(200);
    expect(confirmedOnly.body.total).toBe(100);

    const exportRes = await organiser.agent
      .get('/api/v1/staff/exports')
      .query({ type: 'guests' })
      .expect(200);
    const rows = exportRes.text.trim().split('\r\n');
    expect(rows).toHaveLength(101);
    expect(rows[0]).toContain('Reference');
  });
});
