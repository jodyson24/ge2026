import fs from 'node:fs';
import path from 'node:path';
import { all } from '../db.js';
import { databaseHost, openCli } from './_shared.js';

/**
 * Logical database backup. For production PostgreSQL also take a provider-level
 * snapshot (Aiven backups) and enable R2 versioning/lifecycle protection.
 */
const ctx = await openCli();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const targetDir = path.join(ctx.config.backupDir, `backup-${stamp}`);
fs.mkdirSync(targetDir, { recursive: true });

const schema = ctx.config.database.schema ?? 'public';
const tables = await all<{ table_name: string }>(
  ctx.db,
  `SELECT table_name FROM information_schema.tables
   WHERE table_schema = ? AND table_type = 'BASE TABLE'
   ORDER BY table_name`,
  schema,
);

const rowCounts: Record<string, number> = {};
for (const { table_name: table } of tables) {
  const rows = await all<Record<string, unknown>>(
    ctx.db,
    `SELECT * FROM "${table.replace(/"/g, '""')}"`,
  );
  rowCounts[table] = rows.length;
  const lines = rows.map((row) => JSON.stringify(row)).join('\n');
  fs.writeFileSync(path.join(targetDir, `${table}.jsonl`), lines.length ? `${lines}\n` : '');
}

let mediaFiles = 0;
if (ctx.config.mediaDriver === 'local' && fs.existsSync(ctx.config.mediaRoot)) {
  const mediaTarget = path.join(targetDir, 'media');
  fs.cpSync(ctx.config.mediaRoot, mediaTarget, { recursive: true });
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else mediaFiles += 1;
    }
  };
  walk(mediaTarget);
}

fs.writeFileSync(
  path.join(targetDir, 'manifest.json'),
  JSON.stringify(
    {
      createdAt: new Date().toISOString(),
      engine: 'postgresql',
      host: databaseHost(ctx.config),
      schema,
      tables: rowCounts,
      media: {
        driver: ctx.config.mediaDriver,
        bucket: ctx.config.r2?.bucket ?? null,
        localFilesCopied: mediaFiles,
      },
    },
    null,
    2,
  ),
);

console.log('');
console.log('Backup complete.');
console.log(`  Directory: ${targetDir}`);
console.log(`  Database:  PostgreSQL (${tables.length} tables, logical JSONL export)`);
console.log(
  `  Media:     ${
    ctx.config.mediaDriver === 'r2'
      ? `R2 bucket "${ctx.config.r2?.bucket}" (use Cloudflare/R2 backup tooling)`
      : `${mediaFiles} file(s) copied`
  }`,
);
console.log('');
console.log('Copy this directory to encrypted off-site storage. For production also');
console.log('keep Aiven automatic backups enabled and test a restore into a scratch');
console.log('database before the wedding.');
await ctx.close();
