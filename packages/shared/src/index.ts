import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/* Event configuration — single source of truth for copy, times and assets.    */
/* Edit this module to change wedding details without touching components.    */
/* -------------------------------------------------------------------------- */

export const EVENT = {
  couple: {
    nameA: 'Gift',
    nameB: 'Emmanuel',
    displayName: 'Gift & Emmanuel',
    monogram: 'GE2026',
    hashtag: '#G&E',
  },
  wedding: {
    dateISO: '2026-12-12',
    dateLabel: 'Saturday, 12 December 2026',
    shortDate: '12 · 12 · 2026',
    timezone: 'Africa/Lagos',
    timezoneLabel: 'West Africa Time (GMT+1)',
    startISO: '2026-12-12T11:00:00+01:00',
    receptionISO: '2026-12-12T15:00:00+01:00',
    endISO: '2026-12-12T21:00:00+01:00',
    ceremonyTime: '11:00 AM',
    ceremonyLabel: 'Joining',
    receptionTime: '3:00 PM',
    receptionLabel: 'Reception',
  },
  venue: {
    name: 'Chatkrum Garden & Hotel',
    addressLines: [
      'Mopa Street, after Police Divisional Headquarters',
      'Lugbe, FCT',
      'Abuja, Nigeria',
    ],
    city: 'Abuja',
    country: 'Nigeria',
    mapUrl:
      'https://www.google.com/maps/search/?api=1&query=Chatkrum+Garden+%26+Hotel+Lugbe+Abuja',
  },
  families: {
    intro: 'Together with our families',
    names: ['Pastor & Mrs Samson Osarbhiemen', 'Mr & Mrs Olufemi Afolabi'],
  },
  policy: {
    invitation:
      'Strictly by invitation. Please confirm attendance for yourself and the companions named on your invitation.',
    adults:
      'This is an adults-only celebration. We kindly ask that children do not attend.',
    confirmation:
      'Please confirm attendance as soon as possible so we can plan seating and catering accurately.',
  },
  contacts: {
    // Owner confirmed the numbers but not permission for public display yet.
    rsvpPhones: ['+234 909 858 8766', '+234 814 691 8359'],
    showPublicly: false,
  },
  gifting: {
    accountName: 'Gift & Emmanuel Joint Account',
    accountNumber: '2290787993',
    bank: 'Zenith Bank',
    message: 'For those who would like to send us a gift, your kindness means so much to us. Thank you for celebrating with us.',
  },
  palette: [
    { name: 'Burgundy', hex: '#722F37' },
    { name: 'Dusty Pink', hex: '#D4A5B0' },
    { name: 'Champagne', hex: '#F4E1B9' },
  ],
  photos: {
    hero: 'main',
    preview: ['1003433858', '1003433864', '1003433875', '1003597537'],
    gallery: [
      'main', '1003433856', '1003433857', '1003433858', '1003433859',
      '1003433860', '1003433861', '1003433862', '1003433863',
      '1003433864', '1003433865', '1003433866', '1003433867',
      '1003433869', '1003433870', '1003433871', '1003433873',
      '1003433875', '1003433876', '1003433881', '1003597537',
      '1003597538', '1003597539',
    ],
  },
  // Placeholder chapters. Do not invent relationship milestones; supply the
  // couple's own words here and set placeholder to false.
  story: [
    {
      id: 'chapter-one',
      kicker: 'Chapter One',
      title: 'The beginning',
      body: 'This chapter is reserved for Gift and Emmanuel’s own words. It is shown as a placeholder until their story is supplied — no details have been invented.',
      image: '1003433857',
      placeholder: true,
    },
    {
      id: 'chapter-two',
      kicker: 'Chapter Two',
      title: 'The journey',
      body: 'This chapter will carry Gift and Emmanuel’s own words once they share them.',
      image: '1003433863',
      placeholder: true,
    },
    {
      id: 'chapter-three',
      kicker: 'Chapter Three',
      title: 'The forever yes',
      body: 'Placeholder for the proposal or engagement story. Replace only with details the couple confirm.',
      image: '1003433870',
      placeholder: true,
    },
  ],
  schedule: [
    {
      time: '11:00 AM',
      title: 'Joining',
      detail: 'The joining of the families at Chatkrum Garden & Hotel.',
    },
    {
      time: '3:00 PM',
      title: 'Reception',
      detail: 'Dinner, dancing and celebration with family and friends.',
    },
  ],
  gallery: {
    consent:
      'By uploading, you confirm you have the right to share these photos and videos and agree they may appear publicly on this site. Ask an organiser to remove anything you later want taken down.',
    intro:
      'Moments from our journey and the celebration. Add your own photographs from the event — they appear as soon as they pass our safety checks.',
  },
  meta: {
    title: 'Gift & Emmanuel — 12 December 2026',
    description:
      'Join Gift and Emmanuel as they celebrate their wedding on Saturday, 12 December 2026 at Chatkrum Garden & Hotel, Lugbe, Abuja.',
    themeColor: '#722F37',
  },
} as const;

export const EVENT_VENUE_LINE = EVENT.venue.addressLines.join(', ');

