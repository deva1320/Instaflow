import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { redis } from './config/redis.js';
import { startRetentionScheduler } from './jobs/retentionJob.js';
import { dmQueue } from './queues/dmQueue.js';
import { webhookQueue } from './queues/webhookQueue.js';
import { analyticsRoutes } from './routes/analytics.js';
import { assetRoutes } from './routes/assets.js';
import { authRoutes } from './routes/auth.js';
import { campaignRoutes } from './routes/campaigns.js';
import { instagramRoutes } from './routes/instagram.js';
import { leadRoutes } from './routes/leads.js';
import { webhookRoutes } from './routes/webhooks.js';
import { ensureLocalUploadsDir, LOCAL_UPLOADS_DIR } from './services/storage.js';
import { startDmWorker } from './workers/dmWorker.js';
import { startWebhookWorker } from './workers/webhookWorker.js';

const UPLOAD_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

const INLINE_PREVIEW_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
  '.m4v',
  '.txt',
]);

const ATTACHMENT_DOWNLOAD_EXTENSIONS = new Set(['.docx', '.xlsx', '.zip', '.csv']);

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin || env.corsOriginList.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(jwt, {
    secret: env.JWT_SECRET,
  });

  await app.register(multipart, {
    limits: {
      fileSize: env.UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024,
      files: 1,
    },
  });

  await ensureLocalUploadsDir();
  await app.register(fastifyStatic, {
    root: LOCAL_UPLOADS_DIR,
    prefix: '/uploads/',
    decorateReply: false,
    setHeaders: (res, filePath) => {
      const extMatch = /\.[^.]+$/.exec(filePath);
      const ext = extMatch ? extMatch[0].toLowerCase() : '';
      const contentType = UPLOAD_CONTENT_TYPES[ext];
      if (contentType) {
        res.setHeader('Content-Type', contentType);
      }
      if (INLINE_PREVIEW_EXTENSIONS.has(ext)) {
        res.setHeader('Content-Disposition', 'inline');
      } else if (ATTACHMENT_DOWNLOAD_EXTENSIONS.has(ext)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
  });

  app.get('/health', async (_request, reply) => {
    const checks: Record<string, string> = {
      status: 'ok',
      postgres: 'ok',
      redis: 'ok',
    };

    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      checks.postgres = 'error';
      checks.status = 'degraded';
    }

    try {
      const pong = await redis.ping();
      if (pong !== 'PONG') {
        checks.redis = 'error';
        checks.status = 'degraded';
      }
    } catch {
      checks.redis = 'error';
      checks.status = 'degraded';
    }

    return reply.code(checks.status === 'ok' ? 200 : 503).send(checks);
  });

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(instagramRoutes, { prefix: '/api/instagram' });
  await app.register(campaignRoutes, { prefix: '/api/campaigns' });
  await app.register(assetRoutes, { prefix: '/api/assets' });
  await app.register(webhookRoutes, { prefix: '/api/webhooks' });
  await app.register(leadRoutes, { prefix: '/api/leads' });
  await app.register(analyticsRoutes, { prefix: '/api/analytics' });

  return app;
}

async function start(): Promise<void> {
  const app = await buildApp();
  const shouldStartWorkers = process.env.DISABLE_WORKERS !== 'true';
  const webhookWorker = shouldStartWorkers ? startWebhookWorker() : null;
  const dmWorker = shouldStartWorkers ? startDmWorker() : null;
  const retention = shouldStartWorkers ? startRetentionScheduler() : null;

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info(`Received ${signal}, shutting down gracefully...`);

    await Promise.allSettled([
      app.close(),
      webhookWorker?.close(),
      dmWorker?.close(),
      retention?.worker.close(),
      retention?.queue.close(),
      webhookQueue.close(),
      dmQueue.close(),
      redis.quit(),
      prisma.$disconnect(),
    ]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
}

if (env.NODE_ENV !== 'test') {
  start().catch((err) => {
    console.error('Failed to start Kreactive Konect backend:', err);
    process.exit(1);
  });
}
