import { maskPhone } from '@ge2026/shared';
import { all, type Db } from '../db.js';

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const guarded = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export type ExportType = 'guests' | 'attendance' | 'register';

export async function buildExport(
  db: Db,
  type: ExportType,
): Promise<{ filename: string; csv: string }> {
  const stamp = new Date().toISOString().slice(0, 10);

  if (type === 'guests') {
    const rows = await all<{
      id: string;
      name: string;
      email: string | null;
      phone: string | null;
      attendance_status: string;
      requested_companions: number;
      approved_companions: number;
      approved_names: string | null;
      pending_names: string | null;
      arrived: number;
      created_at: string;
    }>(
      db,
      `SELECT p.id, p.name, p.email, p.phone, p.attendance_status,
              p.requested_companions, p.approved_companions, p.created_at,
              (SELECT string_agg(a.name, '; ' ORDER BY a.created_at) FROM attendees a
                WHERE a.party_id = p.id AND a.approval_status = 'approved') AS approved_names,
              (SELECT string_agg(a.name, '; ' ORDER BY a.created_at) FROM attendees a
                WHERE a.party_id = p.id AND a.approval_status = 'pending') AS pending_names,
              (SELECT COUNT(*) FROM current_admissions ca WHERE ca.party_id = p.id) AS arrived
       FROM parties p WHERE p.kind = 'guest' ORDER BY lower(p.name)`,
    );
    const csv = toCsv(
      [
        'Reference',
        'Name',
        'Email',
        'Phone',
        'RSVP status',
        'Requested companions',
        'Approved companions',
        'Approved attendees',
        'Pending companions',
        'Arrived',
        'Created at',
      ],
      rows.map((row) => [
        row.id.replace(/-/g, '').slice(0, 8).toUpperCase(),
        row.name,
        row.email,
        row.phone,
        row.attendance_status,
        row.requested_companions,
        row.approved_companions,
        row.approved_names,
        row.pending_names,
        row.arrived,
        row.created_at,
      ]),
    );
    return { filename: `ge2026-guests-${stamp}.csv`, csv };
  }

  if (type === 'attendance') {
    const rows = await all<{
      party_name: string;
      party_status: string;
      attendee_name: string;
      type: string;
      approval_status: string;
      checked_in_at: string | null;
      party_id: string;
    }>(
      db,
      `SELECT p.id AS party_id, p.name AS party_name, p.attendance_status AS party_status,
              a.name AS attendee_name, a.type, a.approval_status, ca.checked_in_at
       FROM attendees a
       JOIN parties p ON p.id = a.party_id
       LEFT JOIN current_admissions ca ON ca.attendee_id = a.id
       ORDER BY lower(p.name), CASE a.type WHEN 'primary' THEN 0 WHEN 'companion' THEN 1 ELSE 2 END, a.created_at`,
    );
    const csv = toCsv(
      [
        'Party reference',
        'Party',
        'Attendee',
        'Type',
        'Approval',
        'Party status',
        'Checked in at',
      ],
      rows.map((row) => [
        row.party_id.replace(/-/g, '').slice(0, 8).toUpperCase(),
        row.party_name,
        row.attendee_name,
        row.type,
        row.approval_status,
        row.party_status,
        row.checked_in_at,
      ]),
    );
    return { filename: `ge2026-attendance-${stamp}.csv`, csv };
  }

  const rows = await all<{
    id: string;
    kind: string;
    name: string;
    phone_norm: string | null;
    party_size: number;
    arrived: number;
    approved_names: string | null;
  }>(
    db,
    `SELECT p.id, p.kind, p.name, p.phone_norm,
            (SELECT COUNT(*) FROM attendees a WHERE a.party_id = p.id AND a.approval_status = 'approved') AS party_size,
            (SELECT COUNT(*) FROM current_admissions ca WHERE ca.party_id = p.id) AS arrived,
            (SELECT string_agg(a.name, '; ' ORDER BY a.created_at) FROM attendees a
              WHERE a.party_id = p.id AND a.approval_status = 'approved') AS approved_names
     FROM parties p
     WHERE p.attendance_status = 'confirmed'
     ORDER BY p.kind, lower(p.name)`,
  );
  const csv = toCsv(
    ['Reference', 'Party', 'Kind', 'Approved headcount', 'Arrived', 'Remaining', 'Contact', 'Names', 'Notes'],
    rows.map((row) => [
      row.id.replace(/-/g, '').slice(0, 8).toUpperCase(),
      row.name,
      row.kind === 'walkin' ? 'Walk-in' : 'Invited',
      row.party_size,
      row.arrived,
      Math.max(0, Number(row.party_size) - Number(row.arrived)),
      maskPhone(row.phone_norm) ?? '',
      row.approved_names,
      '',
    ]),
  );
  return { filename: `ge2026-register-${stamp}.csv`, csv };
}
