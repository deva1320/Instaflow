import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveBackendBaseUrl } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { buildApp } from '../server.js';
import {
  deleteStoredAsset,
  LOCAL_UPLOADS_DIR,
  rewriteAssetUrl,
  uploadAssetBuffer,
} from '../services/storage.js';

describe('Backend URL Resolution, Upload Rewrite, and Multi-Type Static Serving', () => {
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

  it('rewrites localhost/relative /uploads URLs, preserves https:// links, and normalizes scheme-less external links', () => {
    process.env.BACKEND_URL = 'https://kreactive-konect-api.onrender.com/';
    process.env.NODE_ENV = 'production';

    expect(
      rewriteAssetUrl('http://localhost:4000/uploads/ws_1/12345-Guide.pdf'),
    ).toBe('https://kreactive-konect-api.onrender.com/uploads/ws_1/12345-Guide.pdf');

    expect(
      rewriteAssetUrl('http://127.0.0.1:4000/uploads/ws_1/banner.png'),
    ).toBe('https://kreactive-konect-api.onrender.com/uploads/ws_1/banner.png');

    expect(
      rewriteAssetUrl('/uploads/ws_1/video.mp4'),
    ).toBe('https://kreactive-konect-api.onrender.com/uploads/ws_1/video.mp4');

    expect(rewriteAssetUrl('https://example.com/product?id=42')).toBe(
      'https://example.com/product?id=42',
    );

    expect(rewriteAssetUrl('notion.so/creator-guide')).toBe(
      'https://notion.so/creator-guide',
    );
  });

  it('uploads and serves PDF, PNG, JPG, MP4, TXT, DOCX, XLSX, CSV, and ZIP with proper headers', async () => {
    process.env.BACKEND_URL = 'https://kreactive-konect-api.onrender.com/';
    process.env.NODE_ENV = 'test';

    const upsertSpy = vi.spyOn(prisma.assetBlob, 'upsert').mockResolvedValue({} as never);
    const deleteSpy = vi
      .spyOn(prisma.assetBlob, 'deleteMany')
      .mockResolvedValue({ count: 1 } as never);

    const testCases = [
      {
        filename: 'guide.pdf',
        mimeType: 'application/pdf',
        expectedContentType: 'application/pdf',
        expectedDisposition: 'inline',
      },
      {
        filename: 'photo.png',
        mimeType: 'image/png',
        expectedContentType: 'image/png',
        expectedDisposition: 'inline',
      },
      {
        filename: 'cover.jpg',
        mimeType: 'image/jpeg',
        expectedContentType: 'image/jpeg',
        expectedDisposition: 'inline',
      },
      {
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
        expectedContentType: 'video/mp4',
        expectedDisposition: 'inline',
      },
      {
        filename: 'notes.txt',
        mimeType: 'text/plain',
        expectedContentType: 'text/plain',
        expectedDisposition: 'inline',
      },
      {
        filename: 'handbook.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        expectedContentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        expectedDisposition: 'attachment',
      },
      {
        filename: 'tracker.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        expectedContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        expectedDisposition: 'attachment',
      },
      {
        filename: 'leads.csv',
        mimeType: 'text/csv',
        expectedContentType: 'text/csv',
        expectedDisposition: 'attachment',
      },
      {
        filename: 'bundle.zip',
        mimeType: 'application/zip',
        expectedContentType: 'application/zip',
        expectedDisposition: 'attachment',
      },
    ];

    const app = await buildApp();
    const uploadedKeys: string[] = [];

    try {
      for (const tc of testCases) {
        const stored = await uploadAssetBuffer({
          workspaceId: 'ws_test_multi',
          originalFilename: tc.filename,
          mimeType: tc.mimeType,
          buffer: Buffer.from(`sample-${tc.filename}`, 'utf8'),
        });
        uploadedKeys.push(stored.storageKey);

        expect(
          stored.url.startsWith('https://kreactive-konect-api.onrender.com/uploads/ws_test_multi/'),
        ).toBe(true);

        const relativeUrlPath = new URL(stored.url).pathname;
        const res = await app.inject({
          method: 'GET',
          url: relativeUrlPath,
        });

        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toContain(tc.expectedContentType);
        expect(res.headers['content-disposition']).toBe(tc.expectedDisposition);
        expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      }
    } finally {
      await app.close();
      for (const key of uploadedKeys) {
        await deleteStoredAsset('LOCAL', key);
      }
      expect(upsertSpy).toHaveBeenCalledTimes(testCases.length);
      expect(deleteSpy).toHaveBeenCalledTimes(testCases.length);
      vi.restoreAllMocks();
      await fs.rm(path.join(LOCAL_UPLOADS_DIR, 'ws_test_multi'), {
        recursive: true,
        force: true,
      });
    }
  });

  it('recovers and serves uploaded files from PostgreSQL AssetBlob when missing on ephemeral disk', async () => {
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const findUniqueSpy = vi
      .spyOn(prisma.assetBlob, 'findUnique')
      .mockResolvedValue({
        data: jpgBytes,
        mimeType: 'image/jpeg',
      } as never);

    const app = await buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/uploads/ws_ephemeral_test/1798028455448-58d1eab02096-Butterfly.jpg',
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['content-disposition']).toBe('inline');
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(res.rawPayload).toEqual(jpgBytes);

      // Remove cached file on disk and also verify HEAD request falls back to AssetBlob cleanly
      await fs.rm(
        path.join(LOCAL_UPLOADS_DIR, 'ws_ephemeral_test/1798028455448-58d1eab02096-Butterfly.jpg'),
        { force: true },
      );
      const headRes = await app.inject({
        method: 'HEAD',
        url: '/uploads/ws_ephemeral_test/1798028455448-58d1eab02096-Butterfly.jpg',
      });
      expect(headRes.statusCode).toBe(200);
      expect(headRes.headers['content-type']).toBe('image/jpeg');
      expect(headRes.rawPayload.byteLength).toBe(0);
      expect(findUniqueSpy).toHaveBeenCalledWith({
        where: {
          storageKey: 'ws_ephemeral_test/1798028455448-58d1eab02096-Butterfly.jpg',
        },
        select: { data: true, mimeType: true },
      });
    } finally {
      vi.restoreAllMocks();
      await app.close();
      await fs.rm(path.join(LOCAL_UPLOADS_DIR, 'ws_ephemeral_test'), {
        recursive: true,
        force: true,
      });
    }
  });
});
