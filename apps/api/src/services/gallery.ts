import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import sharp from 'sharp';
import type { GalleryPage, MediaItem, MediaStatus, UploadResult } from '@ge2026/shared';
import type { Config } from '../config.js';
import { all, get, nowIso, run, type Db } from '../db.js';
import { errors } from '../http/errors.js';
import { newId } from '../lib/tokens.js';
import { audit } from './audit.js';
import { readSettings } from './settings.js';
import { createMediaStorage, type MediaStorage } from './storage.js';
import type { StaffActor } from './staff-types.js';

export interface UploadFile {
  path: string;
  originalname: string;
  size: number;
}

export interface UploadMeta {
  caption?: string;
  uploaderName?: string;
  album?: string;
}

export interface MediaRow {
  id: string;
  storage_key: string;
  original_name: string | null;
  mime: string;
  media_type: 'image' | 'video';
  size_bytes: number;
  status: MediaStatus;
  owner_party_id: string | null;
  uploader_name: string | null;
  caption: string | null;
  album: string | null;
  width: number | null;
  height: number | null;
  thumb_key: string | null;
  display_key: string | null;
  rejection_reason: string | null;
  report_count: number;
  created_at: string;
  published_at: string | null;
  updated_at: string;
}

type Detected = { type: 'image' | 'video'; mime: string; ext: string };

const storageCache = new WeakMap<Config, MediaStorage>();

/** One storage adapter per configuration (local disk in dev/tests, R2 in production). */
export function mediaStorageFor(config: Config): MediaStorage {
  const cached = storageCache.get(config);
  if (cached) return cached;
  const storage = createMediaStorage(config);
  storageCache.set(config, storage);
  return storage;
}

function detectType(head: Buffer): Detected | { error: string } {
  if (head.length < 12) return { error: 'Unsupported or corrupt file.' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { type: 'image', mime: 'image/jpeg', ext: '.jpg' };
  }
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { type: 'image', mime: 'image/png', ext: '.png' };
  }
  if (head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { type: 'image', mime: 'image/webp', ext: '.webp' };
  }
  if (head.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = head.subarray(8, 12).toString('ascii');
    if (/heic|heix|hevc|hevx|mif1|msf1/.test(brand)) {
      return { error: 'HEIC images are not supported here. Please export as JPEG and try again.' };
    }
    if (brand.startsWith('qt')) {
      return { error: 'MOV videos are not supported here. Please export as MP4 and try again.' };
    }
    return { type: 'video', mime: 'video/mp4', ext: '.mp4' };
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return { type: 'video', mime: 'video/webm', ext: '.webm' };
  }
  return { error: 'Unsupported file type. Use JPEG, PNG, WebP, MP4 or WebM.' };
}

function readHead(filePath: string): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(32);
    fs.readSync(fd, buffer, 0, 32, 0);
    return buffer;
  } catch {
    return Buffer.alloc(0);
  } finally {
    fs.closeSync(fd);
  }
}

function removeTemp(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // Best effort: multer scratch files are safe to leave behind briefly.
  }
}

async function usedBytes(db: Db): Promise<number> {
  const row = await get<{ n: number }>(
    db,
    `SELECT COALESCE(SUM(size_bytes), 0) AS n FROM media_assets WHERE status != 'rejected'`,
  );
  return Number(row?.n ?? 0);
}

