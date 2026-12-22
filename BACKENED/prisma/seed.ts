import 'dotenv/config';
import {
  AssetType,
  LeadSource,
  MessageDirection,
  MessageStatus,
  PrismaClient,
  UserRole,
} from '@prisma/client';
import bcrypt from 'bcryptjs';
import { encryptToken } from '../src/utils/crypto.js';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log('Seeding Kreactive Konect database...');

  const workspace = await prisma.workspace.upsert({
    where: { id: 'ws_demo_instaflow' },
    create: {
      id: 'ws_demo_instaflow',
      name: 'Alex Rivera Studio',
    },
    update: {
      name: 'Alex Rivera Studio',
    },
  });

  const passwordHash = await bcrypt.hash('InstaflowDemo123!', 12);
  const user = await prisma.user.upsert({
    where: { email: 'alex@instaflow.dev' },
    create: {
      id: 'usr_demo_alex',
      workspaceId: workspace.id,
      email: 'alex@instaflow.dev',
      passwordHash,
      name: 'Alex Rivera',
      role: UserRole.OWNER,
    },
    update: {
      name: 'Alex Rivera',
      role: UserRole.OWNER,
    },
  });

  const igAccount = await prisma.instagramAccount.upsert({
    where: { igUserId: '17841400000000001' },
    create: {
      id: 'ig_demo_alexframes',
      workspaceId: workspace.id,
      igUserId: '17841400000000001',
      username: 'alexframes',
      name: 'Alex Rivera',
      accountType: 'MEDIA_CREATOR',
      encryptedAccessToken: encryptToken('demo_placeholder_meta_token_replace_via_oauth'),
      isConnected: true,
    },
    update: {
      username: 'alexframes',
      name: 'Alex Rivera',
      isConnected: true,
    },
  });

  const reelsData = [
    {
      mediaId: '18000000000000001',
      title: 'Short Film Teaser #4',
      caption: 'Behind the scenes of our desert shoot. Comment LINK for the breakdown PDF!',
      permalink: 'https://www.instagram.com/reel/short-film-teaser-4/',
    },
    {
      mediaId: '18000000000000002',
      title: "What's in My Camera Bag",
      caption: 'Full 35mm cinema rig walkthrough. Comment GEAR for the checklist!',
      permalink: 'https://www.instagram.com/reel/whats-in-my-camera-bag/',
    },
    {
      mediaId: '18000000000000003',
      title: 'Desert Frames',
      caption: 'Extended director cut. Comment FILM to unlock.',
      permalink: 'https://www.instagram.com/reel/desert-frames/',
    },
    {
      mediaId: '18000000000000004',
      title: 'After Hours — BTS',
      caption: 'Night lighting breakdown. Comment BTS for the full video.',
      permalink: 'https://www.instagram.com/reel/after-hours-bts/',
    },
    {
      mediaId: '18000000000000005',
      title: 'My Favorite 35mm Lens',
      caption: 'Why this vintage 35mm glass stays on my camera.',
      permalink: 'https://www.instagram.com/reel/favorite-35mm-lens/',
    },
  ];

  for (const r of reelsData) {
    await prisma.reel.upsert({
      where: { mediaId: r.mediaId },
      create: {
        instagramAccountId: igAccount.id,
        mediaId: r.mediaId,
        mediaType: 'REELS',
        title: r.title,
        caption: r.caption,
        permalink: r.permalink,
      },
      update: {
        title: r.title,
        caption: r.caption,
        permalink: r.permalink,
      },
    });
  }

  const assetsData = [
    {
      id: 'asset_demo_bts_pdf',
      title: 'ShortFilm_BehindTheScenes.pdf',
      type: AssetType.PDF,
      url: 'https://example.com/assets/ShortFilm_BehindTheScenes.pdf',
      mimeType: 'application/pdf',
      fileSize: 4_404_019,
      storageProvider: 'EXTERNAL_URL',
    },
    {
      id: 'asset_demo_gear_pdf',
      title: 'Camera Gear List.pdf',
      type: AssetType.PDF,
      url: 'https://example.com/assets/CameraGearList.pdf',
      mimeType: 'application/pdf',
      fileSize: 2_936_012,
      storageProvider: 'EXTERNAL_URL',
    },
    {
      id: 'asset_demo_desert_url',
      title: 'Desert Frames — Extended Cut',
      type: AssetType.URL,
      url: 'https://example.com/desert-frames-extended',
      storageProvider: 'EXTERNAL_URL',
    },
    {
      id: 'asset_demo_night_video',
      title: 'Night Shoot Breakdown.mp4',
      type: AssetType.VIDEO,
      url: 'https://example.com/assets/NightShootBreakdown.mp4',
      mimeType: 'video/mp4',
      fileSize: 25_794_969,
      storageProvider: 'EXTERNAL_URL',
    },
  ];

  for (const a of assetsData) {
    await prisma.asset.upsert({
      where: { id: a.id },
      create: {
        ...a,
        workspaceId: workspace.id,
      },
      update: {
        title: a.title,
        type: a.type,
        url: a.url,
      },
    });
  }

  const introMessage =
    "Hey! I'm [Creator Name] 👋 Glad you enjoyed the content! Follow for more updates, then tap below to unlock your [product/video/PDF].";
  const deliveryMessage = "You're in! 🎬 Here's the exclusive resource you requested. Enjoy!";

  const campaignsData = [
    {
      id: 'cmp_demo_short_film',
      reelId: '18000000000000001',
      reelTitle: 'Short Film Teaser #4',
      triggerKeywords: ['LINK', 'PDF', 'FILM'],
      matchAnyDm: false,
      followGateEnabled: true,
      assetId: 'asset_demo_bts_pdf',
      isActive: true,
      sentCount: 1284,
    },
    {
      id: 'cmp_demo_camera_bag',
      reelId: '18000000000000002',
      reelTitle: "What's in My Camera Bag",
      triggerKeywords: ['GEAR'],
      matchAnyDm: false,
      followGateEnabled: true,
      assetId: 'asset_demo_gear_pdf',
      isActive: true,
      sentCount: 842,
    },
    {
      id: 'cmp_demo_desert_frames',
      reelId: '18000000000000003',
      reelTitle: 'Desert Frames',
      triggerKeywords: ['FILM'],
      matchAnyDm: false,
      followGateEnabled: true,
      assetId: 'asset_demo_desert_url',
      isActive: true,
      sentCount: 316,
    },
  ];

  for (const c of campaignsData) {
    await prisma.campaign.upsert({
      where: { id: c.id },
      create: {
        ...c,
        workspaceId: workspace.id,
        instagramAccountId: igAccount.id,
        introMessage,
        deliveryMessage,
      },
      update: {
        reelTitle: c.reelTitle,
        triggerKeywords: c.triggerKeywords,
        isActive: c.isActive,
      },
    });
  }

  const leadsData = [
    {
      igScopedId: '900000000000001',
      username: 'maya.makes',
      fullName: 'Maya Lin',
      isFollowing: true,
      lastCampaignId: 'cmp_demo_short_film',
      assetDelivered: true,
      source: LeadSource.COMMENT,
    },
    {
      igScopedId: '900000000000002',
      username: 'filmedbyjules',
      fullName: 'Jules Carter',
      isFollowing: false,
      lastCampaignId: 'cmp_demo_camera_bag',
      assetDelivered: false,
      source: LeadSource.COMMENT,
    },
    {
      igScopedId: '900000000000003',
      username: 'nina.frames',
      fullName: 'Nina Patel',
      isFollowing: true,
      lastCampaignId: 'cmp_demo_desert_frames',
      assetDelivered: true,
      source: LeadSource.DM,
    },
  ];

  for (const l of leadsData) {
    await prisma.lead.upsert({
      where: {
        instagramAccountId_igScopedId: {
          instagramAccountId: igAccount.id,
          igScopedId: l.igScopedId,
        },
      },
      create: {
        ...l,
        workspaceId: workspace.id,
        instagramAccountId: igAccount.id,
      },
      update: {
        username: l.username,
        isFollowing: l.isFollowing,
        assetDelivered: l.assetDelivered,
      },
    });
  }

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  await prisma.dailyAnalytics.upsert({
    where: {
      campaignId_date: {
        campaignId: 'cmp_demo_short_film',
        date: today,
      },
    },
    create: {
      workspaceId: workspace.id,
      instagramAccountId: igAccount.id,
      campaignId: 'cmp_demo_short_film',
      date: today,
      dmsReceived: 142,
      newFollowersGained: 103,
      assetsDelivered: 128,
      failedDeliveries: 2,
    },
    update: {},
  });

  await prisma.messageLog.upsert({
    where: { externalEventId: 'seed_event_comment_001' },
    create: {
      workspaceId: workspace.id,
      instagramAccountId: igAccount.id,
      campaignId: 'cmp_demo_short_film',
      direction: MessageDirection.INCOMING,
      eventType: 'comment',
      externalEventId: 'seed_event_comment_001',
      commentId: 'seed_comment_001',
      payload: { text: 'LINK', username: 'maya.makes' },
      status: MessageStatus.RECEIVED,
    },
    update: {},
  });

  console.log(`Seeded workspace "${workspace.name}" and owner ${user.email}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

