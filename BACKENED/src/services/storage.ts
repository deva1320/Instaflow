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

export const LOCAL_UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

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
  }
}
