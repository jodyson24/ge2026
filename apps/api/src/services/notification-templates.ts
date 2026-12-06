import QRCode from 'qrcode';
import { EVENT } from '@ge2026/shared';
import type { MailAttachment } from './mailer.js';

export type NotificationKind =
  | 'rsvp_confirmed'
  | 'rsvp_declined'
  | 'rsvp_waitlisted'
  | 'companion_updated'
  | 'pass_resend';

export interface NotificationData {
  name: string;
  passUrl?: string;
  partySize?: number;
  companions?: string[];
  approvedCompanions?: number;
  pendingCompanions?: number;
}

export function subjectFor(kind: NotificationKind): string {
  switch (kind) {
    case 'rsvp_confirmed':
    case 'pass_resend':
      return 'Your Gift & Emmanuel 2026 admission pass';
    case 'rsvp_declined':
      return 'Thank you for your RSVP — Gift & Emmanuel';
    case 'rsvp_waitlisted':
      return 'Your RSVP — Gift & Emmanuel 2026';
    case 'companion_updated':
      return 'Your companion places have been updated — Gift & Emmanuel';
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PALETTE = {
  burgundy: '#722F37',
  ink: '#241B1C',
  muted: '#8A6B70',
  champagne: '#F4E1B9',
  ivory: '#FBF7F0',
  line: '#E8DCCF',
};

function layout(inner: string, preview: string): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:${PALETTE.ivory};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PALETTE.ivory};padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-top:4px solid ${PALETTE.burgundy};border-radius:2px;">
            <tr>
              <td style="padding:32px 28px 8px;text-align:center;">
                <div style="font-family:Georgia,'Times New Roman',serif;letter-spacing:0.42em;color:${PALETTE.burgundy};font-size:13px;">${EVENT.couple.monogram}</div>
                <h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:27px;line-height:1.2;color:${PALETTE.ink};margin:14px 0 6px;">${EVENT.couple.displayName}</h1>
                <div style="font-family:Verdana,Arial,sans-serif;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:${PALETTE.muted};">${EVENT.wedding.dateLabel}</div>
              </td>
            </tr>
            <tr><td style="padding:8px 28px;"><div style="height:1px;background:${PALETTE.line};"></div></td></tr>
            ${inner}
            <tr>
              <td style="padding:20px 28px 30px;text-align:center;font-family:Verdana,Arial,sans-serif;font-size:11px;line-height:1.7;color:${PALETTE.muted};">
                ${EVENT.policy.adults}<br />
                Strictly by invitation · ${EVENT.couple.hashtag}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function paragraph(text: string): string {
  return `<p style="font-family:Verdana,Arial,sans-serif;font-size:14px;line-height:1.7;color:${PALETTE.ink};margin:0 0 14px;">${escapeHtml(text)}</p>`;
}

function eventDetails(): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PALETTE.ivory};border:1px solid ${PALETTE.line};border-radius:2px;">
    <tr><td style="padding:16px 18px;font-family:Verdana,Arial,sans-serif;font-size:12px;line-height:1.8;color:${PALETTE.ink};">
      <strong style="color:${PALETTE.burgundy};">Ceremony</strong> ${EVENT.wedding.ceremonyTime} · <strong style="color:${PALETTE.burgundy};">Reception</strong> ${EVENT.wedding.receptionTime}<br />
      ${escapeHtml(EVENT.venue.name)}<br />
      ${escapeHtml(EVENT.venue.addressLines.join(', '))}<br />
      <span style="color:${PALETTE.muted};">${EVENT.wedding.timezoneLabel}</span>
    </td></tr>
  </table>`;
}

export interface RenderedEmail {
  html: string;
  text: string;
  attachments: MailAttachment[];
}

export async function renderNotification(
  kind: NotificationKind,
  data: NotificationData,
): Promise<RenderedEmail> {
  const name = data.name;
  const attachments: MailAttachment[] = [];
  let inner = '';
  let text = '';

  const passBlock = async (): Promise<{ html: string; text: string }> => {
    if (!data.passUrl) return { html: '', text: '' };
    const qr = await QRCode.toBuffer(data.passUrl, {
      type: 'png',
      width: 640,
      margin: 2,
      color: { dark: PALETTE.burgundy, light: '#FFFFFF' },
    });
    attachments.push({
      filename: 'ge2026-pass.png',
      cid: 'pass-qr',
      contentType: 'image/png',
      content: qr,
    });
    const partyLine =
      data.partySize && data.partySize > 0
        ? `<p style="font-family:Verdana,Arial,sans-serif;font-size:13px;color:${PALETTE.muted};margin:0 0 12px;">Admits ${data.partySize} ${data.partySize === 1 ? 'person' : 'people'}${data.companions?.length ? `: ${escapeHtml(data.companions.join(', '))}` : ''}.</p>`
        : '';
    return {
      html: `<div style="text-align:center;padding:6px 0 4px;">
        <img src="cid:pass-qr" width="220" height="220" alt="Admission QR code" style="display:inline-block;border:1px solid ${PALETTE.line};border-radius:2px;" />
        ${partyLine}
        <p style="font-family:Verdana,Arial,sans-serif;font-size:13px;line-height:1.7;color:${PALETTE.ink};margin:0 0 10px;">
          Present this code at the event desk. You can also open your pass online:
        </p>
        <p style="margin:0 0 6px;">
          <a href="${escapeHtml(data.passUrl)}" style="font-family:Verdana,Arial,sans-serif;font-size:13px;color:${PALETTE.burgundy};">View your digital pass</a>
        </p>
        <p style="font-family:Verdana,Arial,sans-serif;font-size:11px;color:${PALETTE.muted};margin:0;">Keep this pass private. Do not forward or share the code.</p>
      </div>`,
      text: `\nPass: ${data.passUrl}\nAdmits ${data.partySize ?? ''} ${data.partySize === 1 ? 'person' : 'people'}${data.companions?.length ? ` (${data.companions.join(', ')})` : ''}\nKeep this pass private.\n`,
    };
  };

  switch (kind) {
    case 'rsvp_confirmed':
    case 'pass_resend': {
      const block = await passBlock();
      inner = `<tr><td style="padding:4px 28px 22px;">
        ${paragraph(`Dear ${name},`)}
        ${paragraph(
          kind === 'pass_resend'
            ? 'Here is your admission pass again. Your attendance is confirmed.'
            : 'Your attendance is confirmed. We are delighted that you will celebrate with us.',
        )}
        ${eventDetails()}
        <div style="height:18px;"></div>
        ${block.html}
      </td></tr>`;
      text = `Dear ${name},\n\n${
        kind === 'pass_resend'
          ? 'Here is your admission pass again.'
          : 'Your attendance is confirmed. We are delighted that you will celebrate with us.'
      }\n\n${EVENT.wedding.dateLabel}\nCeremony ${EVENT.wedding.ceremonyTime} · Reception ${EVENT.wedding.receptionTime}\n${EVENT.venue.name}\n${EVENT.venue.addressLines.join(', ')}\n${block.text}\n${EVENT.policy.adults}\n`;
      break;
    }
    case 'rsvp_declined': {
      inner = `<tr><td style="padding:4px 28px 22px;">
        ${paragraph(`Dear ${name},`)}
        ${paragraph('Thank you for letting us know that you will not be able to join us. You will be missed, and we are grateful for your kind wishes.')}
        ${eventDetails()}
      </td></tr>`;
      text = `Dear ${name},\n\nThank you for letting us know that you will not be able to join us. You will be missed, and we are grateful for your kind wishes.\n\n${EVENT.wedding.dateLabel}\n`;
      break;
    }
    case 'rsvp_waitlisted': {
      inner = `<tr><td style="padding:4px 28px 22px;">
        ${paragraph(`Dear ${name},`)}
        ${paragraph(
          'We have received your RSVP. Our confirmed guest list is currently at capacity, so your RSVP has been placed on the waiting list. We will contact you if places become available. Please do not travel without confirmation.',
        )}
        ${eventDetails()}
      </td></tr>`;
      text = `Dear ${name},\n\nWe have received your RSVP. Our confirmed guest list is currently at capacity, so your RSVP has been placed on the waiting list. We will contact you if places become available. Please do not travel without confirmation.\n\n${EVENT.wedding.dateLabel}\n`;
      break;
    }
    case 'companion_updated': {
      const block = await passBlock();
      inner = `<tr><td style="padding:4px 28px 22px;">
        ${paragraph(`Dear ${name},`)}
        ${paragraph(
          `Your companion places have been updated. Approved companions: ${data.approvedCompanions ?? 0}. Pending requests: ${data.pendingCompanions ?? 0}.`,
        )}
        ${eventDetails()}
        <div style="height:18px;"></div>
        ${block.html}
      </td></tr>`;
      text = `Dear ${name},\n\nYour companion places have been updated. Approved companions: ${data.approvedCompanions ?? 0}. Pending requests: ${data.pendingCompanions ?? 0}.\n${block.text}\n`;
      break;
    }
  }

  return {
    html: layout(inner, subjectFor(kind)),
    text,
    attachments,
  };
}
