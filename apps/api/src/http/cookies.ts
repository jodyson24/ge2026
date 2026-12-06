import type { Response } from 'express';
import type { Config } from '../config.js';
import { CSRF_COOKIE, STAFF_COOKIE } from '../services/staff.js';

export function setStaffCookies(
  res: Response,
  config: Config,
  sessionToken: string,
  csrfSecret: string,
  expiresAt: string,
): void {
  const expires = new Date(expiresAt);
  res.cookie(STAFF_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secureCookies,
    path: '/',
    expires,
  });
  res.cookie(CSRF_COOKIE, csrfSecret, {
    httpOnly: false,
    sameSite: 'strict',
    secure: config.secureCookies,
    path: '/',
    expires,
  });
}

export function clearStaffCookies(res: Response, config: Config): void {
  res.clearCookie(STAFF_COOKIE, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secureCookies,
    path: '/',
  });
  res.clearCookie(CSRF_COOKIE, {
    httpOnly: false,
    sameSite: 'strict',
    secure: config.secureCookies,
    path: '/',
  });
}
