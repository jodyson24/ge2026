export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  validation: (message = 'The submitted data is invalid.', details?: unknown) =>
    new ApiError(400, 'VALIDATION_ERROR', message, details),
  invalidJson: () => new ApiError(400, 'INVALID_JSON', 'The request body is not valid JSON.'),
  unauthorised: (message = 'Staff access is required.') =>
    new ApiError(401, 'UNAUTHORISED', message),
  forbidden: (message = 'You do not have permission to do that.') =>
    new ApiError(403, 'FORBIDDEN', message),
  csrf: () => new ApiError(403, 'CSRF_INVALID', 'Security check failed. Reload and try again.'),
  origin: () => new ApiError(403, 'ORIGIN_REJECTED', 'Request origin is not allowed.'),
  notFound: (message = 'Not found.') => new ApiError(404, 'NOT_FOUND', message),
  passNotFound: () => new ApiError(404, 'PASS_NOT_FOUND', 'This pass could not be found.'),
  passRevoked: () => new ApiError(410, 'PASS_REVOKED', 'This pass has been revoked.'),
  partyNotConfirmed: () =>
    new ApiError(409, 'PARTY_NOT_CONFIRMED', 'This party is not confirmed for admission.'),
  conflict: (code: string, message: string, details?: unknown) =>
    new ApiError(409, code, message, details),
  rateLimited: () => new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again shortly.'),
  tooLarge: (message: string) => new ApiError(413, 'UPLOAD_LIMIT', message),
  notConfigured: (message = 'This feature is not configured.') =>
    new ApiError(503, 'NOT_CONFIGURED', message),
  internal: () => new ApiError(500, 'INTERNAL', 'Something went wrong. Please try again.'),
};
