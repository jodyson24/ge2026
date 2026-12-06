import request from 'supertest';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, login, type LoginResult, type TestContext } from './helpers.js';

const UPLOAD_CODE = 'test-upload-code';

async function makeJpeg(width = 160, height = 120): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 114, g: 47, b: 55 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

function upload(ctx: TestContext, file: Buffer, options: { name?: string; code?: string | null } = {}) {
  const req = request(ctx.app)
    .post('/api/v1/gallery/uploads')
    .field('caption', 'Test photo')
    .field('album', 'Reception')
    .field('uploaderName', 'Test Uploader')
    .attach('files', file, {
      filename: options.name ?? 'photo.jpg',
      contentType: 'image/jpeg',
    });
  if (options.code !== null) req.set('x-upload-code', options.code ?? UPLOAD_CODE);
  return req;
}

describe('gallery uploads and moderation', () => {
  let ctx: TestContext;
  let organiser: LoginResult;

  beforeEach(async () => {
    ctx = await createTestContext();
    organiser = await login(ctx);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('requires a valid upload code', async () => {
    const jpeg = await makeJpeg();
    const missing = await upload(ctx, jpeg, { code: null }).expect(403);
    expect(missing.body.error.code).toBe('UPLOAD_CODE_REQUIRED');

    const wrong = await upload(ctx, jpeg, { code: 'wrong-code' }).expect(403);
    expect(wrong.body.error.code).toBe('UPLOAD_CODE_REQUIRED');
  });

  it('rejects an empty batch', async () => {
    await request(ctx.app)
      .post('/api/v1/gallery/uploads')
      .set('x-upload-code', UPLOAD_CODE)
      .expect(400);
  });

  it('publishes a valid image immediately and serves safe derivatives', async () => {
    const jpeg = await makeJpeg();
    const res = await upload(ctx, jpeg).expect(201);
    expect(res.body.rejected).toEqual([]);
    expect(res.body.accepted).toHaveLength(1);
    const item = res.body.accepted[0];
    expect(item).toMatchObject({
      type: 'image',
      status: 'published',
      caption: 'Test photo',
      album: 'Reception',
      uploaderName: 'Test Uploader',
    });
    expect(item.thumbUrl).toContain(`/api/v1/gallery/media/${item.id}/thumb`);

    const gallery = await request(ctx.app).get('/api/v1/gallery').expect(200);
    expect(gallery.body.total).toBe(1);
    expect(gallery.body.items[0].id).toBe(item.id);

    const albums = await request(ctx.app).get('/api/v1/gallery/albums').expect(200);
    expect(albums.body.albums).toContain('Reception');

    const thumb = await request(ctx.app).get(`/api/v1/gallery/media/${item.id}/thumb`).expect(200);
    expect(thumb.headers['content-type']).toContain('image/webp');
    const display = await request(ctx.app)
      .get(`/api/v1/gallery/media/${item.id}/display`)
      .expect(200);
    expect(display.headers['content-type']).toContain('image/webp');
    const download = await request(ctx.app)
      .get(`/api/v1/gallery/media/${item.id}/download`)
      .expect(200);
    expect(download.headers['content-disposition']).toContain('attachment');
  });

  it('rejects unsupported, HEIC and MOV uploads without publishing them', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    const svgRes = await upload(ctx, svg, { name: 'drawing.svg' }).expect(200);
    expect(svgRes.body.accepted).toEqual([]);
    expect(svgRes.body.rejected[0].reason).toMatch(/Unsupported file type/);

    const heic = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypheic'),
      Buffer.alloc(12),
    ]);
    const heicRes = await upload(ctx, heic, { name: 'photo.heic' }).expect(200);
    expect(heicRes.body.accepted).toEqual([]);
    expect(heicRes.body.rejected[0].reason).toMatch(/HEIC/);

    const mov = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x14]),
      Buffer.from('ftypqt  '),
      Buffer.alloc(12),
    ]);
    const movRes = await upload(ctx, mov, { name: 'clip.mov' }).expect(200);
    expect(movRes.body.accepted).toEqual([]);
    expect(movRes.body.rejected[0].reason).toMatch(/MOV/);

    const gallery = await request(ctx.app).get('/api/v1/gallery').expect(200);
    expect(gallery.body.total).toBe(0);
  });

  it('enforces the configured size and quota limits', async () => {
    const jpeg = await makeJpeg(400, 300);
    const originalMax = ctx.config.maxImageBytes;
    const originalQuota = ctx.config.mediaQuotaBytes;
    try {
      ctx.config.maxImageBytes = 200;
      const tooBig = await upload(ctx, jpeg).expect(200);
      expect(tooBig.body.accepted).toEqual([]);
      expect(tooBig.body.rejected[0].reason).toMatch(/15 MB or less/);

      ctx.config.maxImageBytes = originalMax;
      ctx.config.mediaQuotaBytes = 1;
      const quota = await upload(ctx, jpeg).expect(200);
      expect(quota.body.accepted).toEqual([]);
      expect(quota.body.rejected[0].reason).toMatch(/quota/);
    } finally {
      ctx.config.maxImageBytes = originalMax;
      ctx.config.mediaQuotaBytes = originalQuota;
    }
  });

  it('records reports and supports unpublish, republish and delete', async () => {
    const jpeg = await makeJpeg();
    const created = await upload(ctx, jpeg).expect(201);
    const id = created.body.accepted[0].id;

    await request(ctx.app)
      .post(`/api/v1/gallery/media/${id}/report`)
      .send({ reason: 'Please remove my photo' })
      .expect(202);

    const listed = await organiser.agent
      .get('/api/v1/staff/media')
      .query({ status: 'published' })
      .expect(200);
    const row = listed.body.items.find((item: { id: string }) => item.id === id);
    expect(row.reportCount).toBe(1);

    const unpublished = await organiser.agent
      .patch(`/api/v1/staff/media/${id}`)
      .set('x-csrf-token', organiser.csrf)
      .send({ status: 'unpublished' })
      .expect(200);
    expect(unpublished.body.status).toBe('unpublished');

    const hidden = await request(ctx.app).get('/api/v1/gallery').expect(200);
    expect(hidden.body.total).toBe(0);
    await request(ctx.app).get(`/api/v1/gallery/media/${id}/thumb`).expect(404);

    await organiser.agent
      .patch(`/api/v1/staff/media/${id}`)
      .set('x-csrf-token', organiser.csrf)
      .send({ status: 'published' })
      .expect(200);
    const visible = await request(ctx.app).get('/api/v1/gallery').expect(200);
    expect(visible.body.total).toBe(1);

    await organiser.agent
      .delete(`/api/v1/staff/media/${id}`)
      .set('x-csrf-token', organiser.csrf)
      .expect(204);
    const empty = await organiser.agent.get('/api/v1/staff/media').expect(200);
    expect(empty.body.total).toBe(0);
    await request(ctx.app).get(`/api/v1/gallery/media/${id}/thumb`).expect(404);
  });

  it('keeps staff media endpoints closed to the public', async () => {
    await request(ctx.app).get('/api/v1/staff/media').expect(401);
    await request(ctx.app)
      .patch('/api/v1/staff/media/anything')
      .send({ status: 'unpublished' })
      .expect(401);
    await request(ctx.app).delete('/api/v1/staff/media/anything').expect(401);
  });
});
