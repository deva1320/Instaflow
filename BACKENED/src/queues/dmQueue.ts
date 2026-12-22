import { Queue } from 'bullmq';
import { createRedisConnection } from '../config/redis.js';

export const DM_QUEUE_NAME = 'instaflow-outbound-dm';

export type OutboundDmJobType =
  | 'FOLLOW_GATE'
  | 'RETRY_FOLLOW'
  | 'ASSET_DELIVERY'
  | 'MANUAL_REPLY';

export interface OutboundDmJobData {
  jobType: OutboundDmJobType;
  workspaceId: string;
  instagramAccountId: string;
  igUserId: string;
  leadId?: string;
  campaignId?: string;
  commentId?: string;
  recipient: {
    id?: string;
    comment_id?: string;
  };
  text: string;
  creatorHandle?: string;
  isFollowing?: boolean;
  asset?: {
    id: string;
    title: string;
    type: 'PDF' | 'VIDEO' | 'URL' | 'IMAGE';
    url: string;
  };
}

export const dmQueue = new Queue<OutboundDmJobData>(DM_QUEUE_NAME, {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 3000,
    },
    removeOnComplete: 1000,
    removeOnFail: 1000,
  },
});
