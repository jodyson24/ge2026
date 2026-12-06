import { get, nowIso, run } from '../db.js';
import { newId } from '../lib/tokens.js';
import { createRsvp } from '../services/rsvp.js';
import { databaseHost, fail, hasFlag, openCli } from './_shared.js';

const argv = process.argv.slice(2);
const reset = hasFlag(argv, '--reset');
const confirmedReset = hasFlag(argv, '--yes');

if (reset && !confirmedReset) {
  fail('--reset deletes all guests, passes and check-ins. Re-run with --reset --yes to confirm.');
}

const ctx = await openCli();

if (reset) {
  for (const table of [
    'current_admissions',
    'checkin_events',
    'passes',
    'attendees',
    'notification_outbox',
    'parties',
    'invitations',
    'media_assets',
    'audit_events',
    'idempotency_keys',
    'staff_sessions',
  ]) {
    await run(ctx.db, `DELETE FROM ${table}`);
  }
  console.log('Cleared guest, pass, gate and media data (settings preserved).');
}

const existing =
  (await get<{ n: number }>(
    ctx.db,
    "SELECT COUNT(*) AS n FROM parties WHERE kind = 'guest'",
  ))?.n ?? 0;
if (existing > 0 && !reset) {
  console.log(`Database already contains ${existing} guest part${existing === 1 ? 'y' : 'ies'}.`);
  console.log('Use --reset --yes to replace with synthetic data.');
  await ctx.close();
  process.exit(0);
}

const FIRST_NAMES = [
  'Ada', 'Bola', 'Chidi', 'Damilola', 'Emeka', 'Funmi', 'Gbenga', 'Halima',
  'Ifeanyi', 'Jumoke', 'Kelechi', 'Ladi', 'Musa', 'Ngozi', 'Obinna', 'Peace',
  'Rotimi', 'Sade', 'Tunde', 'Uche', 'Veronica', 'Wale', 'Yemi', 'Zainab',
  'Amaka', 'Bode', 'Chioma', 'Dapo', 'Ese', 'Femi', 'Grace', 'Hassan',
  'Ijeoma', 'Jide', 'Kemi', 'Lola', 'Mide', 'Nkem', 'Ola', 'Precious',
];
const LAST_NAMES = [
  'Adeyemi', 'Balogun', 'Chukwu', 'Danjuma', 'Eze', 'Falade', 'Garba', 'Hassan',
  'Ibrahim', 'Jaiyeola', 'Kalu', 'Lawal', 'Mohammed', 'Nwachukwu', 'Okoro', 'Peters',
  'Quist', 'Raji', 'Sanusi', 'Thomas', 'Umar', 'Victoria', 'Williams', 'Yusuf',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261212);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)] as T;

const TARGET_ATTENDEES = 250;
const PARTY_SIZES = [1, 2, 2, 3, 1, 4, 2, 1, 5, 2, 3, 1];
let individuals = 0;
let parties = 0;
let index = 0;
let declined = 0;

console.log(`Seeding synthetic RSVPs against ${databaseHost(ctx.config)} ...`);

while (individuals < TARGET_ATTENDEES) {
  index += 1;
  const planned = pick(PARTY_SIZES);
  const companions = Math.min(planned - 1, TARGET_ATTENDEES - individuals - 1);
  const attending = index % 7 !== 0;
  const first = pick(FIRST_NAMES);
  const last = pick(LAST_NAMES);
  const fullName = `${first} ${last}`;
  const companionNames = Array.from({ length: Math.max(companions, 0) }, () =>
    `${pick(FIRST_NAMES)} ${last}`,
  );
  const email = `seed.guest${index}@example.test`;

  if (attending && companions > 0) {
    const now = nowIso();
    await run(
      ctx.db,
      `INSERT INTO invitations (id, label, email_norm, phone_norm, allowance, status, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, 'active', ?, ?)`,
      newId(),
      `${fullName} household`,
      email,
      companions,
      now,
      now,
    );
  }

  await createRsvp(ctx.db, ctx.config, {
    fullName,
    email,
    phone: `+2348090${String(100000 + index).slice(-6)}`,
    attending,
    companionCount: attending ? Math.max(companions, 0) : 0,
    companionNames: attending ? companionNames : [],
    privacyAck: true,
    whatsappConsent: index % 3 === 0,
  });

  parties += 1;
  if (attending) {
    individuals += 1 + Math.max(companions, 0);
  } else {
    declined += 1;
  }
}

const confirmed = (
  await get<{ n: number }>(
    ctx.db,
    "SELECT COUNT(*) AS n FROM attendees WHERE type = 'primary' AND approval_status = 'approved'",
  )
)?.n;
const head = (
  await get<{ n: number }>(
    ctx.db,
    "SELECT COUNT(*) AS n FROM attendees WHERE approval_status = 'approved'",
  )
)?.n;

console.log('');
console.log('Synthetic seed complete.');
console.log(`  Parties created:        ${parties}`);
console.log(`  Declined parties:       ${declined}`);
console.log(`  Confirmed primaries:    ${confirmed ?? 0}`);
console.log(`  Approved individuals:   ${head ?? 0} (planning target ${TARGET_ATTENDEES})`);
console.log('');
console.log('All names, emails and phone numbers are synthetic (@example.test).');
console.log('Emails are queued in the outbox and will be marked not configured without SMTP.');
await ctx.close();
