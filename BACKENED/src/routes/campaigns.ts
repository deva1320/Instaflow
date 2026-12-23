import '@fastify/jwt';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';
import { rewriteAssetUrl } from '../services/storage.js';

const createCampaignSchema = z.object({
  instagramAccountId: z.string().min(1).optional(),
  reelId: z.string().min(1).nullable().optional(),
  reelTitle: z.string().trim().min(1).max(160),
  reelThumbnailUrl: z.string().url().nullable().optional(),
  assetId: z.string().min(1),
  triggerKeywords: z.array(z.string().trim().min(1).max(50)).default([]),
  matchAnyDm: z.boolean().default(false),
  followGateEnabled: z.boolean().default(true),
  introMessage: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .default(
      "Hey! I'm [Creator Name] 👋 Glad you enjoyed the content! Follow for more updates, then tap below to unlock your [product/video/PDF].",
    ),
  deliveryMessage: z.string().trim().min(1).max(500),
  retryFollowMessage: z.string().trim().min(1).max(500).optional(),
  isActive: z.boolean().default(false),
});

const updateCampaignSchema = createCampaignSchema.partial().omit({ instagramAccountId: true });

function normalizeKeywords(keywords: string[]): string[] {
  return Array.from(new Set(keywords.map((k) => k.trim().toUpperCase()).filter(Boolean)));
}

function validateCampaignReadyForActivation(campaign: {
  assetId: string;
  introMessage: string;
  deliveryMessage: string;
  matchAnyDm: boolean;
  triggerKeywords: string[];
}): string | null {
  if (!campaign.assetId) {
    return 'Attach a deliverable asset before activating the campaign';
  }
  if (!campaign.introMessage.trim() || !campaign.deliveryMessage.trim()) {
    return 'Both intro and delivery messages are required before activating';
  }
  if (!campaign.matchAnyDm && campaign.triggerKeywords.length === 0) {
    return 'Add at least one trigger keyword or enable Trigger on any DM';
  }
  return null;
}

function serializeCampaign<T extends { asset?: { url: string } | null }>(campaign: T): T {
  if (!campaign.asset) {
    return campaign;
  }
  return {
    ...campaign,
    asset: {
      ...campaign.asset,
      url: rewriteAssetUrl(campaign.asset.url),
    },
  };
}

