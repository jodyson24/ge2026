import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import {
  EVENT,
  mediaReportSchema,
  rsvpResendSchema,
  rsvpSchema,
  rsvpValidateSchema,
  uploadMetaSchema,
} from '@ge2026/shared';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { ApiError, errors } from '../http/errors.js';
import {
  asyncHandler,
  parseBody,
  rateLimiter,
  routeParam,
  sendMediaFile,
} from '../http/middleware.js';
import { safeEqual } from '../lib/tokens.js';
import {
  galleryAlbums,
  ingestUploads,
  listGallery,
  reportMedia,
  resolveMediaFile,
  type MediaVariant,
} from '../services/gallery.js';
import { withIdempotency } from '../services/idempotency.js';
import { passViewForToken } from '../services/passes.js';
import {
  companionAllowanceFor,
  createRsvp,
  publicRsvpState,
  resendPassEmail,
} from '../services/rsvp.js';

function cleanupFiles(files: Express.Multer.File[]): void {
  for (const file of files) {
    try {
      fs.rmSync(file.path, { force: true });
    } catch {
      // Best effort cleanup of quarantined uploads.
    }
  }
}

export function publicRouter(db: Db, config: Config): Router {
  const router = Router();

  const upload = multer({
    storage: multer.diskStorage({
      destination: path.join(config.mediaRoot, 'quarantine'),
      filename: (_req, _file, callback) => callback(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: { fileSize: config.maxVideoBytes, files: config.maxUploadBatch },
  });

  const rsvpLimiter = rateLimiter(config, {
    windowMs: 10 * 60_000,
    max: 12,
    message: 'Too many RSVP attempts from this connection. Please wait and try again.',
  });
  const validateLimiter = rateLimiter(config, {
    windowMs: 10 * 60_000,
    max: 60,
    message: 'Too many checks. Please try again later.',
  });
  const resendLimiter = rateLimiter(config, {
    windowMs: 15 * 60_000,
    max: 5,
    message: 'Too many resend requests. Please try again later.',
  });
  const passLimiter = rateLimiter(config, {
    windowMs: 5 * 60_000,
    max: 120,
    message: 'Too many pass lookups. Please try again later.',
  });
  const uploadLimiter = rateLimiter(config, {
    windowMs: 60 * 60_000,
    max: 20,
    message: 'Too many uploads from this connection. Please try again later.',
  });
  const reportLimiter = rateLimiter(config, {
    windowMs: 60 * 60_000,
    max: 10,
    message: 'Too many reports. Please try again later.',
  });
  const galleryLimiter = rateLimiter(config, {
    windowMs: 60_000,
    max: 120,
    message: 'Too many requests. Please slow down.',
  });

  router.get(
    '/event',
    asyncHandler(async (_req, res) => {
      res.json({
        couple: EVENT.couple,
        wedding: EVENT.wedding,
        venue: EVENT.venue,
        families: EVENT.families,
        policy: EVENT.policy,
        palette: EVENT.palette,
        gallery: EVENT.gallery,
        rsvp: await publicRsvpState(db),
      });
    }),
  );

  router.post(
    '/rsvp/validate',
    validateLimiter,
    asyncHandler(async (req, res) => {
      const input = parseBody(rsvpValidateSchema, req);
      res.json(await companionAllowanceFor(db, input.email, input.phone));
    }),
  );

  router.post(
    '/rsvp',
    rsvpLimiter,
    asyncHandler(async (req, res) => {
      const input = parseBody(rsvpSchema, req);
      const key = req.get('idempotency-key');
      if (key && key.length > 200) throw errors.validation('Idempotency-Key is too long.');
      const result = await withIdempotency(db, 'rsvp', key, async () =>
        (await createRsvp(db, config, input)).result,
      );
      res.status(201).json(result);
    }),
  );

  router.post(
    '/rsvp/resend',
    resendLimiter,
    asyncHandler(async (req, res) => {
      const input = parseBody(rsvpResendSchema, req);
      await resendPassEmail(db, config, input.email);
      res.status(202).json({ ok: true });
    }),
  );

  router.get(
    '/passes/:token',
    passLimiter,
    asyncHandler(async (req, res) => {
      const view = await passViewForToken(db, routeParam(req, 'token'));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.json(view);
    }),
  );

  router.get(
    '/gallery',
    galleryLimiter,
    asyncHandler(async (req, res) => {
      const page = Number(req.query.page ?? '1');
      const pageSize = Number(req.query.pageSize ?? '24');
      res.json(
        await listGallery(db, config, {
          page: Number.isFinite(page) ? page : 1,
          pageSize: Number.isFinite(pageSize) ? pageSize : 24,
          album: typeof req.query.album === 'string' ? req.query.album : null,
          q: typeof req.query.q === 'string' ? req.query.q : null,
        }),
      );
    }),
  );

  router.get(
    '/gallery/albums',
    galleryLimiter,
    asyncHandler(async (_req, res) => {
      res.json({ albums: await galleryAlbums(db) });
    }),
  );

  router.post(
    '/gallery/uploads',
    uploadLimiter,
    upload.array('files', config.maxUploadBatch),
    asyncHandler(async (req, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      const body = (req.body ?? {}) as Record<string, unknown>;
      const suppliedCode =
        (typeof body.code === 'string' ? body.code : null) ?? req.get('x-upload-code') ?? '';

      if (!config.galleryUploadCode) {
        cleanupFiles(files);
        throw errors.notConfigured('Guest uploads are not enabled. Ask the organiser for the upload code.');
      }
      if (!suppliedCode || !safeEqual(suppliedCode.trim(), config.galleryUploadCode)) {
        cleanupFiles(files);
        throw new ApiError(403, 'UPLOAD_CODE_REQUIRED', 'A valid gallery upload code is required.');
      }
      if (files.length === 0) {
        throw errors.validation('Choose at least one photo or video to upload.');
      }

      const meta = uploadMetaSchema.parse({
        caption: typeof body.caption === 'string' ? body.caption : undefined,
        uploaderName: typeof body.uploaderName === 'string' ? body.uploaderName : undefined,
        album: typeof body.album === 'string' ? body.album : undefined,
      });

      const result = await ingestUploads(
        db,
        config,
        files.map((file) => ({
          path: file.path,
          originalname: file.originalname,
          size: file.size,
        })),
        meta,
      );
      res.status(result.accepted.length > 0 ? 201 : 200).json(result);
    }),
  );

  router.post(
    '/gallery/media/:id/report',
    reportLimiter,
    asyncHandler(async (req, res) => {
      const input = parseBody(mediaReportSchema, req);
      await reportMedia(db, routeParam(req, 'id'), input.reason);
      res.status(202).json({ ok: true });
    }),
  );

  router.get(
    '/gallery/media/:id/:variant',
    galleryLimiter,
    asyncHandler(async (req, res, next) => {
      const variant = req.params.variant as MediaVariant;
      if (!['thumb', 'display', 'video', 'download'].includes(variant)) {
        return next(errors.notFound('Media not found.'));
      }
      const file = await resolveMediaFile(db, config, routeParam(req, 'id'), variant, {
        allowUnpublished: false,
      });
      if (!file) return next(errors.notFound('Media not found.'));
      sendMediaFile(
        res,
        file,
        next,
        variant === 'thumb' || variant === 'display'
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600',
      );
    }),
  );

  return router;
}
