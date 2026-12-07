import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { EVENT } from '@ge2026/shared';
import { GiftingDetails, GiftingWelcome } from './Gifting';

export function Layout() {
  const location = useLocation();

  useEffect(() => {
    const titles: Record<string, string> = {
      '/': `${EVENT.meta.title}`,
      '/rsvp': `RSVP — ${EVENT.couple.displayName}`,
      '/gallery': `Gallery — ${EVENT.couple.displayName}`,
    };
    document.title = titles[location.pathname] ?? EVENT.meta.title;
  }, [location.pathname]);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="site-header__inner">
          <Link className="brand" to="/" aria-label="Gift and Emmanuel home">
            <span className="brand__monogram">GE2026</span>
            <span className="brand__names">Gift &amp; Emmanuel</span>
          </Link>
          <nav className="site-nav" aria-label="Main">
            <NavLink to="/" end>
              Our Story
            </NavLink>
            <NavLink to="/rsvp">RSVP</NavLink>
            <NavLink to="/gallery">Gallery</NavLink>
          </nav>
        </div>
      </header>

      <main id="main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="site-footer__inner">
          <div>
            <p className="site-footer__mark">Gift &amp; Emmanuel</p>
            <p>
              {EVENT.wedding.dateLabel} · {EVENT.venue.name}, {EVENT.venue.city}
            </p>
            <p>{EVENT.couple.hashtag}</p>
          </div>
          <div>
            <GiftingDetails compact />
            <p>
              <Link to="/rsvp">Confirm attendance</Link> · <Link to="/gallery">Share moments</Link>
            </p>
            <p>
              <Link className="footer-desk-link" to="/event-desk">
                Event desk
              </Link>
            </p>
          </div>
        </div>
      </footer>
      <GiftingWelcome />
    </>
  );
}
