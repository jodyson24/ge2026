import crypto from 'node:crypto';
import path from 'node:path';
import type { Request } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  checkinSchema,
  invitationSchema,
  mediaPatchSchema,
  normalisePhone,
  patchPartySchema,
  resolvePassSchema,
  reversalSchema,
  settingsSchema,
  staffSessionSchema,
  walkinSchema,
} from '@ge2026/shared';
import type { Config } from '../config.js';
import { all, get, isUniqueViolation, nowIso, run, tx, type Db } from '../db.js';
import { errors } from '../http/errors.js';
import { clearStaffCookies, setStaffCookies } from '../http/cookies.js';
import {
  asyncHandler,
  ensureStaff,
  parseBody,
  rateLimiter,
  requireCsrf,
  requireOrganiser,
  requireStaff,
  routeParam,
  sendMediaFile,
} from '../http/middleware.js';
import { newId, sha256 } from '../lib/tokens.js';
import { audit } from '../services/audit.js';
import {
  checkInParty,
  createWalkin,
  listRecentCheckins,
  reverseCheckin,
} from '../services/checkin.js';
import { buildExport, type ExportType } from '../services/exports.js';
import {
  deleteMedia,
  ingestUploads,
  listMediaForStaff,
  resolveMediaFile,
  setMediaStatus,
  type MediaVariant,
} from '../services/gallery.js';
import { withIdempotency } from '../services/idempotency.js';
import { listNotifications, retryNotification } from '../services/outbox.js';
import { listParties, partyDetail, patchParty, searchParties } from '../services/parties.js';
import {
  findPassByTokenHash,
  revokePassesForParty,
  rotatePartyPass,
} from '../services/passes.js';
import { resendPassForParty } from '../services/rsvp.js';
import { readSettings, setSetting } from '../services/settings.js';
import {
  createStaffSession,
  revokeStaffSession,
  verifyDashboardCredentials,
} from '../services/staff.js';
import type { StaffActor } from '../services/staff-types.js';
import { staffSummary } from '../services/summary.js';

function actorOf(req: Request): StaffActor {
  const staff = ensureStaff(req);
  return { id: staff.sessionId, label: staff.label, role: staff.role };
}

function extractPassToken(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/pass\/([A-Za-z0-9_-]+)/);
  if (match?.[1]) return match[1];
  return trimmed;
}

