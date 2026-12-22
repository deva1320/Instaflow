import '@fastify/jwt';
import { MessageDirection, MessageStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';
import { dmQueue } from '../queues/dmQueue.js';

const replySchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildLeadWhere(
  workspaceId: string,
  query: {
    status?: string;
    isFollowing?: string;
    assetDelivered?: string;
    campaignId?: string;
    instagramAccountId?: string;
    search?: string;
  },
) {
  const isFollowingFilter =
    query.isFollowing === 'true' || query.status === 'following'
      ? true
      : query.isFollowing === 'false' || query.status === 'pending'
        ? false
        : undefined;

  const assetDeliveredFilter =
    query.assetDelivered === 'true'
      ? true
      : query.assetDelivered === 'false'
        ? false
        : undefined;

  return {
    workspaceId,
    ...(isFollowingFilter !== undefined ? { isFollowing: isFollowingFilter } : {}),
    ...(assetDeliveredFilter !== undefined ? { assetDelivered: assetDeliveredFilter } : {}),
    ...(query.campaignId ? { lastCampaignId: query.campaignId } : {}),
    ...(query.instagramAccountId ? { instagramAccountId: query.instagramAccountId } : {}),
    ...(query.search
      ? {
          OR: [
            { username: { contains: query.search, mode: 'insensitive' as const } },
            { fullName: { contains: query.search, mode: 'insensitive' as const } },
            { igScopedId: { contains: query.search } },
          ],
        }
      : {}),
  };
}

export async function leadRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authGuard);

  app.get('/', async (request, reply) => {
    const query = request.query as {
      status?: string;
      isFollowing?: string;
      assetDelivered?: string;
      campaignId?: string;
      instagramAccountId?: string;
      search?: string;
      page?: string;
      limit?: string;
    };

    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 50) || 50));
    const skip = (page - 1) * limit;

    const where = buildLeadWhere(request.user.workspaceId, query);

    const [total, rawLeads, campaigns] = await Promise.all([
      prisma.lead.count({ where }),
      prisma.lead.findMany({
        where,
        include: {
          instagramAccount: { select: { id: true, username: true } },
        },
        orderBy: { lastInteractionAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.campaign.findMany({
        where: { workspaceId: request.user.workspaceId },
        select: { id: true, reelTitle: true },
      }),
    ]);

    const campaignTitleMap = new Map(campaigns.map((c) => [c.id, c.reelTitle]));
    const leads = rawLeads.map((lead) => ({
      ...lead,
      campaignTitle: lead.lastCampaignId ? campaignTitleMap.get(lead.lastCampaignId) ?? null : null,
    }));

    return reply.send({
      leads,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  });

  app.get('/export', async (request, reply) => {
    const query = request.query as {
      status?: string;
      isFollowing?: string;
      assetDelivered?: string;
      campaignId?: string;
      instagramAccountId?: string;
      search?: string;
    };

    const where = buildLeadWhere(request.user.workspaceId, query);

    const [leads, campaigns] = await Promise.all([
      prisma.lead.findMany({
        where,
        orderBy: { lastInteractionAt: 'desc' },
      }),
      prisma.campaign.findMany({
        where: { workspaceId: request.user.workspaceId },
        select: { id: true, reelTitle: true },
      }),
    ]);

    const campaignTitleMap = new Map(campaigns.map((c) => [c.id, c.reelTitle]));

    const headers = [
      'Username',
      'Full Name',
      'IGScopedId',
      'Source',
      'Reel / Campaign',
      'Follow Status',
      'Asset Delivered',
      'Last Interaction At',
    ];

    const rows = leads.map((lead) =>
      [
        lead.username ? `@${lead.username}` : lead.igScopedId,
        lead.fullName ?? '',
        lead.igScopedId,
        lead.source,
        (lead.lastCampaignId ? campaignTitleMap.get(lead.lastCampaignId) : null) ?? '',
        lead.isFollowing ? 'Following' : 'Pending Follow',
        lead.assetDelivered ? 'Yes' : 'No',
        lead.lastInteractionAt.toISOString(),
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="kreactive-konect-leads.csv"')
      .send(csv);
  });

  app.get('/:id/messages', async (request, reply) => {
    const { id } = request.params as { id: string };
    const lead = await prisma.lead.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
    });

    if (!lead) {
      return reply.status(404).send({ error: 'NotFound', message: 'Lead not found' });
    }

    const messages = await prisma.messageLog.findMany({
      where: { leadId: lead.id },
      orderBy: { createdAt: 'asc' },
    });

    return reply.send({ lead, messages });
  });

  app.post('/:id/reply', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = replySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const lead = await prisma.lead.findFirst({
      where: { id, workspaceId: request.user.workspaceId },
      include: { instagramAccount: true },
    });

    if (!lead) {
      return reply.status(404).send({ error: 'NotFound', message: 'Lead not found' });
    }

    if (!lead.instagramAccount.isConnected) {
      return reply.status(400).send({
        error: 'AccountDisconnected',
        message: 'Connect the Instagram account before sending replies',
      });
    }

    await dmQueue.add('manual-reply', {
      jobType: 'MANUAL_REPLY',
      workspaceId: lead.workspaceId,
      instagramAccountId: lead.instagramAccountId,
      igUserId: lead.instagramAccount.igUserId,
      leadId: lead.id,
      campaignId: lead.lastCampaignId ?? undefined,
      recipient: { id: lead.igScopedId },
      text: parsed.data.message,
      creatorHandle: lead.instagramAccount.username,
    });

    return reply.status(202).send({
      queued: true,
      direction: MessageDirection.OUTGOING,
      eventType: 'manual_reply',
      status: MessageStatus.QUEUED,
      content: parsed.data.message,
    });
  });
}
