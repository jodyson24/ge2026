import { openCli } from './_shared.js';

// Prints the shared dashboard credentials source (never the password itself).
const ctx = await openCli();
console.log('');
console.log('Dashboard access');
console.log(`  Username: ${ctx.config.dashboardUsername}`);
console.log('  Password: protected file configured by DASHBOARD_PASSWORD_FILE');
console.log(`  Session:  ${ctx.config.staffSessionHours} hour(s)`);
console.log('');
console.log('All staff (couple, planner, gate team) share this single login.');
console.log('Change the protected password file and restart the API to rotate it.');
await ctx.close();
