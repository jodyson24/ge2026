import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Config } from '../config.js';

export interface MailAttachment {
  filename: string;
  cid?: string;
  contentType?: string;
  content: Buffer;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
}

export class MailNotConfigured extends Error {}

export interface Mailer {
  readonly configured: boolean;
  send(message: MailMessage): Promise<void>;
}

function writePreview(dir: string, message: MailMessage): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `${stamp}-${Math.random().toString(36).slice(2, 8)}.json`);
    const preview = {
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: (message.attachments ?? []).map((attachment) => ({
        filename: attachment.filename,
        cid: attachment.cid,
        contentType: attachment.contentType,
        contentB64: attachment.content.toString('base64'),
      })),
    };
    fs.writeFileSync(file, JSON.stringify(preview, null, 2));
  } catch {
    // Preview is best-effort; delivery is still reported as not configured.
  }
}

export function createMailer(config: Config): Mailer {
  if (!config.emailConfigured) {
    return {
      configured: false,
      async send(message) {
        writePreview(config.devMailDir, message);
        throw new MailNotConfigured('SMTP is not configured.');
      },
    };
  }

  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });

  return {
    configured: true,
    async send(message) {
      await transport.sendMail({
        from: `${config.smtp.fromName} <${config.smtp.fromEmail}>`,
        replyTo: config.smtp.replyTo || undefined,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: (message.attachments ?? []).map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          cid: attachment.cid,
          contentType: attachment.contentType,
        })),
      });
    },
  };
}
