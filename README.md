# Gift & Emmanuel — GE2026

Wedding website and admission platform for **Gift & Emmanuel**, Saturday **12 December 2026** at **Chatkrum Garden & Hotel**, Mopa Street, after Police Divisional Headquarters, Lugbe, FCT, Abuja, Nigeria (Africa/Lagos). Joining 11:00 AM, reception 3:00 PM.

> **Project status: Completed and deployed at the owner's request (6 December 2026).** The site is live at `https://ge26.sivarenterprise.com` with HTTPS and a connected PostgreSQL database. VPS lint, type checks, 56 tests and production build passed. Brevo transactional email is configured; an owner-authorised test to `joshua.adegbola20@gmail.com` was recorded as `delivered` by Brevo. Code-free gallery upload and sanitised download were verified over live HTTPS with synthetic media removed afterward. **Operational follow-up remains:** R2 is unconfigured, so media uses local disk; PM2 reboot persistence remains unverified; real-phone scanner rehearsal is pending. Supplied portraits are used; story text and videos remain placeholders. See [Known limitations](#known-limitations).

## Completion checklist

- [x] Public website, RSVP, passes, event desk, gallery and PostgreSQL migrations implemented and deployed.
- [x] Lint, type checks, production build and PostgreSQL integration tests run; live HTTPS health, upload and download verified.
- [x] Supplied couple photographs integrated into the home page and gallery.
- [x] Owner-provided gifting account displayed in a first-visit modal, home section and footer (7 December 2026).
- [x] Configure Brevo API delivery and verify a delivered test message to an owner-designated mailbox.
- [ ] Configure PM2 boot startup and verify recovery after a controlled reboot.
- [ ] Confirm durable media storage/backup, retention and restore procedure; R2 remains unconfigured.
- [ ] Rehearse scanner and critical journeys on real phones; automated Playwright specs are not yet present.

---

## Contents