export function staffRouter(db: Db, config: Config): Router {
  const router = Router();

  const sessionLimiter = rateLimiter(config, {
    windowMs: 10 * 60_000,
    max: 15,
    message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  });

  // Shared dashboard login. One username/password for the couple, planner and
  // gate team, configured in the server environment.
  router.post(
    '/session',
    sessionLimiter,
    asyncHandler(async (req, res) => {
      const input = parseBody(staffSessionSchema, req);
      if (!verifyDashboardCredentials(config, input.username, input.password)) {
        throw errors.unauthorised('Incorrect username or password.');
      }
      const created = await createStaffSession(db, config, input.username.trim());
      setStaffCookies(
        res,
        config,
        created.sessionToken,
        created.csrf,
        created.session.expires_at,
      );
      await audit(db, {
        actorType: 'staff',
        actorId: created.session.id,
        action: 'staff.session.create',
        targetType: 'staff_session',
        targetId: created.session.id,
        detail: { username: created.session.username },
      });
      res.status(201).json({
        role: created.session.role,
        label: created.session.label,
        expiresAt: created.session.expires_at,
      });
    }),
  );

  router.use(requireStaff);
  router.use(requireCsrf);

  router.get('/session', (req, res) => {
    const staff = ensureStaff(req);
    res.json({ role: staff.role, label: staff.label, expiresAt: staff.expiresAt });
  });

  router.delete(
    '/session',
    asyncHandler(async (req, res) => {
      const staff = ensureStaff(req);
      await revokeStaffSession(db, staff.sessionId);
      clearStaffCookies(res, config);
      await audit(db, {
        actorType: 'staff',
        actorId: staff.sessionId,
        action: 'staff.session.revoke',
        targetType: 'staff_session',
        targetId: staff.sessionId,
        detail: { staffLabel: staff.label },
      });
      res.status(204).end();
    }),
  );

  router.get(
    '/summary',
    asyncHandler(async (_req, res) => {
      res.json(await staffSummary(db));
    }),
  );

  router.get(
    '/guests',
    asyncHandler(async (req, res) => {
      const page = Number(req.query.page ?? '1');
      const pageSize = Number(req.query.pageSize ?? '50');
      res.json(
        await listParties(db, {
          status: typeof req.query.status === 'string' ? req.query.status : null,
          query: typeof req.query.q === 'string' ? req.query.q : null,
          page: Number.isFinite(page) ? page : 1,
          pageSize: Number.isFinite(pageSize) ? pageSize : 50,
        }),
      );
    }),
  );

  router.get(
    '/guests/:id',
    asyncHandler(async (req, res) => {
      res.json(await partyDetail(db, routeParam(req, 'id')));
    }),
  );

  router.get(
    '/search',
    asyncHandler(async (req, res) => {
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      res.json({ results: await searchParties(db, query) });
    }),
  );

  router.post(
    '/passes/resolve',
    asyncHandler(async (req, res) => {
      const input = parseBody(resolvePassSchema, req);
      const token = extractPassToken(input.token);
      const pass = await findPassByTokenHash(db, sha256(token));
      if (!pass) {
        res.json({ state: 'invalid' });
        return;
      }
      if (pass.revoked_at) {
        res.json({ state: 'revoked' });
        return;
      }
      if (pass.expires_at && new Date(pass.expires_at).getTime() <= Date.now()) {
        res.json({ state: 'expired' });
        return;
      }
      const party = await partyDetail(db, pass.party_id);
      if (party.attendanceStatus !== 'confirmed') {
        res.json({ state: 'not_confirmed', party });
        return;
      }
      res.json({ state: 'valid', party });
    }),
  );

  router.post(
    '/checkins',
    asyncHandler(async (req, res) => {
      const input = parseBody(checkinSchema, req);
      const key = input.idempotencyKey ?? req.get('idempotency-key') ?? undefined;
      if (key && key.length > 200) throw errors.validation('Idempotency-Key is too long.');
      const result = await withIdempotency(db, 'checkin', key, () =>
        checkInParty(db, input, actorOf(req)),
      );
      res.status(201).json(result);
    }),
  );

  router.post(
    '/checkins/:id/reverse',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(reversalSchema, req);
      const detail = await reverseCheckin(db, routeParam(req, 'id'), input.reason, actorOf(req));
      res.json(detail);
    }),
  );

  router.get(
    '/checkins/recent',
    asyncHandler(async (_req, res) => {
      res.json({ items: await listRecentCheckins(db, 30) });
    }),
  );

  router.post(
    '/walkins',
    asyncHandler(async (req, res) => {
      const input = parseBody(walkinSchema, req);
      const key = input.idempotencyKey ?? req.get('idempotency-key') ?? undefined;
      const result = await withIdempotency(db, 'walkin', key, () =>
        createWalkin(db, input, actorOf(req)),
      );
      res.status(201).json(result);
    }),
  );

  router.post(
    '/invitations',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(invitationSchema, req);
      let phoneNorm: string | null = null;
      if (input.phone) {
        const parsed = normalisePhone(input.phone);
        if (!parsed.ok) throw errors.validation(parsed.reason, { field: 'phone' });
        phoneNorm = parsed.e164;
      }
      const emailNorm = input.email ? input.email.trim().toLowerCase() : null;
      if (!emailNorm && !phoneNorm) {
        throw errors.validation('Provide an email or phone for the invitation.');
      }
      const id = newId();
      const now = nowIso();
      try {
        await run(
          db,
          `INSERT INTO invitations (id, label, email_norm, phone_norm, allowance, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
          id,
          input.label.trim(),
          emailNorm,
          phoneNorm,
          input.allowance,
          now,
          now,
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw errors.conflict(
            'INVITATION_EXISTS',
            'An invitation already exists for that contact. Edit the existing record instead.',
          );
        }
        throw error;
      }
      await audit(db, {
        actorType: 'staff',
        actorId: req.staff?.sessionId,
        action: 'invitation.create',
        targetType: 'invitation',
        targetId: id,
        detail: { allowance: input.allowance, label: input.label, staffLabel: req.staff?.label },
      });
      res.status(201).json({
        id,
        label: input.label,
        emailNorm,
        phoneNorm,
        allowance: input.allowance,
        status: 'active',
      });
    }),
  );

  router.get(
    '/invitations',
    requireOrganiser,
    asyncHandler(async (_req, res) => {
      const rows = await all<Record<string, unknown>>(
        db,
        'SELECT * FROM invitations ORDER BY created_at DESC',
      );
      res.json({ items: rows });
    }),
  );

  const invitationPatchSchema = z.object({
    label: z.string().trim().min(2).max(120).optional(),
    allowance: z.number().int().min(0).max(10).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  });

  router.patch(
    '/invitations/:id',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(invitationPatchSchema, req);
      const existing = await get<{ id: string }>(
        db,
        'SELECT id FROM invitations WHERE id = ?',
        routeParam(req, 'id'),
      );
      if (!existing) throw errors.notFound('Invitation not found.');
      await run(
        db,
        `UPDATE invitations SET label = COALESCE(?, label), allowance = COALESCE(?, allowance),
         status = COALESCE(?, status), updated_at = ? WHERE id = ?`,
        input.label ?? null,
        input.allowance ?? null,
        input.status ?? null,
        nowIso(),
        routeParam(req, 'id'),
      );
      await audit(db, {
        actorType: 'staff',
        actorId: req.staff?.sessionId,
        action: 'invitation.update',
        targetType: 'invitation',
        targetId: routeParam(req, 'id'),
        detail: { ...input, staffLabel: req.staff?.label },
      });
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/rsvps/:id',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(patchPartySchema, req);
      res.json(await patchParty(db, config, routeParam(req, 'id'), input, actorOf(req)));
    }),
  );

  router.get(
    '/notifications',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      res.json({ items: await listNotifications(db, status, 200) });
    }),
  );

  router.post(
    '/notifications/:id/retry',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      if (!(await retryNotification(db, routeParam(req, 'id')))) {
        throw errors.conflict('NOT_RETRYABLE', 'Only failed or unconfigured notifications can be retried.');
      }
      await audit(db, {
        actorType: 'staff',
        actorId: req.staff?.sessionId,
        action: 'notification.retry',
        targetType: 'notification',
        targetId: routeParam(req, 'id'),
        detail: { staffLabel: req.staff?.label },
      });
      res.json({ ok: true });
    }),
  );

  router.get(
    '/exports',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const type = String(req.query.type ?? 'guests');
      if (!['guests', 'attendance', 'register'].includes(type)) {
        throw errors.validation('Unknown export type.');
      }
      const file = await buildExport(db, type as ExportType);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(file.csv);
    }),
  );

  const upload = multer({
    storage: multer.diskStorage({
      destination: path.join(config.mediaRoot, 'quarantine'),
      filename: (_req, _file, callback) => callback(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: { fileSize: config.maxVideoBytes, files: config.maxUploadBatch },
  });

  router.post(
    '/media',
    requireOrganiser,
    upload.array('files', config.maxUploadBatch),
    asyncHandler(async (req, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) throw errors.validation('Choose at least one photo or video.');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await ingestUploads(
        db,
        config,
        files.map((file) => ({
          path: file.path,
          originalname: file.originalname,
          size: file.size,
        })),
        {
          caption: typeof body.caption === 'string' ? body.caption : undefined,
          album: typeof body.album === 'string' ? body.album : undefined,
          uploaderName:
            typeof body.uploaderName === 'string' && body.uploaderName.trim()
              ? body.uploaderName
              : `Staff (${req.staff?.label ?? 'official'})`,
        },
      );
      res.status(result.accepted.length > 0 ? 201 : 200).json(result);
    }),
  );

  router.get(
    '/media',
    asyncHandler(async (req, res) => {
      const page = Number(req.query.page ?? '1');
      const pageSize = Number(req.query.pageSize ?? '60');
      res.json(
        await listMediaForStaff(db, config, {
          status: typeof req.query.status === 'string' ? req.query.status : null,
          page: Number.isFinite(page) ? page : 1,
          pageSize: Number.isFinite(pageSize) ? pageSize : 60,
        }),
      );
    }),
  );

  router.patch(
    '/media/:id',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(mediaPatchSchema, req);
      res.json(await setMediaStatus(db, config, routeParam(req, 'id'), input.status, actorOf(req)));
    }),
  );

  router.delete(
    '/media/:id',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      await deleteMedia(db, config, routeParam(req, 'id'), actorOf(req));
      res.status(204).end();
    }),
  );

  router.get(
    '/media/assets/:id/:variant',
    asyncHandler(async (req, res, next) => {
      const variant = req.params.variant as MediaVariant;
      if (!['thumb', 'display', 'video', 'download', 'original'].includes(variant)) {
        return next(errors.notFound('Media not found.'));
      }
      if (variant === 'original' && req.staff?.role !== 'organiser') {
        return next(errors.forbidden('Only an organiser can download originals.'));
      }
      const file = await resolveMediaFile(db, config, routeParam(req, 'id'), variant, {
        allowUnpublished: true,
      });
      if (!file) return next(errors.notFound('Media not found.'));
      sendMediaFile(res, file, next, 'private, max-age=60');
    }),
  );

  router.get(
    '/settings',
    requireOrganiser,
    asyncHandler(async (_req, res) => {
      res.json(await readSettings(db));
    }),
  );

  router.patch(
    '/settings',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const input = parseBody(settingsSchema, req);
      const before = await readSettings(db);
      await tx(db, async () => {
        if (input.hardCapacity !== undefined) {
          await setSetting(
            db,
            'hard_capacity',
            input.hardCapacity === null ? '' : String(input.hardCapacity),
          );
        }
        if (input.warnThreshold !== undefined) {
          await setSetting(db, 'warn_threshold', String(input.warnThreshold));
        }
        if (input.expectedAttendance !== undefined) {
          await setSetting(db, 'expected_attendance', String(input.expectedAttendance));
        }
        if (input.walkinMode !== undefined) await setSetting(db, 'walkin_mode', input.walkinMode);
        if (input.rsvpOpen !== undefined) {
          await setSetting(db, 'rsvp_open', input.rsvpOpen ? 'true' : 'false');
        }
        if (input.companionMaxRequest !== undefined) {
          await setSetting(db, 'companion_max_request', String(input.companionMaxRequest));
        }
        await audit(db, {
          actorType: 'staff',
          actorId: req.staff?.sessionId,
          action: 'settings.update',
          targetType: 'settings',
          targetId: 'event',
          detail: { before, after: input, staffLabel: req.staff?.label },
        });
      });
      res.json(await readSettings(db));
    }),
  );

  router.post(
    '/passes/:partyId/rotate',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      await partyDetail(db, routeParam(req, 'partyId'));
      const rotated = await rotatePartyPass(db, config, routeParam(req, 'partyId'));
      await audit(db, {
        actorType: 'staff',
        actorId: req.staff?.sessionId,
        action: 'pass.rotate',
        targetType: 'party',
        targetId: routeParam(req, 'partyId'),
        detail: { staffLabel: req.staff?.label },
      });
      res.json({ passUrl: `${config.appUrl}/pass/${rotated.token}` });
    }),
  );

  router.post(
    '/passes/:partyId/revoke',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      const party = await partyDetail(db, routeParam(req, 'partyId'));
      await revokePassesForParty(db, party.id);
      await audit(db, {
        actorType: 'staff',
        actorId: req.staff?.sessionId,
        action: 'pass.revoke',
        targetType: 'party',
        targetId: party.id,
        detail: { staffLabel: req.staff?.label },
      });
      res.status(204).end();
    }),
  );

  router.post(
    '/passes/:partyId/resend',
    requireOrganiser,
    asyncHandler(async (req, res) => {
      if (!(await resendPassForParty(db, config, routeParam(req, 'partyId')))) {
        throw errors.conflict('NO_ACTIVE_PASS', 'This party has no active pass to resend.');
      }
      res.json({ ok: true });
    }),
  );

  return router;
}
