import { nowIso, run, type Db } from '../db.js';
import { newId } from '../lib/tokens.js';

export interface AuditEntry {
  actorType: 'staff' | 'guest' | 'system';
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Record<string, unknown>;
}

export async function audit(db: Db, entry: AuditEntry): Promise<void> {
  await run(
    db,
    `INSERT INTO audit_events (id, at, actor_type, actor_id, action, target_type, target_id, detail_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    newId(),
    nowIso(),
    entry.actorType,
    entry.actorId ?? null,
    entry.action,
    entry.targetType ?? null,
    entry.targetId ?? null,
    entry.detail ? JSON.stringify(entry.detail) : null,
  );
}