- [What is included](#what-is-included)
- [Requirements](#requirements)
- [Quick start (local development)](#quick-start-local-development)
- [Production build and run](#production-build-and-run)
- [Environment variables](#environment-variables)
- [Commands](#commands)
- [Staff access (shared dashboard login)](#staff-access-shared-dashboard-login)
- [Guest gallery uploads](#guest-gallery-uploads)
- [Invitation roster and companion allowances](#invitation-roster-and-companion-allowances)
- [Printed QR codes](#printed-qr-codes)
- [Backup and restore](#backup-and-restore)
- [Architecture](#architecture)
- [Security model](#security-model)
- [Testing and verified results](#testing-and-verified-results)
- [Deployment prerequisites](#deployment-prerequisites)
- [Privacy and data retention](#privacy-and-data-retention)
- [Known limitations](#known-limitations)
- [Open owner decisions](#open-owner-decisions)
- [Documentation index](#documentation-index)

---

## What is included

**Public experience** (mobile-first, React 18 + Vite, lazy routes)

- `/` — editorial home: hero, names, date, venue and schedule, families, invitation and adults-only policy, attire palette, placeholder story chapters, countdown in Africa/Lagos that switches to event-day and post-event copy, prominent **Confirm attendance** CTA.
- `/rsvp` — shared-link RSVP. No unique code, no guest match and no manual approval for ordinary RSVP. Collects full name, phone (normalised to E.164), email, attending yes/no, requested companions (names where known), privacy acknowledgement and optional WhatsApp consent. Shows requested/approved/pending companions explicitly. Automatic approval for the primary RSVP; companions within a per-person allowance are auto-approved, excess requests stay pending independently.
- `/pass/:token` — private, read-only digital pass with name, approved party size, attendee list, event details, QR, print/save. `no-store`, `noindex`, `no-referrer`.
- `/gallery` — public gallery with albums, captions, pagination, lightbox, individual downloads and code-free guest upload. Guest uploads publish immediately after automated safety validation; failed files never publish. Reporting, organiser unpublish/delete.
- `/event-desk` — staff dashboard behind one shared username/password login. Scanner (rear camera, lazy-loaded), manual search, guest list, partial-party check-in, walk-ins, CSV exports, emergency register, media moderation, outbox delivery status with retry, capacity settings.
- Accessible 404 and error states, reduced-motion support, keyboard navigation, labelled inputs, visible focus states.

**API** (Node.js + Express + TypeScript)

- Event facts, RSVP validate/create/resend, pass view, gallery list/albums/upload/report/derivatives, staff session and operations under `/api/v1` (see [docs/api.md](docs/api.md)).
- PostgreSQL with migrations, foreign keys, advisory-locked transactions for capacity/check-in, indexes and parameterised SQL throughout (`pg`).
- Transactional check-in with unique active admission and idempotency replay; duplicate scans report `already_admitted` and never double-count.
- Opaque 256-bit pass tokens stored as SHA-256 hash plus AES-256-GCM-encrypted copy for queued email; never sequential or PII-derived.
- Encrypted notification outbox with bounded retry/backoff (6 attempts), payload purge on success, `not_configured` when no provider is configured. SMTP embeds the pass QR with CID; Brevo API attaches the QR image and includes the pass link.
- Gallery ingestion with magic-byte allowlist, size/quota/disk checks, random storage keys, Sharp WebP derivatives with EXIF/GPS stripped, quarantine for rejected files. Originals and derivatives are written to Cloudflare R2 through an S3-compatible adapter (local disk fallback for development and tests).
- CSV exports (`guests`, `attendance`, `register`) with UTF-8 BOM and formula-injection protection; the emergency register masks contact details.
- Rate limits, security headers/CSP in production, origin checks, CSRF double-submit for staff mutations, audit trail.

**Workspaces**

```
apps/api        Express API, services, CLI tools, integration tests
apps/web        React application (public site + event desk)
packages/shared Event configuration, Zod schemas, phone/email helpers, DTOs
migrations      PostgreSQL schema (001_init.sql)
docs            API reference, runbook, gate guide, samples
storage/        Local scratch (gitignored): upload quarantine, backups, dev-mail
```

---

## Requirements

The supplied original PNG portraits remain in `apps/web/src/assets/` on the owner's workstation and are Git-ignored. The 480px and 864px metadata-free WebP copies in `apps/web/public/photos/` are committed and deployed. Run `npm run photos:build` after adding or changing originals, then update `EVENT.photos` in `packages/shared/src/index.ts`.

- **Node.js >= 20** (verified on Node 24) and npm 10+ (workspaces, committed lockfile).
- A PostgreSQL database (the Aiven instance in `.env`, or any PostgreSQL 14+ server). SSL is negotiated automatically for non-localhost hosts.
- No Docker required locally. Docker is only needed to run the API test suite without an external PostgreSQL server. Cloudflare R2 credentials are optional; without them media falls back to local disk.

---

## Quick start (local development)

```bash
npm install
cp .env.example .env
mkdir -p storage
openssl rand -base64 36 > storage/dashboard-password
```

Edit `.env` for local use at minimum:

```dotenv
APP_URL=http://localhost:5173
POSTGRESQL_DATABASE_URL=postgres://user:password@host:5432/dbname
SESSION_SECRET=<48 random bytes, base64>
OUTBOX_ENCRYPTION_KEY=<48 random bytes, base64>
```

Generate secrets with `openssl rand -base64 48` (or any cryptographically secure generator). The API refuses to start in production without both, each at least 32 characters.

Initialise and seed synthetic data:

```bash
npm run migrate
npm run seed -- --reset --yes
npm run dev
```

- Web: http://localhost:5173 (Vite proxies `/api` and `/healthz` to the API).
- API: http://localhost:4000, health check at `/healthz` (reports database connectivity and the active media driver).
- Event desk: http://localhost:5173/event-desk — sign in with `DASHBOARD_USERNAME` and the password in `DASHBOARD_PASSWORD_FILE` (the development fallback is `afolabi`).
- Without Brevo or SMTP, notification previews are written as JSON to `storage/dev-mail/` and outbox rows show `not_configured`.

The seed deterministically creates 250 synthetic individuals across mixed party sizes (including some declined parties) so the Event Desk can be exercised. It is **not** real guest data. `--reset` without `--yes` is refused. Seeding refuses to overwrite an existing guest roster unless `--reset --yes` is given.

---

## Production build and run

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

- `npm run build` builds the shared package, the API and the web bundle.
- `npm start` serves the API and the built SPA from the same origin on `PORT` (default 4000). `WEB_DIST_PATH` defaults to `apps/web/dist`.
- Run behind an HTTPS reverse proxy and set `TRUST_PROXY=1` so client IPs, rate limits and secure cookies behave correctly.
- Migrations run automatically at API start; `npm run migrate` applies them explicitly.
- Required in production: `SESSION_SECRET` and `OUTBOX_ENCRYPTION_KEY` (>= 32 chars), `APP_URL` matching the public HTTPS origin, and `POSTGRESQL_DATABASE_URL`. Set a unique dashboard password in the protected file before the event.
- Set `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` to store media in Cloudflare R2; `MEDIA_STORAGE_DRIVER=auto` (default) switches to R2 as soon as credentials are present.
- Capacity and check-in writes take a PostgreSQL advisory lock inside a transaction, so two API instances can safely share one database. In-process rate-limit counters are per instance.

See [docs/runbook.md](docs/runbook.md) for the full pre-launch and event-day checklist.

---

## Environment variables

All variables are read from the repository-root `.env` (server-only). Never expose them through `VITE_` prefixes. `.env` is gitignored.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test` or `production`. Production enforces secrets and strict CSP. |
| `PORT` | `4000` | API/SPA listen port. |
| `LISTEN_HOST` | `127.0.0.1` in production | Bind the API to loopback behind Nginx; development defaults to `0.0.0.0` for LAN testing. |
| `APP_URL` | `http://localhost:5173` | Public origin used for pass links, QR codes and origin checks. Must match the printed QR destination and HTTPS redirects. |
| `EVENT_TIMEZONE` | `Africa/Lagos` | Event-local display timezone. |
| `EXPECTED_ATTENDANCE` | `250` | RSVP planning target; also the initial capacity warning threshold. Not a hard limit. |
| `HARD_CAPACITY` | empty | Optional hard capacity in individuals. Empty disables it. Staff can also set it from the Event Desk. With a hard limit enabled, excess RSVPs become `capacity_waitlisted`; walk-ins are refused at the limit. |
| `BREVO_API_KEY` | empty | Brevo transactional email API key; preferred over SMTP when a sender is set. |
| `BREVO_MAIL_FROM` | empty | Verified Brevo sender email. |
| `BREVO_FROM_NAME` | `Gift & Emmanuel 2026` | Brevo sender display name. |
| `SMTP_HOST` | empty | SMTP fallback host. Delivery is "not configured" when neither Brevo nor SMTP is configured. |
| `SMTP_PORT` | `587` | SMTP port. |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (typically port 465); `false` for STARTTLS on 587. |
| `SMTP_USER` / `SMTP_PASS` | empty | SMTP credentials, if required. |
| `SMTP_FROM_NAME` | `Gift & Emmanuel 2026` | Sender display name. |
| `SMTP_FROM_EMAIL` | empty | Verified sender address. Delivery will fail without it. |
| `SMTP_REPLY_TO` | empty | Optional reply-to address. |
| `POSTGRESQL_DATABASE_URL` | none (required) | PostgreSQL connection string, e.g. from Aiven. `sslmode` in the URL is interpreted and removed before `pg` connects. |
| `DATABASE_SCHEMA` | empty (`public`) | Optional schema to isolate this deployment (or a test run). |
| `DATABASE_SSL` | `auto` | `auto` enables TLS for non-localhost hosts, `require` forces it, `disable` turns it off. |
| `DATABASE_SSL_CA` | empty | PEM string or path to the provider CA bundle for full certificate verification. Without it TLS is encrypted but the server certificate is trusted unverified. |
| `DATABASE_POOL_MAX` | `10` | Maximum pooled connections. |
| `R2_ENDPOINT` | R2 account endpoint | S3 API endpoint (the bucket path may be included; it is parsed into `R2_BUCKET`). |
| `R2_BUCKET` | `ge26` | R2 bucket name. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | empty | R2 credentials. Both empty means media stays on local disk. |
| `R2_PUBLIC_BASE_URL` | r2.dev URL | Public bucket URL used for `MEDIA_PUBLIC_URLS=1`. |
| `MEDIA_STORAGE_DRIVER` | `auto` | `auto` (R2 when credentials exist), `local`, or `r2` (fails fast without credentials). |
| `MEDIA_PUBLIC_URLS` | `0` | `1` serves published thumbnails/display images straight from `R2_PUBLIC_BASE_URL`. |
| `MEDIA_STORAGE_PATH` | `./storage/media` | Local scratch for uploads, quarantine and the durable store when the driver is `local`. |
| `MEDIA_QUOTA_MB` | `2000` | Total quota for accepted uploads (originals + derivatives). |
| `SESSION_SECRET` | dev fallback | Required in production (>= 32 chars). Used for staff session material. |
| `OUTBOX_ENCRYPTION_KEY` | dev fallback | Required in production (>= 32 chars). AES-256-GCM key for queued notification payloads. |
| `DASHBOARD_USERNAME` | `afolabi` | Shared event-desk username for the couple, planner and gate team. |
| `DASHBOARD_PASSWORD_FILE` | empty | Path to a protected, Git-ignored file containing the shared event-desk password. Required for the recommended deployment setup. |
| `DASHBOARD_PASSWORD` | `afolabi` | Legacy environment fallback for tests and older installations. Do not put a production password in `.env`; the file takes precedence. Production rejects the default. |
| `GUEST_UPLOADS_ENABLED` | `true` | Guests can upload without a code. Set `false` and restart the API to pause guest uploads; staff uploads remain available. |
| `STAFF_SESSION_HOURS` | `12` | Dashboard session lifetime. Use a longer value for event day. |
| `TRUST_PROXY` | `0` (example file sets `1`) | Set `1` behind one trusted HTTPS proxy. |
| `MIGRATIONS_DIR` | `./migrations` | Override only for non-standard layouts. |
| `WEB_DIST_PATH` | `./apps/web/dist` | Override only for non-standard layouts. |

Fixed limits (code constants): images 15 MB, videos 100 MB, 10 files per batch. Accepted types: JPEG, PNG, WebP, MP4, WebM. SVG, HTML, executables, HEIC and MOV are rejected with clear reasons.

---

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Build shared once, then run shared watch, API and web together. |
| `npm run build` | Production build of shared, API and web. |
| `npm start` | Start the built API (serves the SPA same-origin). |
| `npm run migrate` | Apply pending migrations and report them. |
| `npm run seed -- --reset --yes` | Replace guest data with synthetic fixtures (settings preserved; required to overwrite an existing roster). |
| `npm run dashboard:credentials` | Show the dashboard username and where the password comes from (never prints the password). |
| `npm run invitations:import -- --file docs/samples/invitations-sample.csv` | Import a private invitation/allowance roster from CSV. |
| `npm run qr` | Generate `docs/qr/landing.png` and `docs/qr/rsvp.png` for `APP_URL`. |
| `npm run backup` | Export every table to JSONL under `storage/backups/backup-<timestamp>/` with `manifest.json` (plus local media when the local driver is active). |
| `npm test` | Run shared, API and web test suites. |
| `npm run lint` | ESLint across the repository. |
| `npm run typecheck` | Type-check shared, API and web (builds shared first). |
| `npm run e2e` | Playwright entry point (dependency installed; no Playwright specs are shipped yet — see limitations). |

Run workspace scripts directly when needed, e.g. `npm run test -w @ge2026/api`.

---

## Staff access (shared dashboard login)

The event desk uses **one shared username and password** for the couple, planner and gate team — deliberately simple on the day. Credentials live only in the server environment:

```dotenv
DASHBOARD_USERNAME=afolabi
DASHBOARD_PASSWORD_FILE=./storage/dashboard-password
```

The password file is Git-ignored. Restrict it to the account running the API, put a unique password in it, and restart the API to rotate it. On this workstation, read it locally with `Get-Content storage/dashboard-password` when you need to share it privately with trusted staff. `npm run dashboard:credentials` never prints the password.

1. Open `${APP_URL}/event-desk` (the discreet footer link also points there).
2. Enter the shared username and password. `POST /api/v1/staff/session` verifies them in constant time against the environment, then sets an HttpOnly, `SameSite=Strict` session cookie plus a readable CSRF cookie.
3. The dashboard shows a session countdown. **Sign out** revokes the session server-side; expired sessions return 401 and the sign-in screen.
4. Every staff API is still checked server-side on each request, mutations require the CSRF double-submit header, origin checks apply and sensitive actions are audited. Only the password is shared — sessions are individual and revocable.

Sessions last `STAFF_SESSION_HOURS` (default 12). There are no capability links any more; the old `staff_links` table, CLI and Access-links tab were removed.

---

## Guest gallery uploads

Guests can upload directly from `/gallery` without a code or RSVP lookup, including guests registered manually at the gate. Uploaded files publish immediately only after automated validation and derivative processing. This means anyone with the public site URL can submit files. File type and size checks, total quota, per-IP rate limits, reporting and organiser removal remain active. Set `GUEST_UPLOADS_ENABLED=false` in the server `.env` and restart the API to pause guest uploads during abuse or a storage incident; staff uploads remain available.

---

## Invitation roster and companion allowances

Invitations are private planning records matched on email/phone at RSVP time. They are never exposed publicly and are not printed codes. Unknown guests default to **zero approved companions**; the RSVP form still accepts requests, and excess requests remain pending without blocking the primary confirmation. Public clients can never set their own approved allowance.

CSV import (`npm run invitations:import -- --file <path>`) requires a `label` column; recognised headers:

```csv
label,email,phone,allowance,status
```

- `email` / `phone` are optional but at least one is required per row for matching; phones are normalised to E.164 (Nigerian formats accepted).
- `allowance` is an integer 0–10 (default 0).
- `status` is `active` or `inactive` (default `active`).
- Duplicate contacts are skipped; invalid rows are reported with line numbers; the command exits non-zero when no rows were inserted.
- A synthetic sample lives at [docs/samples/invitations-sample.csv](docs/samples/invitations-sample.csv).

Organisers can also create, edit and deactivate invitations from the Event Desk API.

---

## Printed QR codes

```bash
npm run qr
```

Generates `docs/qr/landing.png` (root) and `docs/qr/rsvp.png` (`/rsvp`) using `APP_URL`, in burgundy on warm ivory. Both encode only public URLs — no guest data. Printed material should use the `/rsvp` code so guests land directly on the form; the root page also has a prominent Confirm Attendance link.

**Before printing or launching:** verify that the QR destination in the existing printed material matches `APP_URL`, that DNS resolves, HTTPS redirects work and the site is reachable on a phone. The shared QR is a navigation link only; admission still requires a valid pass or staff lookup.

---

## Backup and restore

```bash
npm run backup
```

Creates `storage/backups/backup-<timestamp>/` containing a JSONL export of every table in the configured schema, plus local media when `MEDIA_STORAGE_DRIVER=local`, and `manifest.json` (timestamp, database host, schema, row counts, media driver).

Procedure:

1. Run a backup after significant changes and on event day before gates open.
2. Copy the backup directory to encrypted off-site storage.
3. Keep Aiven automatic backups (or `pg_dump`) enabled as the authoritative database restore path; the JSONL export is a portable copy, not a byte-for-byte snapshot.
4. **Test a restore** into a scratch database/schema and a copy of the media in a scratch directory (never restore over production for a test). Verify the Event Desk summary and a known pass.
5. R2 media is versioned/backed up with Cloudflare tooling; do not rely on the API host's disk.

---

## Architecture

```
Browser ──HTTPS──> Reverse proxy ──> Express (apps/api)
                                      ├─ /api/v1        public API
                                      ├─ /api/v1/staff  staff API (session + CSRF)
                                      ├─ /healthz
                                      └─ static SPA (apps/web/dist) + history fallback
                                      │
                                      ├─ PostgreSQL (migrations, FK, advisory locks)
                                      ├─ media storage adapter ──> Cloudflare R2 (or local disk)
                                      └─ outbox processor ──> SMTP (or dev-mail previews)
```

- `packages/shared` holds the single typed event configuration (names, date, venue, families, policy, palette, story placeholders, schedule, gallery copy, meta) plus Zod schemas and DTOs used by both API and web.
- API services are separated by domain: `rsvp`, `parties`, `passes`, `checkin`, `staff`, `summary`, `exports`, `gallery`, `storage`, `outbox`, `notification-templates`, `mailer`, `settings`, `audit`, `idempotency`.
- Tables include invitations, parties, attendees, passes, checkin_events, current_admissions, staff_sessions, notification_outbox, media_assets, audit_events, event_settings and idempotency_keys. See [migrations/001_init.sql](migrations/001_init.sql).
- The web app uses CSS variables for the palette, native IntersectionObserver for reveals, no third-party trackers, and lazy-loads the QR scanner (zxing), gallery, RSVP, pass and event desk routes.

---

## Security model

- Staff access uses one shared username/password verified against the server environment (constant-time comparison), exchanged for HttpOnly, SameSite=Strict session cookies; CSRF double-submit header required on mutations; origin checks; session revocation; audit events. There are no public write paths and no shared bypass.
- Passes use 256-bit opaque tokens. Only the SHA-256 hash and an AES-GCM-encrypted copy (for email payloads, purged after delivery) are stored. Pass pages and APIs are `no-store`, `noindex`, `no-referrer`.
- Public RSVP is rate-limited, validates server-side, normalises phone numbers, matches duplicate contacts, supports idempotency keys and never exposes existing guest details. Resend responses are generic to resist enumeration.
- Check-in is transactional and idempotent with a unique active admission, so simultaneous scans cannot exceed approved headcount or double-count.
- Uploads validate magic bytes, enforce an allowlist and limits, use random storage keys, strip EXIF/GPS from derivatives and keep quarantine/rejected files out of public routes.
- CSV exports neutralise spreadsheet formula injection; the emergency register masks phone and email.
- Production enables a strict CSP (`default-src 'self'`, no third-party), `nosniff`, frame denial, permissions policy and secure cookies. Secrets never use `VITE_` prefixes; API logs redact guest PII (only request IDs, methods, paths and errors are logged).

---

## Testing and verified results

Run everything:

```bash
npm test        # shared + api + web
npm run lint
npm run typecheck
npm run build
```

Verified in this working tree (actual output, exit code 0 each):

| Command | Result |
| --- | --- |
| `npm run test -w @ge2026/api` | 6 files, **42 tests passed** (~30 s on the local test database) — a disposable PostgreSQL schema per run (Docker test database), supertest agents, Sharp fixtures, fake mailer/outbox clock |
| `npm run test -w @ge2026/shared` | **9 tests passed** |
| `npm run test -w @ge2026/web` | **3 tests passed** |
| `npm run lint` | exit 0 |
| `npm run typecheck` | exit 0 (shared build + shared/API/web typecheck) |
| `npm run build` | exit 0 in ~2.4 s |

Production bundle from the verified build:

| Asset | Size | Gzip |
| --- | --- | --- |
| `index.html` | 1.22 kB | 0.58 kB |
| CSS | 20.75 kB | 5.19 kB |
| Initial JS (`index` + `react` chunks) | 292.65 kB | **92.71 kB** |
| `Rsvp` (lazy) | 8.82 kB | 3.22 kB |
| `Gallery` (lazy) | 7.51 kB | 2.69 kB |
| `Pass` (lazy) | 29.08 kB | 11.44 kB |
| `EventDesk` (lazy) | 30.88 kB | 8.40 kB |
| zxing scanner (lazy) | 415.99 kB | 108.69 kB |

Initial JS ≈ 93 KB gzip and CSS ≈ 5 KB gzip, within the AGENTS budgets (≤ 180 KB JS, ≤ 50 KB CSS). The scanner is only fetched when scanning on the Event Desk.

Coverage highlights (integration tests): valid/invalid/revoked/expired/rotated passes; automatic RSVP and duplicate prevention; declines revoke passes; invitation allowances (auto-approved within allowance, excess pending); companion request bounds; phone/privacy/honeypot validation; hard capacity waitlist; idempotent RSVP; resend without duplicate passes; dashboard login (wrong and correct credentials, case-insensitive username); CSRF and origin rejection; session expiry/logout; no legacy link endpoints; duplicate and partial check-ins; organiser-only reversal with audit; walk-in approval, policy and capacity; summary metrics without double counting; duplicate-name search with masked contacts; CSV formula-injection guard; code-free gallery upload and organiser pause, type/size/quota rejection, immediate publication, derivatives/downloads, reporting, unpublish/republish/delete; outbox not-configured, sent with payload purge, retry/backoff to failure; 250 synthetic attendees with pagination and exports.

Notes:

- API tests live in `apps/api/test` and are executed by Vitest/supertest; the API `tsconfig.json` covers `src`, so `npm run typecheck` does not type-check the API test folder (tests are compiled at runtime and linted).
- API tests need PostgreSQL. Set `TEST_DATABASE_URL` to a disposable server or use a PostgreSQL server where the suite may create and drop random test schemas. The suite does not start Docker. Each run creates a random schema, migrates it, and drops it afterwards; it does not alter production guest tables.
- No automated Playwright specs are included yet; the critical paths were exercised through API integration tests and a production-build UI smoke test in a desktop browser (Home, RSVP, Gallery, Pass, Event Desk tabs; no console errors). Real-phone camera scanning and multi-device concurrency still require a rehearsal on HTTPS.
- Manual verification on 6 December 2026 against the Aiven database: `npm run migrate` applied `001_init.sql`; `/healthz` returned `database: ok`; the shared login (`afolabi`) returned `201` with `HttpOnly`/`SameSite=Strict` cookies, CSRF was enforced on mutations, cross-origin writes were rejected and sign-out revoked the session; every Event Desk tab loaded against the empty database; Home and RSVP rendered with no console errors; a synthetic RSVP produced a pass with a valid QR and the “email not configured” notice, then the synthetic party, pass and outbox row were deleted.
- No performance field metrics (LCP/CLS/INP) have been measured; only bundle-size budgets are verified.

---

## Deployment prerequisites

1. **Hosting** — a Node.js host for the API/SPA. PostgreSQL is the Aiven instance in `.env`; media lives in Cloudflare R2. The host only needs a small persistent directory for `storage/` scratch, dev-mail and backup exports.
2. **DNS and TLS** — `ge26.sivarenterprise.com` (or the confirmed domain) resolving to the host, HTTPS certificate and HTTP→HTTPS redirect. Verify the destination encoded in already-printed invitations.
3. **Environment** — production `.env` with `APP_URL`, `POSTGRESQL_DATABASE_URL`, `R2_ENDPOINT`/`R2_BUCKET`/`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`, strong `SESSION_SECRET` and `OUTBOX_ENCRYPTION_KEY`, `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD_FILE`, `TRUST_PROXY=1` and `NODE_ENV=production`. Provision the password file separately with owner-only permissions.
4. **SMTP** — host, port, TLS mode, credentials and a **verified sender**. Test one message to an owner-controlled mailbox; do not send to real guests before approval.
5. **Reverse proxy** — forward `X-Forwarded-For`/`Proto`, keep same-origin API and SPA, do not expose the `storage/` directory, the database or the R2 bucket.
6. **Capacity policy** — decide whether to enable `HARD_CAPACITY`; choose walk-in policy (`organiser` default, `supervisor` or `disabled`).
7. **Gallery** — agree the retention window and removal contact; monitor quota, reports and uploads because the public form requires no code.
8. **Rehearsal** — multiple phones on HTTPS, scanner permission flow, partial arrivals, duplicate scans, paper register fallback, backup/restore.

---

## Privacy and data retention

- Invitations and guest records are private; API responses mask phone and email outside organiser-only flows. Public responses never include guest data.
- Only synthetic fixtures are committed. `.env`, guest exports, backups, local media scratch and database dumps are gitignored. Never commit real guest data or exports.
- Exports are for staff use; the emergency register is masked. Store exports securely and delete after use.
- Retention and purge after the wedding are **owner decisions**. No automated purge job ships. Recommended: export what is needed, take a final backup, then remove guest data via `npm run seed -- --reset --yes` (clears guests, passes, check-ins, media records, staff sessions and links while preserving settings), delete R2 objects and backups per the agreed retention period. Confirm the policy with the couple before deleting.

---

## Known limitations

- **Restart and storage follow-up.** Brevo API delivery was verified with a `delivered` event for the owner-designated test address. The initial test using `noreply@sivarenterprise.com` was rejected because that sender is not verified; the protected VPS setting now uses the active sender in the Brevo account. PM2 reboot startup remains unverified. R2 credentials are absent and media currently uses local disk.
- **Story and video pending.** The supplied couple photographs are live on the home page and gallery. The chapter text remains labelled placeholder copy because the couple's story has not been supplied; no video has been supplied.
- **RSVP contacts hidden.** The two confirmed RSVP numbers are stored in configuration with `showPublicly: false`; they are not displayed until the owner approves public display.
- **Email verification/edit flow.** There is no email-ownership verification or guest self-service edit flow yet. Pass pages are read-only; resend requests are generic and email-based. Organisers can adjust parties from the Event Desk.
- **Single party pass mode.** One pass per party showing approved headcount, with individual attendee records for partial arrivals. Separate per-person pass mode (P2) is not implemented.
- **Video handling.** MP4/WebM originals are stored and served with browser controls; no transcoding, thumbnails or poster generation. HEIC/MOV are rejected with a clear message rather than converted (FFmpeg is not integrated).
- **Offline scanning.** Not supported or promised. The Event Desk shows network errors and refuses optimistic success; use the pre-printed emergency register and reconcile afterwards.
- **Bulk downloads.** Individual media downloads are supported; bulk download is not implemented. Original-quality downloads are organiser-only. Gallery filtering covers albums and caption search; a standalone date filter is not implemented (the event is a single day, and albums cover pre-wedding versus event content).
- **WhatsApp.** No adapter ships. The optional official Business API path is documented policy only; notifications default to email. No unofficial automation.
- **Rate limiting is in-process**, so limits apply per API instance. Capacity and check-in writes are already safe across instances (PostgreSQL advisory locks); multi-instance hosting would additionally need shared rate-limit storage.
- **No automated retention purge**, and no automated restore drill. Both are documented manual procedures.
- **Accessibility/performance measurement.** Semantic markup, keyboard support, focus styles, reduced motion and contrast were implemented, but no axe/Lighthouse audit or field LCP/CLS/INP measurement has been run. Bundle budgets are verified.
- **Playwright.** The dependency and `npm run e2e` script exist, but no specs are included; the delivered automated suite is Vitest + supertest. UI verification was a manual production-build smoke test.

---

## Open owner decisions

1. Verify the domain/DNS and the **actual destination encoded in printed invitations**; confirm hosting and persistent storage.
2. Authenticate `sivarenterprise.com` in Brevo before switching the sender to `noreply@sivarenterprise.com`; the current active Brevo sender is configured in the protected server environment file.
3. Approve (or decline) public display of the RSVP phone numbers.
4. Provide the couple's story text, photographs and any videos; confirm hero crops.
5. Decide whether to enable a hard capacity and choose the walk-in policy for event day.
6. Agree the post-event media retention window and removal contact. **Owner decision, 6 December 2026:** guests upload without a code or RSVP lookup; this overrides the earlier code requirement. The public upload route stays rate-limited and can be paused with `GUEST_UPLOADS_ENABLED=false`.
7. Decide whether WhatsApp notifications are required (official Business API only) and supply the provider.
8. Confirm the final privacy/retention and purge plan after the wedding.

---

## Documentation index

- [docs/api.md](docs/api.md) — API endpoints, request/response shapes, error codes, limits and headers.
- [docs/runbook.md](docs/runbook.md) — pre-launch checklist, event-day operations, incidents, backup/restore and post-event retention.
- [docs/gate-guide.md](docs/gate-guide.md) — one-page guide for gate staff on their phones.
- [docs/samples/invitations-sample.csv](docs/samples/invitations-sample.csv) — synthetic roster for the importer.
- [AGENTS.md](AGENTS.md) — confirmed policies and delivery rules.
