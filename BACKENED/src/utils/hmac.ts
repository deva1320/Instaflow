import crypto from 'node:crypto';
import { env } from '../config/env.js';

const SIGNATURE_PREFIX = 'sha256=';

/**
 * Computes the Meta-style `sha256=<hex>` signature for a raw webhook payload.
 */
export function computeMetaSignature(
  rawBody: Buffer | string,
  appSecret = env.META_APP_SECRET,
): string {
  if (!appSecret) {
    throw new Error('META_APP_SECRET is not configured');
  }
  const digest = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');
  return `${SIGNATURE_PREFIX}${digest}`;
}

/**
 * Verifies Meta's `X-Hub-Signature-256` header against the exact raw request body
 * using constant-time comparison.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret = env.META_APP_SECRET,
): boolean {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }

  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(providedHex)) {
    return false;
  }

  const expectedDigest = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest();
  const providedDigest = Buffer.from(providedHex, 'hex');

  if (expectedDigest.length !== providedDigest.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

