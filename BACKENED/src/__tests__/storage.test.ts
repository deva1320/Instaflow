import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveBackendBaseUrl } from '../config/env.js';
import { buildApp } from '../server.js';
import {
  deleteStoredAsset,
  LOCAL_UPLOADS_DIR,
  rewriteAssetUrl,
  uploadAssetBuffer,
} from '../services/storage.js';

describe('Backend URL Resolution, Legacy Upload Rewrite, and Static PDF Serving', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses process.env.BACKEND_URL with trailing slashes stripped', () => {
    process.env.BACKEND_URL = 'https://kreactive-konect-api.onrender.com///';
    process.env.NODE_ENV = 'production';
    expect(resolveBackendBaseUrl()).toBe('https://kreactive-konect-api.onrender.com');
  });

  it('never falls back to http://localhost:4000 when NODE_ENV is production', () => {
    delete process.env.BACKEND_URL;
    delete process.env.APP_BASE_URL;
    delete process.env.RENDER_EXTERNAL_URL;
    process.env.NODE_ENV = 'production';

    const resolved = resolveBackendBaseUrl();
    expect(resolved).not.toContain('localhost');
    expect(resolved).toBe('https://kreactive-konect-api.onrender.com');

    process.env.APP_BASE_URL = 'http://localhost:4000';
    expect(resolveBackendBaseUrl()).toBe('https://kreactive-konect-api.onrender.com');
  });

  it('rewrites legacy localhost/127.0.0.1 /uploads URLs to BACKEND_URL', () => {
    process.env.BACKEND_URL = 'https://kreactive-konect-api.onrender.com/';
    process.env.NODE_ENV = 'production';

    expect(
      rewriteAssetUrl('http://localhost:4000/uploads/ws_1/12345-Guide.pdf'),
    ).toBe('https://kreactive-konect-api.onrender.com/uploads/ws_1/12345-Guide.pdf');

    expect(
      rewriteAssetUrl('http://127.0.0.1:4000/uploads/ws_1/12345-Guide.pdf'),
    ).toBe('https://kreactive-konect-api.onrender.com/uploads/ws_1/12345-Guide.pdf');

    expect(rewriteAssetUrl('https://example.com/product')).toBe('https://example.com/product');
  });

  it('uploads PDF using BACKEND_URL and serves it via /uploads/ with Content-Type: application/pdf', async () => {
    process.env.BACKEND_URL = 'https://kreactive-konect-api.onrender.com/';
    process.env.NODE_ENV = 'test';

    const stored = await uploadAssetBuffer({
      workspaceId: 'ws_test_pdf',
      originalFilename: 'guide.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%test\n', 'utf8'),
    });

    expect(stored.url.startsWith('https://kreactive-konect-api.onrender.com/uploads/ws_test_pdf/')).toBe(
      true,
    );

    const relativeUrlPath = new URL(stored.url).pathname;
    const app = await buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: relativeUrlPath,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
    } finally {
      await app.close();
      await deleteStoredAsset('LOCAL', stored.storageKey);
      await fs.rm(path.join(LOCAL_UPLOADS_DIR, 'ws_test_pdf'), {
        recursive: true,
        force: true,
      });
    }
  });
});

