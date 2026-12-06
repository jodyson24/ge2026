import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { EVENT, rsvpSchema } from '@ge2026/shared';
import type { RsvpResult } from '@ge2026/shared';
import { api, ApiError, errorMessage } from '../lib/api';

interface FieldErrors {
  [key: string]: string;
}

type Result = { kind: 'submitted'; data: RsvpResult };

export function Rsvp() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [attending, setAttending] = useState<'yes' | 'no'>('yes');
  const [companionCount, setCompanionCount] = useState(0);
  const [companionNames, setCompanionNames] = useState<string[]>([]);
  const [privacyAck, setPrivacyAck] = useState(false);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [allowance, setAllowance] = useState<{ allowance: number; maxRequest: number } | null>(null);
  const [rsvpOpen, setRsvpOpen] = useState(true);
  const [accepting, setAccepting] = useState<'confirmed' | 'waitlist'>('confirmed');
  const [loadError, setLoadError] = useState<string | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());
  const validateTimer = useRef<number | null>(null);

  useEffect(() => {
    api
      .event()
      .then((info) => {
        setRsvpOpen(info.rsvp.open);
        setAccepting(info.rsvp.accepting);
      })
      .catch((error) => setLoadError(errorMessage(error)));
  }, []);

  useEffect(() => {
    setCompanionNames((current) => {
      const next = [...current];
      if (next.length > companionCount) next.length = companionCount;
      while (next.length < companionCount) next.push('');
      return next;
    });
  }, [companionCount]);

  const maxSelectable = useMemo(() => {
    const cap = allowance?.maxRequest ?? 5;
    return Math.min(10, Math.max(0, cap));
  }, [allowance]);

  function scheduleAllowanceLookup(nextEmail: string, nextPhone: string) {
    if (validateTimer.current) window.clearTimeout(validateTimer.current);
    validateTimer.current = window.setTimeout(() => {
      const payload: { email?: string; phone?: string } = {};
      if (nextEmail.trim()) payload.email = nextEmail.trim();
      else if (nextPhone.trim()) payload.phone = nextPhone.trim();
      else {
        setAllowance(null);
        return;
      }
      api
        .rsvpValidate(payload)
        .then(setAllowance)
        .catch(() => setAllowance(null));
    }, 450);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setErrors({});
    const input = {
      fullName,
      email,
      phone,
      attending: attending === 'yes',
      companionCount,
      companionNames: companionNames.map((name) => name.trim()).filter(Boolean),
      privacyAck,
      whatsappConsent,
      website: honeypot,
    };
    const parsed = rsvpSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }
    setSubmitting(true);
    try {
      const data = await api.rsvp(parsed.data, idempotencyKey.current);
      setResult({ kind: 'submitted', data });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RSVP_EXISTS') {
        setFormError(
          'An RSVP already exists for this contact. Check your confirmation email for your pass, or ask the family to resend it.',
        );
      } else {
        setFormError(errorMessage(error));
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    const data = result.data;
    const confirmed = data.status === 'confirmed';
    const waitlisted = data.status === 'capacity_waitlisted';
    return (
      <div className="container" style={{ paddingTop: '3rem' }}>
        <div className="form-shell" style={{ textAlign: 'center' }}>
          <p className="section__kicker">Thank you</p>
          <h1 style={{ fontSize: '2.2rem' }}>
            {confirmed ? 'Your place is confirmed' : waitlisted ? 'You are on the waitlist' : 'We will miss you'}
          </h1>
          <p className="muted">
            {confirmed
              ? 'Your digital pass has been created. Keep the link below private — it is your admission pass.'
              : waitlisted
                ? 'We have reached our planned capacity for now. The family will contact you if a place opens.'
                : 'Thank you for letting us know. You will always be part of our story.'}
          </p>
          {data.passUrl && (
            <p className="mt-2">
              <Link className="btn btn--primary" to={new URL(data.passUrl).pathname}>
                Open your digital pass
              </Link>
            </p>
          )}
          <div className="notice mt-2" style={{ textAlign: 'left' }}>
            <strong>Reference {data.partyRef}</strong>
            <p style={{ margin: '0.4rem 0 0' }}>
              Approved companions: {data.approvedCompanions}. Pending companion requests:{' '}
              {data.pendingCompanions}.
            </p>
            {data.pendingCompanions > 0 && confirmed && (
              <p style={{ margin: '0.4rem 0 0' }}>
                Extra companion places are requested from the family and are not yet admitted. We will
                let you know if they are approved.
              </p>
            )}
            {!data.emailConfigured && (
              <p style={{ margin: '0.4rem 0 0' }}>
                Email delivery is not configured on this site yet, so please save or print your pass
                from the link above.
              </p>
            )}
          </div>
          <p className="mt-2">
            <Link className="link-quiet" to="/">
              Back to the wedding site
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="container" style={{ paddingTop: '2.5rem' }}>
      <div className="section__head" style={{ marginInline: 'auto', textAlign: 'center' }}>
        <p className="section__kicker">RSVP</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.2rem)' }}>Will you celebrate with us?</h1>
        <p className="section__lede">
          {EVENT.wedding.dateLabel} at {EVENT.venue.name}, {EVENT.venue.city}.{' '}
          {EVENT.policy.adults}
        </p>
      </div>

      <div className="form-shell">
        {!rsvpOpen && (
          <div className="notice notice--error" role="status">
            RSVP is currently closed. Please contact the family directly to update your attendance.
          </div>
        )}
        {rsvpOpen && accepting === 'waitlist' && (
          <div className="notice" role="status">
            Our planned capacity is currently full. Your confirmation will join a waitlist and the
            family will contact you.
          </div>
        )}
        {loadError && <div className="notice notice--error">{loadError}</div>}
        {formError && (
          <div className="notice notice--error" role="alert">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="fullName">Full name</label>
            <input
              id="fullName"
              className="input"
              autoComplete="name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              aria-invalid={Boolean(errors.fullName)}
              required
            />
            {errors.fullName && <p className="field-error">{errors.fullName}</p>}
          </div>

          <div className="form-row form-row--2">
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                inputMode="email"
                className="input"
                autoComplete="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  scheduleAllowanceLookup(event.target.value, phone);
                }}
                onBlur={() => scheduleAllowanceLookup(email, phone)}
                aria-invalid={Boolean(errors.email)}
                required
              />
              <span className="field__hint">Used to send your pass and confirmation.</span>
              {errors.email && <p className="field-error">{errors.email}</p>}
            </div>
            <div className="field">
              <label htmlFor="phone">Phone</label>
              <input
                id="phone"
                type="tel"
                inputMode="tel"
                className="input"
                autoComplete="tel"
                placeholder="0801 234 5678"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  scheduleAllowanceLookup(email, event.target.value);
                }}
                onBlur={() => scheduleAllowanceLookup(email, phone)}
                aria-invalid={Boolean(errors.phone)}
                required
              />
              {errors.phone && <p className="field-error">{errors.phone}</p>}
            </div>
          </div>

          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '0.4rem' }}>
              Will you attend?
            </legend>
            <div style={{ display: 'flex', gap: '1.2rem' }}>
              <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                <input
                  type="radio"
                  name="attending"
                  value="yes"
                  checked={attending === 'yes'}
                  onChange={() => setAttending('yes')}
                />
                Yes, I will be there
              </label>
              <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                <input
                  type="radio"
                  name="attending"
                  value="no"
                  checked={attending === 'no'}
                  onChange={() => setAttending('no')}
                />
                Sadly, I cannot attend
              </label>
            </div>
          </fieldset>

          {attending === 'yes' && (
            <>
              <div className="allowance-note">
                {allowance && allowance.allowance > 0 ? (
                  <>
                    We have <strong>{allowance.allowance}</strong> companion place
                    {allowance.allowance === 1 ? '' : 's'} noted for your invitation. These are
                    approved automatically. Any additional companions are requested and reviewed by the
                    family.
                  </>
                ) : (
                  <>
                    Companion places are personal to each invitation. If you would like to bring
                    someone, request them below — extra places are reviewed by the family and are not
                    admitted until approved.
                  </>
                )}
              </div>

              <div className="field">
                <label htmlFor="companionCount">Companions requested</label>
                <select
                  id="companionCount"
                  className="select"
                  value={companionCount}
                  onChange={(event) => setCompanionCount(Number(event.target.value))}
                >
                  {Array.from({ length: maxSelectable + 1 }, (_, count) => (
                    <option key={count} value={count}>
                      {count === 0 ? 'Just me' : `${count} companion${count === 1 ? '' : 's'}`}
                    </option>
                  ))}
                </select>
                <span className="field__hint">Adults only. Names help us prepare seating.</span>
              </div>

              {companionNames.map((name, index) => (
                <div className="field" key={index}>
                  <label htmlFor={`companion-${index}`}>Companion {index + 1} name</label>
                  <input
                    id={`companion-${index}`}
                    className="input"
                    value={name}
                    onChange={(event) =>
                      setCompanionNames((current) =>
                        current.map((value, position) =>
                          position === index ? event.target.value : value,
                        ),
                      )
                    }
                  />
                </div>
              ))}
            </>
          )}

          <label className="check-row">
            <input
              type="checkbox"
              checked={privacyAck}
              onChange={(event) => setPrivacyAck(event.target.checked)}
              required
            />
            <span>
              I understand my name, contact details and attendance are used to manage this wedding and
              will be shared with the family&rsquo;s event team. I have read the privacy note.
            </span>
          </label>
          {errors.privacyAck && <p className="field-error">{errors.privacyAck}</p>}

          <label className="check-row">
            <input
              type="checkbox"
              checked={whatsappConsent}
              onChange={(event) => setWhatsappConsent(event.target.checked)}
            />
            <span>I am happy to receive optional updates by WhatsApp.</span>
          </label>

          <div className="honeypot" aria-hidden="true">
            <label htmlFor="website">Website</label>
            <input
              id="website"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(event) => setHoneypot(event.target.value)}
            />
          </div>

          <button
            className="btn btn--primary btn--block"
            type="submit"
            disabled={submitting || !rsvpOpen}
          >
            {submitting ? 'Confirming…' : 'Confirm RSVP'}
          </button>
          <p className="link-quiet mt-1" style={{ textAlign: 'center' }}>
            Only the primary guest needs to submit. You can add companion names above.
          </p>
        </form>
      </div>
    </div>
  );
}