function diskFreeBytes(dir: string): number {
  try {
    const stats = fs.statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

async function insertRejected(
  db: Db,
  id: string,
  storageKey: string,
  file: UploadFile,
  reason: string,
  meta: UploadMeta,
  mediaType: 'image' | 'video',
): Promise<void> {
  const now = nowIso();
  await run(
    db,
    `INSERT INTO media_assets
       (id, storage_key, original_name, mime, media_type, size_bytes, status, owner_party_id,
        uploader_name, caption, album, width, height, thumb_key, display_key, rejection_reason,
        report_count, created_at, published_at, updated_at)
     VALUES (?, ?, ?, 'application/octet-stream', ?, ?, 'rejected', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, ?, 0, ?, NULL, ?)`,
    id,
    storageKey,
    file.originalname.slice(0, 200),
    mediaType,
    file.size,
    meta.uploaderName?.slice(0, 80) ?? null,
    meta.caption?.slice(0, 200) ?? null,
    meta.album?.slice(0, 60) ?? null,
    reason,
    now,
    now,
  );
}

/**
 * Rejected uploads are never published and never written to the public bucket.
 * With local storage they are kept in a quarantine folder for review; with R2
 * they are deleted after the audit row is written.
 */
async function rejectUpload(
  db: Db,
  config: Config,
  storage: MediaStorage,
  id: string,
  file: UploadFile,
  ext: string,
  reason: string,
  meta: UploadMeta,
  mediaType: 'image' | 'video',
): Promise<{ ok: false; reason: string }> {
  const key = `rejected/${id}${ext}`;
  if (storage.driver === 'local') {
    const target = path.join(config.mediaRoot, 'rejected', `${id}${ext}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      if (fs.existsSync(file.path)) fs.renameSync(file.path, target);
    } catch {
      removeTemp(file.path);
    }
  } else {
    removeTemp(file.path);
  }
  await insertRejected(db, id, key, file, reason, meta, mediaType);
  return { ok: false, reason };
}

export const PUBLIC_MEDIA_BASE = '/api/v1/gallery/media';
export const STAFF_MEDIA_BASE = '/api/v1/staff/media/assets';

function objectKeyFor(row: MediaRow, key: string): string {
  return row.media_type === 'video' ? key : `variants/${key}`;
}

function mediaItem(
  row: MediaRow,
  mode: 'public' | 'staff',
  config: Config,
  storage: MediaStorage,
): MediaItem {
  const base = mode === 'public' ? PUBLIC_MEDIA_BASE : STAFF_MEDIA_BASE;
  const isVideo = row.media_type === 'video';
  const usePublicUrls = mode === 'public' && config.mediaPublicUrls && storage.driver === 'r2';
  const urlFor = (key: string, fallback: string): string =>
    (usePublicUrls ? storage.publicUrl(objectKeyFor(row, key)) : null) ?? fallback;

  return {
    id: row.id,
    type: row.media_type,
    status: row.status,
    caption: row.caption,
    uploaderName: row.uploader_name,
    album: row.album,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    thumbUrl: row.thumb_key ? urlFor(row.thumb_key, `${base}/${row.id}/thumb`) : null,
    displayUrl: isVideo
      ? `${base}/${row.id}/video`
      : urlFor(row.display_key ?? row.storage_key, `${base}/${row.id}/display`),
    videoUrl: isVideo ? `${base}/${row.id}/video` : null,
    downloadUrl: `${base}/${row.id}/download`,
    createdAt: row.created_at,
    reportCount: row.report_count,
  };
}

async function ingestOne(
  db: Db,
  config: Config,
  storage: MediaStorage,
  file: UploadFile,
  meta: UploadMeta,
): Promise<{ ok: true; item: MediaItem } | { ok: false; reason: string }> {
  const id = newId();
  let detected: Detected | { error: string };
  try {
    detected = detectType(readHead(file.path));
  } catch {
    detected = { error: 'The uploaded file could not be read.' };
  }

  if ('error' in detected) {
    return rejectUpload(db, config, storage, id, file, '.bin', detected.error, meta, 'image');
  }

  if (detected.type === 'image' && file.size > config.maxImageBytes) {
    return rejectUpload(
      db,
      config,
      storage,
      id,
      file,
      detected.ext,
      'Images must be 15 MB or less.',
      meta,
      'image',
    );
  }
  if (detected.type === 'video' && file.size > config.maxVideoBytes) {
    return rejectUpload(
      db,
      config,
      storage,
      id,
      file,
      detected.ext,
      'Videos must be 100 MB or less.',
      meta,
      'video',
    );
  }

  const estimate = detected.type === 'image' ? file.size * 1.6 : file.size;
  if ((await usedBytes(db)) + estimate > config.mediaQuotaBytes) {
    return rejectUpload(
      db,
      config,
      storage,
      id,
      file,
      detected.ext,
      'The gallery storage quota has been reached. Ask an organiser to review storage.',
      meta,
      detected.type,
    );
  }
  if (storage.driver === 'local' && diskFreeBytes(config.mediaRoot) < file.size + 500 * 1024 * 1024) {
    return rejectUpload(
      db,
      config,
      storage,
      id,
      file,
      detected.ext,
      'The server is low on disk space. Please try later or contact an organiser.',
      meta,
      detected.type,
    );
  }

  const storageKey = `originals/${id}${detected.ext}`;

  let width: number | null = null;
  let height: number | null = null;
  let thumbKey: string | null = null;
  let displayKey: string | null = detected.type === 'video' ? storageKey : null;
  let displayBuffer: Buffer | null = null;
  let thumbBuffer: Buffer | null = null;

  if (detected.type === 'image') {
    try {
      const metadata = await sharp(file.path).metadata();
      width = metadata.width ?? null;
      height = metadata.height ?? null;
      [displayBuffer, thumbBuffer] = await Promise.all([
        sharp(file.path)
          .rotate()
          .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer(),
        sharp(file.path)
          .rotate()
          .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 72 })
          .toBuffer(),
      ]);
      thumbKey = `${id}-thumb.webp`;
      displayKey = `${id}-display.webp`;
    } catch {
      return rejectUpload(
        db,
        config,
        storage,
        id,
        file,
        detected.ext,
        'That image could not be processed. Try a JPEG or PNG export.',
        meta,
        'image',
      );
    }
  }

  try {
    await storage.putFile(storageKey, file.path, detected.mime, file.size);
    if (displayBuffer && thumbBuffer) {
      await storage.putObject(`variants/${displayKey}`, displayBuffer, 'image/webp');
      await storage.putObject(`variants/${thumbKey}`, thumbBuffer, 'image/webp');
    }
  } catch (error) {
    removeTemp(file.path);
    console.error(`[media] storage upload failed for ${id}: ${(error as Error).message}`);
    throw errors.internal();
  }
  removeTemp(file.path);

  const totalBytes =
    file.size + (displayBuffer?.length ?? 0) + (thumbBuffer?.length ?? 0);
  const now = nowIso();
  await run(
    db,
    `INSERT INTO media_assets
       (id, storage_key, original_name, mime, media_type, size_bytes, status, owner_party_id,
        uploader_name, caption, album, width, height, thumb_key, display_key, rejection_reason,
        report_count, created_at, published_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'published', NULL, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
    id,
    storageKey,
    file.originalname.slice(0, 200),
    detected.mime,
    detected.type,
    totalBytes,
    meta.uploaderName?.slice(0, 80) ?? null,
    meta.caption?.slice(0, 200) ?? null,
    meta.album?.slice(0, 60) ?? null,
    width,
    height,
    thumbKey,
    displayKey,
    now,
    now,
    now,
  );

  await audit(db, {
    actorType: meta.uploaderName ? 'guest' : 'staff',
    actorId: null,
    action: 'media.publish',
    targetType: 'media',
    targetId: id,
    detail: { type: detected.type, sizeBytes: totalBytes, album: meta.album ?? null },
  });

  const row = await get<MediaRow>(db, 'SELECT * FROM media_assets WHERE id = ?', id);
  if (!row) throw errors.internal();
  return { ok: true, item: mediaItem(row, 'public', config, storage) };
}

export async function ingestUploads(
  db: Db,
  config: Config,
  files: UploadFile[],
  meta: UploadMeta,
): Promise<UploadResult> {
  const storage = mediaStorageFor(config);
  const accepted: MediaItem[] = [];
  const rejected: { originalName: string; reason: string }[] = [];
  for (const file of files) {
    const result = await ingestOne(db, config, storage, file, meta);
    if (result.ok) accepted.push(result.item);
    else rejected.push({ originalName: file.originalname, reason: result.reason });
  }
  return { accepted, rejected };
}

export async function listGallery(
  db: Db,
  config: Config,
  options: { page?: number; pageSize?: number; album?: string | null; q?: string | null },
): Promise<GalleryPage> {
  const storage = mediaStorageFor(config);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(60, Math.max(1, options.pageSize ?? 24));
  const params: Array<string | number> = [];
  const clauses = [`status = 'published'`];
  if (options.album) {
    clauses.push('album = ?');
    params.push(options.album);
  }
  if (options.q && options.q.trim()) {
    clauses.push(`caption ILIKE ?`);
    params.push(`%${options.q.trim().replace(/[%_]/g, '')}%`);
  }
  const where = clauses.join(' AND ');
  const total = await get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM media_assets WHERE ${where}`,
    ...params,
  );
  const rows = await all<MediaRow>(
    db,
    `SELECT * FROM media_assets WHERE ${where}
     ORDER BY COALESCE(published_at, created_at) DESC LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  );
  return {
    items: rows.map((row) => mediaItem(row, 'public', config, storage)),
    page,
    pageSize,
    total: Number(total?.n ?? 0),
  };
}

export async function listMediaForStaff(
  db: Db,
  config: Config,
  options: { status?: string | null; page?: number; pageSize?: number },
): Promise<GalleryPage> {
  const storage = mediaStorageFor(config);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 60));
  const params: Array<string | number> = [];
  let where = '';
  if (options.status && options.status !== 'all') {
    where = 'WHERE status = ?';
    params.push(options.status);
  }
  const total = await get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM media_assets ${where}`,
    ...params,
  );
  const rows = await all<MediaRow>(
    db,
    `SELECT * FROM media_assets ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  );
  return {
    items: rows.map((row) => mediaItem(row, 'staff', config, storage)),
    page,
    pageSize,
    total: Number(total?.n ?? 0),
  };
}