export async function campaignRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authGuard);

  app.get('/', async (request, reply) => {
    const query = request.query as {
      instagramAccountId?: string;
      active?: string;
      search?: string;
    };

    const campaigns = await prisma.campaign.findMany({
      where: {
        workspaceId: request.user.workspaceId,
        ...(query.instagramAccountId ? { instagramAccountId: query.instagramAccountId } : {}),
        ...(query.active !== undefined ? { isActive: query.active === 'true' } : {}),
        ...(query.search
          ? { reelTitle: { contains: query.search, mode: 'insensitive' } }
          : {}),
      },
      include: {
        instagramAccount: {
          select: { id: true, username: true, name: true, isConnected: true },
        },
        asset: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    return reply.send({
      campaigns: campaigns.map((c) => ({
        ...c,
        asset: c.asset ? { ...c.asset, url: rewriteAssetUrl(c.asset.url) } : c.asset,
      })),
    });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const campaign = await prisma.campaign.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
      include: {
        instagramAccount: {
          select: { id: true, username: true, name: true, isConnected: true },
        },
        asset: true,
      },
    });

    if (!campaign) {
      return reply.status(404).send({ error: 'NotFound', message: 'Campaign not found' });
    }

    return reply.send({
      campaign: {
        ...campaign,
        asset: campaign.asset
          ? { ...campaign.asset, url: rewriteAssetUrl(campaign.asset.url) }
          : campaign.asset,
      },
    });
  });

  app.post('/', async (request, reply) => {
    const parsed = createCampaignSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const account = data.instagramAccountId
      ? await prisma.instagramAccount.findFirst({
          where: { id: data.instagramAccountId, workspaceId: request.user.workspaceId },
        })
      : await prisma.instagramAccount.findFirst({
          where: { workspaceId: request.user.workspaceId, isConnected: true },
          orderBy: { createdAt: 'asc' },
        });
    if (!account) {
      return reply.status(404).send({
        error: 'NotFound',
        message: 'Connect an Instagram account before creating a campaign',
      });
    }

    const asset = await prisma.asset.findFirst({
      where: { id: data.assetId, workspaceId: request.user.workspaceId },
    });
    if (!asset) {
      return reply.status(404).send({ error: 'NotFound', message: 'Asset not found' });
    }

    const triggerKeywords = normalizeKeywords(data.triggerKeywords);

    if (data.isActive) {
      const err = validateCampaignReadyForActivation({
        assetId: data.assetId,
        introMessage: data.introMessage,
        deliveryMessage: data.deliveryMessage,
        matchAnyDm: data.matchAnyDm,
        triggerKeywords,
      });
      if (err) {
        return reply.status(400).send({ error: 'CampaignIncomplete', message: err });
      }
    }

    const campaign = await prisma.campaign.create({
      data: {
        workspaceId: request.user.workspaceId,
        instagramAccountId: account.id,
        reelId: data.reelId ?? null,
        reelTitle: data.reelTitle,
        reelThumbnailUrl: data.reelThumbnailUrl ?? null,
        assetId: asset.id,
        triggerKeywords,
        matchAnyDm: data.matchAnyDm,
        followGateEnabled: data.followGateEnabled,
        introMessage: data.introMessage,
        deliveryMessage: data.deliveryMessage,
        ...(data.retryFollowMessage ? { retryFollowMessage: data.retryFollowMessage } : {}),
        isActive: data.isActive,
      },
      include: { asset: true },
    });

    return reply.status(201).send({ campaign: serializeCampaign(campaign) });
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = updateCampaignSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const existing = await prisma.campaign.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });
    if (!existing) {
      return reply.status(404).send({ error: 'NotFound', message: 'Campaign not found' });
    }

    const data = parsed.data;
    if (data.assetId) {
      const asset = await prisma.asset.findFirst({
        where: { id: data.assetId, workspaceId: request.user.workspaceId },
      });
      if (!asset) {
        return reply.status(404).send({ error: 'NotFound', message: 'Asset not found' });
      }
    }

    const nextKeywords = data.triggerKeywords
      ? normalizeKeywords(data.triggerKeywords)
      : existing.triggerKeywords;
    const nextAssetId = data.assetId ?? existing.assetId;
    const nextIntro = data.introMessage ?? existing.introMessage;
    const nextDelivery = data.deliveryMessage ?? existing.deliveryMessage;
    const nextAnyDm = data.matchAnyDm ?? existing.matchAnyDm;
    const nextActive = data.isActive ?? existing.isActive;

    if (nextActive) {
      const err = validateCampaignReadyForActivation({
        assetId: nextAssetId,
        introMessage: nextIntro,
        deliveryMessage: nextDelivery,
        matchAnyDm: nextAnyDm,
        triggerKeywords: nextKeywords,
      });
      if (err) {
        return reply.status(400).send({ error: 'CampaignIncomplete', message: err });
      }
    }

    const campaign = await prisma.campaign.update({
      where: { id: existing.id },
      data: {
        ...(data.reelId !== undefined ? { reelId: data.reelId } : {}),
        ...(data.reelTitle !== undefined ? { reelTitle: data.reelTitle } : {}),
        ...(data.reelThumbnailUrl !== undefined
          ? { reelThumbnailUrl: data.reelThumbnailUrl }
          : {}),
        ...(data.assetId !== undefined ? { assetId: data.assetId } : {}),
        ...(data.triggerKeywords !== undefined ? { triggerKeywords: nextKeywords } : {}),
        ...(data.matchAnyDm !== undefined ? { matchAnyDm: data.matchAnyDm } : {}),
        ...(data.followGateEnabled !== undefined
          ? { followGateEnabled: data.followGateEnabled }
          : {}),
        ...(data.introMessage !== undefined ? { introMessage: data.introMessage } : {}),
        ...(data.deliveryMessage !== undefined ? { deliveryMessage: data.deliveryMessage } : {}),
        ...(data.retryFollowMessage !== undefined
          ? { retryFollowMessage: data.retryFollowMessage }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: { asset: true },
    });

    return reply.send({ campaign: serializeCampaign(campaign) });
  });

  app.post('/:id/publish', async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.campaign.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });
    if (!existing) {
      return reply.status(404).send({ error: 'NotFound', message: 'Campaign not found' });
    }

    const err = validateCampaignReadyForActivation(existing);
    if (err) {
      return reply.status(400).send({ error: 'CampaignIncomplete', message: err });
    }

    const campaign = await prisma.campaign.update({
      where: { id: existing.id },
      data: { isActive: true },
      include: { asset: true },
    });

    return reply.send({ campaign: serializeCampaign(campaign) });
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = await prisma.campaign.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });
    if (!existing) {
      return reply.status(404).send({ error: 'NotFound', message: 'Campaign not found' });
    }

    await prisma.campaign.delete({ where: { id: existing.id } });
    return reply.send({ deleted: true, id: existing.id });
  });
}
