import { basename } from 'node:path';
import { existsSync } from 'node:fs';
import {
  getBrandConfig,
  updateBrandConfig,
  getIstDateKey,
  getLedgerStatsToday,
  getRecentlyUsedSongsToday,
  getRecentlyUsedStickers,
  computeDailySlotsPlan,
  evaluatePublishSafety
} from './safety-guard.mjs';
import { recommendSongsForVideo } from './song-selector.mjs';
import { generateInstagramSEO } from '../seo_helper.mjs';
import { renderCapCutStyleReel } from '../renderer.mjs';
import {
  listPosts,
  getPublishingLimits,
  publishOrSchedulePost
} from './zernio-service.mjs';
import { getAllIndiaTrends } from '../trend_hunter.mjs';

const DAILY_MOOD_CYCLE = [
  'comedy',
  'roast',
  'relatable',
  'sigma',
  'sad',
  'yaari',
  'chaos',
  'dhappa',
  'romantic',
  'party'
];

/**
 * Summarize today's 10/day quota, ledger state, Zernio live scheduled slots, and song diversity.
 */
export async function getDailyDashboard({
  accountId = '',
  profileId = '',
  includeRemote = true,
  desiredCount = null
} = {}) {
  const config = getBrandConfig();
  const dateIst = getIstDateKey();
  const todayStats = getLedgerStatsToday(dateIst);
  const recentlyUsedSongsToday = getRecentlyUsedSongsToday(dateIst);

  let externalScheduledIsos = [];
  let zernioScheduledCount = 0;
  let zernioRecentPublishedCount = 0;
  let zernioLimits = null;
  let remoteSyncError = null;

  if (includeRemote) {
    try {
      const [schedRes, pubRes, limitsRes] = await Promise.all([
        listPosts({ accountId, profileId, status: 'scheduled', limit: 50 }).catch(() => null),
        listPosts({ accountId, profileId, status: 'published', limit: 25 }).catch(() => null),
        getPublishingLimits({ accountId }).catch(() => null)
      ]);
      const schedItems = schedRes?.posts || schedRes?.data || [];
      if (Array.isArray(schedItems)) {
        zernioScheduledCount = schedItems.length;
        externalScheduledIsos = schedItems.map(p => p?.scheduledFor).filter(Boolean);
      }
      const pubItems = pubRes?.posts || pubRes?.data || [];
      if (Array.isArray(pubItems)) {
        zernioRecentPublishedCount = pubItems.filter(p => {
          const ts = p?.publishedAt || p?.scheduledFor || p?.createdAt;
          return ts && getIstDateKey(new Date(ts)) === dateIst;
        }).length;
      }
      zernioLimits = limitsRes;
    } catch (err) {
      remoteSyncError = err?.message || String(err);
    }
  }

  const slotPlan = computeDailySlotsPlan({ externalScheduledIsos, desiredCount });

  return {
    success: true,
    dateIst,
    brandHandle: config.handle,
    timezone: config.timezone,
    dailyTarget: config.dailyTarget,
    defaultStyle: config.defaultStyle || 'classic_cutout',
    minGapMinutes: config.minGapMinutes,
    windowIst: slotPlan.windowIst,
    humanRandomScheduling: slotPlan.humanRandomScheduling,
    trialMixEnabled: Number(config.trialAfterPostIndex) > 0,
    trialAfterPostIndex: config.trialAfterPostIndex,
    maxTrialReelsPerDay: config.maxTrialReelsPerDay,
    todayStats,
    recentlyUsedSongsToday,
    zernioScheduledCount,
    zernioPublishedTodayCount: zernioRecentPublishedCount,
    zernioLimits,
    remoteSyncError,
    externalScheduledIsos,
    slotPlan,
    safeToScheduleMore: slotPlan.remainingToday > 0 && slotPlan.availableSlotsToday.length > 0
  };
}

/**
 * Build a flexible 1..20 Reel human-like staggered IST schedule plan (06:00-22:00 IST)
 * without forcing artificial song/cutout exclusions that downgrade video quality.
 */
