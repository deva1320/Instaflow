import '@fastify/jwt';
import { MessageDirection, MessageStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authGuard);

  app.get('/overview', async (request, reply) => {
    const query = request.query as {
      instagramAccountId?: string;
      days?: string;
    };

    const days = query.days ? Math.max(1, Math.min(365, Number(query.days) || 30)) : undefined;
    const sinceDate = days ? new Date(Date.now() - days * 86_400_000) : undefined;

    const whereScope = {
      workspaceId: request.user.workspaceId,
      ...(query.instagramAccountId ? { instagramAccountId: query.instagramAccountId } : {}),
    };

    const [dailyAgg, pendingLogs, totalLeads, campaigns] = await Promise.all([
      prisma.dailyAnalytics.aggregate({
        where: {
          ...whereScope,
          ...(sinceDate ? { date: { gte: sinceDate } } : {}),
        },
        _sum: {
          dmsReceived: true,
          newFollowersGained: true,
          assetsDelivered: true,
          failedDeliveries: true,
        },
      }),
      // Include un-rolled recent MessageLogs so real-time dashboard reflects immediate activity
      prisma.messageLog.findMany({
        where: {
          ...whereScope,
          rolledUpAt: null,
          campaignId: { not: null },
          ...(sinceDate ? { createdAt: { gte: sinceDate } } : {}),
        },
        select: {
          direction: true,
          eventType: true,
          status: true,
          payload: true,
        },
      }),
      prisma.lead.count({ where: whereScope }),
      prisma.campaign.findMany({
        where: whereScope,
        select: {
          id: true,
          reelTitle: true,
          reelThumbnailUrl: true,
          isActive: true,
          sentCount: true,
          triggerKeywords: true,
          matchAnyDm: true,
          asset: { select: { id: true, title: true, type: true } },
        },
        orderBy: { sentCount: 'desc' },
      }),
    ]);

    let pendingDms = 0;
    let pendingFollowers = 0;
    let pendingDelivered = 0;
    let pendingFailed = 0;

    for (const log of pendingLogs) {
      if (
        log.direction === MessageDirection.INCOMING &&
        (log.eventType === 'dm' || log.eventType === 'comment' || log.eventType === 'story') &&
        log.status !== MessageStatus.SKIPPED_DUPLICATE
      ) {
        pendingDms += 1;
      }
      const payloadObj =
        log.payload && typeof log.payload === 'object' && !Array.isArray(log.payload)
          ? (log.payload as Record<string, unknown>)
          : null;
      if (payloadObj?.newFollowerGained === true || log.eventType === 'follow_gained') {
        pendingFollowers += 1;
      }
      if (
        log.direction === MessageDirection.OUTGOING &&
        log.eventType === 'asset_delivery' &&
        log.status === MessageStatus.SENT
      ) {
        pendingDelivered += 1;
      }
      if (log.direction === MessageDirection.OUTGOING && log.status === MessageStatus.FAILED) {
        pendingFailed += 1;
      }
    }

    const totalDmsReceived = (dailyAgg._sum.dmsReceived ?? 0) + pendingDms;
    const newFollowersGained = (dailyAgg._sum.newFollowersGained ?? 0) + pendingFollowers;
    const assetsDelivered = (dailyAgg._sum.assetsDelivered ?? 0) + pendingDelivered;
    const failedDeliveries = (dailyAgg._sum.failedDeliveries ?? 0) + pendingFailed;

    const followConversionRate =
      totalDmsReceived > 0
        ? Number(((newFollowersGained / totalDmsReceived) * 100).toFixed(1))
        : 0;

    const dailySeries = await prisma.dailyAnalytics.findMany({
      where: {
        ...whereScope,
        ...(sinceDate ? { date: { gte: sinceDate } } : {}),
      },
      orderBy: { date: 'asc' },
      select: {
        date: true,
        campaignId: true,
        dmsReceived: true,
        newFollowersGained: true,
        assetsDelivered: true,
        failedDeliveries: true,
      },
    });

    return reply.send({
      kpis: {
        totalDmsReceived,
        newFollowersGained,
        assetsDelivered,
        failedDeliveries,
        followConversionRate,
        activeCampaigns: campaigns.filter((c) => c.isActive).length,
        totalCampaigns: campaigns.length,
        totalLeads,
      },
      dailySeries,
      campaigns,
    });
  });
}
