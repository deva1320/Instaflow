import { MessageDirection, MessageStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../config/prisma.js';
import { runRetentionCleanup } from '../jobs/retentionJob.js';

describe('DailyAnalytics Rollup & 7-Day Retention Cleanup', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rolls up pending MessageLog rows into DailyAnalytics before purging >7d logs', async () => {
    const oldDate = new Date(Date.now() - 10 * 86_400_000);
    const logs = [
      {
        id: 'log_1',
        workspaceId: 'ws_1',
        instagramAccountId: 'ig_1',
        campaignId: 'cmp_1',
        direction: MessageDirection.INCOMING,
        eventType: 'comment',
        status: MessageStatus.RECEIVED,
        payload: { text: 'LINK' },
        createdAt: oldDate,
      },
      {
        id: 'log_2',
        workspaceId: 'ws_1',
        instagramAccountId: 'ig_1',
        campaignId: 'cmp_1',
        direction: MessageDirection.INCOMING,
        eventType: 'postback',
        status: MessageStatus.RECEIVED,
        payload: { newFollowerGained: true },
        createdAt: oldDate,
      },
      {
        id: 'log_3',
        workspaceId: 'ws_1',
        instagramAccountId: 'ig_1',
        campaignId: 'cmp_1',
        direction: MessageDirection.OUTGOING,
        eventType: 'asset_delivery',
        status: MessageStatus.SENT,
        payload: {},
        createdAt: oldDate,
      },
      {
        id: 'log_4',
        workspaceId: 'ws_1',
        instagramAccountId: 'ig_1',
        campaignId: 'cmp_1',
        direction: MessageDirection.OUTGOING,
        eventType: 'asset_delivery',
        status: MessageStatus.FAILED,
        payload: {},
        createdAt: oldDate,
      },
    ];

    const upsertSpy = vi.fn().mockResolvedValue({});
    const updateManySpy = vi.fn().mockResolvedValue({ count: 4 });

    vi.spyOn(prisma.messageLog, 'findMany')
      .mockResolvedValueOnce(logs as never)
      .mockResolvedValueOnce([] as never);

    vi.spyOn(prisma, '$transaction').mockImplementation(async (fn: unknown) => {
      const tx = {
        dailyAnalytics: { upsert: upsertSpy },
        messageLog: { updateMany: updateManySpy },
      };
      return (fn as (client: typeof tx) => Promise<unknown>)(tx);
    });

    const deleteManySpy = vi
      .spyOn(prisma.messageLog, 'deleteMany')
      .mockResolvedValue({ count: 4 });

    const result = await runRetentionCleanup(7);

    expect(result).toEqual({ rolledUpMessages: 4, deletedLogs: 4 });
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          workspaceId: 'ws_1',
          instagramAccountId: 'ig_1',
          campaignId: 'cmp_1',
          dmsReceived: 1,
          newFollowersGained: 1,
          assetsDelivered: 1,
          failedDeliveries: 1,
        }),
      }),
    );
    expect(updateManySpy).toHaveBeenCalledWith({
      where: { id: { in: ['log_1', 'log_2', 'log_3', 'log_4'] } },
      data: { rolledUpAt: expect.any(Date) },
    });
    expect(deleteManySpy).toHaveBeenCalledWith({
      where: {
        createdAt: { lt: expect.any(Date) },
        rolledUpAt: { not: null },
      },
    });
  });
});

