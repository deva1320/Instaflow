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
import {
  ensureAssetBlobTable,
  ensureLocalUploadsDir,
  getUploadResponseHeaders,
  LOCAL_UPLOADS_DIR,
  readStoredLocalBlob,
} from './services/storage.js';
import { startDmWorker } from './workers/dmWorker.js';
import { startWebhookWorker } from './workers/webhookWorker.js';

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
  await app.register(
    async (uploadsApp) => {
      await uploadsApp.register(fastifyStatic, {
        root: LOCAL_UPLOADS_DIR,
        prefix: '/',
        decorateReply: false,
        setHeaders: (res, filePath) => {
          const headers = getUploadResponseHeaders(filePath);
          for (const [key, value] of Object.entries(headers)) {
            res.setHeader(key, value);
          }
        },
      });

      // Fallback to PostgreSQL AssetBlob when ephemeral local disk is wiped on redeploy
      uploadsApp.setNotFoundHandler(async (request, reply) => {
        const rawPath = (request.url.split('?')[0] ?? '').replace(/^\/uploads\/?/, '');
        const segments = rawPath.split('/').filter(Boolean);
        if (segments.length !== 2) {
          return reply.code(404).send({
            message: `Route ${request.method}:${request.url} not found`,
            error: 'Not Found',
            statusCode: 404,
          });
        }

        const storageKey = `${decodeURIComponent(segments[0]!)}/${decodeURIComponent(segments[1]!)}`;
        const blob = await readStoredLocalBlob(storageKey);
        if (!blob) {
          return reply.code(404).send({
            message: `Route ${request.method}:${request.url} not found`,
            error: 'Not Found',
            statusCode: 404,
          });
        }

        const headers = getUploadResponseHeaders(storageKey, blob.mimeType);
        for (const [key, value] of Object.entries(headers)) {
          reply.header(key, value);
        }
        return reply.code(200).send(blob.data);
      });
    },
    { prefix: '/uploads' },
  );

  app.get('/health', async (_request, reply) => {
    const checks: Record<string, string> = {
      status: 'ok',
      postgres: 'ok',
      redis: 'ok',
      assetBlob: 'ok',
    };

    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      checks.postgres = 'error';
      checks.status = 'degraded';
    }

    try {
      await prisma.$queryRaw`SELECT 1 FROM "AssetBlob" LIMIT 1`;
    } catch {
      checks.assetBlob = 'missing';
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
  await ensureAssetBlobTable().catch((err) => {
    console.error('Failed to ensure AssetBlob table:', err);
  });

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
