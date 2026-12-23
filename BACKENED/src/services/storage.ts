import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env, resolveBackendBaseUrl } from '../config/env.js';
import { prisma } from '../config/prisma.js';

export const LOCAL_UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

export const UPLOAD_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

export const INLINE_PREVIEW_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
  '.m4v',
  '.txt',
]);

export const ATTACHMENT_DOWNLOAD_EXTENSIONS = new Set(['.docx', '.xlsx', '.zip', '.csv']);

export function getUploadResponseHeaders(
  filePath: string,
  fallbackMimeType?: string,
): Record<string, string> {
  const extMatch = /\.[^.]+$/.exec(filePath);
  const ext = extMatch ? extMatch[0].toLowerCase() : '';
  const headers: Record<string, string> = {
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };

  const contentType = UPLOAD_CONTENT_TYPES[ext] ?? fallbackMimeType;
  if (contentType) {
    headers['Content-Type'] = contentType;
  }

  if (INLINE_PREVIEW_EXTENSIONS.has(ext)) {
    headers['Content-Disposition'] = 'inline';
  } else if (ATTACHMENT_DOWNLOAD_EXTENSIONS.has(ext)) {
    headers['Content-Disposition'] = 'attachment';
  }

  return headers;
}

/**
 * Normalizes and rewrites asset URLs across all asset types (images, videos, documents, links):
 * - Rewrites legacy `localhost` / `127.0.0.1` URLs or relative `/uploads/...` paths to `BACKEND_URL`
 * - Preserves valid external `http://` / `https://` URLs untouched
 * - Prepends `https://` when an external link is missing a scheme
 */
