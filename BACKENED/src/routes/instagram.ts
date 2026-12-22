import '@fastify/jwt';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { redis } from '../config/redis.js';
import { authGuard } from '../middleware/authGuard.js';
import {
  buildInstagramOAuthUrl,
  exchangeCodeForShortLivedToken,
  exchangeFacebookLongLivedToken,
  listInstagramMedia,
  MetaApiError,
  refreshLongLivedToken,
  resolveInstagramAccountFromFacebookToken,
} from '../services/metaApi.js';
import { decryptToken, encryptToken } from '../utils/crypto.js';

const OAUTH_STATE_TTL_SECONDS = 600;

const callbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
  format: z.enum(['json', 'redirect']).optional(),
});

export async function instagramRoutes(app: FastifyInstance): Promise<void> {
  app.get('/connect', { preHandler: [authGuard] }, async (request, reply) => {
    const state = crypto.randomBytes(24).toString('hex');
    await redis.set(
      `oauth:state:${state}`,
      JSON.stringify({
        userId: request.user.userId,
        workspaceId: request.user.workspaceId,
      }),
      'EX',
      OAUTH_STATE_TTL_SECONDS,
    );

    const authUrl = buildInstagramOAuthUrl(state);
    return reply.send({ authUrl, state });
  });

  app.get('/callback', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    if (query.error) {
      return reply.status(400).send({
        error: 'OAuthDenied',
        message: query.error_description || query.error,
      });
    }

    const parsed = callbackQuerySchema.safeParse(query);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        message: 'Missing OAuth code or state',
      });
    }

    const stateKey = `oauth:state:${parsed.data.state}`;
    const storedState = await redis.get(stateKey);
    if (!storedState) {
      return reply.status(400).send({
        error: 'InvalidState',
        message: 'OAuth state expired or invalid',
      });
    }
    await redis.del(stateKey);

    const { workspaceId } = JSON.parse(storedState) as {
      userId: string;
      workspaceId: string;
    };

    const cleanCode = parsed.data.code.replace(/#_$/, '');

    let resolvedAccessToken: string;
    let expiresInSeconds: number;
    let profile: {
      id: string;
      user_id?: string;
      username: string;
      name?: string;
      account_type?: string;
      profile_picture_url?: string;
    };

    try {
      const shortLived = await exchangeCodeForShortLivedToken(cleanCode);
      const longLived = await exchangeFacebookLongLivedToken(shortLived.accessToken);
      expiresInSeconds = longLived.expiresInSeconds;

      const resolved = await resolveInstagramAccountFromFacebookToken(longLived.accessToken);
      resolvedAccessToken = resolved.accessToken;
      profile = resolved.profile;
    } catch (err) {
      request.log.error({ err }, 'Meta OAuth callback failed');
      const statusCode = err instanceof MetaApiError ? err.statusCode : 500;
      const message = err instanceof Error ? err.message : 'Meta OAuth callback failed';
      return reply.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).send({
        error: 'MetaOAuthError',
        message,
      });
    }

    const igUserId = profile.user_id ? String(profile.user_id) : String(profile.id);
    const encryptedAccessToken = encryptToken(resolvedAccessToken);
    const tokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    const account = await prisma.instagramAccount.upsert({
      where: { igUserId },
      create: {
        workspaceId,
        igUserId,
        username: profile.username,
        name: profile.name ?? profile.username,
        profilePicUrl: profile.profile_picture_url,
        accountType: profile.account_type,
        encryptedAccessToken,
        tokenExpiresAt,
        isConnected: true,
      },
      update: {
        workspaceId,
        username: profile.username,
        name: profile.name ?? profile.username,
        profilePicUrl: profile.profile_picture_url,
        accountType: profile.account_type,
        encryptedAccessToken,
        tokenExpiresAt,
        isConnected: true,
      },
      select: {
        id: true,
        workspaceId: true,
        igUserId: true,
        username: true,
        name: true,
        profilePicUrl: true,
        accountType: true,
        tokenExpiresAt: true,
        isConnected: true,
        lastSyncedAt: true,
        createdAt: true,
      },
    });

    if (parsed.data.format === 'json') {
      return reply.send({ account });
    }

    const redirectTarget = new URL(env.FRONTEND_URL);
    redirectTarget.searchParams.set('instagram', 'connected');
    redirectTarget.searchParams.set('accountId', account.id);
    return reply.redirect(redirectTarget.toString());
  });

  app.get('/accounts', { preHandler: [authGuard] }, async (request, reply) => {
    const accounts = await prisma.instagramAccount.findMany({
      where: { workspaceId: request.user.workspaceId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        workspaceId: true,
        igUserId: true,
        username: true,
        name: true,
        profilePicUrl: true,
        accountType: true,
        tokenExpiresAt: true,
        isConnected: true,
        lastSyncedAt: true,
        createdAt: true,
        _count: {
          select: {
            reels: true,
            campaigns: true,
            leads: true,
          },
        },
      },
    });

    return reply.send({ accounts });
  });

  app.post('/accounts/:id/refresh-token', { preHandler: [authGuard] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.instagramAccount.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });

    if (!account) {
      return reply.status(404).send({ error: 'NotFound', message: 'Instagram account not found' });
    }

    const currentToken = decryptToken(account.encryptedAccessToken);
    const refreshed = currentToken.startsWith('EAA')
      ? await exchangeFacebookLongLivedToken(currentToken)
      : await refreshLongLivedToken(currentToken);

    const updated = await prisma.instagramAccount.update({
      where: { id: account.id },
      data: {
        encryptedAccessToken: encryptToken(refreshed.accessToken),
        tokenExpiresAt: new Date(Date.now() + refreshed.expiresInSeconds * 1000),
      },
      select: {
        id: true,
        igUserId: true,
        username: true,
        tokenExpiresAt: true,
      },
    });

    return reply.send({ account: updated });
  });

  app.post('/accounts/:id/sync-reels', { preHandler: [authGuard] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.instagramAccount.findFirst({
      where: { id, workspaceId: request.user.workspaceId, isConnected: true },
    });

    if (!account) {
      return reply
        .status(404)
        .send({ error: 'NotFound', message: 'Connected Instagram account not found' });
    }

    const accessToken = decryptToken(account.encryptedAccessToken);
    const mediaItems = await listInstagramMedia(account.igUserId, accessToken, 50);

    const syncedReels = [];
    for (const item of mediaItems) {
      const title = item.caption
        ? item.caption.split('\n')[0]?.slice(0, 80) || `Reel ${item.id}`
        : `Reel ${item.id}`;

      const reel = await prisma.reel.upsert({
        where: { mediaId: item.id },
        create: {
          instagramAccountId: account.id,
          mediaId: item.id,
          mediaType: item.media_product_type ?? item.media_type ?? 'REELS',
          title,
          caption: item.caption,
          permalink: item.permalink,
          thumbnailUrl: item.thumbnail_url ?? item.media_url,
          mediaUrl: item.media_url,
          publishedAt: item.timestamp ? new Date(item.timestamp) : null,
        },
        update: {
          mediaType: item.media_product_type ?? item.media_type ?? 'REELS',
          title,
          caption: item.caption,
          permalink: item.permalink,
          thumbnailUrl: item.thumbnail_url ?? item.media_url,
          mediaUrl: item.media_url,
          publishedAt: item.timestamp ? new Date(item.timestamp) : null,
        },
      });
      syncedReels.push(reel);
    }

    await prisma.instagramAccount.update({
      where: { id: account.id },
      data: { lastSyncedAt: new Date() },
    });

    return reply.send({ syncedCount: syncedReels.length, reels: syncedReels });
  });

  app.get('/accounts/:id/reels', { preHandler: [authGuard] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { q } = request.query as { q?: string };

    const account = await prisma.instagramAccount.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
      select: { id: true },
    });
    if (!account) {
      return reply.status(404).send({ error: 'NotFound', message: 'Instagram account not found' });
    }

    const reels = await prisma.reel.findMany({
      where: {
        instagramAccountId: account.id,
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: 'insensitive' } },
                { caption: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    });

    return reply.send({ reels });
  });

  app.delete('/accounts/:id', { preHandler: [authGuard] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const account = await prisma.instagramAccount.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });

    if (!account) {
      return reply.status(404).send({ error: 'NotFound', message: 'Instagram account not found' });
    }

    await prisma.$transaction([
      prisma.campaign.updateMany({
        where: { instagramAccountId: account.id },
        data: { isActive: false },
      }),
      prisma.instagramAccount.update({
        where: { id: account.id },
        data: {
          isConnected: false,
          encryptedAccessToken: '',
          tokenExpiresAt: null,
        },
      }),
    ]);

    return reply.send({ disconnected: true, id: account.id });
  });
}
