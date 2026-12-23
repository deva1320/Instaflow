import crypto from 'node:crypto';
import { MessageDirection, MessageStatus, Prisma } from '@prisma/client';
import { DelayedError, UnrecoverableError, Worker, type Job } from 'bullmq';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { createRedisConnection, redis } from '../config/redis.js';
import { DM_QUEUE_NAME, type OutboundDmJobData } from '../queues/dmQueue.js';
import {
  MetaApiError,
  sendButtonTemplateMessage,
  sendFollowGateMessage,
  sendGenericTemplateMessage,
  sendTextMessage,
  type MetaSendMessageResponse,
} from '../services/metaApi.js';
import { rewriteAssetUrl } from '../services/storage.js';
import { decryptToken } from '../utils/crypto.js';

/**
 * Enforces a per-account sliding-window rate limit (default: 750 replies/hour)
 * in Redis. Returns 0 if allowed (and consumes a slot), or ms to wait if full.
 */
export async function reserveAccountDmSlot(instagramAccountId: string): Promise<number> {
  const key = `ratelimit:dm:${instagramAccountId}`;
  const now = Date.now();
  const windowStart = now - env.DM_RATE_LIMIT_WINDOW_MS;
  const member = `${now}:${crypto.randomBytes(4).toString('hex')}`;

  const luaScript = `
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1])
    local count = redis.call('ZCARD', KEYS[1])
    if count >= tonumber(ARGV[3]) then
      local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
      if oldest[2] then
        return tonumber(oldest[2]) + tonumber(ARGV[4]) - tonumber(ARGV[2])
      end
      return tonumber(ARGV[4])
    end
    redis.call('ZADD', KEYS[1], ARGV[2], ARGV[5])
    redis.call('PEXPIRE', KEYS[1], ARGV[4])
    return 0
  `;

  const waitMs = Number(
    await redis.eval(
      luaScript,
      1,
      key,
      String(windowStart),
      String(now),
      String(env.DM_RATE_LIMIT_MAX),
      String(env.DM_RATE_LIMIT_WINDOW_MS),
      member,
    ),
  );

  return Math.max(0, waitMs);
}

function mapJobTypeToEventType(jobType: OutboundDmJobData['jobType']): string {
  switch (jobType) {
    case 'FOLLOW_GATE':
      return 'follow_gate';
    case 'RETRY_FOLLOW':
      return 'retry_follow';
    case 'ASSET_DELIVERY':
      return 'asset_delivery';
    case 'MANUAL_REPLY':
      return 'manual_reply';
  }
}

function assetButtonLabel(type: 'PDF' | 'VIDEO' | 'URL' | 'IMAGE'): string {
  switch (type) {
    case 'PDF':
      return 'Open PDF';
    case 'VIDEO':
      return 'Watch video';
    case 'IMAGE':
      return 'View image';
    case 'URL':
      return 'Open link';
  }
}