/* -------------------------------------------------------------------------- */
/* Validation schemas                                                          */
/* -------------------------------------------------------------------------- */

export const emailSchema = z.string().trim().toLowerCase().email().max(254);

export const rsvpSchema = z.object({
  fullName: z.string().trim().min(2, 'Please enter your full name.').max(120),
  email: emailSchema,
  phone: z.string().trim().min(7, 'Please enter a phone number.').max(32),
  attending: z.boolean(),
  companionCount: z.number().int().min(0).max(10).default(0),
  companionNames: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  privacyAck: z.literal(true, 'Please acknowledge the privacy notice.'),
  whatsappConsent: z.boolean().default(false),
  website: z.string().max(0).optional(),
});

export type RsvpInput = z.infer<typeof rsvpSchema>;

export const rsvpValidateSchema = z
  .object({
    email: z.string().trim().max(254).optional(),
    phone: z.string().trim().max(32).optional(),
  })
  .refine((v) => Boolean(v.email || v.phone), {
    message: 'Provide an email or phone number.',
  });

export const rsvpResendSchema = z.object({
  email: emailSchema,
});

export const staffSessionSchema = z.object({
  username: z.string().trim().min(1, 'Enter the dashboard username.').max(80),
  password: z.string().min(1, 'Enter the dashboard password.').max(200),
});

export const resolvePassSchema = z.object({
  token: z.string().trim().min(4).max(500),
});

export const reversalSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const walkinSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(32).optional(),
  reason: z.string().trim().min(3).max(300),
  checkIn: z.boolean().default(true),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
});
export type WalkinInput = z.infer<typeof walkinSchema>;

export const patchPartySchema = z.object({
  attendanceStatus: z
    .enum(['confirmed', 'declined', 'cancelled', 'capacity_waitlisted'])
    .optional(),
  approvedCompanions: z.number().int().min(0).max(10).optional(),
  notes: z.string().trim().max(500).optional(),
  overrideCapacity: z.boolean().optional(),
});
export type PatchPartyInput = z.infer<typeof patchPartySchema>;

export const checkinSchema = z.object({
  partyId: z.string().uuid(),
  attendeeIds: z.array(z.string().uuid()).min(1).max(30),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  note: z.string().trim().max(300).optional(),
});
export type CheckinInput = z.infer<typeof checkinSchema>;

export const invitationSchema = z.object({
  label: z.string().trim().min(2).max(120),
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(32).optional(),
  allowance: z.number().int().min(0).max(10),
});

export const settingsSchema = z.object({
  hardCapacity: z.number().int().min(0).max(10000).nullable().optional(),
  warnThreshold: z.number().int().min(0).max(10000).optional(),
  expectedAttendance: z.number().int().min(0).max(10000).optional(),
  walkinMode: z.enum(['organiser', 'supervisor', 'disabled']).optional(),
  rsvpOpen: z.boolean().optional(),
  companionMaxRequest: z.number().int().min(0).max(10).optional(),
});

export const mediaPatchSchema = z.object({
  status: z.enum(['published', 'unpublished', 'rejected']),
});

export const mediaReportSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const uploadMetaSchema = z.object({
  caption: z.string().trim().max(200).optional(),
  uploaderName: z.string().trim().max(80).optional(),
  album: z.string().trim().max(60).optional(),
  code: z.string().trim().max(200).optional(),
});

/* -------------------------------------------------------------------------- */
/* Phone and email handling                                                    */
/* -------------------------------------------------------------------------- */

const DEFAULT_COUNTRY = '234';
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export type PhoneResult =
  | { ok: true; e164: string }
  | { ok: false; reason: string };

export function normalisePhone(raw: string, defaultCountry = DEFAULT_COUNTRY): PhoneResult {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'Enter a phone number.' };

  let s = trimmed.replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;

  if (s.startsWith('+')) {
    const digits = s.slice(1);
    if (E164_PATTERN.test(`+${digits}`)) return { ok: true, e164: `+${digits}` };
    return { ok: false, reason: 'Use a full international number, e.g. +234 801 234 5678.' };
  }

  if (!/^\d+$/.test(s)) {
    return { ok: false, reason: 'Enter a valid phone number.' };
  }
  if (s.startsWith('0') && s.length === 11) {
    return { ok: true, e164: `+${defaultCountry}${s.slice(1)}` };
  }
  if (s.startsWith(defaultCountry) && s.length >= 10 && s.length <= 14) {
    return { ok: true, e164: `+${s}` };
  }
  if (s.length === 10 && /^[789]/.test(s)) {
    return { ok: true, e164: `+${defaultCountry}${s}` };
  }
  return {
    ok: false,
    reason: 'Use a Nigerian mobile number (e.g. 0801 234 5678) or full international format.',
  };
}

export function maskPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const digits = e164.replace(/\D/g, '');
  if (digits.length < 7) return '••••';
  return `+${digits.slice(0, 3)} ${digits.slice(3, 5)}•• ••• ${digits.slice(-2)}`;
}

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local, domain] = email.split('@');
  if (!local || !domain) return '••••';
  return `${local.slice(0, 1)}•••@${domain}`;
}