export async function getMediaRow(db: Db, id: string): Promise<MediaRow | undefined> {
  return get<MediaRow>(db, 'SELECT * FROM media_assets WHERE id = ?', id);
}

export async function setMediaStatus(
  db: Db,
  config: Config,
  id: string,
  status: MediaStatus,
  actor: StaffActor,
): Promise<MediaItem> {
  const row = await getMediaRow(db, id);
  if (!row) throw errors.notFound('Media not found.');
  const now = nowIso();
  await run(
    db,
    `UPDATE media_assets SET status = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END, updated_at = ? WHERE id = ?`,
    status,
    status,
    now,
    now,
    id,
  );
  await audit(db, {
    actorType: 'staff',
    actorId: actor.id,
    action: 'media.status',
    targetType: 'media',
    targetId: id,
    detail: { from: row.status, to: status, staffLabel: actor.label },
  });
  const updated = await getMediaRow(db, id);
  if (!updated) throw errors.internal();
  return mediaItem(updated, 'staff', config, mediaStorageFor(config));
}

export async function deleteMedia(
  db: Db,
  config: Config,
  id: string,
  actor: StaffActor,
): Promise<void> {
  const row = await getMediaRow(db, id);
  if (!row) throw errors.notFound('Media not found.');
  const storage = mediaStorageFor(config);
  const keys = new Set<string>([row.storage_key]);
  if (row.thumb_key) keys.add(`variants/${row.thumb_key}`);
  if (row.display_key && row.display_key !== row.storage_key) {
    keys.add(objectKeyFor(row, row.display_key));
  }
  for (const key of keys) {
    try {
      await storage.deleteObject(key);
    } catch (error) {
      console.error(`[media] could not delete ${key}: ${(error as Error).message}`);
    }
  }
  await run(db, 'DELETE FROM media_assets WHERE id = ?', id);
  await audit(db, {
    actorType: 'staff',
    actorId: actor.id,
    action: 'media.delete',
    targetType: 'media',
    targetId: id,
    detail: { storageKey: row.storage_key, staffLabel: actor.label },
  });
}

