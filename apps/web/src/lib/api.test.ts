import { describe, expect, it } from 'vitest';
import { ApiError, errorMessage } from './api';

describe('errorMessage', () => {
  it('surfaces the API error message and code', () => {
    const error = new ApiError(409, 'RSVP_EXISTS', 'An RSVP already exists for this contact.');
    expect(error.status).toBe(409);
    expect(error.code).toBe('RSVP_EXISTS');
    expect(errorMessage(error)).toBe('An RSVP already exists for this contact.');
  });

  it('passes through ordinary errors', () => {
    expect(errorMessage(new Error('Network unavailable'))).toBe('Network unavailable');
  });

  it('falls back for unknown values', () => {
    expect(errorMessage('boom')).toBe('Something went wrong. Please try again.');
    expect(errorMessage(undefined)).toBe('Something went wrong. Please try again.');
  });
});
