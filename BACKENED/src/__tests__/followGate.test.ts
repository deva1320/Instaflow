import { AssetType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { formatIntroMessage, matchesCampaignKeywords } from '../workers/webhookWorker.js';

describe('Follow-Gate Keyword Matching & Message Formatting', () => {
  it('matches exact keyword tokens case-insensitively', () => {
    expect(matchesCampaignKeywords('send me the LINK please!', ['LINK', 'PDF'], false)).toBe(true);
    expect(matchesCampaignKeywords('pdf', ['LINK', 'PDF'], false)).toBe(true);
    expect(matchesCampaignKeywords('love this reel!', ['LINK', 'PDF'], false)).toBe(false);
  });

  it('does not falsely match substrings inside unrelated words', () => {
    expect(matchesCampaignKeywords('blinking lights', ['LINK'], false)).toBe(false);
  });

  it('triggers on any message when matchAnyDm is true', () => {
    expect(matchesCampaignKeywords('hey there!', ['LINK'], true)).toBe(true);
    expect(matchesCampaignKeywords('', ['LINK'], true)).toBe(true);
  });

  it('formats creator name and asset type placeholders', () => {
    const template =
      "Hey! I'm [Creator Name] 👋 Follow for more, then tap below to unlock your [product/video/PDF].";

    const formatted = formatIntroMessage(template, 'Alex Rivera', {
      id: 'asset_1',
      workspaceId: 'ws_1',
      title: 'Guide.pdf',
      type: AssetType.PDF,
      storageProvider: 'LOCAL',
      storageKey: 'guide.pdf',
      url: 'http://localhost:4000/uploads/guide.pdf',
      mimeType: 'application/pdf',
      fileSize: 1024,
      metaAttachmentId: null,
      createdAt: new Date(),
    });

    expect(formatted).toBe(
      "Hey! I'm Alex Rivera 👋 Follow for more, then tap below to unlock your PDF.",
    );
  });
});
