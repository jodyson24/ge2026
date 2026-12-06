import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  CheckinResult,
  MediaItem,
  PartyDetail,
  ResolveResult,
  StaffGuestRow,
  StaffSessionInfo,
  StaffSettings,
  SummaryMetrics,
} from '@ge2026/shared';
import { api, ApiError, errorMessage } from '../lib/api';

type Tab =
  | 'scan'
  | 'search'
  | 'guests'
  | 'walkins'
  | 'media'
  | 'exports'
  | 'settings';

const TAB_LABELS: Record<Tab, string> = {
  scan: 'Scan',
  search: 'Search',
  guests: 'Guests',
  walkins: 'Walk-ins',
  media: 'Media',
  exports: 'Exports',
  settings: 'Settings',
};

const ORGANISER_TABS: Tab[] = ['scan', 'search', 'guests', 'walkins', 'media', 'exports', 'settings'];
const GATE_TABS: Tab[] = ['scan', 'search', 'walkins', 'guests'];

function useCountdownLabel(expiresAt: string): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return 'session expired';
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m left`;
}

function SessionCountdown({ expiresAt }: { expiresAt: string }) {
  const label = useCountdownLabel(expiresAt);
  return <span>{label}</span>;
}

function beep(): void {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const context = new Ctor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.06;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.14);
    window.setTimeout(() => void context.close(), 400);
  } catch {
    /* sound is best-effort */
  }
  if ('vibrate' in navigator) navigator.vibrate(120);
}

export function EventDesk() {
  const [staff, setStaff] = useState<StaffSessionInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [accessMessage, setAccessMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('scan');

  const handleSessionLost = useCallback((message = 'Your session has ended. Please sign in again.') => {
    setStaff(null);
    setAccessMessage(message);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const session = await api.staff.session();
        if (!cancelled) setStaff(session);
      } catch {
        if (!cancelled) setStaff(null);
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.title = 'Event desk — Gift & Emmanuel';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(robots);
    return () => {
      document.head.removeChild(robots);
    };
  }, []);

  async function logout() {
    try {
      await api.staff.logout();
    } catch {
      /* ignore */
    }
    setStaff(null);
    setAccessMessage('You have signed out of the event desk.');
  }

  if (checking) {
    return (
      <div className="access-screen">
        <div className="access-card">
          <p className="monogram">GE2026</p>
          <p className="muted" role="status">
            Checking access…
          </p>
        </div>
      </div>
    );
  }

  if (!staff) {
    return (
      <div className="access-screen">
        <div className="access-card">
          <p className="monogram">GE2026</p>
          <h1>Event desk</h1>
          <p className="muted">
            Sign in to scan passes, find guests and check people in. The couple, planner and gate
            team share one login.
          </p>
          {accessMessage && <div className="notice notice--error">{accessMessage}</div>}
          <LoginForm
            onSignedIn={(session) => {
              setAccessMessage(null);
              setStaff(session);
            }}
          />
        </div>
      </div>
    );
  }

  const tabs = staff.role === 'organiser' ? ORGANISER_TABS : GATE_TABS;

  return (
    <div className="desk">
      <header className="desk-topbar">
        <div className="desk-topbar__inner">
          <div className="desk-brand">
            GE2026 · Event desk
            <small>
              {staff.role === 'organiser' ? 'Organiser' : 'Gate'} · {staff.label}
            </small>
          </div>
          <div className="desk-session">
            <SessionCountdown expiresAt={staff.expiresAt} />
            <button type="button" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </div>
        <nav className="desk-tabs" aria-label="Event desk sections">
          {tabs.map((item) => (
            <button
              key={item}
              type="button"
              aria-current={tab === item}
              onClick={() => setTab(item)}
            >
              {TAB_LABELS[item]}
            </button>
          ))}
        </nav>
      </header>

      <main className="desk-main">
        <SummaryBar onSessionLost={handleSessionLost} />
        {tab === 'scan' && <ScanTab staff={staff} onSessionLost={handleSessionLost} />}
        {tab === 'search' && <SearchTab staff={staff} onSessionLost={handleSessionLost} />}
        {tab === 'guests' && <GuestsTab staff={staff} onSessionLost={handleSessionLost} />}
        {tab === 'walkins' && <WalkinsTab staff={staff} onSessionLost={handleSessionLost} />}
        {tab === 'media' && <MediaTab onSessionLost={handleSessionLost} />}
        {tab === 'exports' && <ExportsTab onSessionLost={handleSessionLost} />}
        {tab === 'settings' && <SettingsTab onSessionLost={handleSessionLost} />}
      </main>
    </div>
  );
}

function handleApiError(error: unknown, onSessionLost: (message?: string) => void): string {
  if (error instanceof ApiError && error.status === 401) {
    onSessionLost();
    return 'Your staff session has ended.';
  }
  return errorMessage(error);
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

function SummaryBar({ onSessionLost }: { onSessionLost: (message?: string) => void }) {
  const [summary, setSummary] = useState<SummaryMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await api.staff.summary();
        if (active) {
          setSummary(data);
          setError(null);
        }
      } catch (caught) {
        if (active) setError(handleApiError(caught, onSessionLost));
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onSessionLost]);

  if (!summary) {
    return error ? <div className="notice notice--error">{error}</div> : null;
  }

  const metrics: [string, number][] = [
    ['Confirmed', summary.confirmedIndividuals],
    ['Checked in', summary.checkedInIndividuals],
    ['Remaining', summary.remainingIndividuals],
    ['Walk-ins', summary.walkIns],
    ['Pending plus-ones', summary.pendingCompanionRequests],
    ['Parties', summary.invitedParties],
  ];

  return (
    <>
      <div className="metric-grid">
        {metrics.map(([label, value]) => (
          <div className="metric" key={label}>
            <div className="metric__value">{value}</div>
            <div className="metric__label">{label}</div>
          </div>
        ))}
      </div>
      {summary.capacityReached && (
        <div className="notice notice--error" role="status">
          The hard capacity of {summary.hardCapacity} has been reached. New confirmations will be
          waitlisted and walk-ins require an explicit override.
        </div>
      )}
      {!summary.capacityReached && summary.capacityWarning && (
        <div className="notice" role="status">
          Attendance is at or above the planning warning threshold of {summary.warnThreshold}.
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Party preview + check-in                                            */
/* ------------------------------------------------------------------ */

function PartyPanel({
  detail,
  staff,
  onRefresh,
  onSessionLost,
  compact,
}: {
  detail: PartyDetail;
  staff: StaffSessionInfo;
  onRefresh: () => void;
  onSessionLost: (message?: string) => void;
  compact?: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        detail.attendees
          .filter((attendee) => attendee.approvalStatus === 'approved' && !attendee.admitted)
          .map((attendee) => attendee.id),
      ),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [status, setStatus] = useState(detail.attendanceStatus);
  const [approvedCompanions, setApprovedCompanions] = useState(detail.approvedCompanions);

  useEffect(() => {
    setSelected(
      new Set(
        detail.attendees
          .filter((attendee) => attendee.approvalStatus === 'approved' && !attendee.admitted)
          .map((attendee) => attendee.id),
      ),
    );
    setStatus(detail.attendanceStatus);
    setApprovedCompanions(detail.approvedCompanions);
    setMessage(null);
  }, [detail]);

  const checkable = detail.attendees.filter(
    (attendee) => attendee.approvalStatus === 'approved' && !attendee.admitted,
  );

  async function checkIn() {
    if (selected.size === 0) {
      setMessage({ kind: 'error', text: 'Select at least one guest to admit.' });
      return;
    }
    setBusy(true);
    try {
      const result: CheckinResult = await api.staff.checkin({
        partyId: detail.id,
        attendeeIds: Array.from(selected),
        idempotencyKey: crypto.randomUUID(),
      });
      const admitted = result.results.filter((row) => row.outcome === 'checked_in').length;
      const already = result.results.filter((row) => row.outcome === 'already_admitted').length;
      setMessage({
        kind: 'ok',
        text:
          admitted > 0
            ? `${admitted} admitted. ${already > 0 ? `${already} were already inside. ` : ''}${result.remaining} of ${result.partySize} still outside.`
            : 'Everyone selected was already admitted.',
      });
      beep();
      onRefresh();
    } catch (caught) {
      setMessage({ kind: 'error', text: handleApiError(caught, onSessionLost) });
    } finally {
      setBusy(false);
    }
  }

  async function saveParty() {
    setBusy(true);
    try {
      await api.staff.patchParty(detail.id, {
        attendanceStatus: status,
        approvedCompanions,
      });
      setMessage({ kind: 'ok', text: 'RSVP updated.' });
      onRefresh();
    } catch (caught) {
      setMessage({ kind: 'error', text: handleApiError(caught, onSessionLost) });
    } finally {
      setBusy(false);
    }
  }

  async function passAction(action: 'rotate' | 'revoke' | 'resend') {
    if (action === 'revoke' && !window.confirm('Revoke the active pass? The guest will need a new one.')) {
      return;
    }
    setBusy(true);
    try {
      if (action === 'rotate') {
        const result = await api.staff.rotatePass(detail.id);
        setMessage({ kind: 'ok', text: `New pass link: ${result.passUrl}` });
      } else if (action === 'revoke') {
        await api.staff.revokePass(detail.id);
        setMessage({ kind: 'ok', text: 'Pass revoked.' });
      } else {
        await api.staff.resendPass(detail.id);
        setMessage({ kind: 'ok', text: 'Resend queued.' });
      }
      onRefresh();
    } catch (caught) {
      setMessage({ kind: 'error', text: handleApiError(caught, onSessionLost) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? '' : 'desk-panel'}>
      <div className="scan-result__head">
        <div>
          <span className={`badge ${detail.attendanceStatus === 'confirmed' ? 'badge--ok' : 'badge--warn'}`}>
            {detail.attendanceStatus.replace('_', ' ')}
          </span>{' '}
          <span className="badge">{detail.kind === 'walkin' ? 'walk-in' : `ref ${detail.ref}`}</span>
        </div>
        <span className="muted" style={{ fontSize: '0.82rem' }}>
          {detail.checkedInCount} of {detail.attendees.length} inside
        </span>
      </div>
      <h2 style={{ marginBottom: '0.2rem' }}>{detail.name}</h2>
      <p className="muted" style={{ fontSize: '0.86rem' }}>
        {detail.emailMasked ?? 'No email'} · {detail.phoneMasked ?? 'No phone'}
      </p>

      <div className="attendee-pick">
        {detail.attendees.map((attendee) => {
          const isDisabled = attendee.approvalStatus !== 'approved' || attendee.admitted;
          return (
            <label
              key={attendee.id}
              className={attendee.admitted ? 'is-admitted' : ''}
            >
              <input
                type="checkbox"
                disabled={isDisabled}
                checked={attendee.admitted || selected.has(attendee.id)}
                onChange={(event) => {
                  setSelected((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.add(attendee.id);
                    else next.delete(attendee.id);
                    return next;
                  });
                }}
              />
              <span>
                {attendee.name}{' '}
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  {attendee.type}
                  {attendee.approvalStatus !== 'approved' ? ` · ${attendee.approvalStatus}` : ''}
                  {attendee.admitted ? ' · admitted' : ''}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || checkable.length === 0}
          onClick={() => void checkIn()}
        >
          Admit selected
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRefresh} disabled={busy}>
          Refresh
        </button>
      </div>

      {message && (
        <div className={`notice ${message.kind === 'error' ? 'notice--error' : 'notice--ok'} mt-1`} role="status">
          {message.text}
        </div>
      )}

      {staff.role === 'organiser' && (
        <details className="mt-2">
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.9rem' }}>
            Organiser controls
          </summary>
          <div className="form-row form-row--2 mt-1">
            <div className="field">
              <label htmlFor={`status-${detail.id}`}>RSVP status</label>
              <select
                id={`status-${detail.id}`}
                className="select"
                value={status}
                onChange={(event) => setStatus(event.target.value as PartyDetail['attendanceStatus'])}
              >
                <option value="confirmed">Confirmed</option>
                <option value="declined">Declined</option>
                <option value="cancelled">Cancelled</option>
                <option value="capacity_waitlisted">Waitlisted</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={`companions-${detail.id}`}>Approved companions</label>
              <input
                id={`companions-${detail.id}`}
                className="input"
                type="number"
                min={0}
                max={detail.requestedCompanions}
                value={approvedCompanions}
                onChange={(event) => setApprovedCompanions(Number(event.target.value))}
              />
              <span className="field__hint">Requested: {detail.requestedCompanions}</span>
            </div>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void saveParty()}>
            Save RSVP changes
          </button>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.8rem' }}>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void passAction('resend')}>
              Resend pass email
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void passAction('rotate')}>
              Rotate pass
            </button>
            <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void passAction('revoke')}>
              Revoke pass
            </button>
          </div>
        </details>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Scan                                                                */
/* ------------------------------------------------------------------ */

function ScanTab({ staff, onSessionLost }: { staff: StaffSessionInfo; onSessionLost: (message?: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [resolving, setResolving] = useState(false);
  const [resolved, setResolved] = useState<ResolveResult | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const stopScanner = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => () => stopScanner(), [stopScanner]);

  const resolveToken = useCallback(
    async (raw: string) => {
      const value = raw.trim();
      if (!value) return;
      setResolving(true);
      setResolveError(null);
      try {
        const result = await api.staff.resolve(value);
        setResolved(result);
        if (result.state === 'valid') beep();
      } catch (caught) {
        setResolved(null);
        setResolveError(handleApiError(caught, onSessionLost));
      } finally {
        setResolving(false);
      }
    },
    [onSessionLost],
  );

  async function startScanner() {
    setScanError(null);
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      const reader = new BrowserQRCodeReader();
      if (!videoRef.current) return;
      const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current, (result) => {
        if (!result) return;
        stopScanner();
        void resolveToken(result.getText());
      });
      controlsRef.current = controls;
      setScanning(true);
    } catch (caught) {
      setScanError(
        'Camera could not start. Check camera permission and use HTTPS, or type the pass code below.',
      );
      setScanning(false);
      void caught;
    }
  }

  async function refresh() {
    if (!resolved?.party) return;
    try {
      const detail = await api.staff.guest(resolved.party.id);
      setResolved((current) => (current ? { ...current, party: detail } : current));
    } catch (caught) {
      setResolveError(handleApiError(caught, onSessionLost));
    }
  }

  return (
    <div className="desk-grid desk-grid--split">
      <section className="desk-panel">
        <h2>Scan a pass</h2>
        <div className="scanner-frame">
          <video ref={videoRef} muted playsInline aria-label="Camera preview" />
          {!scanning && (
            <p className="scanner-frame__hint">
              {scanError ?? 'Point the rear camera at the guest’s QR pass.'}
            </p>
          )}
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.9rem', flexWrap: 'wrap' }}>
          {scanning ? (
            <button type="button" className="btn btn--ghost" onClick={stopScanner}>
              Stop camera
            </button>
          ) : (
            <button type="button" className="btn btn--primary" onClick={() => void startScanner()}>
              Start camera
            </button>
          )}
        </div>
        <form
          className="mt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void resolveToken(manual);
          }}
        >
          <div className="field">
            <label htmlFor="manualToken">Manual pass code</label>
            <input
              id="manualToken"
              className="input"
              value={manual}
              onChange={(event) => setManual(event.target.value)}
              placeholder="Paste the pass code or pass URL"
              autoComplete="off"
            />
            <span className="field__hint">
              Use this if the camera is unavailable. Only pass codes and pass URLs are accepted.
            </span>
          </div>
          <button type="submit" className="btn btn--ghost" disabled={resolving || !manual.trim()}>
            {resolving ? 'Looking up…' : 'Look up pass'}
          </button>
        </form>
      </section>

      <section className="desk-panel">
        <h2>Gate result</h2>
        {resolveError && <div className="notice notice--error">{resolveError}</div>}
        {!resolved && !resolveError && (
          <p className="muted">Scan or look up a pass to preview the party before admitting anyone.</p>
        )}
        {resolved && resolved.state !== 'valid' && (
          <div className="notice notice--error" role="alert">
            <strong>
              {resolved.state === 'revoked'
                ? 'Pass revoked'
                : resolved.state === 'expired'
                  ? 'Pass expired'
                  : resolved.state === 'not_confirmed'
                    ? 'Not confirmed for admission'
                    : 'Pass not recognised'}
            </strong>
            <p style={{ margin: '0.4rem 0 0' }}>
              {resolved.state === 'revoked'
                ? 'This pass has been replaced or cancelled. Search for the guest and ask an organiser to reissue.'
                : resolved.state === 'not_confirmed'
                  ? 'This party has not been confirmed. Do not admit without an organiser decision.'
                  : 'Check the code or search by name. Do not admit without a valid pass.'}
            </p>
          </div>
        )}
        {resolved?.party && (
          <PartyPanel
            detail={resolved.party}
            staff={staff}
            compact
            onSessionLost={onSessionLost}
            onRefresh={refresh}
          />
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

function SearchTab({ staff, onSessionLost }: { staff: StaffSessionInfo; onSessionLost: (message?: string) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StaffGuestRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<PartyDetail | null>(null);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const data = await api.staff.search(query.trim());
      setResults(data.results);
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    } finally {
      setSearching(false);
    }
  }

  async function open(id: string) {
    setError(null);
    try {
      setDetail(await api.staff.guest(id));
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    }
  }

  async function refreshDetail() {
    if (detail) await open(detail.id);
  }

  return (
    <div className="desk-grid desk-grid--split">
      <section className="desk-panel">
        <h2>Find a guest</h2>
        <form onSubmit={search} className="toolbar" style={{ marginBottom: 0 }}>
          <input
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name, phone suffix or reference"
            aria-label="Search guests"
          />
          <button type="submit" className="btn btn--primary" disabled={searching}>
            {searching ? 'Searching…' : 'Search'}
          </button>
        </form>
        {error && <div className="notice notice--error mt-1">{error}</div>}
        <div className="hit-list">
          {results.map((row) => (
            <button type="button" className="hit" key={row.id} onClick={() => void open(row.id)}>
              <span>
                <span className="hit__name">{row.name}</span>
                <br />
                <span className="hit__meta">
                  {row.ref} · {row.phoneMasked ?? row.emailMasked ?? 'no contact'} ·{' '}
                  {row.attendanceStatus.replace('_', ' ')}
                </span>
              </span>
              <span className="badge badge--ok">
                {row.checkedIn}/{row.partySize}
              </span>
            </button>
          ))}
          {!searching && results.length === 0 && query.trim().length >= 2 && (
            <p className="muted">No matching guests. Try a phone suffix or the pass reference.</p>
          )}
        </div>
      </section>

      <section className="desk-panel">
        <h2>Guest detail</h2>
        {detail ? (
          <PartyPanel
            detail={detail}
            staff={staff}
            compact
            onSessionLost={onSessionLost}
            onRefresh={() => void refreshDetail()}
          />
        ) : (
          <p className="muted">Choose a guest to preview their party and admit them.</p>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Guests list                                                         */
/* ------------------------------------------------------------------ */

function GuestsTab({ staff, onSessionLost }: { staff: StaffSessionInfo; onSessionLost: (message?: string) => void }) {
  const [rows, setRows] = useState<StaffGuestRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<PartyDetail | null>(null);
  const pageSize = 50;

  const load = useCallback(
    async (nextPage: number) => {
      setError(null);
      try {
        const data = await api.staff.guests({ q: query || undefined, status, page: nextPage, pageSize });
        setRows(data.rows);
        setTotal(data.total);
        setPage(data.page);
      } catch (caught) {
        setError(handleApiError(caught, onSessionLost));
      }
    },
    [query, status, onSessionLost],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  async function open(id: string) {
    try {
      setDetail(await api.staff.guest(id));
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    }
  }

  return (
    <div className="desk-panel">
      <h2>Guests</h2>
      <div className="toolbar">
        <input
          className="input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter by name or phone"
          aria-label="Filter guests"
        />
        <select className="select" style={{ maxWidth: 180 }} value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter status">
          <option value="all">All statuses</option>
          <option value="confirmed">Confirmed</option>
          <option value="declined">Declined</option>
          <option value="cancelled">Cancelled</option>
          <option value="capacity_waitlisted">Waitlisted</option>
        </select>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load(1)}>
          Apply
        </button>
        <span className="muted" style={{ fontSize: '0.82rem' }}>
          {total} part{total === 1 ? 'y' : 'ies'}
        </span>
      </div>
      {error && <div className="notice notice--error">{error}</div>}
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Ref</th>
              <th>Status</th>
              <th>Party</th>
              <th>Inside</th>
              <th>Contact</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.name}</td>
                <td>{row.ref}</td>
                <td>{row.attendanceStatus.replace('_', ' ')}</td>
                <td>
                  {row.partySize}
                  {row.requestedCompanions > row.approvedCompanions
                    ? ` (${row.requestedCompanions - row.approvedCompanions} pending)`
                    : ''}
                </td>
                <td>{row.checkedIn}</td>
                <td>{row.phoneMasked ?? row.emailMasked ?? '—'}</td>
                <td>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => void open(row.id)}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={page <= 1}
          onClick={() => void load(page - 1)}
        >
          Previous
        </button>
        <span>
          Page {page} of {Math.max(1, Math.ceil(total / pageSize))}
        </span>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={page * pageSize >= total}
          onClick={() => void load(page + 1)}
        >
          Next
        </button>
      </div>

      {detail && (
        <div className="desk-panel mt-2">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>Guest detail</h2>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDetail(null)}>
              Close
            </button>
          </div>
          <PartyPanel
            detail={detail}
            staff={staff}
            compact
            onSessionLost={onSessionLost}
            onRefresh={() => void open(detail.id)}
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Walk-ins                                                            */
/* ------------------------------------------------------------------ */

function WalkinsTab({ staff, onSessionLost }: { staff: StaffSessionInfo; onSessionLost: (message?: string) => void }) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [checkIn, setCheckIn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.staff.walkin({
        fullName: fullName.trim(),
        phone: phone.trim() || undefined,
        reason: reason.trim(),
        checkIn,
        idempotencyKey: crypto.randomUUID(),
      });
      setMessage({
        kind: 'ok',
        text: `${result.party.name} registered as a walk-in${result.checkin ? ' and admitted' : ''}.`,
      });
      setFullName('');
      setPhone('');
      setReason('');
      beep();
    } catch (caught) {
      setMessage({ kind: 'error', text: handleApiError(caught, onSessionLost) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="desk-panel" style={{ maxWidth: 640 }}>
      <h2>Register a walk-in</h2>
      <p className="muted" style={{ fontSize: '0.9rem' }}>
        Walk-ins are kept separate from invited guests. Capacity and the adults-only policy still
        apply. Your identity is recorded with the approval.
      </p>
      {message && (
        <div className={`notice ${message.kind === 'error' ? 'notice--error' : 'notice--ok'}`}>{message.text}</div>
      )}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="walkinName">Full name</label>
          <input
            id="walkinName"
            className="input"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            required
            minLength={2}
          />
        </div>
        <div className="field">
          <label htmlFor="walkinPhone">Phone (optional)</label>
          <input
            id="walkinPhone"
            className="input"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            inputMode="tel"
          />
        </div>
        <div className="field">
          <label htmlFor="walkinReason">Reason</label>
          <input
            id="walkinReason"
            className="input"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. Guest of the groom’s family, approved by supervisor"
            required
            minLength={3}
          />
        </div>
        <label className="check-row">
          <input type="checkbox" checked={checkIn} onChange={(event) => setCheckIn(event.target.checked)} />
          <span>Admit this walk-in immediately</span>
        </label>
        <button type="submit" className="btn btn--primary" disabled={busy || fullName.trim().length < 2 || reason.trim().length < 3}>
          {busy ? 'Registering…' : 'Register walk-in'}
        </button>
        {staff.role !== 'organiser' && (
          <p className="field__hint mt-1">
            If walk-ins require organiser approval today, the server will decline this and ask for a
            supervisor.
          </p>
        )}
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Media                                                               */
/* ------------------------------------------------------------------ */

function MediaTab({ onSessionLost }: { onSessionLost: (message?: string) => void }) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [status, setStatus] = useState('published');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api.staff.media({ status });
      setItems(data.items);
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    }
  }, [status, onSessionLost]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setItemStatus(item: MediaItem, next: 'published' | 'unpublished' | 'rejected') {
    setBusyId(item.id);
    try {
      await api.staff.mediaStatus(item.id, next);
      await load();
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    } finally {
      setBusyId(null);
    }
  }

  async function remove(item: MediaItem) {
    if (!window.confirm('Delete this item permanently, including its files?')) return;
    setBusyId(item.id);
    try {
      await api.staff.mediaDelete(item.id);
      await load();
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="desk-panel">
      <h2>Gallery moderation</h2>
      <div className="toolbar">
        <select className="select" style={{ maxWidth: 200 }} value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter media status">
          <option value="published">Published</option>
          <option value="unpublished">Unpublished</option>
          <option value="rejected">Rejected</option>
          <option value="processing">Processing</option>
          <option value="all">All</option>
        </select>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && <div className="notice notice--error">{error}</div>}
      {items.length === 0 && <p className="muted">Nothing in this view.</p>}
      <div className="media-admin-grid">
        {items.map((item) => (
          <div className="media-admin-tile" key={item.id}>
            {item.type === 'image' ? (
              <img src={item.thumbUrl ?? item.displayUrl} alt="" loading="lazy" />
            ) : (
              <video src={item.videoUrl ?? undefined} preload="metadata" muted />
            )}
            <div className="media-admin-tile__body">
              <span>
                {item.uploaderName ?? 'Guest'} · {new Date(item.createdAt).toLocaleString()}
              </span>
              <span className="badge">{item.status}</span>
              {item.reportCount > 0 && (
                <span className="badge badge--warn">{item.reportCount} report(s)</span>
              )}
              <div className="media-admin-tile__actions">
                {item.status !== 'published' && (
                  <button type="button" className="btn btn--ghost btn--sm" disabled={busyId === item.id} onClick={() => void setItemStatus(item, 'published')}>
                    Publish
                  </button>
                )}
                {item.status === 'published' && (
                  <button type="button" className="btn btn--ghost btn--sm" disabled={busyId === item.id} onClick={() => void setItemStatus(item, 'unpublished')}>
                    Unpublish
                  </button>
                )}
                <button type="button" className="btn btn--danger btn--sm" disabled={busyId === item.id} onClick={() => void remove(item)}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Exports                                                             */
/* ------------------------------------------------------------------ */

function ExportsTab({ onSessionLost }: { onSessionLost: (message?: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<import('@ge2026/shared').NotificationRow[]>([]);
  const [retrying, setRetrying] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await api.staff.notifications();
      setNotifications(data.items);
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    }
  }, [onSessionLost]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  async function download(type: 'guests' | 'attendance') {
    setError(null);
    try {
      const response = await fetch(api.staff.exportUrl(type), { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Export failed. Check your session and try again.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ge2026-${type}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function printRegister() {
    setError(null);
    try {
      const response = await fetch(api.staff.exportUrl('register'), { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Register export failed.');
      const text = await response.text();
      const win = window.open('', '_blank');
      if (!win) {
        setError('Allow pop-ups to print the register.');
        return;
      }
      win.document.write(
        '<!doctype html><html><head><title>Emergency register — GE2026</title><style>body{font-family:system-ui,sans-serif;font-size:11px;padding:16px}pre{white-space:pre-wrap;line-height:1.7}</style></head><body><h1>Emergency gate register</h1><pre></pre></body></html>',
      );
      const pre = win.document.querySelector('pre');
      if (pre) pre.textContent = text;
      win.document.close();
      win.focus();
      win.print();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function retry(id: string) {
    setRetrying(id);
    try {
      await api.staff.retryNotification(id);
      await loadNotifications();
    } catch (caught) {
      setError(handleApiError(caught, onSessionLost));
    } finally {
      setRetrying(null);
    }
  }

  return (
    <>
      <section className="desk-panel">
        <h2>Exports</h2>
        <p className="muted" style={{ fontSize: '0.9rem' }}>
          CSVs are protected against spreadsheet formula injection. Store exports privately and delete
          them after the event.
        </p>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn--primary" onClick={() => void download('guests')}>
            Guests CSV
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => void download('attendance')}>
            Attendance CSV
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => void printRegister()}>
            Print emergency register
          </button>
        </div>
        {error && <div className="notice notice--error mt-1">{error}</div>}
      </section>

      <section className="desk-panel">
        <h2>Notifications</h2>
        <div className="toolbar">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void loadNotifications()}>
            Refresh
          </button>
          <span className="muted" style={{ fontSize: '0.82rem' }}>
            {notifications.length} recent
          </span>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Kind</th>
                <th>To</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Last error</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {notifications.map((row) => (
                <tr key={row.id}>
                  <td>{row.kind}</td>
                  <td>{row.toEmail}</td>
                  <td>{row.status}</td>
                  <td>{row.attempts}</td>
                  <td style={{ maxWidth: 260, whiteSpace: 'normal' }}>{row.lastError ?? '—'}</td>
                  <td>
                    {['failed', 'not_configured', 'cancelled'].includes(row.status) && (
                      <button type="button" className="btn btn--ghost btn--sm" disabled={retrying === row.id} onClick={() => void retry(row.id)}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Sign in                                                             */
/* ------------------------------------------------------------------ */

function LoginForm({ onSignedIn }: { onSignedIn: (session: StaffSessionInfo) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await api.staff.login(username.trim(), password);
      onSignedIn(session);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="login-form" autoComplete="on">
      <div className="field">
        <label htmlFor="deskUsername">Username</label>
        <input
          id="deskUsername"
          className="input"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          required
        />
      </div>
      <div className="field">
        <label htmlFor="deskPassword">Password</label>
        <input
          id="deskPassword"
          className="input"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
      </div>
      {error && <div className="notice notice--error">{error}</div>}
      <button type="submit" className="btn btn--primary" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function SettingsTab({ onSessionLost }: { onSessionLost: (message?: string) => void }) {
  const [settings, setSettings] = useState<StaffSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    api.staff
      .settings()
      .then(setSettings)
      .catch((caught) => {
        const text = handleApiError(caught, onSessionLost);
        setMessage({ kind: 'error', text });
      });
  }, [onSessionLost]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    setMessage(null);
    try {
      const updated = await api.staff.saveSettings(settings);
      setSettings(updated);
      setMessage({ kind: 'ok', text: 'Settings saved.' });
    } catch (caught) {
      setMessage({ kind: 'error', text: handleApiError(caught, onSessionLost) });
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    return (
      <div className="desk-panel">
        {message ? <div className="notice notice--error">{message.text}</div> : <p className="muted">Loading settings…</p>}
      </div>
    );
  }

  return (
    <div className="desk-panel" style={{ maxWidth: 720 }}>
      <h2>Event settings</h2>
      {message && (
        <div className={`notice ${message.kind === 'error' ? 'notice--error' : 'notice--ok'}`}>{message.text}</div>
      )}
      <form onSubmit={save}>
        <div className="form-row form-row--2">
          <div className="field">
            <label htmlFor="expectedAttendance">Expected attendance</label>
            <input
              id="expectedAttendance"
              className="input"
              type="number"
              min={0}
              max={10000}
              value={settings.expectedAttendance}
              onChange={(event) =>
                setSettings({ ...settings, expectedAttendance: Number(event.target.value) })
              }
            />
          </div>
          <div className="field">
            <label htmlFor="warnThreshold">Warning threshold</label>
            <input
              id="warnThreshold"
              className="input"
              type="number"
              min={0}
              max={10000}
              value={settings.warnThreshold}
              onChange={(event) =>
                setSettings({ ...settings, warnThreshold: Number(event.target.value) })
              }
            />
          </div>
        </div>
        <div className="form-row form-row--2">
          <div className="field">
            <label htmlFor="hardCapacity">Hard capacity</label>
            <input
              id="hardCapacity"
              className="input"
              type="number"
              min={0}
              max={10000}
              value={settings.hardCapacity ?? ''}
              placeholder="No hard limit"
              onChange={(event) =>
                setSettings({
                  ...settings,
                  hardCapacity: event.target.value === '' ? null : Number(event.target.value),
                })
              }
            />
            <span className="field__hint">Leave blank for no hard limit. Never silently overbooks.</span>
          </div>
          <div className="field">
            <label htmlFor="companionMax">Maximum companions per RSVP</label>
            <input
              id="companionMax"
              className="input"
              type="number"
              min={0}
              max={10}
              value={settings.companionMaxRequest}
              onChange={(event) =>
                setSettings({ ...settings, companionMaxRequest: Number(event.target.value) })
              }
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="walkinMode">Walk-in approvals</label>
          <select
            id="walkinMode"
            className="select"
            value={settings.walkinMode}
            onChange={(event) =>
              setSettings({ ...settings, walkinMode: event.target.value as StaffSettings['walkinMode'] })
            }
          >
            <option value="organiser">Organiser only</option>
            <option value="supervisor">Any staff at the desk</option>
            <option value="disabled">Walk-ins disabled</option>
          </select>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={settings.rsvpOpen}
            onChange={(event) => setSettings({ ...settings, rsvpOpen: event.target.checked })}
          />
          <span>RSVP is open to guests</span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={settings.reportAutoUnpublish}
            onChange={(event) =>
              setSettings({ ...settings, reportAutoUnpublish: event.target.checked })
            }
          />
          <span>Automatically unpublish a gallery item after a report</span>
        </label>
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </form>
    </div>
  );
}
