import fs from 'node:fs';
import path from 'node:path';
import { normalisePhone } from '@ge2026/shared';
import { get, nowIso, run } from '../db.js';
import { newId } from '../lib/tokens.js';
import { argValue, fail, openCli } from './_shared.js';

const argv = process.argv.slice(2);
const file = argValue(argv, '--file');
if (!file) {
  fail('Usage: npm run invitations:import -- --file ./path/to/roster.csv');
}
const filePath = path.resolve(process.cwd(), file);
if (!fs.existsSync(filePath)) fail(`File not found: ${filePath}`);

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

const rows = parseCsv(fs.readFileSync(filePath, 'utf8'));
const [headerRow, ...dataRows] = rows;
if (!headerRow) fail('The CSV file is empty.');
const header = headerRow.map((name) => name.trim().toLowerCase());
const col = (name: string): number => header.indexOf(name);
if (col('label') === -1) fail('CSV must include a "label" column (e.g. label,email,phone,allowance,status).');

const ctx = await openCli();
let inserted = 0;
let skipped = 0;
let invalid = 0;
const errors: string[] = [];

for (const [offset, row] of dataRows.entries()) {
  const line = offset + 2;
  const label = (row[col('label')] ?? '').trim();
  if (label.length < 2) {
    invalid += 1;
    errors.push(`line ${line}: label is required`);
    continue;
  }
  const emailRaw = col('email') === -1 ? '' : (row[col('email')] ?? '').trim().toLowerCase();
  const phoneRaw = col('phone') === -1 ? '' : (row[col('phone')] ?? '').trim();
  let phone: string | null = null;
  if (phoneRaw) {
    const normalised = normalisePhone(phoneRaw);
    if (!normalised.ok) {
      invalid += 1;
      errors.push(`line ${line}: ${normalised.reason}`);
      continue;
    }
    phone = normalised.e164;
  }
  const allowanceRaw = col('allowance') === -1 ? '0' : (row[col('allowance')] ?? '0').trim();
  const allowance = Number(allowanceRaw === '' ? '0' : allowanceRaw);
  if (!Number.isInteger(allowance) || allowance < 0 || allowance > 10) {
    invalid += 1;
    errors.push(`line ${line}: allowance must be an integer 0–10`);
    continue;
  }
  const status = ((col('status') === -1 ? '' : row[col('status')] ?? '').trim().toLowerCase() || 'active');
  if (status !== 'active' && status !== 'inactive') {
    invalid += 1;
    errors.push(`line ${line}: status must be active or inactive`);
    continue;
  }

  const duplicate = await get<{ id: string }>(
    ctx.db,
    `SELECT id FROM invitations
     WHERE (email_norm IS NOT NULL AND email_norm = ?)
        OR (phone_norm IS NOT NULL AND phone_norm = ?)`,
    emailRaw || null,
    phone,
  );
  if (duplicate) {
    skipped += 1;
    continue;
  }

  const now = nowIso();
  await run(
    ctx.db,
    `INSERT INTO invitations (id, label, email_norm, phone_norm, allowance, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    newId(),
    label.slice(0, 120),
    emailRaw || null,
    phone,
    allowance,
    status,
    now,
    now,
  );
  inserted += 1;
}

console.log('');
console.log(`Imported ${inserted} invitation(s) from ${path.basename(filePath)}.`);
if (skipped > 0) console.log(`Skipped ${skipped} duplicate contact(s).`);
if (invalid > 0) {
  console.log(`Rejected ${invalid} invalid row(s):`);
  for (const message of errors.slice(0, 20)) console.log(`  - ${message}`);
  if (errors.length > 20) console.log(`  ...and ${errors.length - 20} more.`);
}
console.log('Invitations are private. They are matched on RSVP but never exposed publicly.');
await ctx.close();
process.exit(invalid > 0 && inserted === 0 ? 1 : 0);
