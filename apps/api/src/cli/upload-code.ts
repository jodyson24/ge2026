import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, storageRoot } from '../paths.js';
import { fail, hasFlag } from './_shared.js';

const code = crypto.randomBytes(18).toString('base64url');
const writeEnv = hasFlag(process.argv.slice(2), '--write-env');

console.log('');
console.log('New gallery upload code generated:');
console.log('');
console.log(`  ${code}`);
console.log('');

if (writeEnv) {
  const envPath = path.join(repoRoot, '.env');
  if (!fs.existsSync(envPath)) {
    fail('.env does not exist. Copy .env.example to .env first, then re-run with --write-env.');
  }
  const current = fs.readFileSync(envPath, 'utf8');
  const line = `GALLERY_UPLOAD_CODE=${code}`;
  const next = /^GALLERY_UPLOAD_CODE=.*$/m.test(current)
    ? current.replace(/^GALLERY_UPLOAD_CODE=.*$/m, line)
    : `${current.replace(/\s*$/, '')}\n${line}\n`;
  fs.writeFileSync(envPath, next);
  console.log(`Updated ${path.join('.env')} with the new code. Restart the API to apply it.`);
} else {
  console.log('Add this to your server .env and restart the API:');
  console.log(`  GALLERY_UPLOAD_CODE=${code}`);
}

const scratch = path.join(storageRoot, 'gallery-upload-code.txt');
fs.mkdirSync(storageRoot, { recursive: true });
fs.writeFileSync(scratch, `${code}\n`);
console.log('');
console.log(`A copy is stored at ${path.relative(repoRoot, scratch)} (gitignored).`);
console.log('Share it with guests at the event; rotate it after the wedding.');