export async function reportMedia(db: Db, id: string, reason: string): Promise<void> {
  const row = await getMediaRow(db, id);
  if (!row || row.status !== 'published') throw errors.notFound('Media not found.');
  const now = nowIso();
  await run(
    db,
    'UPDATE media_assets SET report_count = report_count + 1, updated_at = ? WHERE id = ?',
    now,
    id,
  );
  await audit(db, {
    actorType: 'guest',
    actorId: null,
    action: 'media.report',
    targetType: 'media',
    targetId: id,
    detail: { reason: reason.slice(0, 500) },
  });

  const settings = await readSettings(db);
  const updated = await getMediaRow(db, id);
  if (settings.reportAutoUnpublish && updated && updated.report_count >= 3) {
    await run(
      db,
      `UPDATE media_assets SET status = 'unpublished', updated_at = ? WHERE id = ?`,
      now,
      id,
    );
    await audit(db, {
      actorType: 'system',
      actorId: null,
      action: 'media.auto_unpublish',
      targetType: 'media',
      targetId: id,
      detail: { reportCount: updated.report_count },
    });
  }
}

export type MediaVariant = 'thumb' | 'display' | 'video' | 'download' | 'original';

export interface MediaFile {
  /** Absolute path for local storage (served with sendFile). */
  path: string | null;
  /** Remote object stream when media lives in R2. */
  stream: Readable | null;
  contentType: string;
  downloadName: string;
  inline: boolean;
}

