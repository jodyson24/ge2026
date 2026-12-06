import { databaseHost, openCli } from './_shared.js';

const ctx = await openCli();
console.log(`Database: PostgreSQL at ${databaseHost(ctx.config)}`);
console.log(`Schema:   ${ctx.config.database.schema ?? 'public'}`);
console.log(`Media:    ${ctx.config.mediaDriver === 'r2' ? `R2 bucket ${ctx.config.r2?.bucket}` : 'local disk'}`);
if (ctx.applied.length === 0) {
  console.log('Schema already up to date. No migrations applied.');
} else {
  console.log(`Applied ${ctx.applied.length} migration(s): ${ctx.applied.join(', ')}`);
}
await ctx.close();
