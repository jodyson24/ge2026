import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { ApiError, errors } from './http/errors.js';
import {
  asyncHandler,
  attachStaff,
  baseHeaders,
  originGuard,
  requestId,
} from './http/middleware.js';
import { publicRouter } from './routes/public.js';
import { staffRouter } from './routes/staff.js';

function isPrivatePath(url: string): boolean {
  return url === '/event-desk' || url.startsWith('/event-desk/') || url === '/pass' || url.startsWith('/pass/');
}

export function createApp(db: Db, config: Config): express.Express {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(requestId);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/') || isPrivatePath(req.path)) {
      res.setHeader('Cache-Control', 'no-store');
    }
    if (isPrivatePath(req.path)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.setHeader('Referrer-Policy', 'no-referrer');
    }
    next();
  });
  app.use(baseHeaders);
  app.use(
    helmet({
      contentSecurityPolicy: config.isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              mediaSrc: ["'self'", 'blob:'],
              connectSrc: ["'self'"],
              fontSrc: ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              upgradeInsecureRequests: [],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());
  app.use(originGuard(config));
  app.use(attachStaff(db));

  app.get('/healthz', asyncHandler(async (_req, res) => {
    let database = 'ok';
    try {
      await db.pool.query('SELECT 1');
    } catch {
      database = 'unavailable';
    }
    res.status(database === 'ok' ? 200 : 503).json({
      ok: database === 'ok',
      service: 'ge2026-api',
      database,
      media: config.mediaDriver,
      time: new Date().toISOString(),
    });
  }));

  app.use('/api/v1', publicRouter(db, config));
  app.use('/api/v1/staff', staffRouter(db, config));

  app.use('/api', (_req, _res, next) => next(errors.notFound('Unknown API endpoint.')));

  const spaIndex = path.join(config.webDistPath, 'index.html');
  const spaAvailable = fs.existsSync(spaIndex);
  if (spaAvailable) {
    app.use(
      express.static(config.webDistPath, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/healthz') return next();
      if (isPrivatePath(req.path)) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }
      res.sendFile(spaIndex);
    });
  }

  app.use((_req: Request, _res: Response, next: NextFunction) => next(errors.notFound()));

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    let resolved: ApiError;
    if (error instanceof ApiError) {
      resolved = error;
    } else if (error instanceof multer.MulterError) {
      resolved =
        error.code === 'LIMIT_FILE_SIZE'
          ? errors.tooLarge('One of the files exceeds the upload size limit.')
          : errors.tooLarge('The upload could not be accepted.');
    } else if (error instanceof SyntaxError && 'body' in error) {
      resolved = errors.invalidJson();
    } else {
      const message = error instanceof Error ? error.message : 'unknown';
      console.error(`[api] ${req.method} ${req.path} request=${req.requestId} failed: ${message}`);
      resolved = errors.internal();
    }
    if (resolved.status >= 500) {
      const detail = error instanceof Error ? error.stack : String(error);
      console.error(`[api] request=${req.requestId} ${detail}`);
    }
    if (res.headersSent) return;
    res.status(resolved.status).json({
      error: {
        code: resolved.code,
        message: resolved.message,
        details: resolved.details ?? undefined,
        requestId: req.requestId,
      },
    });
  });

  return app;
}
