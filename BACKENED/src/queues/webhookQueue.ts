import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { createRedisConnection, redis } from '../config/redis.js';

export const WEBHOOK_QUEUE_NAME = 'instaflow-webhooks';

export interface MetaWebhookPayload {
  object?: string;
  entry?: MetaWebhookEntry[];
}

export interface MetaWebhookEntry {
  id: string;
  time?: number;
  messaging?: MetaMessagingEvent[];
  changes?: MetaChangeEvent[];
}

export interface MetaMessagingEvent {
  sender?: { id: string };
  recipient?: { id: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    quick_reply?: { payload?: string };
  };
  postback?: {
    mid?: string;
    title?: string;
    payload?: string;
  };
}

export interface MetaChangeEvent {
  field: string;
  value: {
    id?: string;
    text?: string;
    from?: { id: string; username?: string };
    media?: { id: string; media_product_type?: string };
    parent_id?: string;
  };
}

export interface WebhookJobData {
  receivedAt: string;
  payload: MetaWebhookPayload;
}

export const webhookQueue = new Queue<WebhookJobData>(WEBHOOK_QUEUE_NAME, {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1000,
    },
    removeOnComplete: 500,
    removeOnFail: 500,
  },
});

/**
 * Returns true if the webhook event key was already processed within the TTL window.
 */
export async function isDuplicateWebhookEvent(dedupKey: string): Promise<boolean> {
  const result = await redis.set(
    `webhook:dedup:${dedupKey}`,
    '1',
    'EX',
    env.WEBHOOK_DEDUP_TTL_SECONDS,
    'NX',
  );
  return result !== 'OK';
}