export async function planDailyTenReels({
  count = null,
  topics = [],
  fetchTrends = false,
  preferredMoods = [],
  accountId = '',
  profileId = '',
  includeRemote = true
} = {}) {
  const config = getBrandConfig();
  const dashboard = await getDailyDashboard({ accountId, profileId, includeRemote, desiredCount: count });
  const availableSlots = [
    ...(dashboard.slotPlan.availableSlotsToday || []),
    ...(dashboard.slotPlan.tomorrowSlots || [])
  ];
  const desiredCount = Math.max(
    0,
    Math.min(count ? Number(count) : (dashboard.slotPlan.remainingToday || availableSlots.length), availableSlots.length)
  );

  let trendList = [];
  if (fetchTrends && desiredCount > 0) {
    try {
      const tr = await getAllIndiaTrends(Math.max(8, desiredCount));
      trendList = [
        ...(tr?.googleTrends || []),
        ...(tr?.twitterXTrends || [])
      ];
    } catch (_) {}
  }

  const usedSongs = config.avoidRecentSongsToday ? [...dashboard.recentlyUsedSongsToday] : [];
  const baseOrdinal = dashboard.slotPlan.usedToday;
  let trialPlannedSoFar = Number(dashboard.slotPlan.trialUsedToday) || 0;
  const maxTrials = Number(config.maxTrialReelsPerDay ?? 5);
  const plan = [];

  for (let i = 0; i < desiredCount; i++) {
    const slotIso = availableSlots[i];
    const slotOrdinal = baseOrdinal + i + 1;
    const mood =
      (Array.isArray(preferredMoods) && preferredMoods[i]) ||
      DAILY_MOOD_CYCLE[(slotOrdinal - 1) % DAILY_MOOD_CYCLE.length];
    const rawTopic =
      (Array.isArray(topics) && topics[i]) ||
      (trendList[i]?.title || trendList[i]?.name || (typeof trendList[i] === 'string' ? trendList[i] : '')) ||
      `${config.handle} ${mood} meme #${slotOrdinal}`;

    const songRecs = recommendSongsForVideo({
      mood,
      topic: rawTopic,
      captionText: rawTopic,
      excludeSongs: config.avoidRecentSongsToday ? usedSongs : [],
      limit: 3
    });
    const topSong = songRecs?.recommendations?.[0] || null;
    if (config.avoidRecentSongsToday && topSong?.songName) usedSongs.push(topSong.songName);

    const wantsTrial = Boolean(
      Number(config.trialAfterPostIndex) > 0 &&
      slotOrdinal > Number(config.trialAfterPostIndex)
    );
    const isTrial = wantsTrial && trialPlannedSoFar < maxTrials;
    if (isTrial) trialPlannedSoFar++;

    plan.push({
      slotOrdinal,
      timeIst: new Date(Date.parse(slotIso) + 330 * 60 * 1000).toISOString().slice(11, 16),
      scheduledFor: slotIso,
      isTrial,
      trialGraduation: isTrial ? 'SS_PERFORMANCE' : null,
      mood,
      topic: rawTopic,
      recommendedSong: topSong
        ? {
            songName: topSong.songName,
            songPath: topSong.songPath,
            reasons: topSong.reasons,
            score: topSong.score
          }
        : null
    });
  }

  return {
    success: true,
    dateIst: dashboard.dateIst,
    brandHandle: config.handle,
    dailyTarget: config.dailyTarget,
    windowIst: dashboard.windowIst,
    humanRandomScheduling: dashboard.humanRandomScheduling,
    maxTrialReelsPerDay: maxTrials,
    existingUsedToday: baseOrdinal,
    plannedCount: plan.length,
    remainingUnfilledSlots: Math.max(0, availableSlots.length - plan.length),
    plan
  };
}

export const planDailyReels = planDailyTenReels;

/**
 * Render (if raw videoPath given) and schedule a batch of up to 10 Reels into staggered IST slots.
 * Enforces safety-guard spacing, duplicate blocking, song diversity, and optional Trial Reel mix.
 */
