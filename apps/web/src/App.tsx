import { lazy, Suspense } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Home } from './pages/Home';

const Rsvp = lazy(() => import('./pages/Rsvp').then((module) => ({ default: module.Rsvp })));
const Gallery = lazy(() => import('./pages/Gallery').then((module) => ({ default: module.Gallery })));
const Pass = lazy(() => import('./pages/Pass').then((module) => ({ default: module.Pass })));
const EventDesk = lazy(() =>
  import('./pages/EventDesk').then((module) => ({ default: module.EventDesk })),
);

function RouteFallback() {
  return (
    <div className="container center" style={{ paddingTop: '5rem' }} role="status">
      <div style={{ fontFamily: 'var(--font-display)', letterSpacing: '0.2em', color: 'var(--burgundy)' }}>
        GE2026
      </div>
      <p className="muted">Loading…</p>
    </div>
  );
}

function NotFound() {
  return (
    <div className="container center" style={{ paddingTop: '4rem' }}>
      <p className="section__kicker">404</p>
      <h1 style={{ fontSize: '2.4rem' }}>We could not find that page</h1>
      <p className="muted">The link may have changed. Everything for the wedding is on the main pages.</p>
      <p className="mt-2">
        <Link className="btn btn--primary" to="/">
          Back to the wedding site
        </Link>
      </p>
    </div>
  );
}

export function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/rsvp" element={<Rsvp />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="/pass/:token" element={<Pass />} />
        <Route path="/event-desk" element={<EventDesk />} />
      </Routes>
    </Suspense>
  );
}
