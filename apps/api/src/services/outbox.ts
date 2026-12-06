import type { Config } from '../config.js';
import { addMinutes, all, get, nowIso, run, type Db } from '../db.js';
import { decryptPayload, encryptPayload } from '../lib/crypto.js';
import { newId } from '../lib/tokens.js';
import { MailNotConfigured, type Mailer } from './mailer.js';
import {
  renderNotification,
  subjectFor,
  type NotificationData,
  type NotificationKind,
} from './notification-templates.js';

export interface OutboxRow {
  id: string;
  party_id: string | null;
  kind: NotificationKind;
  to_email: string;
  subject: string;
  payload_encrypted: string | null;
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'not_configured' | 'cancelled';
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export async function queueNotification(
  db: Db,
  config: Config,
  args: {
    kind: NotificationKind;
    partyId: string | null;
    toEmail: string;
    data: NotificationData;
  },
): Promise<string> {
  const id = newId();
  const now = nowIso();
  await run(
    db,
    `INSERT INTO notification_outbox
       (id, party_id, kind, to_email, subject, payload_encrypted, payload_nonce, status, attempts, max_attempts, next_attempt_at, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 'queued', 0, 6, ?, NULL, ?, ?)`,
    id,
    args.partyId,
    args.kind,
    args.toEmail,
    subjectFor(args.kind),
    encryptPayload(config.outboxKey, JSON.stringify(args.data)),
    now,
    now,
    now,
  );
  return id;
}

export async function retryNotification(db: Db, id: string): Promise<boolean> {
  const result = await run(
    db,
    `UPDATE notification_outbox
     SET status = 'queued', attempts = 0, next_attempt_at = ?, last_error = NULL, updated_at = ?
     WHERE id = ? AND status IN ('failed', 'not_configured', 'cancelled')`,
    nowIso(),
    nowIso(),
    id,
  );
  return result.changes > 0;
}

export async function listNotifications(
  db: Db,
  status: string | null,
  limit = 100,
): Promise<OutboxRow[]> {
  if (status) {
    return all<OutboxRow>(
      db,
      'SELECT * FROM notification_outbox WHERE status = ? ORDER BY created_at DESC LIMIT ?',
      status,
      limit,
    );
  }
  return all<OutboxRow>(
    db,
    'SELECT * FROM notification_outbox ORDER BY created_at DESC LIMIT ?',
    limit,
  );
}

function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/\s+/g, ' ').slice(0, 300);
}

export class OutboxProcessor {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly db: Db,
    private readonly config: Config,
    private readonly mailer: Mailer,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(limit = 10): Promise<{ sent: number; failed: number; notConfigured: number }> {
    if (this.busy) return { sent: 0, failed: 0, notConfigured: 0 };
    this.busy = true;
    const outcome = { sent: 0, failed: 0, notConfigured: 0 };
    try {
      const now = this.clock().toISOString();
      const rows = await all<OutboxRow>(
        this.db,
        `SELECT * FROM notification_outbox
         WHERE status = 'queued' AND next_attempt_at <= ?
         ORDER BY created_at LIMIT ?`,
        now,
        limit,
      );

      for (const row of rows) {
        const claim = await run(
          this.db,
          `UPDATE notification_outbox SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'queued'`,
          this.clock().toISOString(),
          row.id,
        );
        if (claim.changes === 0) continue;

        if (!this.mailer.configured) {
          await run(
            this.db,
            `UPDATE notification_outbox SET status = 'not_configured', last_error = ?, updated_at = ? WHERE id = ?`,
            'Email delivery is not configured.',
            this.clock().toISOString(),
            row.id,
          );
          outcome.notConfigured += 1;
          continue;
        }

        try {
          if (!row.payload_encrypted) throw new Error('Queued payload is missing.');
          const data = JSON.parse(
            decryptPayload(this.config.outboxKey, row.payload_encrypted),
          ) as NotificationData;
          const rendered = await renderNotification(row.kind, data);
          await this.mailer.send({
            to: row.to_email,
            subject: row.subject,
            html: rendered.html,
            text: rendered.text,
            attachments: rendered.attachments,
          });
          await run(
            this.db,
            `UPDATE notification_outbox
             SET status = 'sent', payload_encrypted = NULL, last_error = NULL, updated_at = ?
             WHERE id = ?`,
            this.clock().toISOString(),
            row.id,
          );
          outcome.sent += 1;
        } catch (error) {
          if (error instanceof MailNotConfigured) {
            await run(
              this.db,
              `UPDATE notification_outbox SET status = 'not_configured', last_error = ?, updated_at = ? WHERE id = ?`,
              'Email delivery is not configured.',
              this.clock().toISOString(),
              row.id,
            );
            outcome.notConfigured += 1;
            continue;
          }
          const attempts = row.attempts + 1;
          const exhausted = attempts >= row.max_attempts;
          await run(
            this.db,
            `UPDATE notification_outbox
             SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ?
             WHERE id = ?`,
            exhausted ? 'failed' : 'queued',
            attempts,
            addMinutes(this.clock().toISOString(), Math.min(0.5 * 2 ** attempts, 60)),
            sanitizeError(error),
            this.clock().toISOString(),
            row.id,
          );
          outcome.failed += 1;
        }
      }
    } finally {
      this.busy = false;
    }
    return outcome;
  }
}

export async function notificationsForParty(db: Db, partyId: string): Promise<OutboxRow[]> {
  return all<OutboxRow>(
    db,
    'SELECT * FROM notification_outbox WHERE party_id = ? ORDER BY created_at DESC',
    partyId,
  );
}

export async function getNotification(db: Db, id: string): Promise<OutboxRow | undefined> {
  return get<OutboxRow>(db, 'SELECT * FROM notification_outbox WHERE id = ?', id);
}
