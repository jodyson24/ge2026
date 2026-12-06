-- GE2026 initial schema (PostgreSQL).
-- IDs are application-generated UUIDs; timestamps are ISO-8601 UTC strings.
-- Text timestamps keep comparisons and ordering portable across the Node layer.

CREATE TABLE event_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  email_norm TEXT,
  phone_norm TEXT,
  allowance INTEGER NOT NULL DEFAULT 0 CHECK (allowance >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_invitations_email ON invitations(email_norm) WHERE email_norm IS NOT NULL;
CREATE UNIQUE INDEX idx_invitations_phone ON invitations(phone_norm) WHERE phone_norm IS NOT NULL;

CREATE TABLE parties (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'guest' CHECK (kind IN ('guest', 'walkin')),
  invitation_id TEXT REFERENCES invitations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  email_norm TEXT,
  phone TEXT,
  phone_norm TEXT,
  attendance_status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (attendance_status IN ('confirmed', 'declined', 'cancelled', 'capacity_waitlisted')),
  requested_companions INTEGER NOT NULL DEFAULT 0 CHECK (requested_companions >= 0),
  approved_companions INTEGER NOT NULL DEFAULT 0 CHECK (approved_companions >= 0),
  companion_names TEXT NOT NULL DEFAULT '[]',
  privacy_ack_at TEXT NOT NULL,
  whatsapp_consent_at TEXT,
  email_verified_at TEXT,
  notes TEXT,
  walkin_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_parties_email ON parties(email_norm) WHERE email_norm IS NOT NULL AND kind = 'guest';
CREATE UNIQUE INDEX idx_parties_phone ON parties(phone_norm) WHERE phone_norm IS NOT NULL AND kind = 'guest';
CREATE INDEX idx_parties_name ON parties(name);
CREATE INDEX idx_parties_status ON parties(kind, attendance_status);

CREATE TABLE attendees (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('primary', 'companion', 'walkin')),
  approval_status TEXT NOT NULL CHECK (approval_status IN ('approved', 'pending', 'rejected', 'cancelled')),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_attendees_party ON attendees(party_id);
CREATE INDEX idx_attendees_approval ON attendees(approval_status);

CREATE TABLE passes (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_passes_party ON passes(party_id);

CREATE TABLE checkin_events (
  id TEXT PRIMARY KEY,
  attendee_id TEXT NOT NULL REFERENCES attendees(id) ON DELETE CASCADE,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('check_in', 'reverse')),
  staff_id TEXT NOT NULL,
  staff_label TEXT,
  idempotency_key TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_checkin_idem ON checkin_events(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_checkin_attendee ON checkin_events(attendee_id, created_at);
CREATE INDEX idx_checkin_party ON checkin_events(party_id, created_at);

CREATE TABLE current_admissions (
  attendee_id TEXT PRIMARY KEY REFERENCES attendees(id) ON DELETE CASCADE,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  checkin_event_id TEXT NOT NULL REFERENCES checkin_events(id),
  checked_in_at TEXT NOT NULL
);

CREATE INDEX idx_admissions_party ON current_admissions(party_id);

-- Shared dashboard login: one username/password for the couple, planner and
-- gate team. Sessions are revocable server-side and expire automatically.
CREATE TABLE staff_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  label TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('organiser', 'gate')),
  csrf_secret TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE INDEX idx_staff_sessions_expiry ON staff_sessions(expires_at);

CREATE TABLE notification_outbox (
  id TEXT PRIMARY KEY,
  party_id TEXT REFERENCES parties(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  payload_encrypted TEXT,
  payload_nonce TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'not_configured', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 6,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_outbox_due ON notification_outbox(status, next_attempt_at);

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  storage_key TEXT NOT NULL,
  original_name TEXT,
  mime TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'published', 'rejected', 'unpublished')),
  owner_party_id TEXT REFERENCES parties(id) ON DELETE SET NULL,
  uploader_name TEXT,
  caption TEXT,
  album TEXT,
  width INTEGER,
  height INTEGER,
  thumb_key TEXT,
  display_key TEXT,
  rejection_reason TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  published_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_media_status ON media_assets(status, created_at);
CREATE INDEX idx_media_album ON media_assets(album) WHERE album IS NOT NULL;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail_json TEXT
);

CREATE INDEX idx_audit_at ON audit_events(at);

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO event_settings (key, value, updated_at) VALUES
  ('expected_attendance', '250', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('warn_threshold', '250', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('hard_capacity', '', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('companion_max_request', '5', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('walkin_mode', 'organiser', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('rsvp_open', 'true', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('report_auto_unpublish', 'false', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('retention_days', '90', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
