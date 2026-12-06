import { afterEach, expect, test, vi } from 'vitest';
import { createMailer } from '../src/services/mailer.js';
import type { Config } from '../src/config.js';

afterEach(() => vi.unstubAllGlobals());

test('Brevo API sends email and attached QR without an unsupported CID reference', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
  vi.stubGlobal('fetch', fetchMock);
  const config = {
    brevo: { apiKey: 'synthetic-key', fromEmail: 'sender@example.test', fromName: 'GE2026', replyTo: '' },
    emailConfigured: true,
  } as Config;
  await createMailer(config).send({
    to: 'guest@example.test', subject: 'Pass', html: '<img src="cid:pass-qr"><a href="https://example.test/pass">Pass</a>',
    text: 'Pass link', attachments: [{ filename: 'pass.png', cid: 'pass-qr', content: Buffer.from('qr') }],
  });
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.brevo.com/v3/smtp/email');
  expect(options.headers['api-key']).toBe('synthetic-key');
  const body = JSON.parse(options.body);
  expect(body.sender.email).toBe('sender@example.test');
  expect(body.to).toEqual([{ email: 'guest@example.test' }]);
  expect(body.htmlContent).not.toContain('cid:');
  expect(body.attachment).toEqual([{ name: 'pass.png', content: Buffer.from('qr').toString('base64') }]);
});

test('Brevo API rejection fails delivery', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
  const config = { brevo: { apiKey: 'synthetic-key', fromEmail: 'sender@example.test', fromName: 'GE2026', replyTo: '' }, emailConfigured: true } as Config;
  await expect(createMailer(config).send({ to: 'guest@example.test', subject: 'Test', html: '<p>Test</p>', text: 'Test' }))
    .rejects.toThrow('Brevo API rejected email (HTTP 401).');
});
