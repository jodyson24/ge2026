import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { NextFunction, Request, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import type { ZodTypeAny, z } from 'zod';
import type { Config } from '../config.js';
import { CSRF_COOKIE, STAFF_COOKIE, findStaffSession } from '../services/staff.js';
import type { MediaFile } from '../services/gallery.js';
import type { Db } from '../db.js';
import { errors } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const id = randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

export function baseHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!res.getHeader('Referrer-Policy')) {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
}

export function originGuard(config: Config): RequestHandler {
  // Local development serves the SPA from Vite (localhost:5173) while the API
  // usually advertises the production APP_URL, so accept loopback origins when
  // not running in production. Production only trusts APP_URL and the host.
  const allowLoopback = !config.isProduction;
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    const hostOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin === config.appOrigin || origin === hostOrigin) return next();
    if (allowLoopback) {
      try {
        const { hostname } = new URL(origin);
        if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
          return next();
        }
      } catch {
        // Fall through to the rejection below.
      }
    }
    next(errors.origin());
  };
}

export function attachStaff(db: Db): RequestHandler {
  return (req, _res, next) => {
    const raw = req.cookies?.[STAFF_COOKIE];
    if (typeof raw !== 'string' || raw.length === 0) return next();
    void findStaffSession(db, raw)
      .then((session) => {
        if (session) {
          req.staff = {
            sessionId: session.id,
            role: session.role,
            label: session.label,
            csrfSecret: session.csrf_secret,
            expiresAt: session.expires_at,
          };
        }
        next();
      })
      .catch(next);
  };
}

export function requireStaff(req: Request, _res: Response, next: NextFunction): void {
  if (!req.staff) return next(errors.unauthorised('Dashboard access is required.'));
  next();
}

/** Returns the authenticated staff context or throws a 401. */
export function ensureStaff(req: Request): NonNullable<Request['staff']> {
  if (!req.staff) throw errors.unauthorised('Dashboard access is required.');
  return req.staff;
}

export function requireOrganiser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.staff) return next(errors.unauthorised('Dashboard access is required.'));
  if (req.staff.role !== 'organiser') {
    return next(errors.forbidden('Only an organiser can perform this action.'));
  }
  next();
}

export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) return next();
  const header = req.get('x-csrf-token');
  const cookie = req.cookies?.[CSRF_COOKIE];
  if (
    !req.staff ||
    typeof header !== 'string' ||
    typeof cookie !== 'string' ||
    header !== req.staff.csrfSecret ||
    cookie !== req.staff.csrfSecret
  ) {
    return next(errors.csrf());
  }
  next();
}

export function rateLimiter(
  config: Config,
  options: { windowMs: number; max: number; message: string },
): RequestHandler {
  if (!config.rateLimitsEnabled) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      const error = errors.rateLimited();
      res.status(error.status).json({
        error: { code: error.code, message: options.message },
        requestId: req.requestId,
      });
    },
  });
}

export function parseBody<T extends ZodTypeAny>(schema: T, req: Request): z.infer<T> {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    throw errors.validation('Please check the highlighted fields.', result.error.flatten());
  }
  return result.data;
}

export function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (!value) throw errors.notFound();
  return value;
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** Streams a local file or an R2 object to the response. */
export function sendMediaFile(
  res: Response,
  file: MediaFile,
  next: NextFunction,
  cacheControl: string,
): void {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Cache-Control', cacheControl);
  if (!file.inline) {
    res.setHeader('Content-Disposition', `attachment; filename="${file.downloadName}"`);
  }
  if (file.path) {
    res.sendFile(file.path, (error) => {
      if (error && !res.headersSent) next(error);
    });
    return;
  }
  if (!file.stream) {
    next(errors.notFound('Media not found.'));
    return;
  }
  file.stream.on('error', (error) => {
    if (!res.headersSent) next(error);
    else res.destroy(error);
  });
  file.stream.pipe(res);
}
