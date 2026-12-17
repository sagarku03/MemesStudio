import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const DEFAULT_CFG_DIR = join(homedir(), '.config', 'memes-studio');

function getConfigDir() {
  return process.env.MEMES_VAULT_DIR ? resolve(process.env.MEMES_VAULT_DIR) : DEFAULT_CFG_DIR;
}

const DEFAULT_SLOTS_IST = [
  '08:30',
  '10:00',
  '11:30',
  '13:00',
  '14:45',
  '16:30',
  '18:15',
  '19:45',
  '21:15',
  '22:45'
];

export const DEFAULT_BRAND_CONFIG = {
  handle: '@pakamatbro',
  timezone: 'Asia/Kolkata',
  dailyTarget: 10,
  minGapMinutes: 75,
  duplicateWindowDays: 14,
  trialAfterPostIndex: 6, // 1..6 go to Feed+Reels; 7..10 use Trial Reels (SS_PERFORMANCE) to avoid follower fatigue (0 = all feed)
  approvalRequired: false,
  captionFont: 'inter_black',
  qualityPreset: '1080p',
  fps: 60,
  dailySlotsIst: DEFAULT_SLOTS_IST
};

const SENSITIVE_RE = /\b(suicide|self[\s-]?harm|porn|nude|xxx|terrorist|bomb\s*making|kill\s*yourself|child\s*abuse)\b/i;

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch (_) {}
}

function readJsonPrivate(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function writeJsonPrivate(filePath, data) {
  ensureDir(join(filePath, '..'));
  writeFileSync(filePath, JSON.stringify(data, null, 2), { mode: 0o600, encoding: 'utf8' });
  try { chmodSync(filePath, 0o600); } catch (_) {}
}

/**
 * Format UTC Date as YYYY-MM-DD in Asia/Kolkata (+05:30).
 */
export function getIstDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const istMs = d.getTime() + (330 * 60 * 1000);
  return new Date(istMs).toISOString().slice(0, 10);
}

/**
 * Build an ISO 8601 timestamp string with explicit +05:30 offset for an IST date & HH:MM slot.
 */
export function buildIstSlotIso(dateYmd, hhmm) {
  const [h, m] = String(hhmm).split(':').map(n => Number(n) || 0);
  const hh = String(Math.max(0, Math.min(23, h))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, m))).padStart(2, '0');
  return `${dateYmd}T${hh}:${mm}:00+05:30`;
}

export function getBrandConfig() {
  const file = join(getConfigDir(), 'brand_profile.json');
  const stored = readJsonPrivate(file, {});
  return {
    ...DEFAULT_BRAND_CONFIG,
    ...stored,
    dailySlotsIst: Array.isArray(stored.dailySlotsIst) && stored.dailySlotsIst.length > 0
      ? stored.dailySlotsIst
      : DEFAULT_BRAND_CONFIG.dailySlotsIst
  };
}

export function updateBrandConfig(patch = {}) {
  const file = join(getConfigDir(), 'brand_profile.json');
  const cur = getBrandConfig();
  const next = {
    ...cur,
    ...(patch.handle ? { handle: String(patch.handle).trim() } : {}),
    ...(patch.timezone ? { timezone: String(patch.timezone).trim() } : {}),
    ...(patch.dailyTarget !== undefined ? { dailyTarget: Math.max(1, Math.min(25, Number(patch.dailyTarget) || 10)) } : {}),
    ...(patch.minGapMinutes !== undefined ? { minGapMinutes: Math.max(15, Math.min(360, Number(patch.minGapMinutes) || 75)) } : {}),
    ...(patch.duplicateWindowDays !== undefined ? { duplicateWindowDays: Math.max(1, Math.min(90, Number(patch.duplicateWindowDays) || 14)) } : {}),
    ...(patch.trialAfterPostIndex !== undefined ? { trialAfterPostIndex: Math.max(0, Math.min(25, Number(patch.trialAfterPostIndex))) } : {}),
    ...(patch.approvalRequired !== undefined ? { approvalRequired: Boolean(patch.approvalRequired) } : {}),
    ...(patch.captionFont ? { captionFont: String(patch.captionFont) } : {}),
    ...(patch.qualityPreset ? { qualityPreset: String(patch.qualityPreset) } : {}),
    ...(Array.isArray(patch.dailySlotsIst) && patch.dailySlotsIst.length > 0 ? { dailySlotsIst: patch.dailySlotsIst } : {}),
    updatedAt: new Date().toISOString()
  };
  writeJsonPrivate(file, next);
  return next;
}

