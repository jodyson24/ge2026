import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import type { PassView } from '@ge2026/shared';
import { api, ApiError, errorMessage } from '../lib/api';

export function Pass() {
  const { token = '' } = useParams();
  const [view, setView] = useState<PassView | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const passUrl = `${window.location.origin}/pass/${token}`;

  useEffect(() => {
    document.title = 'Your digital pass — Gift & Emmanuel';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(robots);
    return () => {
      document.head.removeChild(robots);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setError({ code: 'NOT_FOUND', message: 'This pass link is incomplete.' });
      return;
    }
    api
      .pass(token)
      .then((data) => {
        if (!cancelled) setView(data);
      })
      .catch((caught) => {
        if (cancelled) return;
        if (caught instanceof ApiError) {
          setError({ code: caught.code, message: caught.message });
        } else {
          setError({ code: 'ERROR', message: errorMessage(caught) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!view || !canvasRef.current) return;
    const canvas = canvasRef.current;
    void QRCode.toCanvas(canvas, passUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 560,
      color: { dark: '#2A2220', light: '#FFFFFF' },
    }).then(() => {
      canvas.style.width = '100%';
      canvas.style.height = 'auto';
    });
  }, [view, passUrl]);

  if (error) {
    return (
      <div className="container" style={{ paddingTop: '3rem' }}>
        <div className="form-shell" style={{ textAlign: 'center' }}>
          <p className="section__kicker">Digital pass</p>
          <h1 style={{ fontSize: '2rem' }}>
            {error.code === 'PASS_REVOKED' ? 'This pass is no longer active' : 'Pass not found'}
          </h1>
          <p className="muted">
            {error.code === 'PASS_REVOKED'
              ? 'The family has reissued or revoked this pass. Please use the latest pass link from your email, or ask an organiser to resend it.'
              : 'Check that you copied the full link. If your pass was issued recently, ask the family to resend it.'}
          </p>
          <p className="mt-2">
            <Link className="btn btn--ghost" to="/">
              Back to the wedding site
            </Link>
          </p>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="container center" style={{ paddingTop: '4rem' }}>
        <p className="muted" role="status">
          Loading your pass…
        </p>
      </div>
    );
  }

  return (
    <div className="container" style={{ paddingTop: '2rem', paddingBottom: '2rem' }}>
      <div className="pass-shell">
        <div className="pass-shell__head">
          <div className="monogram">GE2026</div>
          <h1>Admission pass</h1>
          <p style={{ margin: '0.4rem 0 0', color: 'var(--champagne)' }}>
            {view.event.dateLabel} · {view.event.venueName}
          </p>
        </div>
        <div className="pass-shell__body">
          <p className="section__kicker" style={{ marginBottom: '0.3rem' }}>
            Party of {view.partySize}
          </p>
          <h2 style={{ fontSize: '1.7rem', marginBottom: '0.2rem' }}>{view.primaryName}</h2>
          <p className="muted" style={{ fontSize: '0.9rem' }}>
            {view.attendeeNames.join(' · ')}
          </p>

          <div className="pass-qr">
            <canvas ref={canvasRef} aria-label="Admission QR code" role="img" />
          </div>
          <p className="muted" style={{ fontSize: '0.82rem' }}>
            Show this code at the event desk. It is unique to your party.
          </p>

          <div className="pass-details">
            <span>
              <strong>{view.event.ceremonyTime}</strong> — {view.event.dateLabel}
            </span>
            <span>{view.event.venueName}</span>
            <span>{view.event.venueAddress}</span>
            <span>{view.event.timezoneLabel}</span>
          </div>

          <div className="no-print" style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn btn--primary" type="button" onClick={() => window.print()}>
              Print or save
            </button>
            <Link className="btn btn--ghost" to="/">
              Wedding site
            </Link>
          </div>

          <p className="pass-note">
            Keep this link private. Anyone with it can present the pass. Do not share it publicly or
            post it on social media. Bring it on your phone or as a printed copy.
          </p>
        </div>
      </div>
    </div>
  );
}