export async function resolveMediaFile(
  db: Db,
  config: Config,
  id: string,
  variant: MediaVariant,
  options: { allowUnpublished: boolean },
): Promise<MediaFile | null> {
  const row = await getMediaRow(db, id);
  if (!row) return null;
  if (!options.allowUnpublished && row.status !== 'published') return null;

  const storage = mediaStorageFor(config);
  const isVideo = row.media_type === 'video';
  const ext = path.extname(row.storage_key) || (isVideo ? '.mp4' : '.jpg');

  const build = async (
    key: string | null,
    contentType: string,
    inline: boolean,
    name: string,
  ): Promise<MediaFile | null> => {
    if (!key) return null;
    if (storage.driver === 'local') {
      const full = storage.localPath(key);
      if (!full || !fs.existsSync(full)) return null;
      return { path: full, stream: null, contentType, downloadName: name, inline };
    }
    const object = await storage.getObject(key);
    if (!object) return null;
    return {
      path: null,
      stream: object.stream,
      contentType,
      downloadName: name,
      inline,
    };
  };

  if (variant === 'thumb') {
    return build(
      row.thumb_key ? `variants/${row.thumb_key}` : null,
      'image/webp',
      true,
      `${row.id}.webp`,
    );
  }
  if (variant === 'video') {
    if (!isVideo) return null;
    return build(row.storage_key, row.mime, true, `${row.id}${ext}`);
  }
  if (variant === 'display') {
    if (isVideo) return build(row.storage_key, row.mime, true, `${row.id}${ext}`);
    return build(
      row.display_key ? `variants/${row.display_key}` : null,
      'image/webp',
      true,
      `${row.id}.webp`,
    );
  }
  if (variant === 'download') {
    if (isVideo) {
      return build(row.storage_key, row.mime, false, `ge2026-${row.id}${ext}`);
    }
    return build(
      row.display_key ? `variants/${row.display_key}` : row.storage_key,
      row.display_key ? 'image/webp' : row.mime,
      false,
      `ge2026-${row.id}.webp`,
    );
  }
  return build(row.storage_key, row.mime, false, `ge2026-original-${row.id}${ext}`);
}

export async function galleryAlbums(db: Db): Promise<string[]> {
  return (
    await all<{ album: string }>(
      db,
      `SELECT DISTINCT album FROM media_assets WHERE status = 'published' AND album IS NOT NULL ORDER BY album`,
    )
  ).map((row) => row.album);
}
