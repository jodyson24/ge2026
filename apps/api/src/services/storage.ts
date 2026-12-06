import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Config } from '../config.js';

export interface StoredObject {
  stream: Readable;
  contentLength?: number;
}

export interface MediaStorage {
  readonly driver: 'local' | 'r2';
  /** Persists a buffer under an object key (S3 key or relative local path). */
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Streams a file from disk into object storage without buffering it in memory. */
  putFile(key: string, filePath: string, contentType: string, size: number): Promise<void>;
  /** Returns a readable stream, or null when the object does not exist. */
  getObject(key: string): Promise<StoredObject | null>;
  deleteObject(key: string): Promise<void>;
  /** Local absolute path for file-based serving, or null for remote storage. */
  localPath(key: string): string | null;
  /** Public CDN URL for a key when the bucket exposes one. */
  publicUrl(key: string): string | null;
}

function safeJoin(root: string, key: string): string {
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  const full = path.resolve(root, key);
  if (!full.startsWith(rootWithSep)) {
    throw new Error('Refusing to access a path outside the media root.');
  }
  return full;
}

class LocalStorage implements MediaStorage {
  readonly driver = 'local' as const;

  constructor(private readonly root: string) {}

  async putObject(key: string, body: Buffer): Promise<void> {
    const target = safeJoin(this.root, key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
  }

  async putFile(key: string, filePath: string): Promise<void> {
    const target = safeJoin(this.root, key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (path.resolve(filePath) !== target) {
      fs.renameSync(filePath, target);
    }
  }

  async getObject(key: string): Promise<StoredObject | null> {
    const full = safeJoin(this.root, key);
    if (!fs.existsSync(full)) return null;
    return { stream: fs.createReadStream(full) };
  }

  async deleteObject(key: string): Promise<void> {
    fs.rmSync(safeJoin(this.root, key), { force: true });
  }

  localPath(key: string): string | null {
    return safeJoin(this.root, key);
  }

  publicUrl(): string | null {
    return null;
  }
}

class R2Storage implements MediaStorage {
  readonly driver = 'r2' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(
    endpoint: string,
    bucket: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly publicBase: string,
  ) {
    this.bucket = bucket;
    this.client = new S3Client({
      region: 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }

  async putFile(
    key: string,
    filePath: string,
    contentType: string,
    size: number,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: fs.createReadStream(filePath),
        ContentLength: size,
        ContentType: contentType,
        CacheControl: 'private, max-age=0, no-store',
      }),
    );
  }

  async getObject(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!result.Body) return null;
      return {
        stream: result.Body as Readable,
        contentLength: result.ContentLength,
      };
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'NoSuchKey' || name === 'NotFound' || name === '404') return null;
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  localPath(): string | null {
    return null;
  }

  publicUrl(key: string): string | null {
    if (!this.publicBase) return null;
    return `${this.publicBase}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }
}

export function createMediaStorage(config: Config): MediaStorage {
  if (config.mediaDriver === 'r2' && config.r2) {
    return new R2Storage(
      config.r2.endpoint,
      config.r2.bucket,
      config.r2.accessKeyId,
      config.r2.secretAccessKey,
      config.r2.publicBaseUrl,
    );
  }
  return new LocalStorage(config.mediaRoot);
}