export async function runDailyBatch({
  items = [],
  accountId = '',
  profileId = '',
  dryRun = false,
  autoSpaceSchedule = true,
  defaultMood = 'comedy',
  captionFont = 'inter_black',
  qualityPreset = '1080p',
  fps = 60,
  watermark = ''
} = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('items array is required (each item needs videoPath+captionText or pre-rendered mediaPath).');
  }

  const config = getBrandConfig();
  const dashboard = await getDailyDashboard({ accountId, profileId, includeRemote: !dryRun, desiredCount: items.length });
  const availableSlots = [
    ...(dashboard.slotPlan.availableSlotsToday || []),
    ...(dashboard.slotPlan.tomorrowSlots || [])
  ];
  const usedSongs = config.avoidRecentSongsToday ? [...dashboard.recentlyUsedSongsToday] : [];
  const usedStickers = config.avoidRecentStickers ? [...getRecentlyUsedStickers(35)] : [];
  const externalScheduledIsos = [...(dashboard.externalScheduledIsos || [])];
  let trialUsedSoFar = Number(dashboard.slotPlan.trialUsedToday) || 0;
  const maxTrials = Number(config.maxTrialReelsPerDay ?? 5);

  const results = [];
  const errors = [];
  const maxBatch = Math.min(items.length, Math.max(0, dashboard.dailyTarget - dashboard.todayStats.usedToday));

  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    const slotOrdinal = dashboard.todayStats.usedToday + results.length + 1;

    if (results.length >= maxBatch) {
      errors.push({
        index: i,
        reason: 'daily_cap_reached',
        message: `Skipped item #${i + 1}: daily target (${config.dailyTarget}) reached.`
      });
      continue;
    }

    try {
      let mediaPath = item.mediaPath || null;
      let seoCaption = item.caption || item.content || '';
      let chosenSongName = item.songName || null;
      let renderInfo = null;

      if (!mediaPath && item.videoPath) {
        if (!existsSync(item.videoPath)) {
          throw new Error(`Input video not found: ${item.videoPath}`);
        }
        const rendered = await renderCapCutStyleReel({
          videoPath: item.videoPath,
          captionText: item.captionText || item.hookText || item.topic || 'Wait for end',
          style: item.style || config.defaultStyle || 'classic_cutout',
          emoji: item.emoji || 'auto',
          reelType: item.reelType || '',
          audioMode: item.audioMode || 'auto',
          spokenLanguage: item.spokenLanguage || '',
          analysisPlanPath: item.analysisPlanPath || null,
          stickerPath: item.stickerPath || null,
          stickerQuery: item.stickerQuery || '',
          stickerAlign: item.stickerAlign || 'flush',
          stickerPosition: item.stickerPosition || 'auto',
          stickerMirror: item.stickerMirror || 'auto',
          excludeStickers: usedStickers,
          avoidRecentStickers: Boolean(config.avoidRecentStickers),
          songPath: item.songPath || null,
          songQuery: item.songQuery || '',
          songMood: item.songMood || defaultMood,
          excludeSongs: usedSongs,
          avoidRecentSongsToday: Boolean(config.avoidRecentSongsToday),
          videoTwistSec: item.videoTwistSec ?? null,
          songDropSec: item.songDropSec ?? null,
          sfxPath: item.sfxPath || null,
          sfxQuery: item.sfxQuery || '',
          sfxAtSec: item.sfxAtSec ?? null,
          cutawayClipPath: item.cutawayClipPath || null,
          cutawayClipQuery: item.cutawayClipQuery || '',
          cutawayMaxSec: item.cutawayMaxSec ?? 3.5,
          trimStart: item.trimStart || 0,
          trimEnd: item.trimEnd ?? null,
          cropTopPct: item.cropTopPct || 0,
          cropBottomPct: item.cropBottomPct || 0,
          cropLeftPct: item.cropLeftPct || 0,
          cropRightPct: item.cropRightPct || 0,
          autoCropBlackBars: item.autoCropBlackBars !== false,
          fitMode: item.fitMode || 'capcut_fullwidth',
          verticalFocus: item.verticalFocus ?? 0.38,
          muteOriginal: item.muteOriginal,
          captionBg: item.captionBg === true,
          captionFont: item.captionFont || captionFont,
          watermark: item.watermark ?? watermark,
          fps: item.fps || fps,
          qualityPreset: item.qualityPreset || qualityPreset,
          audioFadeOutSec: item.audioFadeOutSec ?? 0.35,
          topic: item.topic || '',
          videoSummary: item.videoSummary || '',
          hashtags: item.hashtags || [],
          keywords: item.keywords || [],
          outputPath: item.outputPath
        });

        mediaPath = rendered.outputPath;
        if (rendered.songUsed) {
          chosenSongName = basename(rendered.songUsed);
          usedSongs.push(chosenSongName);
        }
        if (rendered.stickerUsed) {
          usedStickers.push(basename(rendered.stickerUsed));
        }
        if (!seoCaption) {
          seoCaption = rendered.seoPack?.caption || rendered.instagramSEO?.caption || '';
        }
        renderInfo = {
          outputPath: rendered.outputPath,
          galleryPath: rendered.galleryPath,
          songUsed: chosenSongName,
          stickerUsed: rendered.stickerUsed ? basename(rendered.stickerUsed) : null,
          durationSeconds: rendered.durationSeconds
        };
      }

      if (!mediaPath && !item.mediaUrl) {
        throw new Error('Item must provide either videoPath (to render) or pre-rendered mediaPath / mediaUrl.');
      }

      if (!seoCaption) {
        const seo = generateInstagramSEO({
          topic: item.topic || 'Desi meme',
          hookText: item.captionText || item.hookText || '',
          videoSummary: item.videoSummary || '',
          customHashtags: item.hashtags || [],
          keywords: item.keywords || [],
          reelType: item.reelType || '',
          mood: item.songMood || defaultMood || '',
          format: 'reel',
          watermark: config.handle
        });
        seoCaption = seo.caption;
      }

      const assignedSlot = availableSlots.shift();
      const targetIso = item.scheduledFor || assignedSlot || null;
      if (!targetIso && !dryRun) {
        throw new Error('No safe remaining staggered slot available today.');
      }

      const wantsTrial = Boolean(
        Number(config.trialAfterPostIndex) > 0 &&
        slotOrdinal > Number(config.trialAfterPostIndex)
      );
      const isTrial = item.isTrial !== undefined
        ? Boolean(item.isTrial)
        : (wantsTrial && trialUsedSoFar < maxTrials);
      if (isTrial) trialUsedSoFar++;

      if (dryRun) {
        const safety = evaluatePublishSafety({
          mediaPath,
          mediaUrl: item.mediaUrl || null,
          content: seoCaption,
          scheduledFor: targetIso,
          publishNow: false,
          externalScheduledIsos
        });
        if (safety.allowed && targetIso) externalScheduledIsos.push(targetIso);
        results.push({
          index: i,
          dryRun: true,
          slotOrdinal,
          scheduledFor: targetIso || safety.nextSafeSlotIso,
          isTrial,
          songName: chosenSongName,
          renderInfo,
          safety
        });
        continue;
      }

      const publishRes = await publishOrSchedulePost({
        accountId,
        profileId,
        platform: 'instagram',
        content: seoCaption,
        mediaPath,
        mediaUrl: item.mediaUrl || null,
        coverPath: item.coverPath || null,
        coverUrl: item.coverUrl || null,
        scheduledFor: targetIso,
        timezone: config.timezone || 'Asia/Kolkata',
        autoSpaceSchedule,
        songName: chosenSongName,
        isTrial,
        instagramOptions: {
          shareToFeed: !isTrial,
          ...(isTrial ? { trialGraduation: item.trialGraduation || 'SS_PERFORMANCE' } : {}),
          ...(item.instagramOptions || {})
        }
      });

      if (publishRes.scheduledFor) externalScheduledIsos.push(publishRes.scheduledFor);

      results.push({
        index: i,
        slotOrdinal,
        postId: publishRes.postId,
        status: publishRes.status,
        scheduledFor: publishRes.scheduledFor,
        isTrial,
        songName: chosenSongName,
        renderInfo
      });
    } catch (err) {
      errors.push({
        index: i,
        reason: err?.message?.match(/\[SAFETY_GUARD:([^\]]+)\]/)?.[1] || 'batch_item_error',
        message: err?.message || String(err)
      });
    }
  }

  return {
    success: errors.length === 0,
    dryRun,
    dateIst: dashboard.dateIst,
    brandHandle: config.handle,
    requestedCount: items.length,
    processedCount: results.length,
    failedCount: errors.length,
    remainingTodayAfter: Math.max(0, config.dailyTarget - dashboard.todayStats.usedToday - results.length),
    results,
    errors
  };
}

/**
 * Update daily manager & safety guard rules (dailyTarget, minGapMinutes, trialMixEnabled, etc.).
 */
export function configureDailyManager(patch = {}) {
  const updated = updateBrandConfig(patch);
  return { success: true, config: updated };
}