export function rewriteAssetUrl(assetUrl: string): string {
  const trimmed = assetUrl.trim();
  if (!trimmed) {
    return trimmed;
  }

  const baseUrl = resolveBackendBaseUrl();

  if (/^\/?uploads\//i.test(trimmed)) {
    const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return `${baseUrl}${normalizedPath}`;
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return `${baseUrl}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return hasScheme ? trimmed : parsed.href;
  } catch {
    return trimmed;
  }
}

export type StorageProviderType = 'S3' | 'LOCAL' | 'EXTERNAL_URL';

let s3ClientInstance: S3Client | null = null;

function getS3Client(): S3Client {
  if (!env.isS3Configured) {
    throw new Error('S3/R2 storage is not configured');
  }
  if (!s3ClientInstance) {
    s3ClientInstance = new S3Client({
      region: env.S3_REGION || 'auto',
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3ClientInstance;
}

function sanitizeFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'upload.bin';
}

export interface StoredFileResult {
  storageProvider: StorageProviderType;
  storageKey: string;
  url: string;
  fileSize: number;
}

export async function ensureLocalUploadsDir(): Promise<void> {
  await fs.mkdir(LOCAL_UPLOADS_DIR, { recursive: true });
}

/**
 * Ensures the PostgreSQL AssetBlob table exists so local uploads survive ephemeral
 * container restarts/redeploys even without S3/R2 or running `prisma migrate deploy`.
 */
export async function ensureAssetBlobTable(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "AssetBlob" (
      "id" TEXT PRIMARY KEY,
      "storageKey" TEXT NOT NULL UNIQUE,
      "mimeType" TEXT NOT NULL,
      "data" BYTEA NOT NULL,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function uploadAssetBuffer(params: {
  workspaceId: string;
  originalFilename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<StoredFileResult> {
  const safeName = sanitizeFilename(params.originalFilename);
  const uniquePrefix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const objectKey = `${params.workspaceId}/${uniquePrefix}-${safeName}`;

  if (env.isS3Configured) {
    const client = getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: objectKey,
        Body: params.buffer,
        ContentType: params.mimeType,
      }),
    );

    let url: string;
    if (env.S3_PUBLIC_BASE_URL) {
      url = `${env.S3_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${objectKey}`;
    } else {
      url = await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey }),
        { expiresIn: 60 * 60 * 24 * 7 },
      );
    }

    return {
      storageProvider: 'S3',
      storageKey: objectKey,
      url,
      fileSize: params.buffer.byteLength,
    };
  }

  await ensureLocalUploadsDir();
  const workspaceDir = path.join(LOCAL_UPLOADS_DIR, params.workspaceId);
  await fs.mkdir(workspaceDir, { recursive: true });

  const localFilename = `${uniquePrefix}-${safeName}`;
  const fullPath = path.join(workspaceDir, localFilename);
  await fs.writeFile(fullPath, params.buffer);

  // Persist file bytes in PostgreSQL so files survive Render ephemeral disk wipes
  const persistBlob = () =>
    prisma.assetBlob.upsert({
      where: { storageKey: objectKey },
      create: {
        storageKey: objectKey,
        mimeType: params.mimeType,
        data: Uint8Array.from(params.buffer),
      },
      update: {
        mimeType: params.mimeType,
        data: Uint8Array.from(params.buffer),
      },
    });

  try {
    await persistBlob();
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      try {
        await ensureAssetBlobTable();
        await persistBlob();
      } catch (retryErr) {
        console.error('[storage] Failed to persist upload blob to PostgreSQL:', retryErr ?? err);
      }
    }
  }

  const baseUrl = resolveBackendBaseUrl();
  const publicUrl = `${baseUrl}/uploads/${encodeURIComponent(
    params.workspaceId,
  )}/${encodeURIComponent(localFilename)}`;

  return {
    storageProvider: 'LOCAL',
    storageKey: objectKey,
    url: publicUrl,
    fileSize: params.buffer.byteLength,
  };
}

/**
 * Overwrites/restores an existing LOCAL asset's file bytes on disk and in PostgreSQL AssetBlob
 * using its existing storageKey so existing DM links keep working.
 */
export async function overwriteLocalAssetBuffer(params: {
  storageKey: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ fileSize: number }> {
  const normalizedKey = params.storageKey.replace(/^\/+/, '');
  const resolved = path.resolve(LOCAL_UPLOADS_DIR, normalizedKey);
  if (!resolved.startsWith(LOCAL_UPLOADS_DIR)) {
    throw new Error('Invalid local storage key path');
  }

  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, params.buffer);

  const persistBlob = () =>
    prisma.assetBlob.upsert({
      where: { storageKey: normalizedKey },
      create: {
        storageKey: normalizedKey,
        mimeType: params.mimeType,
        data: Uint8Array.from(params.buffer),
      },
      update: {
        mimeType: params.mimeType,
        data: Uint8Array.from(params.buffer),
      },
    });

  try {
    await persistBlob();
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      await ensureAssetBlobTable();
      await persistBlob();
    } else {
      throw err;
    }
  }

  return { fileSize: params.buffer.byteLength };
}

/**
 * Loads an uploaded file from PostgreSQL if missing from local disk (e.g. after Render redeploy)
 * and re-populates the local disk cache best-effort.
 */
export async function readStoredLocalBlob(
  storageKey: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  const normalizedKey = storageKey.replace(/^\/+/, '');
  const resolved = path.resolve(LOCAL_UPLOADS_DIR, normalizedKey);
  if (!resolved.startsWith(LOCAL_UPLOADS_DIR)) {
    return null;
  }

  try {
    const record = await prisma.assetBlob.findUnique({
      where: { storageKey: normalizedKey },
      select: { data: true, mimeType: true },
    });
    if (!record) {
      return null;
    }

    const buffer = Buffer.from(record.data);

    // Re-cache onto local disk best-effort for subsequent fast static hits
    fs.mkdir(path.dirname(resolved), { recursive: true })
      .then(() => fs.writeFile(resolved, buffer))
      .catch(() => {});

    return { data: buffer, mimeType: record.mimeType };
  } catch {
    return null;
  }
}

export async function deleteStoredAsset(
  storageProvider: string,
  storageKey: string | null,
): Promise<void> {
  if (!storageKey || storageProvider === 'EXTERNAL_URL') {
    return;
  }

  if (storageProvider === 'S3' && env.isS3Configured) {
    const client = getS3Client();
    await client.send(
      new DeleteObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: storageKey,
      }),
    );
    return;
  }

  if (storageProvider === 'LOCAL') {
    const resolved = path.resolve(LOCAL_UPLOADS_DIR, storageKey);
    if (!resolved.startsWith(LOCAL_UPLOADS_DIR)) {
      throw new Error('Invalid local storage key path');
    }
    await fs.rm(resolved, { force: true });

    try {
      await prisma.assetBlob.deleteMany({ where: { storageKey } });
    } catch {
      // Ignore in test environments without PostgreSQL
    }
  }
}