/* -------------------------------------------------------------------------- */
/* DTOs shared between API and web                                             */
/* -------------------------------------------------------------------------- */

export type AttendanceStatus = 'confirmed' | 'declined' | 'cancelled' | 'capacity_waitlisted';
export type AttendeeType = 'primary' | 'companion' | 'walkin';
export type ApprovalStatus = 'approved' | 'pending' | 'rejected' | 'cancelled';
export type StaffRole = 'organiser' | 'gate';
export type MediaStatus = 'processing' | 'published' | 'rejected' | 'unpublished';
export type WalkinMode = 'organiser' | 'supervisor' | 'disabled';

export const STAFF_ROLES: StaffRole[] = ['organiser', 'gate'];
export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  'confirmed',
  'declined',
  'cancelled',
  'capacity_waitlisted',
];

export interface PublicEventInfo {
  couple: typeof EVENT.couple;
  wedding: typeof EVENT.wedding;
  venue: typeof EVENT.venue;
  families: typeof EVENT.families;
  policy: typeof EVENT.policy;
  palette: typeof EVENT.palette;
  gallery: typeof EVENT.gallery;
  rsvp: {
    open: boolean;
    accepting: 'confirmed' | 'waitlist';
    companionMaxRequest: number;
    expectedAttendance: number;
  };
}

export interface PassView {
  primaryName: string;
  partySize: number;
  attendeeNames: string[];
  issuedAt: string;
  event: {
    dateLabel: string;
    ceremonyTime: string;
    receptionTime: string;
    venueName: string;
    venueAddress: string;
    timezoneLabel: string;
  };
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
  requestId?: string;
}

export interface RsvpResult {
  status: 'confirmed' | 'declined' | 'capacity_waitlisted';
  partyRef: string;
  passUrl: string | null;
  approvedCompanions: number;
  pendingCompanions: number;
  emailConfigured: boolean;
}

export interface AttendeeView {
  id: string;
  name: string;
  type: AttendeeType;
  approvalStatus: ApprovalStatus;
  admitted: boolean;
  admittedAt: string | null;
}

export interface PartyDetail {
  id: string;
  ref: string;
  kind: 'guest' | 'walkin';
  name: string;
  emailMasked: string | null;
  phoneMasked: string | null;
  attendanceStatus: AttendanceStatus;
  requestedCompanions: number;
  approvedCompanions: number;
  attendees: AttendeeView[];
  pass: { id: string; createdAt: string; revokedAt: string | null; expiresAt: string | null } | null;
  checkedInCount: number;
  createdAt: string;
  notes: string | null;
  walkinReason: string | null;
}

export interface SummaryMetrics {
  invitedParties: number;
  confirmedIndividuals: number;
  approvedCompanions: number;
  checkedInIndividuals: number;
  checkedInInvited: number;
  checkedInWalkIns: number;
  remainingIndividuals: number;
  pendingCompanionRequests: number;
  walkIns: number;
  declined: number;
  waitlisted: number;
  hardCapacity: number | null;
  warnThreshold: number;
  expectedAttendance: number;
  capacityReached: boolean;
  capacityWarning: boolean;
  generatedAt: string;
}

export type ResolveState = 'valid' | 'invalid' | 'revoked' | 'expired' | 'not_confirmed';

export interface ResolveResult {
  state: ResolveState;
  party?: PartyDetail;
}

export interface CheckinOutcome {
  attendeeId: string;
  name: string;
  outcome: 'checked_in' | 'already_admitted';
  admittedAt: string;
}

export interface CheckinResult {
  partyId: string;
  results: CheckinOutcome[];
  checkedInCount: number;
  partySize: number;
  remaining: number;
}

export interface WalkinResult {
  party: PartyDetail;
  checkin: CheckinResult | null;
}

export interface MediaItem {
  id: string;
  type: 'image' | 'video';
  status: MediaStatus;
  caption: string | null;
  uploaderName: string | null;
  album: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  thumbUrl: string | null;
  displayUrl: string;
  videoUrl: string | null;
  downloadUrl: string;
  createdAt: string;
  reportCount: number;
}

export interface GalleryPage {
  items: MediaItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface StaffSessionInfo {
  role: StaffRole;
  label: string;
  expiresAt: string;
}

export interface StaffGuestRow {
  id: string;
  ref: string;
  name: string;
  attendanceStatus: AttendanceStatus;
  approvedCompanions: number;
  requestedCompanions: number;
  checkedIn: number;
  partySize: number;
  phoneMasked: string | null;
  emailMasked: string | null;
  passRevoked: boolean;
  createdAt: string;
}

export interface NotificationRow {
  id: string;
  kind: string;
  toEmail: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffSettings {
  hardCapacity: number | null;
  warnThreshold: number;
  expectedAttendance: number;
  walkinMode: WalkinMode;
  rsvpOpen: boolean;
  companionMaxRequest: number;
  reportAutoUnpublish: boolean;
}

export interface UploadResult {
  accepted: MediaItem[];
  rejected: { originalName: string; reason: string }[];
}
