import '@fastify/jwt';
import { AssetType } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';
import { deleteStoredAsset, rewriteAssetUrl, uploadAssetBuffer } from '../services/storage.js';

const createLinkAssetSchema = z.object({
  title: z.string().trim().max(150).optional(),
  name: z.string().trim().max(150).optional(),
  url: z.string().url().refine((u) => /^https?:\/\//i.test(u), {
    message: 'Only HTTP and HTTPS URLs are allowed',
  }),
  type: z.enum(['PDF', 'VIDEO', 'URL', 'IMAGE']).optional(),
});

function inferTypeFromFile(filename: string, mimeType: string): AssetType | null {
  if (mimeType === 'application/pdf' || /\.pdf$/i.test(filename)) {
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

    return reply.send({
      assets: assets.map((asset) => ({
        ...asset,
        url: rewriteAssetUrl(asset.url),
      })),
    });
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
        message: 'Only PDF, video (.mp4, .mov, .webm, .m4v), and image (.png, .jpg, .webp, .gif) files are supported',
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

    return reply.status(201).send({ asset });
  });

  const handleCreateUrlAsset = async (
    body: unknown,
    workspaceId: string,
  ) => {
    const parsed = createLinkAssetSchema.safeParse(body);
    if (!parsed.success) {
      return { error: parsed.error.flatten().fieldErrors };
    }

    const urlObj = new URL(parsed.data.url);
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
        url: parsed.data.url,
      },
      include: {
        _count: { select: { campaigns: true } },
      },
    });

    return { asset };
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
