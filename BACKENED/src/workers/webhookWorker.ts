import {
  LeadSource,
  MessageDirection,
  MessageStatus,
  Prisma,
  type Asset,
  type Campaign,
  type InstagramAccount,
} from '@prisma/client';
import { Worker, type Job } from 'bullmq';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { createRedisConnection } from '../config/redis.js';
import { dmQueue } from '../queues/dmQueue.js';
import {
  isDuplicateWebhookEvent,
  WEBHOOK_QUEUE_NAME,
  type MetaChangeEvent,
  type MetaMessagingEvent,
  type MetaWebhookPayload,
  type WebhookJobData,
} from '../queues/webhookQueue.js';
import {
  checkUserFollowStatus,
  pickRandomPublicCommentReply,
  sendButtonTemplateMessage,
  sendFollowGateMessage,
  sendPublicCommentReply,
  sendTextMessage,
} from '../services/metaApi.js';
import { rewriteAssetUrl } from '../services/storage.js';
import { decryptToken } from '../utils/crypto.js';

type CampaignWithAsset = Campaign & { asset: Asset };

export function matchesCampaignKeywords(
  text: string | undefined,
  keywords: string[],
  matchAnyDm: boolean,
): boolean {
  if (matchAnyDm) {
    return true;
  }
  if (!text) {
    return false;
  }
  const normalizedText = text.trim().toLowerCase();
  if (!normalizedText) {
    return false;
  }

  return keywords.some((kw) => {
    const clean = kw.trim().toLowerCase();
    if (!clean) return false;
    if (clean.includes(' ')) {
      return normalizedText.includes(clean);
    }
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|\\b|\\s)${escaped}(\\b|\\s|$|[!?.,])`, 'i').test(normalizedText);
  });
}

export function formatIntroMessage(
  template: string,
  creatorName: string,
  asset?: Asset | null,
): string {
  const assetLabel =
    asset?.type === 'PDF'
      ? 'PDF'
      : asset?.type === 'VIDEO'
        ? 'video'
        : asset?.type === 'IMAGE'
          ? 'image'
          : 'product link';

  return template
    .replace(/\[Creator Name\]|\{\{creator_name\}\}/gi, creatorName)
    .replace(/\[product\/video\/PDF\]|\{\{asset_type\}\}/gi, assetLabel);
}

async function upsertLeadAndCheckFollow(params: {
  account: InstagramAccount;
  igScopedId: string;
  campaignId: string;
  source: LeadSource;
  fallbackUsername?: string;
  skipFollowCheckFailure?: boolean;
}) {
  const accessToken = decryptToken(params.account.encryptedAccessToken);
  let followInfo: {
    name?: string;
    username?: string;
    isFollowing: boolean;
  } = {
    username: params.fallbackUsername,
    isFollowing: false,
  };

  try {
    followInfo = await checkUserFollowStatus(params.igScopedId, accessToken);
  } catch (err) {
    if (!params.skipFollowCheckFailure) {
      throw err;
    }
    console.warn(
      '[webhookWorker] Pre-DM follow check failed for commenter (continuing with Private Reply):',
      err instanceof Error ? err.message : err,
    );
  }

  const now = new Date();

  const existingLead = await prisma.lead.findUnique({
    where: {
      instagramAccountId_igScopedId: {
        instagramAccountId: params.account.id,
        igScopedId: params.igScopedId,
      },
    },
  });

  const newlyBecameFollower =
    Boolean(existingLead && !existingLead.isFollowing && followInfo.isFollowing) ||
    Boolean(!existingLead && followInfo.isFollowing && params.source !== LeadSource.DM);

  const lead = await prisma.lead.upsert({
    where: {
      instagramAccountId_igScopedId: {
        instagramAccountId: params.account.id,
        igScopedId: params.igScopedId,
      },
    },
    create: {
      workspaceId: params.account.workspaceId,
      instagramAccountId: params.account.id,
      igScopedId: params.igScopedId,
      username: followInfo.username ?? params.fallbackUsername,
      fullName: followInfo.name,
      isFollowing: followInfo.isFollowing,
      lastCampaignId: params.campaignId,
      source: params.source,
      lastInteractionAt: now,
    },
    update: {
      lastCampaignId: params.campaignId,
      username: followInfo.username ?? params.fallbackUsername ?? existingLead?.username,
      fullName: followInfo.name ?? existingLead?.fullName,
      isFollowing: followInfo.isFollowing,
      lastInteractionAt: now,
    },
  });

  return {
    lead,
    isFollowing: followInfo.isFollowing,
    newlyBecameFollower,
  };
}

async function enqueueCampaignGateOrDelivery(params: {
  account: InstagramAccount;
  campaign: CampaignWithAsset;
  leadId: string;
  isFollowing: boolean;
  recipient: { id?: string; comment_id?: string };
  commentId?: string;
}): Promise<void> {
  const { account, campaign, leadId, isFollowing, recipient, commentId } = params;
  const creatorName = account.name || account.username;

  if (!campaign.followGateEnabled) {
    await dmQueue.add('asset-delivery', {
      jobType: 'ASSET_DELIVERY',
      workspaceId: account.workspaceId,
      instagramAccountId: account.id,
      igUserId: account.igUserId,
      leadId,
      campaignId: campaign.id,
      commentId,
      recipient,
      text: campaign.deliveryMessage,
      creatorHandle: account.username,
      asset: {
        id: campaign.asset.id,
        title: campaign.asset.title,
        type: campaign.asset.type,
        url: rewriteAssetUrl(campaign.asset.url),
      },
    });
    return;
  }

  const introText = formatIntroMessage(campaign.introMessage, creatorName, campaign.asset);

  await dmQueue.add('follow-gate', {
    jobType: 'FOLLOW_GATE',
    workspaceId: account.workspaceId,
    instagramAccountId: account.id,
    igUserId: account.igUserId,
    leadId,
    campaignId: campaign.id,
    commentId,
    recipient,
    text: introText,
    creatorHandle: account.username,
    isFollowing,
  });
}

async function findMatchingCampaignForComment(
  accountId: string,
  mediaId: string,
  commentText: string,
): Promise<CampaignWithAsset | null> {
  const activeCampaigns = await prisma.campaign.findMany({
    where: {
      instagramAccountId: accountId,
      isActive: true,
      OR: [{ reelId: mediaId }, { reelId: null }],
    },
    include: { asset: true },
    orderBy: { updatedAt: 'desc' },
  });

  // Prefer Reel-specific campaigns over account-wide fallback campaigns
  const sorted = activeCampaigns.sort((a, b) => {
    if (a.reelId && !b.reelId) return -1;
    if (!a.reelId && b.reelId) return 1;
    return 0;
  });

  return (
    sorted.find((c) =>
      matchesCampaignKeywords(commentText, c.triggerKeywords, c.matchAnyDm),
    ) ?? null
  );
}

export async function handleCommentChange(
  account: InstagramAccount,
  change: MetaChangeEvent,
): Promise<void> {
  const value = change.value;
  const commentId = value.id;
  const commentText = value.text ?? '';
  const fromId = value.from?.id;
  const mediaId = value.media?.id;

  if (!commentId || !fromId || !mediaId) {
    console.info('[webhookWorker] Skipped comment: missing commentId, from.id, or media.id', {
      commentId,
      fromId,
      mediaId,
    });
    return;
  }

  const ownAccountId = process.env.IG_BUSINESS_ACCOUNT_ID || env.IG_BUSINESS_ACCOUNT_ID || '17841474207597008';
  if (fromId === account.igUserId || fromId === '17841474207597008' || fromId === ownAccountId) {
    console.info(
      `[webhookWorker] Skipped comment ${commentId}: authored by connected account (${fromId})`,
    );
    return;
  }

  const externalEventId = `comment:${account.igUserId}:${commentId}`;
  if (await isDuplicateWebhookEvent(externalEventId)) {
    console.info(`[webhookWorker] Skipped comment ${commentId}: duplicate Redis event ${externalEventId}`);
    return;
  }

  const campaign = await findMatchingCampaignForComment(account.id, mediaId, commentText);

  // Enforce Meta's 1-private-reply-per-comment limit via unique commentId in MessageLog
  let messageLogId: string;
  try {
    const log = await prisma.messageLog.create({
      data: {
        workspaceId: account.workspaceId,
        instagramAccountId: account.id,
        campaignId: campaign?.id ?? null,
        direction: MessageDirection.INCOMING,
        eventType: 'comment',
        externalEventId,
        commentId,
        payload: value as unknown as Prisma.InputJsonValue,
        status: campaign ? MessageStatus.RECEIVED : MessageStatus.SKIPPED_DUPLICATE,
      },
    });
    messageLogId = log.id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      console.info(
        `[webhookWorker] Skipped comment ${commentId}: private reply already logged in PostgreSQL`,
      );
      return;
    }
    throw err;
  }

  if (!campaign) {
    console.info('[webhookWorker] Skipped comment reply: no active/published campaign matched', {
      igUserId: account.igUserId,
      mediaId,
      commentText,
    });
    return;
  }

  const { lead, isFollowing } = await upsertLeadAndCheckFollow({
    account,
    igScopedId: fromId,
    campaignId: campaign.id,
    source: LeadSource.COMMENT,
    fallbackUsername: value.from?.username,
    skipFollowCheckFailure: true,
  });

  await prisma.messageLog.update({
    where: { id: messageLogId },
    data: { leadId: lead.id },
  });

  // Immediately send both the Private Reply DM and randomized Public Comment Reply
  const accessToken = decryptToken(account.encryptedAccessToken);
  const creatorName = account.name || account.username;
  const recipient = { comment_id: commentId };
  const publicReplyText = pickRandomPublicCommentReply();

  const sendPrivateReplyTask = async () => {
    try {
      if (!campaign.followGateEnabled) {
        const response = campaign.asset
          ? await sendButtonTemplateMessage(
              account.igUserId,
              accessToken,
              recipient,
              campaign.deliveryMessage,
              [
                {
                  type: 'web_url',
                  title:
                    campaign.asset.type === 'PDF'
                      ? 'Open PDF'
                      : campaign.asset.type === 'VIDEO'
                        ? 'Watch video'
                        : campaign.asset.type === 'IMAGE'
                          ? 'View image'
                          : 'Open link',
                  url: rewriteAssetUrl(campaign.asset.url),
                },
              ],
            )
          : await sendTextMessage(account.igUserId, accessToken, recipient, campaign.deliveryMessage);

        await prisma.$transaction([
          prisma.messageLog.create({
            data: {
              workspaceId: account.workspaceId,
              instagramAccountId: account.id,
              leadId: lead.id,
              campaignId: campaign.id,
              direction: MessageDirection.OUTGOING,
              eventType: 'asset_delivery',
              payload: {
                text: campaign.deliveryMessage,
                recipient,
                metaMessageId: response.message_id ?? null,
              } as Prisma.InputJsonValue,
              status: MessageStatus.SENT,
            },
          }),
          prisma.campaign.update({
            where: { id: campaign.id },
            data: { sentCount: { increment: 1 } },
          }),
          prisma.lead.update({
            where: { id: lead.id },
            data: { assetDelivered: true, lastInteractionAt: new Date() },
          }),
        ]);
        return;
      }

      const introText = formatIntroMessage(campaign.introMessage, creatorName, campaign.asset);
      const response = await sendFollowGateMessage({
        igUserId: account.igUserId,
        accessToken,
        recipient,
        introText,
        isFollowing,
        campaignId: campaign.id,
        creatorHandle: account.username,
      });

      await prisma.messageLog.create({
        data: {
          workspaceId: account.workspaceId,
          instagramAccountId: account.id,
          leadId: lead.id,
          campaignId: campaign.id,
          direction: MessageDirection.OUTGOING,
          eventType: 'follow_gate',
          payload: {
            text: introText,
            recipient,
            metaMessageId: response.message_id ?? null,
          } as Prisma.InputJsonValue,
          status: MessageStatus.SENT,
        },
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown Meta API error';
      console.error(
        `[webhookWorker] Failed immediate comment Private Reply for comment ${commentId}:`,
        err,
      );

      await prisma.messageLog.create({
        data: {
          workspaceId: account.workspaceId,
          instagramAccountId: account.id,
          leadId: lead.id,
          campaignId: campaign.id,
          direction: MessageDirection.OUTGOING,
          eventType: campaign.followGateEnabled ? 'follow_gate' : 'asset_delivery',
          payload: { recipient } as Prisma.InputJsonValue,
          status: MessageStatus.FAILED,
          errorMessage,
        },
      });
      throw err;
    }
  };

  const sendPublicReplyTask = async () => {
    try {
      const publicReplyRes = await sendPublicCommentReply(commentId, accessToken, publicReplyText);
      await prisma.messageLog.create({
        data: {
          workspaceId: account.workspaceId,
          instagramAccountId: account.id,
          leadId: lead.id,
          campaignId: campaign.id,
          direction: MessageDirection.OUTGOING,
          eventType: 'public_comment_reply',
          payload: {
            commentId,
            text: publicReplyText,
            metaReplyId: publicReplyRes.id ?? null,
          } as Prisma.InputJsonValue,
          status: MessageStatus.SENT,
        },
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown Meta API error';
      console.error(
        `[webhookWorker] Failed public comment reply for comment ${commentId}:`,
        err,
      );
      await prisma.messageLog.create({
        data: {
          workspaceId: account.workspaceId,
          instagramAccountId: account.id,
          leadId: lead.id,
          campaignId: campaign.id,
          direction: MessageDirection.OUTGOING,
          eventType: 'public_comment_reply',
          payload: {
            commentId,
            text: publicReplyText,
          } as Prisma.InputJsonValue,
          status: MessageStatus.FAILED,
          errorMessage,
        },
      });
      throw err;
    }
  };

  const [privateResult, publicResult] = await Promise.allSettled([
    sendPrivateReplyTask(),
    sendPublicReplyTask(),
  ]);

  if (privateResult.status === 'rejected') {
    throw privateResult.reason;
  }
  if (publicResult.status === 'rejected') {
    throw publicResult.reason;
  }
}

async function handleDirectMessageEvent(
  account: InstagramAccount,
  event: MetaMessagingEvent,
): Promise<void> {
  const senderIgsid = event.sender?.id;
  const message = event.message;
  if (!senderIgsid || !message) {
    console.info('[webhookWorker] Skipped DM: missing sender.id or message object', {
      senderIgsid,
      hasMessage: Boolean(message),
    });
    return;
  }

  if (message.is_echo) {
    console.info(`[webhookWorker] Skipped DM: isEcho event (mid=${message.mid ?? 'unknown'})`);
    return;
  }

  if (senderIgsid === account.igUserId) {
    console.info(
      `[webhookWorker] Skipped DM: sender (${senderIgsid}) matches creator igUserId (${account.igUserId})`,
    );
    return;
  }

  const messageId = message.mid ?? `${senderIgsid}:${event.timestamp ?? Date.now()}`;
  const externalEventId = `dm:${account.igUserId}:${messageId}`;
  if (await isDuplicateWebhookEvent(externalEventId)) {
    console.info(`[webhookWorker] Skipped DM: duplicate event ${externalEventId}`);
    return;
  }

  const text = message.text ?? '';

  const activeCampaigns = await prisma.campaign.findMany({
    where: {
      instagramAccountId: account.id,
      isActive: true,
    },
    include: { asset: true },
    orderBy: { updatedAt: 'desc' },
  });

  const matched =
    activeCampaigns.find(
      (c) => !c.matchAnyDm && matchesCampaignKeywords(text, c.triggerKeywords, false),
    ) ?? activeCampaigns.find((c) => c.matchAnyDm);

  if (!matched) {
    const reason =
      activeCampaigns.length === 0
        ? 'No active/published campaigns found for this Instagram account'
        : 'Trigger keyword mismatch and triggerOnAnyDm (matchAnyDm) is false across all active campaigns';
    console.info(
      `[webhookWorker] Skipped DM auto-reply (${reason}):`,
      JSON.stringify(
        {
          igUserId: account.igUserId,
          username: account.username,
          senderIgsid,
          messageText: text,
          activeCampaigns: activeCampaigns.map((c) => ({
            id: c.id,
            reelTitle: c.reelTitle,
            triggerKeywords: c.triggerKeywords,
            matchAnyDm: c.matchAnyDm,
          })),
        },
        null,
        2,
      ),
    );

    const existingLead = await prisma.lead.findUnique({
      where: {
        instagramAccountId_igScopedId: {
          instagramAccountId: account.id,
          igScopedId: senderIgsid,
        },
      },
    });
    if (existingLead) {
      try {
        await prisma.messageLog.create({
          data: {
            workspaceId: account.workspaceId,
            instagramAccountId: account.id,
            leadId: existingLead.id,
            direction: MessageDirection.INCOMING,
            eventType: 'dm',
            externalEventId,
            payload: event as unknown as Prisma.InputJsonValue,
            status: MessageStatus.RECEIVED,
          },
        });
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
          throw err;
        }
      }
    }
    return;
  }

  const { lead, isFollowing } = await upsertLeadAndCheckFollow({
    account,
    igScopedId: senderIgsid,
    campaignId: matched.id,
    source: LeadSource.DM,
  });

  try {
    await prisma.messageLog.create({
      data: {
        workspaceId: account.workspaceId,
        instagramAccountId: account.id,
        leadId: lead.id,
        campaignId: matched.id,
        direction: MessageDirection.INCOMING,
        eventType: 'dm',
        externalEventId,
        payload: event as unknown as Prisma.InputJsonValue,
        status: MessageStatus.RECEIVED,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      console.info(`[webhookWorker] Skipped DM: duplicate externalEventId ${externalEventId} in DB`);
      return;
    }
    throw err;
  }

  await enqueueCampaignGateOrDelivery({
    account,
    campaign: matched,
    leadId: lead.id,
    isFollowing,
    recipient: { id: senderIgsid },
  });
}

async function handlePostbackEvent(
  account: InstagramAccount,
  event: MetaMessagingEvent,
): Promise<void> {
  const senderIgsid = event.sender?.id;
  const postback = event.postback;
  const payload = postback?.payload;
  if (!senderIgsid || !postback || !payload) {
    console.info('[webhookWorker] Skipped postback: missing sender.id, postback, or payload');
    return;
  }

  const postbackId = postback.mid ?? `${senderIgsid}:${event.timestamp ?? Date.now()}:${payload}`;
  const externalEventId = `postback:${account.igUserId}:${postbackId}`;
  if (await isDuplicateWebhookEvent(externalEventId)) {
    console.info(`[webhookWorker] Skipped postback: duplicate event ${externalEventId}`);
    return;
  }

  if (!payload.startsWith('CHECK_FOLLOW:')) {
    console.info(`[webhookWorker] Skipped postback: unrecognized payload "${payload}"`);
    return;
  }

  const campaignId = payload.slice('CHECK_FOLLOW:'.length).trim();
  if (!campaignId) {
    console.info('[webhookWorker] Skipped postback: missing campaignId in CHECK_FOLLOW payload');
    return;
  }

  const campaign = await prisma.campaign.findFirst({
    where: {
      id: campaignId,
      instagramAccountId: account.id,
    },
    include: { asset: true },
  });

  if (!campaign) {
    console.info(
      `[webhookWorker] Skipped postback: campaign "${campaignId}" not found for account ${account.igUserId}`,
    );
    return;
  }

  const { lead, isFollowing, newlyBecameFollower } = await upsertLeadAndCheckFollow({
    account,
    igScopedId: senderIgsid,
    campaignId: campaign.id,
    source: LeadSource.DM,
  });

  try {
    await prisma.messageLog.create({
      data: {
        workspaceId: account.workspaceId,
        instagramAccountId: account.id,
        leadId: lead.id,
        campaignId: campaign.id,
        direction: MessageDirection.INCOMING,
        eventType: 'postback',
        externalEventId,
        payload: {
          title: postback.title ?? null,
          payload,
          newFollowerGained: newlyBecameFollower,
        } as Prisma.InputJsonValue,
        status: MessageStatus.RECEIVED,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return;
    }
    throw err;
  }

  if (isFollowing) {
    await dmQueue.add('asset-delivery', {
      jobType: 'ASSET_DELIVERY',
      workspaceId: account.workspaceId,
      instagramAccountId: account.id,
      igUserId: account.igUserId,
      leadId: lead.id,
      campaignId: campaign.id,
      recipient: { id: senderIgsid },
      text: campaign.deliveryMessage,
      creatorHandle: account.username,
      asset: {
        id: campaign.asset.id,
        title: campaign.asset.title,
        type: campaign.asset.type,
        url: rewriteAssetUrl(campaign.asset.url),
      },
    });
    return;
  }

  await dmQueue.add('retry-follow', {
    jobType: 'RETRY_FOLLOW',
    workspaceId: account.workspaceId,
    instagramAccountId: account.id,
    igUserId: account.igUserId,
    leadId: lead.id,
    campaignId: campaign.id,
    recipient: { id: senderIgsid },
    text: campaign.retryFollowMessage,
    creatorHandle: account.username,
    isFollowing: false,
  });
}

/**
 * Processes `changes` entries where `field === "comments"` immediately inside the webhook handler.
 */
export async function processImmediateCommentChanges(payload: MetaWebhookPayload): Promise<void> {
  if (!payload.entry?.length) {
    return;
  }

  for (const entry of payload.entry) {
    const commentChanges = entry.changes?.filter((c) => c.field === 'comments') ?? [];
    if (commentChanges.length === 0) {
      continue;
    }

    const account = await prisma.instagramAccount.findFirst({
      where: {
        igUserId: entry.id,
        isConnected: true,
      },
    });

    if (!account) {
      console.warn(
        `[webhookWorker] Skipped immediate comment changes: no connected InstagramAccount found with igUserId="${entry.id}"`,
      );
      continue;
    }

    for (const change of commentChanges) {
      await handleCommentChange(account, change);
    }
  }
}

async function processWebhookJob(job: Job<WebhookJobData>): Promise<void> {
  const { payload } = job.data;
  if (!payload.entry?.length) {
    console.info('[webhookWorker] Skipped webhook job: payload.entry is empty');
    return;
  }

  for (const entry of payload.entry) {
    const account = await prisma.instagramAccount.findFirst({
      where: {
        igUserId: entry.id,
        isConnected: true,
      },
    });

    if (!account) {
      console.warn(
        `[webhookWorker] Skipped webhook entry: no connected InstagramAccount found with igUserId="${entry.id}"`,
      );
      continue;
    }

    if (entry.changes?.length) {
      for (const change of entry.changes) {
        if (change.field === 'comments') {
          await handleCommentChange(account, change);
        }
      }
    }

    if (entry.messaging?.length) {
      for (const event of entry.messaging) {
        if (event.postback) {
          await handlePostbackEvent(account, event);
        } else if (event.message) {
          await handleDirectMessageEvent(account, event);
        }
      }
    }
  }
}

export function startWebhookWorker(): Worker<WebhookJobData> {
  const worker = new Worker<WebhookJobData>(WEBHOOK_QUEUE_NAME, processWebhookJob, {
    connection: createRedisConnection(),
    concurrency: 10,
  });

  worker.on('failed', (job, err) => {
    console.error(`[webhookWorker] Job ${job?.id ?? 'unknown'} failed:`, err.message);
  });

  return worker;
}
