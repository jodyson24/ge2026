import { useEffect, useState } from 'react';
import { EVENT } from '@ge2026/shared';

const START = new Date(EVENT.wedding.startISO).getTime();
const END = new Date(EVENT.wedding.endISO).getTime();

function diffParts(ms: number): { days: number; hours: number; minutes: number; seconds: number } {
  const clamped = Math.max(0, ms);
  const seconds = Math.floor(clamped / 1000);
  return {
    days: Math.floor(seconds / 86400),
    hours: Math.floor((seconds % 86400) / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
  };
}

type Phase = 'before' | 'today' | 'after';

function phaseOf(now: number): Phase {
  if (now >= END) return 'after';
  if (now >= START) return 'today';
  return 'before';
}

export function Countdown() {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const phase = phaseOf(now);

  if (phase !== 'before') {
    return (
      <div className="countdown-message" role="status">
        {phase === 'today' ? (
          <>
            <strong>Today is the day.</strong>
            <p style={{ margin: '0.35rem 0 0' }}>
              Welcome to {EVENT.venue.name}. The joining begins at {EVENT.wedding.ceremonyTime}.
            </p>
          </>
        ) : (
          <>
            <strong>What a celebration.</strong>
            <p style={{ margin: '0.35rem 0 0' }}>
              Thank you for being part of Gift &amp; Emmanuel&rsquo;s day. Share your photographs in the
              gallery.
            </p>
          </>
        )}
      </div>
    );
  }

  const parts = diffParts(START - now);

  return (
    <div className="countdown" role="timer" aria-label="Countdown to the wedding">
      {[
        ['Days', parts.days],
        ['Hours', parts.hours],
        ['Minutes', parts.minutes],
        ['Seconds', parts.seconds],
      ].map(([label, value]) => (
        <div className="countdown__cell" key={String(label)}>
          <div className="countdown__value">{String(value).padStart(2, '0')}</div>
          <div className="countdown__label">{label}</div>
        </div>
      ))}
    </div>
  );
}
