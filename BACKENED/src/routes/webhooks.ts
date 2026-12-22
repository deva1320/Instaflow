import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { webhookQueue, type MetaWebhookPayload } from '../queues/webhookQueue.js';
import { verifyMetaWebhookSignature } from '../utils/hmac.js';
import { processImmediateCommentChanges } from '../workers/webhookWorker.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

const webhookPayloadSchema = z.object({
  object: z.string().optional(),
  entry: z
    .array(
      z.object({
        id: z.string(),
        time: z.number().optional(),
        messaging: z.array(z.record(z.unknown())).optional(),
        changes: z
          .array(
            z.object({
              field: z.string(),
              value: z.record(z.unknown()),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  // Preserve exact raw request bytes for Meta X-Hub-Signature-256 HMAC verification
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (request: FastifyRequest, body: Buffer, done) => {
      request.rawBody = body;
      if (!body.length) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(body.toString('utf8')));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Meta Webhook Subscription Verification
  app.get('/instagram', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];

    if (mode === 'subscribe' && token === env.META_WEBHOOK_VERIFY_TOKEN && challenge) {
      return reply.code(200).type('text/plain').send(challenge);
    }

    return reply.code(403).send({ error: 'Forbidden', message: 'Webhook verification failed' });
  });

  // Meta Webhook Event Ingestion (verifies HMAC SHA-256, queues to BullMQ, returns fast 200 OK)
  app.post('/instagram', async (request, reply) => {
    console.info(
      '[webhook] Incoming POST /api/webhooks/instagram payload:\n' +
        JSON.stringify(request.body, null, 2),
    );

    const signature = request.headers['x-hub-signature-256'];
    const signatureHeader = Array.isArray(signature) ? signature[0] : signature;
    const rawBody = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}));

    if (!verifyMetaWebhookSignature(rawBody, signatureHeader)) {
      console.warn('[webhook] Rejected POST /api/webhooks/instagram: invalid or missing X-Hub-Signature-256');
      return reply.code(401).send({
        error: 'InvalidSignature',
        message: 'Invalid or missing X-Hub-Signature-256 header',
      });
    }

    const parsed = webhookPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      console.warn(
        '[webhook] Rejected POST /api/webhooks/instagram: payload validation failed:',
        JSON.stringify(parsed.error.flatten().fieldErrors, null, 2),
      );
      return reply.code(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const payload = parsed.data as MetaWebhookPayload;
    const hasComments = Boolean(
      payload.entry?.some((entry) => entry.changes?.some((c) => c.field === 'comments')),
    );
    const hasMessaging = Boolean(payload.entry?.some((entry) => (entry.messaging?.length ?? 0) > 0));

    if (hasComments) {
      try {
        await processImmediateCommentChanges(payload);
      } catch (err) {
        // Error and full Meta API JSON response were already logged; still return 200 OK to Meta
        console.error(
          '[webhook] Immediate comment processing failed:',
          err instanceof Error ? err.message : err,
        );
      }
    }

    if (hasMessaging) {
      await webhookQueue.add('meta-webhook', {
        receivedAt: new Date().toISOString(),
        payload,
      });
    }

    return reply.code(200).send({ received: true });
  });
}

