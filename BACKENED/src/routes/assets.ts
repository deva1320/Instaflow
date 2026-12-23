import '@fastify/jwt';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AssetType } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';
import {
  deleteStoredAsset,
  LOCAL_UPLOADS_DIR,
  overwriteLocalAssetBuffer,
  rewriteAssetUrl,
  uploadAssetBuffer,
} from '../services/storage.js';

const createLinkAssetSchema = z.object({
  title: z.string().trim().max(150).optional(),
  name: z.string().trim().max(150).optional(),
  url: z.preprocess(
    (val) => (typeof val === 'string' ? rewriteAssetUrl(val) : val),
    z
      .string()
      .url()
      .refine((u) => /^https?:\/\//i.test(u), {
        message: 'Only HTTP and HTTPS URLs are allowed',
      }),
  ),
  type: z.enum(['PDF', 'VIDEO', 'URL', 'IMAGE']).optional(),
});

const DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
  'application/csv',
  'application/zip',
  'application/x-zip-compressed',
]);

function inferTypeFromFile(filename: string, mimeType: string): AssetType | null {
  if (
    DOCUMENT_MIME_TYPES.has(mimeType) ||
    /\.(pdf|docx|xlsx|txt|csv|zip)$/i.test(filename)
  ) {
    return AssetType.PDF;
  }
  if (mimeType.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(filename)) {
    return AssetType.VIDEO;
  }
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(filename)) {
    return AssetType.IMAGE;
  }
  return null;
}

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authGuard);

  app.get('/', async (request, reply) => {
    const assets = await prisma.asset.findMany({
      where: { workspaceId: request.user.workspaceId },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: { campaigns: true },
        },
      },
    });

    const localKeys = assets
      .filter((a) => a.storageProvider === 'LOCAL' && a.storageKey)
      .map((a) => a.storageKey as string);

    const blobKeys = new Set<string>();
    if (localKeys.length > 0) {
      try {
        const blobs = await prisma.assetBlob.findMany({
          where: { storageKey: { in: localKeys } },
          select: { storageKey: true },
        });
        for (const b of blobs) {
          blobKeys.add(b.storageKey);
        }
      } catch {
        // Ignore if AssetBlob table is not initialized yet
      }
    }

    const enriched = await Promise.all(
      assets.map(async (asset) => {
        let fileAvailable = true;
        if (asset.storageProvider === 'LOCAL') {
          if (asset.storageKey && blobKeys.has(asset.storageKey)) {
            fileAvailable = true;
          } else if (asset.storageKey) {
            const localPath = path.resolve(LOCAL_UPLOADS_DIR, asset.storageKey);
            fileAvailable = await fs
              .access(localPath)
              .then(() => true)
              .catch(() => false);
          } else {
            fileAvailable = false;
          }
        }
        return {
          ...asset,
          url: rewriteAssetUrl(asset.url),
          fileAvailable,
        };
      }),
    );

    return reply.send({ assets: enriched });
  });

  app.post('/upload', async (request, reply) => {
    const file = await request.file();
    if (!file) {
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'A PDF, video, or image file is required in multipart field',
      });
    }

    const assetType = inferTypeFromFile(file.filename, file.mimetype);
    if (!assetType) {
      return reply.status(400).send({
        error: 'UnsupportedMediaType',
        message:
          'Supported files: PDF/docs (.pdf, .docx, .xlsx, .txt, .csv, .zip), videos (.mp4, .mov, .webm, .m4v), and images (.png, .jpg, .webp, .gif)',
      });
    }

    const buffer = await file.toBuffer();
    if (buffer.byteLength === 0) {
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'Uploaded file is empty',
      });
    }

    const stored = await uploadAssetBuffer({
      workspaceId: request.user.workspaceId,
      originalFilename: file.filename,
      mimeType: file.mimetype,
      buffer,
    });

    const asset = await prisma.asset.create({
      data: {
        workspaceId: request.user.workspaceId,
        title: file.filename,
        type: assetType,
        storageProvider: stored.storageProvider,
        storageKey: stored.storageKey,
        url: stored.url,
        mimeType: file.mimetype,
        fileSize: stored.fileSize,
      },
      include: {
        _count: { select: { campaigns: true } },
      },
    });

    return reply.status(201).send({
      asset: { ...asset, url: rewriteAssetUrl(asset.url), fileAvailable: true },
    });
  });

  // Re-upload/restore file bytes for an existing LOCAL asset keeping its exact URL/storageKey
  app.put('/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.asset.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });

    if (!existing) {
      return reply.status(404).send({ error: 'NotFound', message: 'Asset not found' });
    }

    const file = await request.file();
    if (!file) {
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'A file is required in multipart field',
      });
    }

    const buffer = await file.toBuffer();
    if (buffer.byteLength === 0) {
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'Uploaded file is empty',
      });
    }

    let targetKey = existing.storageKey;
    if (!targetKey) {
      try {
        const parsedUrl = new URL(existing.url);
        targetKey = decodeURIComponent(parsedUrl.pathname.replace(/^\/uploads\/?/, ''));
      } catch {
        targetKey = null;
      }
    }

    if (!targetKey) {
      const stored = await uploadAssetBuffer({
        workspaceId: request.user.workspaceId,
        originalFilename: file.filename,
        mimeType: file.mimetype,
        buffer,
      });
      const updated = await prisma.asset.update({
        where: { id: existing.id },
        data: {
          storageProvider: stored.storageProvider,
          storageKey: stored.storageKey,
          url: stored.url,
          mimeType: file.mimetype,
          fileSize: stored.fileSize,
        },
        include: { _count: { select: { campaigns: true } } },
      });
      return reply.send({
        asset: { ...updated, url: rewriteAssetUrl(updated.url), fileAvailable: true },
      });
    }

    const { fileSize } = await overwriteLocalAssetBuffer({
      storageKey: targetKey,
      mimeType: file.mimetype,
      buffer,
    });

    const updated = await prisma.asset.update({
      where: { id: existing.id },
      data: {
        storageProvider: 'LOCAL',
        storageKey: targetKey,
        mimeType: file.mimetype,
        fileSize,
      },
      include: { _count: { select: { campaigns: true } } },
    });

    return reply.send({
      asset: { ...updated, url: rewriteAssetUrl(updated.url), fileAvailable: true },
    });
  });

  const handleCreateUrlAsset = async (
    body: unknown,
    workspaceId: string,
  ) => {
    const parsed = createLinkAssetSchema.safeParse(body);
    if (!parsed.success) {
      return { error: parsed.error.flatten().fieldErrors };
    }

    const normalizedUrl = rewriteAssetUrl(parsed.data.url);
    const urlObj = new URL(normalizedUrl);
    const inferredType: AssetType =
      parsed.data.type ??
      (/youtube\.com|youtu\.be|vimeo\.com/i.test(urlObj.hostname)
        ? AssetType.VIDEO
        : AssetType.URL);

    const asset = await prisma.asset.create({
      data: {
        workspaceId,
        title: parsed.data.title || parsed.data.name || urlObj.hostname,
        type: inferredType,
        storageProvider: 'EXTERNAL_URL',
        url: normalizedUrl,
      },
      include: {
        _count: { select: { campaigns: true } },
      },
    });

    return { asset: { ...asset, url: rewriteAssetUrl(asset.url) } };
  };

  app.post('/url', async (request, reply) => {
    const result = await handleCreateUrlAsset(request.body, request.user.workspaceId);
    if ('error' in result) {
      return reply.status(400).send({ error: 'ValidationError', details: result.error });
    }
    return reply.status(201).send({ asset: result.asset });
  });

  app.post('/link', async (request, reply) => {
    const result = await handleCreateUrlAsset(request.body, request.user.workspaceId);
    if ('error' in result) {
      return reply.status(400).send({ error: 'ValidationError', details: result.error });
    }
    return reply.status(201).send({ asset: result.asset });
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const asset = await prisma.asset.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });

    if (!asset) {
      return reply.status(404).send({ error: 'NotFound', message: 'Asset not found' });
    }

    const linkedCampaignCount = await prisma.campaign.count({
      where: { assetId: asset.id },
    });
    if (linkedCampaignCount > 0) {
      return reply.status(409).send({
        error: 'AssetInUse',
        message: 'Reassign or delete campaigns using this asset before deleting it',
      });
    }

    await deleteStoredAsset(asset.storageProvider, asset.storageKey);
    await prisma.asset.delete({ where: { id: asset.id } });

    return reply.send({ deleted: true, id: asset.id });
  });
}
