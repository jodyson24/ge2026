import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EVENT } from '@ge2026/shared';
import type { PublicEventInfo } from '@ge2026/shared';
import { api, errorMessage } from '../lib/api';
import { Countdown } from '../components/Countdown';
import { Reveal } from '../components/Reveal';
import { photoUrl } from '../lib/photos';
import { GiftingDetails } from '../components/Gifting';

export function Home() {
  const [info, setInfo] = useState<PublicEventInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .event()
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((error) => {
        if (!cancelled) setNotice(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rsvpOpen = info?.rsvp.open ?? true;
  const accepting = info?.rsvp.accepting ?? 'confirmed';

  return (
    <>
      <section className="hero">
        <div className="hero__inner">
          <div>
            <p className="hero__eyebrow">Together with our families</p>
            <h1 className="hero__names">
              Gift <span className="hero__amp">&amp;</span> Emmanuel
            </h1>
            <p className="hero__date">
              {EVENT.wedding.dateLabel} · {EVENT.venue.city}, {EVENT.venue.country}
            </p>
            <p className="hero__invite">
              We would be honoured to celebrate our wedding with you. Please confirm your attendance
              and find everything you need for the day — the schedule, the venue and how to share
              your photographs afterwards.
            </p>
            <div className="hero__actions">
              <Link className="btn btn--primary" to="/rsvp">
                Confirm attendance
              </Link>
              <Link className="btn btn--ghost" to="/gallery">
                Visit the gallery
              </Link>
            </div>
            <Countdown />
            {!rsvpOpen && (
              <div className="notice mt-2" role="status">
                RSVP is currently closed. Please contact the family directly if you need to update
                your attendance.
              </div>
            )}
            {rsvpOpen && accepting === 'waitlist' && (
              <div className="notice mt-2" role="status">
                We have reached our planned capacity. New confirmations will join a waitlist and the
                family will be in touch.
              </div>
            )}
            {notice && (
              <div className="notice notice--error mt-2" role="alert">
                Some live details could not be loaded just now. Event information on this page is
                still accurate.
              </div>
            )}
          </div>
          <Reveal className="hero__frame">
            <div className="hero__media">
              <img
                src={photoUrl(EVENT.photos.hero)}
                srcSet={`${photoUrl(EVENT.photos.hero, 480)} 480w, ${photoUrl(EVENT.photos.hero)} 864w`}
                sizes="(max-width: 879px) 100vw, 45vw"
                alt="Gift and Emmanuel in red traditional attire"
                width="864"
                height="1080"
                fetchPriority="high"
              />
            </div>
            <div className="hero__ticket">{EVENT.couple.hashtag} · {EVENT.wedding.shortDate}</div>
          </Reveal>
        </div>
      </section>

      <section className="section section--tint" aria-labelledby="story-heading">
        <div className="container">
          <div className="section__head">
            <p className="section__kicker">Our story</p>
            <h2 id="story-heading">The chapters that brought us here</h2>
            <p className="section__lede">
              Gift and Emmanuel will share their story in their own words. Until then, these
              chapters are clearly marked as placeholders — nothing has been invented.
            </p>
          </div>
          <div style={{ display: 'grid', gap: '3rem' }}>
            {EVENT.story.map((chapter, index) => (
              <Reveal key={chapter.id}>
                <div className={`story-grid${index % 2 === 1 ? ' story-grid--flip' : ''}`}>
                  <div className="story-grid__media">
                    <img
                      src={photoUrl(chapter.image)}
                      srcSet={`${photoUrl(chapter.image, 480)} 480w, ${photoUrl(chapter.image)} 864w`}
                      sizes="(max-width: 799px) 100vw, 50vw"
                      alt={`Pre-wedding portrait ${index + 1}`}
                      width="864"
                      height="1080"
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <div>
                    {chapter.placeholder && <span className="placeholder-flag">Placeholder text</span>}
                    <p className="section__kicker">{chapter.kicker}</p>
                    <h3>{chapter.title}</h3>
                    <p className="muted">{chapter.body}</p>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="preview-heading">
        <div className="container">
          <div className="section__head">
            <p className="section__kicker">Pre-wedding portraits</p>
            <h2 id="preview-heading">A glimpse of Gift &amp; Emmanuel</h2>
          </div>
          <div className="photo-preview">
            {EVENT.photos.preview.map((name, index) => (
              <img
                key={name}
                src={photoUrl(name, 480)}
                alt={`Pre-wedding photograph ${index + 1}`}
                width="480"
                height="600"
                loading="lazy"
                decoding="async"
              />
            ))}
          </div>
          <div className="center mt-2">
            <Link className="btn btn--ghost" to="/gallery">See all photographs</Link>
          </div>
        </div>
      </section>

      <section className="section section--tint" aria-label="A note on gifts">
        <div className="container gifting-section">
          <img src={photoUrl(EVENT.photos.preview[0], 480)} alt="Gift and Emmanuel together" width="480" height="600" loading="lazy" />
          <GiftingDetails />
        </div>
      </section>

      <section className="section" aria-labelledby="day-heading">
        <div className="container">
          <div className="section__head">
            <p className="section__kicker">The day</p>
            <h2 id="day-heading">Saturday, 12 December 2026</h2>
            <p className="section__lede">
              All times are {EVENT.wedding.timezoneLabel}. Please arrive a little before the joining
              begins.
            </p>
          </div>
          <div className="card-grid">
            {EVENT.schedule.map((item) => (
              <div className="card" key={`${item.time}-${item.title}`}>
                <div className="card__time">{item.time}</div>
                <h3>{item.title}</h3>
                <p className="muted" style={{ marginBottom: 0 }}>
                  {item.detail}
                </p>
              </div>
            ))}
            <div className="card">
              <div className="card__time">Dress</div>
              <h3>Attire inspiration</h3>
              <p className="muted" style={{ marginBottom: 0 }}>
                Guests are welcome to draw from the couple&rsquo;s palette below.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section section--tint" aria-labelledby="venue-heading">
        <div className="container">
          <div className="story-grid">
            <div>
              <p className="section__kicker">The venue</p>
              <h2 id="venue-heading">{EVENT.venue.name}</h2>
              <ul className="fact-list">
                {EVENT.venue.addressLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
                <li>
                  <strong>Joining:</strong> {EVENT.wedding.ceremonyTime}
                </li>
                <li>
                  <strong>Reception:</strong> {EVENT.wedding.receptionTime}
                </li>
              </ul>
              <div className="hero__actions">
                <a
                  className="btn btn--ghost"
                  href={EVENT.venue.mapUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Open in maps
                </a>
              </div>
            </div>
            <div className="card">
              <h3>Celebrated with</h3>
              <p className="muted">{EVENT.families.intro}:</p>
              <ul className="fact-list">
                {EVENT.families.names.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
              <h3 className="mt-2">Attire palette</h3>
              <div className="palette-row">
                {EVENT.palette.map((swatch) => (
                  <div className="swatch" key={swatch.hex}>
                    <span
                      className="swatch__chip"
                      style={{ background: swatch.hex }}
                      aria-hidden="true"
                    />
                    <span>
                      {swatch.name}
                      <br />
                      <span style={{ fontSize: '0.72rem', color: 'var(--ink-faint)' }}>
                        {swatch.hex}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="policy-heading">
        <div className="container">
          <div className="section__head">
            <p className="section__kicker">Before you come</p>
            <h2 id="policy-heading">A few important notes</h2>
          </div>
          <div className="card-grid">
            <div className="card">
              <h3>Strictly by invitation</h3>
              <p className="muted" style={{ marginBottom: 0 }}>
                {EVENT.policy.invitation}
              </p>
            </div>
            <div className="card">
              <h3>Adults only</h3>
              <p className="muted" style={{ marginBottom: 0 }}>
                {EVENT.policy.adults}
              </p>
            </div>
            <div className="card">
              <h3>Confirm early</h3>
              <p className="muted" style={{ marginBottom: 0 }}>
                {EVENT.policy.confirmation}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section section--tint" aria-labelledby="gallery-heading">
        <div className="container" style={{ textAlign: 'center' }}>
          <p className="section__kicker">After the celebration</p>
          <h2 id="gallery-heading">Share your moments</h2>
          <p className="muted" style={{ maxWidth: '55ch', margin: '0 auto 1.6rem' }}>
            {EVENT.gallery.intro}
          </p>
          <div className="hero__actions" style={{ justifyContent: 'center' }}>
            <Link className="btn btn--primary" to="/gallery">
              Open the gallery
            </Link>
            <Link className="btn btn--ghost" to="/rsvp">
              Confirm attendance
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