function loadLedger() {
  const file = join(getConfigDir(), 'publish_ledger.json');
  const data = readJsonPrivate(file, { entries: [] });
  return Array.isArray(data.entries) ? data.entries : [];
}

function saveLedger(entries) {
  const file = join(getConfigDir(), 'publish_ledger.json');
  const cutoffMs = Date.now() - 30 * 86400 * 1000;
  const pruned = entries.filter(e => {
    const t = Date.parse(e.targetTimeIso || e.createdAt || 0);
    return !Number.isNaN(t) && t >= cutoffMs;
  });
  writeJsonPrivate(file, { entries: pruned });
}

export function computeContentFingerprints({ mediaPath = null, mediaUrl = null, content = '' } = {}) {
  const normalizedCaption = String(content || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const captionHash = normalizedCaption
    ? createHash('sha256').update(normalizedCaption).digest('hex').slice(0, 16)
    : null;

  let mediaHash = null;
  if (mediaPath && existsSync(mediaPath)) {
    const st = statSync(mediaPath);
    // Hash file size + first 64KB + tail for fast constant-time deduplication on large MP4s
    const buf = readFileSync(mediaPath);
    const sample = buf.length > 131072
      ? Buffer.concat([buf.subarray(0, 65536), buf.subarray(buf.length - 65536)])
      : buf;
    mediaHash = createHash('sha256').update(`${st.size}:`).update(sample).digest('hex').slice(0, 16);
  } else if (mediaUrl) {
    mediaHash = createHash('sha256').update(String(mediaUrl).trim()).digest('hex').slice(0, 16);
  }

  return { captionHash, mediaHash };
}

export function recordPublishAttempt({
  postId = null,
  status = 'scheduled',
  targetTimeIso = new Date().toISOString(),
  mediaHash = null,
  captionHash = null,
  mediaPath = null,
  songName = null,
  isTrial = false,
  platform = 'instagram'
} = {}) {
  const entries = loadLedger();
  const dateIst = getIstDateKey(new Date(targetTimeIso));
  entries.push({
    postId,
    status,
    platform,
    targetTimeIso,
    dateIst,
    mediaHash,
    captionHash,
    mediaPath: mediaPath || null,
    songName: songName || null,
    isTrial: Boolean(isTrial),
    createdAt: new Date().toISOString()
  });
  saveLedger(entries);
}

/**
 * Return songs already used today in IST so 10 daily Reels stay sonically varied.
 */
export function getRecentlyUsedSongsToday(dateIst = getIstDateKey()) {
  const entries = loadLedger();
  return [...new Set(
    entries
      .filter(e => e.dateIst === dateIst && e.songName && e.status !== 'cancelled' && e.status !== 'failed')
      .map(e => e.songName)
  )];
}

/**
 * Rolling history of recently used sticker cutouts so consecutive videos never repeat the same PNG.
 */
export function getRecentlyUsedStickers(limit = 35) {
  const file = join(getConfigDir(), 'recent_stickers.json');
  const data = readJsonPrivate(file, { items: [] });
  const items = Array.isArray(data.items) ? data.items : [];
  return items.slice(0, Math.max(1, limit)).map(it => it.stickerName).filter(Boolean);
}

export function recordRecentStickerUsed(stickerName, maxHistory = 35) {
  const clean = String(stickerName || '').trim();
  if (!clean) return [];
  const file = join(getConfigDir(), 'recent_stickers.json');
  const data = readJsonPrivate(file, { items: [] });
  const existing = Array.isArray(data.items) ? data.items : [];
  const next = [
    { stickerName: clean, usedAt: new Date().toISOString() },
    ...existing.filter(it => String(it?.stickerName || '').toLowerCase() !== clean.toLowerCase())
  ].slice(0, Math.max(5, maxHistory));
  writeJsonPrivate(file, { items: next });
  return next.map(it => it.stickerName);
}

export function getLedgerStatsToday(dateIst = getIstDateKey()) {
  const cfg = getBrandConfig();
  const entries = loadLedger();
  const todayEntries = entries.filter(e => e.dateIst === dateIst && e.status !== 'cancelled' && e.status !== 'failed');
  return {
    dateIst,
    usedToday: todayEntries.length,
    dailyTarget: cfg.dailyTarget,
    remainingToday: Math.max(0, cfg.dailyTarget - todayEntries.length),
    entries: todayEntries
  };
}

/**
 * Combine local ledger timestamps and remote Zernio timestamps without double-counting
 * the same scheduled post (two systems reporting the same slot within 2 minutes).
 */
function mergeDistinctTimestampsMs(ledgerMsList = [], externalMsList = []) {
  const merged = ledgerMsList.filter(ms => Number.isFinite(ms));
  for (const extMs of externalMsList) {
    if (!Number.isFinite(extMs)) continue;
    const isSameAsLedger = merged.some(lms => Math.abs(lms - extMs) < 120 * 1000);
    if (!isSameAsLedger) merged.push(extMs);
  }
  return merged;
}

/**
 * Compute remaining available staggered IST slots for today (and tomorrow if needed),
 * respecting minGapMinutes against both ledger entries and any live Zernio scheduled timestamps.
 */
export function computeDailySlotsPlan({
  externalScheduledIsos = [],
  dailyTarget = null,
  minGapMinutes = null,
  now = new Date()
} = {}) {
  const cfg = getBrandConfig();
  const target = dailyTarget ?? cfg.dailyTarget;
  const gapMs = (minGapMinutes ?? cfg.minGapMinutes) * 60 * 1000;
  const slots = cfg.dailySlotsIst.slice(0, Math.max(target, cfg.dailySlotsIst.length));

  const ledger = loadLedger().filter(e => e.status !== 'cancelled' && e.status !== 'failed');
  const occupiedMs = mergeDistinctTimestampsMs(
    ledger.map(e => Date.parse(e.targetTimeIso)),
    externalScheduledIsos.map(iso => Date.parse(iso))
  );

  const todayYmd = getIstDateKey(now);
  const tomorrowDate = new Date(now.getTime() + 86400 * 1000);
  const tomorrowYmd = getIstDateKey(tomorrowDate);
  const minLeadMs = now.getTime() + 10 * 60 * 1000; // schedule >=10 min ahead

  const isFree = slotMs => occupiedMs.every(occ => Math.abs(slotMs - occ) >= gapMs);

  const todayUsedCount = occupiedMs.filter(ms => getIstDateKey(new Date(ms)) === todayYmd).length;
  const remainingQuotaToday = Math.max(0, target - todayUsedCount);

  const availableToday = [];
  for (const hhmm of slots) {
    if (availableToday.length >= remainingQuotaToday) break;
    const iso = buildIstSlotIso(todayYmd, hhmm);
    const ms = Date.parse(iso);
    if (ms >= minLeadMs && isFree(ms)) {
      availableToday.push(iso);
    }
  }

  // Also add gap-spaced fallback times later today if fixed slots earlier in the day already passed
  if (availableToday.length < remainingQuotaToday) {
    const endOfTodayIstMs = Date.parse(`${todayYmd}T23:50:00+05:30`);
    let cursorMs = minLeadMs;
    while (availableToday.length < remainingQuotaToday && cursorMs <= endOfTodayIstMs) {
      const combinedOccupied = [...occupiedMs, ...availableToday.map(x => Date.parse(x))];
      if (combinedOccupied.every(occ => Math.abs(cursorMs - occ) >= gapMs)) {
        const istDate = new Date(cursorMs + 330 * 60 * 1000);
        const hhmm = istDate.toISOString().slice(11, 16);
        availableToday.push(buildIstSlotIso(todayYmd, hhmm));
        cursorMs += gapMs;
      } else {
        cursorMs += 15 * 60 * 1000;
      }
    }
  }

  const tomorrowSlots = slots
    .slice(0, target)
    .map(hhmm => buildIstSlotIso(tomorrowYmd, hhmm))
    .filter(iso => isFree(Date.parse(iso)));

  return {
    dateIst: todayYmd,
    dailyTarget: target,
    minGapMinutes: Math.round(gapMs / 60000),
    usedToday: todayUsedCount,
    remainingToday: remainingQuotaToday,
    availableSlotsToday: availableToday,
    tomorrowSlots
  };
}

/**
 * Evaluate safety rules before publishing/scheduling on Instagram:
 * 1) Sensitive/banned keywords check
 * 2) Duplicate content/media check over duplicateWindowDays
 * 3) Daily 10/day quota + minGapMinutes pacing (returns safe next slot when autoSpaceSchedule is true)
 */
export function evaluatePublishSafety({
  mediaPath = null,
  mediaUrl = null,
  content = '',
  scheduledFor = null,
  publishNow = false,
  externalScheduledIsos = [],
  bypassSafetyGuard = false
} = {}) {
  const cfg = getBrandConfig();
  const { captionHash, mediaHash } = computeContentFingerprints({ mediaPath, mediaUrl, content });

  if (SENSITIVE_RE.test(String(content || ''))) {
    return {
      allowed: false,
      code: 'sensitive_content_blocked',
      reason: 'Caption contains policy-risky/banned keywords.',
      captionHash,
      mediaHash
    };
  }

  const targetDate = scheduledFor ? new Date(scheduledFor) : new Date();
  const targetMs = targetDate.getTime();
  const dateIst = getIstDateKey(targetDate);

  const entries = loadLedger().filter(e => e.status !== 'cancelled' && e.status !== 'failed');
  const dupCutoffMs = Date.now() - cfg.duplicateWindowDays * 86400 * 1000;

  if (!bypassSafetyGuard) {
    if (mediaHash) {
      const dupMedia = entries.find(e => e.mediaHash === mediaHash && Date.parse(e.createdAt) >= dupCutoffMs);
      if (dupMedia) {
        return {
          allowed: false,
          code: 'duplicate_media_guard',
          reason: `Identical media was already posted/scheduled on ${dupMedia.dateIst}. Space reposts >= ${cfg.duplicateWindowDays} days apart.`,
          captionHash,
          mediaHash
        };
      }
    }
    if (captionHash) {
      const dupCap = entries.find(e => e.captionHash === captionHash && Date.parse(e.createdAt) >= dupCutoffMs);
      if (dupCap) {
        return {
          allowed: false,
          code: 'duplicate_caption_guard',
          reason: `Identical caption was already used on ${dupCap.dateIst}. Change hook/summary before posting.`,
          captionHash,
          mediaHash
        };
      }
    }
  }

  const allScheduledOnDayMs = mergeDistinctTimestampsMs(
    entries.filter(e => e.dateIst === dateIst).map(e => Date.parse(e.targetTimeIso)),
    externalScheduledIsos.map(iso => Date.parse(iso)).filter(ms => getIstDateKey(new Date(ms)) === dateIst)
  );

  const dailyUsed = allScheduledOnDayMs.length;
  const plan = computeDailySlotsPlan({ externalScheduledIsos, now: new Date() });
  const nextSafeSlotIso = plan.availableSlotsToday[0] || plan.tomorrowSlots[0] || null;

  if (!bypassSafetyGuard && dailyUsed >= cfg.dailyTarget) {
    return {
      allowed: false,
      code: 'daily_cap_reached',
      reason: `Safe daily limit reached (${dailyUsed}/${cfg.dailyTarget} on ${dateIst}). Next safe slot: ${nextSafeSlotIso}`,
      dailyUsed,
      dailyLimit: cfg.dailyTarget,
      nextSafeSlotIso,
      captionHash,
      mediaHash
    };
  }

  const gapMs = cfg.minGapMinutes * 60 * 1000;
  const tooClose = !bypassSafetyGuard && allScheduledOnDayMs.some(ms => Math.abs(targetMs - ms) < gapMs);

  return {
    allowed: !tooClose,
    code: tooClose ? 'burst_spacing_guard' : 'ok',
    reason: tooClose
      ? `Another post is within ${cfg.minGapMinutes} minutes of ${targetDate.toISOString()}. Use nextSafeSlotIso (${nextSafeSlotIso}) to avoid spam bursts.`
      : 'Passed all safety checks',
    tooClose,
    dailyUsed,
    dailyLimit: cfg.dailyTarget,
    recommendedIsTrial: cfg.trialAfterPostIndex > 0 && (dailyUsed + 1) > cfg.trialAfterPostIndex,
    nextSafeSlotIso,
    captionHash,
    mediaHash
  };
}