async function dispatchDmJob(job: Job<OutboundDmJobData>, token?: string): Promise<void> {
  const data = job.data;

  // Enforce max 750 private replies/hr per Instagram account
  const waitMs = await reserveAccountDmSlot(data.instagramAccountId);
  if (waitMs > 0) {
    const jitter = Math.floor(Math.random() * 1000) + 250;
    await job.moveToDelayed(Date.now() + waitMs + jitter, token);
    throw new DelayedError();
  }

  const account = await prisma.instagramAccount.findUnique({
    where: { id: data.instagramAccountId },
  });

  if (!account || !account.isConnected) {
    throw new UnrecoverableError('Instagram account not found or disconnected');
  }

  const accessToken = decryptToken(account.encryptedAccessToken);
  const creatorHandle = data.creatorHandle ?? account.username;

  let response: MetaSendMessageResponse;

  try {
    if (data.jobType === 'FOLLOW_GATE') {
      if (!data.campaignId) {
        throw new UnrecoverableError('FOLLOW_GATE job requires campaignId');
      }
      response = await sendFollowGateMessage({
        igUserId: account.igUserId,
        accessToken,
        recipient: data.recipient,
        introText: data.text,
        isFollowing: Boolean(data.isFollowing),
        campaignId: data.campaignId,
        creatorHandle,
      });
    } else if (data.jobType === 'RETRY_FOLLOW') {
      if (!data.campaignId) {
        throw new UnrecoverableError('RETRY_FOLLOW job requires campaignId');
      }
      const cleanHandle = creatorHandle.replace(/^@/, '');
      response = await sendButtonTemplateMessage(
        account.igUserId,
        accessToken,
        data.recipient,
        data.text,
        [
          {
            type: 'postback',
            title: "I'm following",
            payload: `CHECK_FOLLOW:${data.campaignId}`,
          },
          {
            type: 'web_url',
            title: 'Visit profile',
            url: `https://instagram.com/${cleanHandle}`,
          },
        ],
      );
    } else if (data.jobType === 'ASSET_DELIVERY') {
      if (data.asset) {
        const resolvedAssetUrl = rewriteAssetUrl(data.asset.url);
        response = await sendButtonTemplateMessage(
          account.igUserId,
          accessToken,
          data.recipient,
          data.text,
          [
            {
              type: 'web_url',
              title: assetButtonLabel(data.asset.type),
              url: resolvedAssetUrl,
            },
          ],
        );
      } else {
        response = await sendTextMessage(account.igUserId, accessToken, data.recipient, data.text);
      }
    } else {
      response = await sendTextMessage(account.igUserId, accessToken, data.recipient, data.text);
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown Meta API error';
    const isMetaError = err instanceof MetaApiError;

    const maxAttempts = job.opts.attempts ?? 1;
    const isFinal = !isMetaError || !err.isRetryable || job.attemptsMade + 1 >= maxAttempts;

    if (isFinal) {
      await prisma.messageLog.create({
        data: {
          workspaceId: data.workspaceId,
          instagramAccountId: data.instagramAccountId,
          leadId: data.leadId,
          campaignId: data.campaignId,
          direction: MessageDirection.OUTGOING,
          eventType: mapJobTypeToEventType(data.jobType),
          payload: {
            text: data.text,
            recipient: data.recipient,
          } as Prisma.InputJsonValue,
          status: MessageStatus.FAILED,
          errorMessage,
        },
      });
    }

    if (isMetaError && !err.isRetryable) {
      throw new UnrecoverableError(errorMessage);
    }

    throw err;
  }

  // Record successful outbound message in MessageLog
  await prisma.messageLog.create({
    data: {
      workspaceId: data.workspaceId,
      instagramAccountId: data.instagramAccountId,
      leadId: data.leadId,
      campaignId: data.campaignId,
      direction: MessageDirection.OUTGOING,
      eventType: mapJobTypeToEventType(data.jobType),
      payload: {
        text: data.text,
        recipient: data.recipient,
        metaMessageId: response.message_id ?? null,
      } as Prisma.InputJsonValue,
      status: MessageStatus.SENT,
    },
  });

  if (data.jobType === 'ASSET_DELIVERY' && data.campaignId && data.leadId) {
    await prisma.$transaction([
      prisma.campaign.update({
        where: { id: data.campaignId },
        data: { sentCount: { increment: 1 } },
      }),
      prisma.lead.update({
        where: { id: data.leadId },
        data: {
          assetDelivered: true,
          lastInteractionAt: new Date(),
        },
      }),
    ]);
  }
}

export function startDmWorker(): Worker<OutboundDmJobData> {
  const worker = new Worker<OutboundDmJobData>(DM_QUEUE_NAME, dispatchDmJob, {
    connection: createRedisConnection(),
    concurrency: 10,
  });

  worker.on('failed', (job, err) => {
    console.error(`[dmWorker] Job ${job?.id ?? 'unknown'} failed:`, err.message);
  });

  return worker;
}

export { sendGenericTemplateMessage };
