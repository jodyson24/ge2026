import fs from 'node:fs';
import type { Config } from '../config.js';
import { ensureStorageDirs, loadConfig } from '../config.js';
import { closeDatabase, connectDatabase, migrate, type Db } from '../db.js';

export interface CliContext {
  config: Config;
  db: Db;
  applied: string[];
  close: () => Promise<void>;
}

export async function openCli(overrides: NodeJS.ProcessEnv = {}): Promise<CliContext> {
  const config = loadConfig(overrides);
  ensureStorageDirs(config);
  fs.mkdirSync(config.backupDir, { recursive: true });
  const db = await connectDatabase(config.database);
  const applied = await migrate(db, config.migrationsDir);
  return {
    config,
    db,
    applied,
    close: () => closeDatabase(db),
  };
}

export function argValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) return undefined;
  return value;
}

export function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(name);
}

export function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

export function databaseHost(config: Config): string {
  try {
    return new URL(config.database.url).host;
  } catch {
    return 'unknown';
  }
}
