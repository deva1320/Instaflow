import { MessageDirection, MessageStatus } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import { prisma } from '../config/prisma.js';
import { createRedisConnection } from '../config/redis.js';

export const RETENTION_QUEUE_NAME = 'instaflow-retention';
export const DEFAULT_RETENTION_DAYS = 7;

interface RollupBucket {
  workspaceId: string;
  instagramAccountId: string;
  campaignId: string;
  date: Date;
  dmsReceived: number;
  newFollowersGained: number;
  assetsDelivered: number;
  failedDeliveries: number;
}

function toUtcDateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Aggregates un-rolled MessageLog rows into DailyAnalytics per campaign/day,
 * then marks those MessageLog rows with rolledUpAt inside a transaction.
 */
export async function rollupPendingMessageLogs(batchSize = 1000): Promise<number> {
  let totalRolledUp = 0;

  while (true) {
    const pendingLogs = await prisma.messageLog.findMany({
      where: {
        rolledUpAt: null,
      },
      orderBy: { createdAt: 'asc' },
      take: batchSize,
      select: {
        id: true,
        workspaceId: true,
        instagramAccountId: true,
        campaignId: true,
        direction: true,
        eventType: true,
        status: true,
        payload: true,
        createdAt: true,
      },
    });

    if (pendingLogs.length === 0) {
      break;
    }

    const buckets = new Map<string, RollupBucket>();
    const logIds: string[] = [];

    for (const log of pendingLogs) {
      logIds.push(log.id);
      if (!log.campaignId) {
        continue;
      }

      const utcDate = toUtcDateOnly(log.createdAt);
      const bucketKey = `${log.campaignId}:${utcDate.toISOString().slice(0, 10)}`;
      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          workspaceId: log.workspaceId,
          instagramAccountId: log.instagramAccountId,
          campaignId: log.campaignId,
          date: utcDate,
          dmsReceived: 0,
          newFollowersGained: 0,
          assetsDelivered: 0,
          failedDeliveries: 0,
        };
        buckets.set(bucketKey, bucket);
      }

      if (
        log.direction === MessageDirection.INCOMING &&
        (log.eventType === 'dm' || log.eventType === 'comment' || log.eventType === 'story') &&
        log.status !== MessageStatus.SKIPPED_DUPLICATE
      ) {
        bucket.dmsReceived += 1;
      }

      const payloadObj =
        log.payload && typeof log.payload === 'object' && !Array.isArray(log.payload)
          ? (log.payload as Record<string, unknown>)
          : null;

      if (payloadObj?.newFollowerGained === true || log.eventType === 'follow_gained') {
        bucket.newFollowersGained += 1;
      }

      if (
        log.direction === MessageDirection.OUTGOING &&
        log.eventType === 'asset_delivery' &&
        log.status === MessageStatus.SENT
      ) {
        bucket.assetsDelivered += 1;
      }

      if (log.direction === MessageDirection.OUTGOING && log.status === MessageStatus.FAILED) {
        bucket.failedDeliveries += 1;
      }
    }

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      for (const bucket of buckets.values()) {
        if (
          bucket.dmsReceived === 0 &&
          bucket.newFollowersGained === 0 &&
          bucket.assetsDelivered === 0 &&
          bucket.failedDeliveries === 0
        ) {
          continue;
        }

        await tx.dailyAnalytics.upsert({
          where: {
            campaignId_date: {
              campaignId: bucket.campaignId,
              date: bucket.date,
            },
          },
          create: {
            workspaceId: bucket.workspaceId,
            instagramAccountId: bucket.instagramAccountId,
            campaignId: bucket.campaignId,
            date: bucket.date,
            dmsReceived: bucket.dmsReceived,
            newFollowersGained: bucket.newFollowersGained,
            assetsDelivered: bucket.assetsDelivered,
            failedDeliveries: bucket.failedDeliveries,
          },
          update: {
            dmsReceived: { increment: bucket.dmsReceived },
            newFollowersGained: { increment: bucket.newFollowersGained },
            assetsDelivered: { increment: bucket.assetsDelivered },
            failedDeliveries: { increment: bucket.failedDeliveries },
          },
        });
      }

      await tx.messageLog.updateMany({
        where: { id: { in: logIds } },
        data: { rolledUpAt: now },
      });
    });

    totalRolledUp += pendingLogs.length;

    if (pendingLogs.length < batchSize) {
      break;
    }
  }

  return totalRolledUp;
}

/**
 * Rolls up pending analytics first, then purges MessageLog entries older than
 * `retentionDays` (default: 7 days) so Lead and DailyAnalytics remain intact.
 */
export async function runRetentionCleanup(
  retentionDays = DEFAULT_RETENTION_DAYS,
): Promise<{ rolledUpMessages: number; deletedLogs: number }> {
  const rolledUpMessages = await rollupPendingMessageLogs();

  const cutoffDate = new Date(Date.now() - retentionDays * 86_400_000);

  const deleteResult = await prisma.messageLog.deleteMany({
    where: {
      createdAt: { lt: cutoffDate },
      rolledUpAt: { not: null },
    },
  });

  return {
    rolledUpMessages,
    deletedLogs: deleteResult.count,
  };
}

export function startRetentionScheduler(): {
  queue: Queue;
  worker: Worker;
} {
  const queue = new Queue(RETENTION_QUEUE_NAME, {
    connection: createRedisConnection(),
  });

  const worker = new Worker(
    RETENTION_QUEUE_NAME,
    async () => {
      const result = await runRetentionCleanup(DEFAULT_RETENTION_DAYS);
      console.info(
        `[retentionJob] Rolled up ${result.rolledUpMessages} logs, purged ${result.deletedLogs} logs older than ${DEFAULT_RETENTION_DAYS} days`,
      );
      return result;
    },
    {
      connection: createRedisConnection(),
      concurrency: 1,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[retentionJob] Job ${job?.id ?? 'unknown'} failed:`, err.message);
  });

  // Schedule repeatable cleanup every 6 hours
  void queue
    .upsertJobScheduler(
      'daily-analytics-and-7d-cleanup',
      { every: 6 * 60 * 60 * 1000 },
      { name: 'retention-cleanup', data: {} },
    )
    .catch((err) => {
      console.error('[retentionJob] Failed to register repeatable schedule:', err);
    });

  return { queue, worker };
}

// Allow running manually via `npm run db:cleanup`
const isDirectExecution =
  process.argv[1]?.replace(/\\/g, '/').endsWith('/retentionJob.ts') ||
  process.argv[1]?.replace(/\\/g, '/').endsWith('/retentionJob.js');

if (isDirectExecution) {
  runRetentionCleanup(DEFAULT_RETENTION_DAYS)
    .then((result) => {
      console.log('Retention cleanup complete:', result);
      return prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error('Retention cleanup failed:', err);
      await prisma.$disconnect();
      process.exit(1);
    });
}

