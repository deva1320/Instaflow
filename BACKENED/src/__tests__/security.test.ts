import { describe, expect, it } from 'vitest';
import { decryptToken, encryptToken } from '../utils/crypto.js';
import { computeMetaSignature, verifyMetaWebhookSignature } from '../utils/hmac.js';

describe('AES-256-GCM Token Encryption', () => {
  const testKey = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  it('encrypts and decrypts a Meta access token accurately', () => {
    const token = 'IGQVJTestLongLivedMetaAccessToken1234567890';
    const encrypted = encryptToken(token, testKey);

    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain(token);
    expect(decryptToken(encrypted, testKey)).toBe(token);
  });

  it('produces unique ciphertexts for identical plaintexts due to random IV', () => {
    const token = 'same-token-value';
    const first = encryptToken(token, testKey);
    const second = encryptToken(token, testKey);

    expect(first).not.toBe(second);
    expect(decryptToken(first, testKey)).toBe(token);
    expect(decryptToken(second, testKey)).toBe(token);
  });

  it('rejects tampered ciphertexts', () => {
    const encrypted = encryptToken('secret-token', testKey);
    const parts = encrypted.split(':');
    parts[3] = 'ff' + (parts[3]?.slice(2) ?? '');
    expect(() => decryptToken(parts.join(':'), testKey)).toThrow();
  });
});

describe('Meta X-Hub-Signature-256 Verification', () => {
  const secret = 'super-secret-meta-app-secret';
  const rawBody = Buffer.from(
    JSON.stringify({ object: 'instagram', entry: [{ id: '17841400000000' }] }),
    'utf8',
  );

  it('accepts a valid sha256 signature', () => {
    const sig = computeMetaSignature(rawBody, secret);
    expect(verifyMetaWebhookSignature(rawBody, sig, secret)).toBe(true);
  });

  it('rejects an invalid or missing signature', () => {
    const sig = computeMetaSignature(rawBody, secret);
    expect(verifyMetaWebhookSignature(rawBody, undefined, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', secret)).toBe(false);
    expect(verifyMetaWebhookSignature(Buffer.from('{"tampered":true}'), sig, secret)).toBe(false);
  });
});

