import { describe, expect, it } from 'vitest';
import {
  maskEmail,
  maskPhone,
  normalisePhone,
  rsvpSchema,
  EVENT,
} from '../src/index.js';

describe('normalisePhone', () => {
  it('normalises Nigerian local numbers', () => {
    expect(normalisePhone('0801 234 5678')).toEqual({ ok: true, e164: '+2348012345678' });
    expect(normalisePhone('0 909 858 8766')).toEqual({ ok: true, e164: '+2349098588766' });
  });

  it('accepts international and 234-prefixed formats', () => {
    expect(normalisePhone('+234 814 691 8359')).toEqual({ ok: true, e164: '+2348146918359' });
    expect(normalisePhone('2348146918359')).toEqual({ ok: true, e164: '+2348146918359' });
    expect(normalisePhone('0091 98765 43210')).toEqual({ ok: true, e164: '+919876543210' });
    expect(normalisePhone('809 858 8766')).toEqual({ ok: true, e164: '+2348098588766' });
  });

  it('rejects empty and malformed input', () => {
    expect(normalisePhone('').ok).toBe(false);
    expect(normalisePhone('hello').ok).toBe(false);
    expect(normalisePhone('12345').ok).toBe(false);
  });
});

describe('masking', () => {
  it('masks phone and email', () => {
    expect(maskPhone('+2348098588766')).toBe('+234 80•• ••• 66');
    expect(maskEmail('gift@example.com')).toBe('g•••@example.com');
    expect(maskEmail(null)).toBeNull();
  });
});

describe('rsvpSchema', () => {
  const base = {
    fullName: 'Adaeze Test',
    email: 'Guest@Example.com',
    phone: '08012345678',
    attending: true,
    companionCount: 1,
    companionNames: ['Obi Test'],
    privacyAck: true,
    whatsappConsent: false,
  };

  it('lowercases email and defaults optionals', () => {
    const parsed = rsvpSchema.parse({ ...base, whatsappConsent: undefined });
    expect(parsed.email).toBe('guest@example.com');
    expect(parsed.whatsappConsent).toBe(false);
  });

  it('requires privacy acknowledgement and bounded companions', () => {
    expect(rsvpSchema.safeParse({ ...base, privacyAck: false }).success).toBe(false);
    expect(rsvpSchema.safeParse({ ...base, companionCount: 11 }).success).toBe(false);
  });

  it('rejects filled honeypot', () => {
    expect(rsvpSchema.safeParse({ ...base, website: 'spam' }).success).toBe(false);
  });
});

describe('event configuration', () => {
  it('carries the confirmed wedding facts', () => {
    expect(EVENT.wedding.dateISO).toBe('2026-12-12');
    expect(EVENT.wedding.timezone).toBe('Africa/Lagos');
    expect(EVENT.venue.name).toBe('Chatkrum Garden & Hotel');
    expect(EVENT.families.names).toContain('Pastor & Mrs Samson Osarbhiemen');
    expect(EVENT.families.names).toContain('Mr & Mrs Olufemi Afolabi');
    expect(EVENT.contacts.showPublicly).toBe(false);
  });

  it('marks story chapters as placeholders', () => {
    expect(EVENT.story.every((chapter) => chapter.placeholder)).toBe(true);
  });
});
