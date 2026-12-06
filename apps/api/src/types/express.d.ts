import type { StaffRole } from '@ge2026/shared';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      staff?: {
        sessionId: string;
        role: StaffRole;
        label: string;
        csrfSecret: string;
        expiresAt: string;
      };
    }
  }
}

export {};
