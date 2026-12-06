# GE2026 API reference

Base URL: `/api/v1`. The API and SPA are served from the same origin in production. Request and response bodies are JSON unless stated otherwise. All timestamps are ISO-8601 UTC.

## Conventions

- **Error envelope** (all non-2xx responses):

  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Please check the highlighted fields.",
      "details": { "fieldErrors": { "phone": ["..."] } },
      "requestId": "6f1d…"
    }
  }
  ```

  `details` is optional. `X-Request-Id` is also set on every response. Server errors log only the request ID, method, path and error — not guest data.

- **Caching/headers**: `/api/*` responses are `Cache-Control: no-store`. `/pass/*` and `/event-desk*` pages add `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`. Media derivatives set long-lived immutable caching for thumbnails/displays and shorter caching for downloads.

- **Staff auth**: sign in with the shared dashboard username and password at `POST /staff/session`. The response sets `ge_staff` (HttpOnly) and `ge_csrf` (readable) cookies, both `SameSite=Strict` (and `Secure` in production). Every unsafe staff request must send `x-csrf-token` matching the `ge_csrf` cookie. Mutating requests with a foreign `Origin` are rejected.

- **Idempotency**: `POST /rsvp` accepts an `Idempotency-Key` header; `POST /staff/checkins` and `POST /staff/walkins` accept `idempotencyKey` in the body or the header. Replays return the original result without creating duplicate records. Keys are scoped per operation.

- **Rate limits** (in-process; disabled under `NODE_ENV=test`):

  | Scope | Window | Limit |
  | --- | --- | --- |
  | `POST /rsvp` | 10 min | 12 |
  | `POST /rsvp/validate` | 10 min | 60 |
  | `POST /rsvp/resend` | 15 min | 5 |
  | `GET /passes/:token` | 5 min | 120 |
  | `POST /gallery/uploads` | 60 min | 20 |
  | `POST /gallery/media/:id/report` | 60 min | 10 |
  | Public gallery reads | 1 min | 120 |
  | `POST /staff/session` | 10 min | 15 |

---

## Public endpoints

### `GET /healthz` (unversioned)

```json
{ "ok": true, "service": "ge2026-api", "database": "ok", "media": "r2", "time": "2026-12-01T10:00:00.000Z" }
```

`database` is `ok` only after a successful `SELECT 1`; `media` is `local` or `r2`.

### `GET /event`

Public event facts plus RSVP state. No guest data.

```json
{
  "couple": { "nameA": "Gift", "nameB": "Emmanuel", "displayName": "Gift & Emmanuel", "monogram": "GE2026", "hashtag": "#G&E" },
  "wedding": { "dateISO": "2026-12-12", "startISO": "2026-12-12T11:00:00+01:00", "...": "..." },
  "venue": { "name": "Chatkrum Garden & Hotel", "addressLines": ["…"], "city": "Abuja", "country": "Nigeria", "mapUrl": "…" },
  "families": { "intro": "Together with our families", "names": ["Pastor & Mrs Samson Osarbhiemen", "Mr & Mrs Olufemi Afolabi"] },
  "policy": { "invitation": "…", "adults": "…", "confirmation": "…" },
  "palette": [{ "name": "Burgundy", "hex": "#722F37" }],
  "gallery": { "intro": "…", "consent": "…" },
  "rsvp": { "open": true, "accepting": "confirmed", "companionMaxRequest": 5, "expectedAttendance": 250 }
}
```

`rsvp.accepting` is `"confirmed"` or `"waitlist"` (hard capacity reached). RSVP contact numbers are **not** included while `contacts.showPublicly` is false.

### `POST /rsvp/validate`

Body: `{ "email"?: string, "phone"?: string }` (at least one). Returns the allowance for that contact without exposing whether a record exists beyond the allowance itself.

```json
{ "allowance": 2, "maxRequest": 5 }
```

### `POST /rsvp`

Body (`rsvpSchema`):

```json
{
  "fullName": "Test Guest",
  "email": "test.guest@example.test",
  "phone": "0803 555 0100",
  "attending": true,
  "companionCount": 2,
  "companionNames": ["Companion One", "Companion Two"],
  "privacyAck": true,
  "whatsappConsent": false,
  "website": ""
}
```

`website` is a honeypot and must be empty. Phone is normalised to E.164 (Nigerian formats accepted). `privacyAck` must be `true`. `companionCount` is 0–10 and bounded by the current `companionMaxRequest`.

Response `201` (`RsvpResult`). The pass URL is returned only for confirmed parties; no email or phone is echoed in the pass view.

```json
{
  "status": "confirmed",
  "partyRef": "8F3C2A1B",
  "passUrl": "https://…/pass/<opaque-token>",
  "approvedCompanions": 2,
  "pendingCompanions": 0,
  "emailConfigured": true
}
```

Behaviour:

- Primary confirmation is automatic; no manual approval. Decline (`attending: false`) returns `status: "declined"` with `passUrl: null` and queues an acknowledgement.
- Companions within the invitation allowance are approved automatically; excess requests are created `pending` independently and do not block the primary.
- With a hard capacity enabled and no room, the party is `capacity_waitlisted` and receives no admission pass.
- Core RSVP state is persisted regardless of email delivery; the confirmation is queued in the outbox.

Errors: `400 VALIDATION_ERROR`, `409 RSVP_EXISTS` (duplicate email/phone), `409 RSVP_CLOSED`, `429 RATE_LIMITED`.

### `POST /rsvp/resend`

Body: `{ "email": "…" }`. Always `202 { "ok": true }` for well-formed input (anti-enumeration). Queues a resend only if a confirmed party exists; never creates another pass.

### `GET /passes/:token`

Returns the read-only pass view (`PassView`). The token is the opaque pass credential (also the last segment of `/pass/<token>`).

```json
{
  "primaryName": "Test Guest",
  "partySize": 3,
  "attendeeNames": ["Test Guest", "Companion One", "Companion Two"],
  "issuedAt": "2026-11-01T12:00:00.000Z",
  "event": { "dateLabel": "Saturday, 12 December 2026", "ceremonyTime": "11:00 AM", "receptionTime": "3:00 PM", "venueName": "…", "venueAddress": "…", "timezoneLabel": "…" }
}
```

Errors: `404 PASS_NOT_FOUND`, `410 PASS_REVOKED`, `410 PASS_EXPIRED`, `410 PASS_INACTIVE`.

### Gallery

- `GET /gallery?page=1&pageSize=24&album=&q=` → `GalleryPage`: `{ items: MediaItem[], page, pageSize, total }`. Only published media. `MediaItem` includes the optional uploader display name (never contact data), caption, dimensions, `thumbUrl`, `displayUrl`, `videoUrl`, `downloadUrl`, `reportCount`.
- `GET /gallery/albums` → `{ "albums": [{ "album": "Ceremony", "count": 12 }] }`.
- `GET /gallery/media/:id/thumb|display|video|download` — published derivatives only. `download` is an attachment with sanitised metadata for images. `thumb`/`display` are WebP with EXIF/GPS stripped. Missing/unpublished media → `404 NOT_FOUND`.
- `POST /gallery/media/:id/report` — body `{ "reason": "min 3 chars" }` → `202 { "ok": true }`. Reporting may auto-unpublish if the organiser enables that setting (default off).
- `POST /gallery/uploads` — `multipart/form-data`, field `files` (1–10), plus `code` (or `x-upload-code` header), optional `caption`, `uploaderName`, `album`.

  ```json
  {
    "accepted": [ { "id": "…", "status": "published", "displayUrl": "…", "downloadUrl": "…" } ],
    "rejected": [ { "originalName": "clip.mov", "reason": "MOV/HEIC is not supported…" } ]
  }
  ```

  Status is `201` if anything was accepted, `200` if only rejections. Limits: 15 MB per image, 100 MB per video, 10 files per batch, configured total quota and disk-space checks. Accepted types: JPEG, PNG, WebP, MP4, WebM. Rejected uploads are stored in quarantine and never published. Errors: `403 UPLOAD_CODE_REQUIRED` (missing/wrong code), `503 NOT_CONFIGURED` (no guest code set), `413 UPLOAD_LIMIT`, `400 VALIDATION_ERROR`, `429 RATE_LIMITED`.

---

## Staff endpoints

All require a valid staff session. Every session created by the shared dashboard login has the `organiser` role, so all routes are available to anyone signed in; keep the login to trusted people. Mutations require `x-csrf-token`. Without a session: `401 UNAUTHORISED`.

### Session

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/staff/session` | Body `{ "username", "password" }` → `201 { role, label, expiresAt }`; sets cookies. Credentials are checked against `DASHBOARD_USERNAME` and the protected `DASHBOARD_PASSWORD_FILE` in constant time; `401` if wrong, `429` after too many attempts. |
| `GET` | `/staff/session` | `{ role, label, expiresAt }` |
| `DELETE` | `/staff/session` | `204`; revokes the session and clears cookies. |

### Summary and guests

- `GET /staff/summary` → `SummaryMetrics`:

  ```json
  {
    "invitedParties": 100,
    "confirmedIndividuals": 250,
    "approvedCompanions": 150,
    "checkedInIndividuals": 0,
    "checkedInInvited": 0,
    "checkedInWalkIns": 0,
    "remainingIndividuals": 250,
    "pendingCompanionRequests": 0,
    "walkIns": 0,
    "declined": 3,
    "waitlisted": 0,
    "hardCapacity": null,
    "warnThreshold": 250,
    "expectedAttendance": 250,
    "capacityReached": false,
    "capacityWarning": true,
    "generatedAt": "…"
  }
  ```

  Metrics are defined without double-counting: `confirmedIndividuals` counts primaries plus approved companions; `remainingIndividuals` is confirmed plus approved walk-ins minus checked-in, floored at zero.

- `GET /staff/guests?status=&q=&page=1&pageSize=50` → `{ rows: StaffGuestRow[], total, page, pageSize }`. `status` accepts `confirmed`, `declined`, `cancelled`, `capacity_waitlisted` or `all`. `q` (≥2 chars) matches names and phone digits. Rows mask phone/email.
- `GET /staff/guests/:id` → `PartyDetail` with attendee admission states and pass metadata.
- `GET /staff/search?q=` → `{ "results": StaffGuestRow[] }` (max 40). Queries shorter than two characters return an empty list; matching covers names, phone digits (three or more) and the 8-character party reference. Duplicate names are disambiguated by masked contacts.

### Admission

- `POST /staff/passes/resolve` — body `{ "token": "…" }`. Accepts a raw token or a `/pass/<token>` URL. → `{ "state": "valid" | "invalid" | "revoked" | "expired" | "not_confirmed", "party"?: PartyDetail }`. This is a read-only preview; it does not admit anyone.
- `POST /staff/checkins` — body:

  ```json
  { "partyId": "uuid", "attendeeIds": ["uuid"], "idempotencyKey": "optional", "note": "optional" }
  ```

  → `201 CheckinResult`:

  ```json
  {
    "partyId": "…",
    "results": [ { "attendeeId": "…", "name": "…", "outcome": "checked_in", "admittedAt": "…" } ],
    "checkedInCount": 1,
    "partySize": 3,
    "remaining": 2
  }
  ```

  `outcome` is `checked_in` or `already_admitted`. Check-in is a single transaction with a unique active admission per attendee; simultaneous duplicate scans cannot double-count or exceed approved headcount. Errors: `409 PARTY_NOT_CONFIRMED`, `400 VALIDATION_ERROR` (attendee not in party), `409 CAPACITY_REACHED` (walk-ins), `401`/`403`/`403 CSRF_INVALID`.
- `POST /staff/checkins/:id/reverse` — body `{ "reason": "min 3 chars" }` → `PartyDetail`. Reversal removes the active admission and writes an immutable audit event (`checkin.reverse`) with the reason and staff identity. `409 NOT_ADMITTED` if absent.
- `GET /staff/checkins/recent` → `{ items: [...] }` (latest 30).

### Walk-ins

`POST /staff/walkins` — body:

```json
{ "fullName": "…", "phone": "optional", "reason": "min 3 chars", "checkIn": true, "idempotencyKey": "optional" }
```

→ `201 WalkinResult` `{ party, checkin }`. Policy: `walkinMode` is `organiser` (default), `supervisor` (any staff session) or `disabled`; enforced server-side. Hard capacity and adults-only policy apply. Walk-ins are tracked separately in summary metrics and exports. Errors: `403 FORBIDDEN` (policy), `409 CAPACITY_REACHED`, `400 VALIDATION_ERROR`.

### Invitations and RSVPs

- `POST /staff/invitations` — `{ "label", "email"?, "phone"?, "allowance": 0-10 }` → `201`. Requires email or phone. Duplicate contact → `409 INVITATION_EXISTS`.
- `GET /staff/invitations` → `{ items: [...] }`.
- `PATCH /staff/invitations/:id` — `{ "label"?, "allowance"?, "status"?: "active"|"inactive" }` → `{ ok: true }`.
- `PATCH /staff/rsvps/:id` — `{ "attendanceStatus"?, "approvedCompanions"?, "notes"?, "overrideCapacity"? }` → `PartyDetail`. Declining or cancelling revokes active passes. Companion approvals can never exceed the number requested and never exceed 10; reducing approvals cancels excess attendee records and updates the existing pass entitlement (no duplicate admission rights). Capacity overrides require `overrideCapacity: true` and are audited.

### Passes

- `POST /staff/passes/:partyId/rotate` → `{ "passUrl": "…/pass/<new-token>" }`. The old token stops working.
- `POST /staff/passes/:partyId/revoke` → `204`.
- `POST /staff/passes/:partyId/resend` → `{ "ok": true }`; `409 NO_ACTIVE_PASS` if none. Queues email without issuing another pass.

### Notifications and exports

- `GET /staff/notifications?status=` → `{ items: NotificationRow[] }` (latest 200). Statuses include `queued`, `sent`, `failed`, `not_configured`.
- `POST /staff/notifications/:id/retry` → `{ ok: true }`; only `failed` or `not_configured` rows are retryable, otherwise `409 NOT_RETRYABLE`.
- `GET /staff/exports?type=guests|attendance|register` → `text/csv` attachment with UTF-8 BOM and `no-store`. User-controlled cells are prefixed to neutralise spreadsheet formulas (`=`, `+`, `-`, `@`, tab, CR). `register` masks phone/email for printed fallback.

### Media (staff)

- `POST /staff/media` — multipart `files` (+ optional `caption`, `album`, `uploaderName`) → `201/200` like guest uploads. No upload code required; uploader defaults to `Staff (<label>)`. Publishes immediately after validation.
- `GET /staff/media?status=&page=&pageSize=` → `GalleryPage` (all statuses).
- `PATCH /staff/media/:id` — `{ "status": "published" | "unpublished" | "rejected" }` → `MediaItem`.
- `DELETE /staff/media/:id` → `204`; removes files and record.
- `GET /staff/media/assets/:id/thumb|display|video|download|original` — includes non-published statuses. `original` returns the unsanitised upload (EXIF/GPS intact).

### Settings

- `GET /staff/settings` → `StaffSettings`: `{ hardCapacity, warnThreshold, expectedAttendance, walkinMode, rsvpOpen, companionMaxRequest, reportAutoUnpublish }`.
- `PATCH /staff/settings` — any subset of:

  ```json
  {
    "hardCapacity": null,
    "warnThreshold": 250,
    "expectedAttendance": 250,
    "walkinMode": "organiser",
    "rsvpOpen": true,
    "companionMaxRequest": 5
  }
  ```

  `hardCapacity: null` disables the hard limit. Every change is audited with before/after values.

---

## Error codes

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Body or parameters failed validation; `details` may carry field errors. |
| 400 | `INVALID_JSON` | Malformed JSON body. |
| 401 | `UNAUTHORISED` | Missing/invalid staff session, or wrong dashboard credentials. |
| 403 | `FORBIDDEN` | Policy does not permit the action. |
| 403 | `CSRF_INVALID` | Missing/mismatched `x-csrf-token`. |
| 403 | `ORIGIN_REJECTED` | Unsafe request from a foreign origin. |
| 403 | `UPLOAD_CODE_REQUIRED` | Missing or wrong guest gallery upload code. |
| 404 | `NOT_FOUND` | Unknown resource or endpoint. |
| 404 | `PASS_NOT_FOUND` | No pass for that token. |
| 409 | `RSVP_EXISTS` | Duplicate contact already registered. |
| 409 | `RSVP_CLOSED` | RSVPs are closed by settings. |
| 409 | `PARTY_NOT_CONFIRMED` | Party cannot be admitted (e.g. declined). |
| 409 | `CAPACITY_REACHED` | Hard capacity would be exceeded (walk-ins or overrides). |
| 409 | `INVITATION_EXISTS` | Duplicate invitation contact. |
| 409 | `NOT_ADMITTED` | Reversal target is not currently admitted. |
| 409 | `NOT_RETRYABLE` | Notification is not in a retryable state. |
| 409 | `NO_ACTIVE_PASS` | Party has no active pass to resend. |
| 410 | `PASS_REVOKED` | Pass was revoked. |
| 410 | `PASS_EXPIRED` | Pass expired. |
| 410 | `PASS_INACTIVE` | Pass is not active (e.g. party declined). |
| 413 | `UPLOAD_LIMIT` | File exceeds size or batch limits. |
| 429 | `RATE_LIMITED` | Too many requests for that scope. |
| 500 | `INTERNAL` | Unexpected server error; only the request ID is logged. |
| 503 | `NOT_CONFIGURED` | Feature disabled (e.g. guest uploads without a code). |
