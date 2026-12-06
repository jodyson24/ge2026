import fs from 'node:fs';
import { createApp } from './app.js';
import { ensureStorageDirs, loadConfig } from './config.js';
import { closeDatabase, connectDatabase, migrate } from './db.js';
import { createMailer } from './services/mailer.js';
import { OutboxProcessor } from './services/outbox.js';
import { getSetting, setSetting } from './services/settings.js';

async function main(): Promise<void> {
  const config = loadConfig();
  ensureStorageDirs(config);
  fs.mkdirSync(config.backupDir, { recursive: true });
  fs.mkdirSync(config.devMailDir, { recursive: true });

  const db = await connectDatabase(config.database);
  const applied = await migrate(db, config.migrationsDir);
  if (applied.length > 0) {
    console.log(`[api] applied migrations: ${applied.join(', ')}`);
  }

  if (config.initialHardCapacity !== null && (await getSetting(db, 'hard_capacity')) === '') {
    await setSetting(db, 'hard_capacity', String(config.initialHardCapacity));
    console.log(`[api] initial hard capacity set to ${config.initialHardCapacity}`);
  }

  if (!config.emailConfigured) {
    console.warn('[api] SMTP is not configured; notifications will be marked "not configured".');
  }
  if (!config.galleryUploadCode) {
    console.warn('[api] GALLERY_UPLOAD_CODE is not set; guest gallery uploads are disabled.');
  }
  if (config.database.ssl && !config.database.ssl.rejectUnauthorized) {
    console.warn(
      '[api] database TLS is encrypted but the server certificate is not verified. Set DATABASE_SSL_CA to the provider CA bundle for full verification.',
    );
  }
  if (config.mediaDriver === 'r2') {
    console.log(`[api] media storage: Cloudflare R2 bucket "${config.r2?.bucket}"`);
  } else {
    console.log(`[api] media storage: local disk (${config.mediaRoot})`);
  }
  if (config.dashboardUsername === 'afolabi' && config.dashboardPassword === 'afolabi') {
    console.warn('[api] dashboard login is using the default credentials. Change DASHBOARD_PASSWORD before the event.');
  }

  const mailer = createMailer(config);
  const outbox = new OutboxProcessor(db, config, mailer);
  outbox.start();

  const app = createApp(db, config);
  const server = app.listen(config.port, config.listenHost, () => {
    const actual = server.address();
    const port = typeof actual === 'object' && actual ? actual.port : config.port;
    console.log(`[api] listening on http://localhost:${port} (APP_URL=${config.appUrl})`);
    const host = new URL(config.database.url).hostname;
    console.log(`[api] database: PostgreSQL at ${host}`);
  });

  const shutdown = (signal: string): void => {
    console.log(`[api] ${signal} received, shutting down.`);
    outbox.stop();
    server.close(() => {
      void closeDatabase(db).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error(`[api] failed to start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
