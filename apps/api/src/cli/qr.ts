import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { repoRoot } from '../paths.js';
import { openCli } from './_shared.js';

const ctx = await openCli();
const outDir = path.join(repoRoot, 'docs', 'qr');
fs.mkdirSync(outDir, { recursive: true });

const targets: { name: string; label: string; url: string }[] = [
  {
    name: 'landing',
    label: 'Home / Our Story',
    url: `${ctx.config.appUrl}/`,
  },
  {
    name: 'rsvp',
    label: 'RSVP form',
    url: `${ctx.config.appUrl}/rsvp`,
  },
];

console.log('');
console.log(`App URL: ${ctx.config.appUrl}`);
console.log('Verify this destination matches the printed invitations before printing.');
console.log('');

for (const target of targets) {
  const file = path.join(outDir, `${target.name}.png`);
  await QRCode.toFile(file, target.url, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 1200,
    color: { dark: '#722F37', light: '#FBF7F0' },
  });
  console.log(`  ${target.label}: ${target.url}`);
  console.log(`  -> ${path.relative(repoRoot, file)}`);
}

console.log('');
console.log('Printed passes should use the /rsvp code so guests scan straight into RSVP.');
console.log('Both codes land on the public site; no secret data is encoded.');
await ctx.close();
