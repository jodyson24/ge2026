import { openCli } from './_shared.js';

// Prints the shared dashboard credentials source (never the password itself).
const ctx = await openCli();
console.log('');
console.log('Dashboard access');
console.log(`  Username: ${ctx.config.dashboardUsername}`);
console.log(`  Password: set in .env (DASHBOARD_PASSWORD)`);
console.log(`  Session:  ${ctx.config.staffSessionHours} hour(s)`);
console.log('');
console.log('All staff (couple, planner, gate team) share this single login.');
console.log('Change DASHBOARD_PASSWORD in .env and restart the API to rotate it.');
await ctx.close();
