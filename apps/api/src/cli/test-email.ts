import { loadConfig } from '../config.js';
import { createMailer } from '../services/mailer.js';

const to = process.argv[2];
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  throw new Error('Usage: npm run email:test -w @ge2026/api -- recipient@example.com');
}
const mailer = createMailer(loadConfig());
if (!mailer.configured) throw new Error('Email delivery is not configured.');
await mailer.send({
  to,
  subject: 'GE2026 email delivery test',
  html: '<p>This is an authorised test of the Gift & Emmanuel wedding website email settings.</p>',
  text: 'This is an authorised test of the Gift & Emmanuel wedding website email settings.',
});
console.log('Email provider accepted the test message.');
