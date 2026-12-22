import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import * as webhookQueueModule from '../queues/webhookQueue.js';
import { webhookRoutes } from '../routes/webhooks.js';
import { PUBLIC_COMMENT_REPLIES } from '../services/metaApi.js';
import { encryptToken } from '../utils/crypto.js';
import { computeMetaSignature } from '../utils/hmac.js';
import * as webhookWorkerModule from '../workers/webhookWorker.js';

describe('Instagram Webhook Routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('verifies Meta webhook subscription challenge with valid token', async () => {
    const app = Fastify();
    await app.register(webhookRoutes, { prefix: '/api/webhooks' });

    const res = await app.inject({
      method: 'GET',
      url: `/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(
        env.META_WEBHOOK_VERIFY_TOKEN,
      )}&hub.challenge=challenge_12345`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('challenge_12345');
    await app.close();
  });

  it('rejects Meta webhook subscription with invalid verify token', async () => {
    const app = Fastify();
    await app.register(webhookRoutes, { prefix: '/api/webhooks' });

    const res = await app.inject({
      method: 'GET',
      url: '/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=abc',
    });

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('rejects POST webhook with invalid or missing X-Hub-Signature-256', async () => {
    env.META_APP_SECRET = 'test_meta_app_secret';
    const app = Fastify();
    await app.register(webhookRoutes, { prefix: '/api/webhooks' });

    const res = await app.inject({
      method: 'POST',
      url: '/api/webhooks/instagram',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      payload: JSON.stringify({ object: 'instagram', entry: [] }),
    });

    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('processes matching comment immediately inside POST /api/webhooks/instagram and returns 200 OK', async () => {
    env.META_APP_SECRET = 'test_meta_app_secret';
    const encryptedToken = encryptToken('EAAtestSystemUserToken');

    vi.spyOn(webhookQueueModule, 'isDuplicateWebhookEvent').mockResolvedValue(false);
    vi.spyOn(prisma.instagramAccount, 'findFirst').mockResolvedValue({
      id: 'acc_1',
      workspaceId: 'ws_1',
      igUserId: '17841474207597008',
      username: 'hey_subbu_',
      name: 'Subbu',
      profilePicUrl: null,
      accountType: 'BUSINESS',
      encryptedAccessToken: encryptedToken,
      tokenExpiresAt: null,
      isConnected: true,
      lastSyncedAt: null,
      createdAt: new Date(),
    });
    vi.spyOn(prisma.campaign, 'findMany').mockResolvedValue([
      {
        id: 'cmp_1',
        workspaceId: 'ws_1',
        instagramAccountId: 'acc_1',
        reelId: 'media_1',
        reelTitle: 'Test Reel',
        reelThumbnailUrl: null,
        triggerKeywords: ['LINK'],
        matchAnyDm: false,
        followGateEnabled: true,
        introMessage: "Hey! I'm [Creator Name] 👋 Tap below to unlock your [product/video/PDF].",
        deliveryMessage: 'Here you go!',
        retryFollowMessage: 'Please follow first!',
        assetId: 'asset_1',
        isActive: true,
        sentCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        asset: {
          id: 'asset_1',
          workspaceId: 'ws_1',
          title: 'Guide.pdf',
          type: 'PDF',
          url: 'https://example.com/guide.pdf',
          mimeType: 'application/pdf',
          fileSize: 1024,
          storageProvider: 'EXTERNAL_URL',
          storageKey: null,
          metaAttachmentId: null,
          createdAt: new Date(),
        },
      } as never,
    ]);
    vi.spyOn(prisma.messageLog, 'create').mockResolvedValue({ id: 'log_1' } as never);
    vi.spyOn(prisma.messageLog, 'update').mockResolvedValue({ id: 'log_1' } as never);
    vi.spyOn(prisma.lead, 'findUnique').mockResolvedValue(null);
    vi.spyOn(prisma.lead, 'upsert').mockResolvedValue({ id: 'lead_1' } as never);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // Follow check call
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'viewer_1',
            username: 'maya.makes',
            is_user_follow_business: false,
          }),
          { status: 200 },
        ),
      )
      // Immediate Private Reply message call
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ recipient_id: 'viewer_1', message_id: 'm_123' }),
          { status: 200 },
        ),
      )
      // Immediate Public Comment Reply call
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'reply_comment_456' }),
          { status: 200 },
        ),
      );

    const app = Fastify();
    await app.register(webhookRoutes, { prefix: '/api/webhooks' });

    const rawPayload = JSON.stringify({
      object: 'instagram',
      entry: [
        {
          id: '17841474207597008',
          changes: [
            {
              field: 'comments',
              value: {
                id: 'comment_1',
                text: 'LINK please!',
                from: { id: 'viewer_1', username: 'maya.makes' },
                media: { id: 'media_1' },
              },
            },
          ],
        },
      ],
    });

    const signature = computeMetaSignature(rawPayload, env.META_APP_SECRET);

    const res = await app.inject({
      method: 'POST',
      url: '/api/webhooks/instagram',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signature,
      },
      payload: rawPayload,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true });
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    const [msgUrl, msgInit] = fetchSpy.mock.calls[1]!;
    expect(String(msgUrl)).toBe('https://graph.facebook.com/v27.0/17841474207597008/messages');
    const sentBody = JSON.parse(String((msgInit as RequestInit).body));
    expect(sentBody.recipient).toEqual({ comment_id: 'comment_1' });

    const [replyUrl, replyInit] = fetchSpy.mock.calls[2]!;
    expect(String(replyUrl)).toBe(
      'https://graph.facebook.com/v27.0/comment_1/replies?access_token=EAAtestSystemUserToken',
    );
    const publicReplyBody = JSON.parse(String((replyInit as RequestInit).body));
    expect(PUBLIC_COMMENT_REPLIES).toContain(publicReplyBody.message);
    await app.close();
  });

  it('ignores comments authored by our own connected account', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await webhookWorkerModule.handleCommentChange(
      {
        id: 'acc_1',
        workspaceId: 'ws_1',
        igUserId: '17841474207597008',
        username: 'hey_subbu_',
        name: 'Subbu',
        profilePicUrl: null,
        accountType: 'BUSINESS',
        encryptedAccessToken: encryptToken('EAAtest'),
        tokenExpiresAt: null,
        isConnected: true,
        lastSyncedAt: null,
        createdAt: new Date(),
      },
      {
        field: 'comments',
        value: {
          id: 'comment_own',
          text: 'LINK',
          from: { id: '17841474207597008', username: 'hey_subbu_' },
          media: { id: 'media_1' },
        },
      },
    );

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
