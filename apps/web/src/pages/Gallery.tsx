import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { EVENT } from '@ge2026/shared';
import type { MediaItem } from '@ge2026/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import { photoUrl } from '../lib/photos';

const PAGE_SIZE = 24;

export function Gallery() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [albums, setAlbums] = useState<string[]>([]);
  const [album, setAlbum] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<MediaItem | null>(null);
  const [portrait, setPortrait] = useState<string | null>(null);

  const [showUpload, setShowUpload] = useState(false);
  const [code, setCode] = useState('');
  const [uploaderName, setUploaderName] = useState('');
  const [caption, setCaption] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [files, setFiles] = useState<FileList | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<{ accepted: number; rejected: string[] } | null>(
    null,
  );
  const [reportMessage, setReportMessage] = useState<string | null>(null);

  async function load(pageNumber: number, albumValue: string | null, append: boolean) {
    setLoading(true);
    setError(null);
    try {
      const data = await api.gallery({ page: pageNumber, album: albumValue ?? undefined, pageSize: PAGE_SIZE });
      setItems((current) => (append ? [...current, ...data.items] : data.items));
      setTotal(data.total);
      setPage(data.page);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(1, null, false);
    api
      .albums()
      .then((data) => setAlbums(data.albums))
      .catch(() => setAlbums([]));
  }, []);

  useEffect(() => {
    if (!portrait && !lightbox) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPortrait(null);
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [portrait, lightbox]);

  function chooseAlbum(next: string | null) {
    setAlbum(next);
    setItems([]);
    void load(1, next, false);
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    setUploadError(null);
    setUploadResult(null);
    if (!files || files.length === 0) {
      setUploadError('Choose at least one photo or video.');
      return;
    }
    const form = new FormData();
    for (const file of Array.from(files)) form.append('files', file);
    form.append('code', code.trim());
    if (uploaderName.trim()) form.append('uploaderName', uploaderName.trim());
    if (caption.trim()) form.append('caption', caption.trim());
    if (uploadAlbum.trim()) form.append('album', uploadAlbum.trim());
    setProgress(0);
    try {
      const result = await api.uploadGallery(form, setProgress);
      setUploadResult({
        accepted: result.accepted.length,
        rejected: result.rejected.map((entry) => `${entry.originalName}: ${entry.reason}`),
      });
      setFiles(null);
      setCaption('');
      await load(1, album, false);
      api
        .albums()
        .then((data) => setAlbums(data.albums))
        .catch(() => undefined);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'UPLOAD_CODE_REQUIRED') {
        setUploadError('That upload code is not valid. Ask an organiser for the current code.');
      } else {
        setUploadError(errorMessage(caught));
      }
    } finally {
      setProgress(null);
    }
  }

  async function report(item: MediaItem) {
    const reason = window.prompt(
      'Tell the organisers why this item should be reviewed (for example, it shows someone who did not consent).',
    );
    if (!reason || reason.trim().length < 3) return;
    try {
      await api.reportMedia(item.id, reason.trim());
      setReportMessage('Thank you. The organisers have been notified and will review it.');
    } catch (caught) {
      setReportMessage(errorMessage(caught));
    }
  }

  const hasMore = items.length < total;

  return (
    <div className="container" style={{ paddingTop: '2.4rem' }}>
      <div className="section__head">
        <p className="section__kicker">Gallery</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.2rem)' }}>Moments, as they happen</h1>
        <p className="section__lede">{EVENT.gallery.intro}</p>
      </div>

      <section aria-labelledby="portraits-heading" style={{ marginBottom: '3rem' }}>
        <div className="section__head">
          <p className="section__kicker">From the couple</p>
          <h2 id="portraits-heading">Pre-wedding portraits</h2>
        </div>
        <div className="gallery-grid">
          {EVENT.photos.gallery.map((name, index) => (
            <figure className="gallery-tile" key={name}>
              <button
                type="button"
                className="tile-open"
                onClick={() => setPortrait(name)}
                aria-label={`Open pre-wedding photograph ${index + 1}`}
              >
                <img
                  src={photoUrl(name, 480)}
                  alt={`Pre-wedding photograph ${index + 1}`}
                  width="480"
                  height="600"
                  loading="lazy"
                  decoding="async"
                />
              </button>
            </figure>
          ))}
        </div>
      </section>

      {reportMessage && <div className="notice notice--ok">{reportMessage}</div>}

      <div className="gallery-toolbar">
        <div className="gallery-filters" role="group" aria-label="Filter by album">
          <button className="chip" aria-pressed={album === null} onClick={() => chooseAlbum(null)}>
            All
          </button>
          {albums.map((name) => (
            <button
              key={name}
              className="chip"
              aria-pressed={album === name}
              onClick={() => chooseAlbum(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <button className="btn btn--primary btn--sm" onClick={() => setShowUpload((value) => !value)}>
          {showUpload ? 'Hide upload' : 'Add your photos'}
        </button>
      </div>

      {showUpload && (
        <form className="upload-panel" onSubmit={handleUpload}>
          <h2 style={{ fontSize: '1.3rem' }}>Share your photos and videos</h2>
          <p className="muted" style={{ fontSize: '0.9rem' }}>
            {EVENT.gallery.consent}
          </p>
          <div className="form-row form-row--2">
            <div className="field">
              <label htmlFor="uploadCode">Upload code</label>
              <input
                id="uploadCode"
                className="input"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                required
              />
              <span className="field__hint">Ask an organiser for the event upload code.</span>
            </div>
            <div className="field">
              <label htmlFor="uploaderName">Your name (optional)</label>
              <input
                id="uploaderName"
                className="input"
                value={uploaderName}
                onChange={(event) => setUploaderName(event.target.value)}
                maxLength={80}
                autoComplete="name"
              />
            </div>
          </div>
          <div className="form-row form-row--2">
            <div className="field">
              <label htmlFor="caption">Caption (optional)</label>
              <input
                id="caption"
                className="input"
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
                maxLength={200}
              />
            </div>
            <div className="field">
              <label htmlFor="album">Album (optional)</label>
              <input
                id="album"
                className="input"
                value={uploadAlbum}
                onChange={(event) => setUploadAlbum(event.target.value)}
                maxLength={60}
                placeholder="e.g. Reception"
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="files">Photos or videos</label>
            <input
              id="files"
              className="input"
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
              onChange={(event) => setFiles(event.target.files)}
            />
            <span className="field__hint">
              Up to 10 files. Images up to 15 MB, videos up to 100 MB. JPEG, PNG, WebP, MP4 or WebM.
            </span>
          </div>
          {progress !== null && (
            <div className="upload-progress" aria-label={`Upload ${progress}% complete`}>
              <div style={{ width: `${progress}%` }} />
            </div>
          )}
          {uploadError && (
            <div className="notice notice--error" role="alert">
              {uploadError}
            </div>
          )}
          {uploadResult && (
            <div className="notice notice--ok">
              {uploadResult.accepted} file{uploadResult.accepted === 1 ? '' : 's'} added to the
              gallery.
              {uploadResult.rejected.length > 0 && (
                <ul style={{ margin: '0.5rem 0 0' }}>
                  {uploadResult.rejected.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button className="btn btn--primary" type="submit" disabled={progress !== null}>
            {progress !== null ? `Uploading ${progress}%` : 'Upload'}
          </button>
        </form>
      )}

      {error && (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      )}

      {!loading && items.length === 0 && !error && (
        <div className="card center">
          <h3>No photographs yet</h3>
          <p className="muted" style={{ marginBottom: 0 }}>
            Be the first to share a moment from the celebration. The couple&rsquo;s pre-wedding portraits are above.
          </p>
        </div>
      )}

      <div className="gallery-grid">
        {items.map((item) => (
          <figure className="gallery-tile" key={item.id}>
            <button
              type="button"
              className="tile-open"
              onClick={() => setLightbox(item)}
              aria-label={`Open ${item.type === 'video' ? 'video' : 'photograph'}${item.caption ? `: ${item.caption}` : ''}`}
            >
              {item.type === 'video' ? (
                <video
                  src={item.videoUrl ?? undefined}
                  muted
                  playsInline
                  preload="metadata"
                  aria-hidden="true"
                />
              ) : (
                <img
                  src={item.thumbUrl ?? item.displayUrl}
                  alt={item.caption ?? 'Wedding gallery photograph'}
                  loading="lazy"
                  decoding="async"
                  width={item.width ?? undefined}
                  height={item.height ?? undefined}
                />
              )}
            </button>
            <figcaption className="gallery-tile__meta">
              <span>
                {item.uploaderName ? item.uploaderName : 'Guest'}
                {item.album ? ` · ${item.album}` : ''}
              </span>
              <button
                type="button"
                className="link-quiet"
                style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }}
                onClick={() => void report(item)}
                aria-label="Report this item to the organisers"
              >
                Report
              </button>
            </figcaption>
          </figure>
        ))}
      </div>

      {loading && (
        <p className="muted center" role="status">
          Loading gallery…
        </p>
      )}

      {hasMore && !loading && (
        <div className="center mt-2">
          <button className="btn btn--ghost" onClick={() => void load(page + 1, album, true)}>
            Load more
          </button>
        </div>
      )}

      {lightbox && (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Gallery item"
          onClick={(event) => {
            if (event.target === event.currentTarget) setLightbox(null);
          }}
        >
          <button
            type="button"
            className="btn btn--light lightbox__close"
            onClick={() => setLightbox(null)}
          >
            Close
          </button>
          <div className="lightbox__inner">
            {lightbox.type === 'video' ? (
              <video src={lightbox.videoUrl ?? undefined} controls playsInline preload="metadata" />
            ) : (
              <img src={lightbox.displayUrl} alt={lightbox.caption ?? 'Wedding gallery photograph'} />
            )}
            {lightbox.caption && <p style={{ color: '#fff', textAlign: 'center' }}>{lightbox.caption}</p>}
            <div className="lightbox__bar">
              <a className="btn btn--light btn--sm" href={lightbox.downloadUrl} download>
                Download
              </a>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.5)' }}
                onClick={() => void report(lightbox)}
              >
                Report
              </button>
            </div>
          </div>
        </div>
      )}
      {portrait && (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Pre-wedding photograph"
          onClick={(event) => {
            if (event.target === event.currentTarget) setPortrait(null);
          }}
        >
          <button type="button" className="btn btn--light lightbox__close" onClick={() => setPortrait(null)}>
            Close
          </button>
          <div className="lightbox__inner">
            <img src={photoUrl(portrait)} alt="Selected pre-wedding photograph" />
            <div className="lightbox__bar">
              <a className="btn btn--light btn--sm" href={photoUrl(portrait)} download>
                Download photograph
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
