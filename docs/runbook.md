# Event runbook — GE2026

Operational checklist for the wedding on **Saturday 12 December 2026** (Africa/Lagos). Everything here assumes the API is running on the production host with PostgreSQL, Cloudflare R2 media and HTTPS. Nothing in this repository has been deployed yet; complete the pre-launch checks on the real host with owner approval.

---

## 1. Pre-launch checklist (at least one week before)

### Domain, hosting and TLS

- [ ] Confirm the final public domain and that DNS resolves to the host. The intended domain is `ge26.sivarenterprise.com`; verify rather than assume.
- [ ] Verify the **actual URL encoded in already-printed invitations/QR material**. The printed QR must land on the public site (root or `/rsvp`). If it differs from `APP_URL`, fix DNS/redirects or regenerate material — do not ship a mismatch.
- [ ] HTTPS certificate valid; HTTP redirects to HTTPS; HSTS if the owner agrees.
- [ ] Reverse proxy forwards `X-Forwarded-Proto`/`X-Forwarded-For`; `TRUST_PROXY=1` is set.
- [ ] Same origin serves the SPA and `/api`; `storage/` (upload scratch and backups) is not reachable over HTTP and the R2 bucket is not writable by anonymous users.

### Environment and secrets

- [ ] Production `.env` has `NODE_ENV=production`, the correct `APP_URL`, strong `SESSION_SECRET` and `OUTBOX_ENCRYPTION_KEY` (each ≥ 32 chars, generated with `openssl rand -base64 48`).
- [ ] `POSTGRESQL_DATABASE_URL` points at the production database; Aiven automatic backups are enabled and a restore has been tested into a scratch database.
- [ ] `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are set; `/healthz` reports `database: ok` and the startup log names the R2 bucket.
- [ ] `MEDIA_STORAGE_PATH` (upload scratch, quarantine, backups) has free space ≥ media quota + backups + 20% headroom.
- [ ] `EXPECTED_ATTENDANCE=250`; decide `HARD_CAPACITY` (empty = no hard limit). With a hard limit on, excess RSVPs are waitlisted and walk-ins are refused at the limit.
- [ ] Dashboard login: `DASHBOARD_USERNAME` and the protected `DASHBOARD_PASSWORD_FILE` set to a unique password, shared privately with the couple, planner and gate team, and `STAFF_SESSION_HOURS` long enough for event day (e.g. 18–24).
- [ ] `GALLERY_UPLOAD_CODE` generated (`npm run upload:code -- --write-env`) and distributed to guests who should upload.
- [ ] API starts cleanly and `/healthz` returns `{ "ok": true }`.

### Email

- [ ] SMTP host/port/TLS/credentials set; `SMTP_FROM_EMAIL` is a **verified sender**; SPF/DKIM aligned if the provider requires it.
- [ ] Send one test confirmation/decline/resend to an **owner-controlled** mailbox only. Do not message real guests without explicit approval.
- [ ] Verify the QR image renders in the email (`cid:pass-qr`), the plain-text fallback contains the pass link, and delivery status reaches `sent` in **Event Desk → Notifications** (outbox payloads are purged on success).
- [ ] Confirm the Event Desk shows `not_configured` (not a false success) if SMTP is intentionally absent.

### Data and capacity

- [ ] Import the real invitation roster once supplied (`npm run invitations:import -- --file <private.csv>`); review skipped duplicates and rejected rows.
- [ ] Spot-check allowances: unknown contacts default to 0 approved companions; excess requests stay pending.
- [ ] Run a synthetic rehearsal dataset if needed (`npm run seed -- --reset --yes` clears guest data — **never run on the production database once real RSVPs exist**).
- [ ] Confirm summary metrics match expectations (250 planning target; warning threshold at 250 by default).

### Media

- [ ] Upload one official photo as organiser and confirm it publishes immediately.
- [ ] Upload one JPEG and one MP4 from a phone with the guest code; confirm immediate visibility from a second device.
- [ ] Try a fake/renamed file (e.g. SVG or unreadable HEIC/MOV) and confirm rejection with a clear reason and no public exposure.
- [ ] Confirm report → optional auto-unpublish behaviour and organiser unpublish/delete.

### Access and rehearsal

- [ ] Sign in to `/event-desk` on each phone with the shared username/password; confirm everyone who needs it has the credentials privately.
- [ ] Sign in on each phone; bookmark `/event-desk`; verify session countdown, tab permissions and CSRF-protected actions.
- [ ] Rehearse on **real phones over HTTPS**: rear-camera permission, scan a test pass, manual search, partial party arrival, duplicate scan, invalid/revoked pass, walk-in per policy.
- [ ] Print the **emergency register** (organiser → Exports → register; contact details are masked) and a current guests CSV for the organiser's secure use.
- [ ] Take a backup (`npm run backup`); copy it off-site; **test a restore** against a scratch copy.
- [ ] Freeze risky changes. No schema or dependency changes in the final 48 hours without a tested backup.

---

## 2. Event day

### Before gates open

1. Start/verify the API; check `/healthz`.
2. Sign in each gate device with the shared credentials; confirm the session countdown is comfortable for the whole event.
3. Open Event Desk → Summary: note confirmed individuals, checked-in (should be 0 unless pre-check-ins), remaining, walk-in policy and capacity state.
4. Confirm the backup has been taken today and copied off-site.
5. Confirm at least one device has a stable network path (primary network plus hotspot fallback).
6. Print/reprint the emergency register if not already printed.

### Gate workflow (summary — see [gate-guide.md](gate-guide.md))

- Scan the guest's pass QR → preview shows party, approved headcount, checked-in count and remaining members → confirm the selected attendees → check in.
- Duplicate scan shows `already admitted` or remaining party members; it never double-counts.
- Search by name, phone suffix or party reference when the QR is unavailable; masks disambiguate duplicates.
- Walk-ins follow the configured policy (default organiser-only), require a reason and obey capacity.
- Network failure: the app must show an error, never an optimistic success. Use the paper register and record the time, name, party and action; reconcile after service.

### During the event

- Poll Summary between arrival waves. Watch `remainingIndividuals`, `pendingCompanionRequests` and `capacityWarning`.
- Keep the organiser device signed in for reversals, walk-ins, pass rotation/resend and media actions.
- If a guest loses their email: organiser resolves the party by search (masked contacts), rotates the pass if the old link leaked (`POST /staff/passes/:partyId/rotate`) or resends the email; rotation invalidates the old QR.
- Reversals are organiser-only, require a reason and are audited permanently. Do not delete attendance history.

### Monitoring

- Health: `/healthz` every few minutes.
- Health also reports the active media driver; if R2 is unreachable uploads fail and thumbnails may not load, while passes and check-ins keep working.
- Disk: watch the host volume for upload scratch, dev-mail and backups (media itself lives in R2).
- Outbox: Event Desk → Notifications for `failed`/`not_configured`; retry only after fixing the cause (e.g. SMTP credentials).
- Logs: request IDs only; search for `failed:` lines and 5xx spikes. Do not paste guest data into tickets.

---

## 3. Incident playbook

| Symptom | Action |
| --- | --- |
| Site/API down | Check process, reverse proxy and certificate; restart the API (migrations are idempotent); confirm `/healthz`; if storage is unavailable, restore from the latest backup. Switch gates to the paper register and record every admission. |
| Database errors or slow writes | Check the Aiven status page and connection limits (`DATABASE_POOL_MAX`); confirm `/healthz` reports `database: ok`. Capacity and check-in writes serialise on an advisory lock, so retry rather than duplicating a scan. |
| Local disk nearly full | Stop guest uploads (clear `GALLERY_UPLOAD_CODE` and restart, or announce on the day); move older backups/dev-mail off-site and remove local copies per policy. Media in R2 is unaffected. |
| Email failing | Event Desk shows `failed` with the provider error; fix credentials/sender verification, then retry from Notifications. Delivery failure never invalidates a pass — rely on the pass page and organiser resend/rotate. |
| Suspicious upload | Report in the gallery (organiser can enable auto-unpublish) or unpublish/delete immediately; keep the audit trail. |
| Compromised login or device | Change the protected dashboard password file and restart the API (all existing sessions keep working until they expire — revoke them by clearing `staff_sessions` if urgent). Sign the device out; rotate any pass that may have leaked. |
| Camera will not scan | Use manual search by name/phone suffix/reference; check HTTPS and camera permission; keep the paper register available. |
| Multiple devices disagree | Trust the server-confirmed outcome (Summary and party detail); re-scan or search to refresh. Never manually count a duplicate admission. |

---

## 4. After the event

1. Take a final backup and copy it off-site.
2. Export `attendance` (and `guests` if needed) for the couple; store securely.
3. Reconcile paper-register entries with the system; add any missing walk-ins/check-ins through the audited organiser flows while records are fresh.
4. Rotate/disable guest uploads (`GALLERY_UPLOAD_CODE` empty → restart), change the dashboard password file and clear staff sessions.
5. Agree the retention window with the owner, then, after a final backup:
   - `npm run seed -- --reset --yes` clears guests, passes, check-ins, media records, staff sessions and notifications while preserving event settings.
   - Delete R2 objects, local backups and dev-mail per the agreed policy.
6. Record deviations and owner decisions in this repository.

---

## 5. Command reference

```bash
npm run backup                                   # JSONL table export + manifest (+ local media)
npm run dashboard:credentials                    # remind yourself who can sign in
npm run upload:code -- --write-env               # rotate guest upload code; restart API
npm run invitations:import -- --file roster.csv
npm run migrate
npm run qr                                       # docs/qr/{landing,rsvp}.png for APP_URL
```

All commands read the repository-root `.env` and connect to the same PostgreSQL database and R2 bucket as the API.
