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
import { resolveEditingStyle } from './styles-registry.mjs';

const DEFAULT_CFG_DIR = join(homedir(), '.config', 'memes-studio');

function getConfigDir() {
  return process.env.MEMES_VAULT_DIR ? resolve(process.env.MEMES_VAULT_DIR) : DEFAULT_CFG_DIR;
}

const DEFAULT_WINDOW_START_IST = '06:00';
const DEFAULT_WINDOW_END_IST = '22:00';

function parseHhMmToMinutes(hhmm, fallbackMin = 360) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallbackMin;
  return Math.max(0, Math.min(1439, Number(m[1]) * 60 + Number(m[2])));
}

function minutesToHhMm(totalMin) {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMin)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function nudgeOffRoundTick(min) {
  const mod = ((min % 15) + 15) % 15;
  if (mod !== 0) return min;
  const shift = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 4));
  return min + shift;
}

/**
 * Generate non-uniform, human-like randomized IST slots across 3 Indian audience waves
 * inside [windowStartIst, windowEndIst] (default 06:00-22:00 IST), avoiding fixed intervals
 * and :00/:15/:30/:45 robotic cron ticks while guaranteeing >= minGapMinutes spacing.
 */
export function generateHumanDailySlotsIst({
  targetCount = 20,
  minGapMinutes = 22,
  windowStartIst = DEFAULT_WINDOW_START_IST,
  windowEndIst = DEFAULT_WINDOW_END_IST
} = {}) {
  const count = Math.max(1, Math.min(25, Number(targetCount) || 20));
  const minGap = Math.max(15, Math.min(180, Number(minGapMinutes) || 22));
  const startMin = parseHhMmToMinutes(windowStartIst, 360) + 4;
  const endMin = Math.max(startMin + minGap, parseHhMmToMinutes(windowEndIst, 1320) - 4);
  const span = endMin - startMin;

  // Allocate slots across Morning (~20%), Afternoon (~30%), Evening Prime (~50%)
  const eveningCount = Math.max(1, Math.round(count * 0.5));
  const afternoonCount = count >= 3 ? Math.max(1, Math.round(count * 0.3)) : 0;
  const morningCount = Math.max(0, count - eveningCount - afternoonCount);

  const waves = [
    {
      name: 'morning',
      start: startMin,
      end: startMin + Math.round(span * 0.34),
      slots: morningCount,
      priority: 3
    },
    {
      name: 'afternoon',
      start: startMin + Math.round(span * 0.34) + minGap,
      end: startMin + Math.round(span * 0.68),
      slots: afternoonCount,
      priority: 2
    },
    {
      name: 'evening_prime',
      start: startMin + Math.round(span * 0.68) + Math.max(15, Math.round(minGap * 0.8)),
      end: endMin,
      slots: eveningCount,
      priority: 1
    }
  ];

  const generated = [];
  for (const w of waves) {
    if (w.slots <= 0) continue;
    const wSpan = Math.max(w.slots * minGap, w.end - w.start);
    const step = wSpan / w.slots;
    for (let i = 0; i < w.slots; i++) {
      const bandCenter = w.start + step * (i + 0.5);
      const jitterSpan = Math.max(4, Math.floor(step * 0.38));
      const jitter = Math.floor((Math.random() * 2 - 1) * jitterSpan);
      let candidate = nudgeOffRoundTick(Math.round(bandCenter + jitter));
      candidate = Math.max(startMin, Math.min(endMin, candidate));

      const prev = generated[generated.length - 1]?.minute;
      if (prev !== undefined && candidate - prev < minGap) {
        candidate = nudgeOffRoundTick(prev + minGap + Math.floor(Math.random() * 7));
      }
      if (candidate <= endMin) {
        generated.push({
          minute: candidate,
          hhmm: minutesToHhMm(candidate),
          wave: w.name,
          priority: w.priority
        });
      }
    }
  }

  // Top up if clamping dropped any slot while maintaining >= minGap
  let guard = 0;
  while (generated.length < count && guard < 200) {
    guard++;
    const cand = nudgeOffRoundTick(startMin + Math.floor(Math.random() * (span + 1)));
    if (cand >= startMin && cand <= endMin && generated.every(g => Math.abs(g.minute - cand) >= minGap)) {
      const wave = cand < waves[1].start ? 'morning' : (cand < waves[2].start ? 'afternoon' : 'evening_prime');
      const priority = wave === 'evening_prime' ? 1 : (wave === 'afternoon' ? 2 : 3);
      generated.push({ minute: cand, hhmm: minutesToHhMm(cand), wave, priority });
      generated.sort((a, b) => a.minute - b.minute);
    }
  }

  generated.sort((a, b) => a.minute - b.minute);
  return generated.map(g => g.hhmm);
}

const DEFAULT_SLOTS_IST = generateHumanDailySlotsIst({
  targetCount: 20,
  minGapMinutes: 22,
  windowStartIst: DEFAULT_WINDOW_START_IST,
  windowEndIst: DEFAULT_WINDOW_END_IST
});

export const DEFAULT_BRAND_CONFIG = {
  handle: '@pakamatbro',
  timezone: 'Asia/Kolkata',
  dailyTarget: 20, // Flexible daily ceiling (1..20 Reels/day depending on quality videos found)
  minGapMinutes: 22, // Hard burst floor between any two posts (actual wave gaps vary naturally 24-95m)
  windowStartIst: DEFAULT_WINDOW_START_IST,
  windowEndIst: DEFAULT_WINDOW_END_IST,
  humanRandomScheduling: true,
  duplicateWindowDays: 14,
  trialAfterPostIndex: 15, // Posts 1..15 go to Feed+Reels; 16..20 may use Trial Reels (SS_PERFORMANCE), capped by maxTrialReelsPerDay
  maxTrialReelsPerDay: 5, // Research guardrail: exceeding ~5 Trial Reels/day risks 30-day Trial pause
  avoidRecentSongsToday: false,
  avoidRecentStickers: false,
  approvalRequired: false,
  defaultStyle: 'classic_cutout',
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
  const cfg = {
    ...DEFAULT_BRAND_CONFIG,
    ...stored
  };
  const hasCustomSlots = Array.isArray(stored.dailySlotsIst) && stored.dailySlotsIst.length > 0;
  cfg.dailySlotsIst = hasCustomSlots
    ? stored.dailySlotsIst
    : (cfg.humanRandomScheduling !== false
        ? generateHumanDailySlotsIst({
            targetCount: cfg.dailyTarget,
            minGapMinutes: cfg.minGapMinutes,
            windowStartIst: cfg.windowStartIst,
            windowEndIst: cfg.windowEndIst
          })
        : DEFAULT_BRAND_CONFIG.dailySlotsIst);
  return cfg;
}

export function updateBrandConfig(patch = {}) {
  const file = join(getConfigDir(), 'brand_profile.json');
  const cur = getBrandConfig();
  const nextDailyTarget = patch.dailyTarget !== undefined
    ? Math.max(1, Math.min(25, Number(patch.dailyTarget) || 20))
    : cur.dailyTarget;
  const nextMinGap = patch.minGapMinutes !== undefined
    ? Math.max(15, Math.min(360, Number(patch.minGapMinutes) || 22))
    : cur.minGapMinutes;
  const nextWinStart = patch.windowStartIst ? String(patch.windowStartIst).trim() : cur.windowStartIst;
  const nextWinEnd = patch.windowEndIst ? String(patch.windowEndIst).trim() : cur.windowEndIst;
  const nextHuman = patch.humanRandomScheduling !== undefined
    ? Boolean(patch.humanRandomScheduling)
    : cur.humanRandomScheduling;

  const next = {
    ...cur,
    ...(patch.handle ? { handle: String(patch.handle).trim() } : {}),
    ...(patch.timezone ? { timezone: String(patch.timezone).trim() } : {}),
    dailyTarget: nextDailyTarget,
    minGapMinutes: nextMinGap,
    windowStartIst: nextWinStart,
    windowEndIst: nextWinEnd,
    humanRandomScheduling: nextHuman,
    ...(patch.duplicateWindowDays !== undefined ? { duplicateWindowDays: Math.max(1, Math.min(90, Number(patch.duplicateWindowDays) || 14)) } : {}),
    ...(patch.trialAfterPostIndex !== undefined ? { trialAfterPostIndex: Math.max(0, Math.min(25, Number(patch.trialAfterPostIndex))) } : {}),
    ...(patch.maxTrialReelsPerDay !== undefined ? { maxTrialReelsPerDay: Math.max(0, Math.min(10, Number(patch.maxTrialReelsPerDay))) } : {}),
    ...(patch.avoidRecentSongsToday !== undefined ? { avoidRecentSongsToday: Boolean(patch.avoidRecentSongsToday) } : {}),
    ...(patch.avoidRecentStickers !== undefined ? { avoidRecentStickers: Boolean(patch.avoidRecentStickers) } : {}),
    ...(patch.approvalRequired !== undefined ? { approvalRequired: Boolean(patch.approvalRequired) } : {}),
    ...(patch.defaultStyle ? { defaultStyle: resolveEditingStyle({ style: patch.defaultStyle }).id } : {}),
    ...(patch.captionFont ? { captionFont: String(patch.captionFont) } : {}),
    ...(patch.qualityPreset ? { qualityPreset: String(patch.qualityPreset) } : {}),
    ...(Array.isArray(patch.dailySlotsIst) && patch.dailySlotsIst.length > 0
      ? { dailySlotsIst: patch.dailySlotsIst }
      : (nextHuman && (patch.dailyTarget !== undefined || patch.minGapMinutes !== undefined || patch.windowStartIst || patch.windowEndIst || patch.humanRandomScheduling === false)
          ? { dailySlotsIst: [] }
          : {})),
    updatedAt: new Date().toISOString()
  };
  writeJsonPrivate(file, next);
  return getBrandConfig();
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
 * Compute remaining available human-like staggered IST slots for today (and tomorrow if needed)
 * inside [windowStartIst, windowEndIst], respecting minGapMinutes floor + random minute jitter
 * and wave priority (evening prime -> afternoon -> morning) when planning < dailyTarget posts.
 */
export function computeDailySlotsPlan({
  externalScheduledIsos = [],
  dailyTarget = null,
  minGapMinutes = null,
  desiredCount = null,
  now = new Date()
} = {}) {
  const cfg = getBrandConfig();
  const target = dailyTarget ?? cfg.dailyTarget;
  const minGapMin = Math.max(15, Number(minGapMinutes ?? cfg.minGapMinutes) || 22);
  const gapMs = minGapMin * 60 * 1000;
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

  const isFree = (slotMs, extraOccupied = []) =>
    occupiedMs.every(occ => Math.abs(slotMs - occ) >= gapMs) &&
    extraOccupied.every(occ => Math.abs(slotMs - occ) >= gapMs);

  const todayUsedCount = occupiedMs.filter(ms => getIstDateKey(new Date(ms)) === todayYmd).length;
  const trialCountToday = ledger.filter(e => e.dateIst === todayYmd && e.isTrial).length;
  const remainingQuotaToday = Math.max(0, target - todayUsedCount);

  const winStartMin = parseHhMmToMinutes(cfg.windowStartIst, 360) + 4;
  const winEndMin = parseHhMmToMinutes(cfg.windowEndIst, 1320) - 4;
  const endOfWindowTodayMs = Date.parse(buildIstSlotIso(todayYmd, minutesToHhMm(winEndMin)));

  const candidateIsos = slots
    .map(hhmm => buildIstSlotIso(todayYmd, hhmm))
    .filter(iso => {
      const ms = Date.parse(iso);
      return ms >= minLeadMs && ms <= endOfWindowTodayMs && isFree(ms);
    });

  // Top up inside [now + 10m, windowEndIst] with non-uniform randomized gaps if early slots passed
  const availableToday = [...candidateIsos];
  if (availableToday.length < remainingQuotaToday && minLeadMs <= endOfWindowTodayMs) {
    let cursorMs = minLeadMs;
    while (availableToday.length < remainingQuotaToday && cursorMs <= endOfWindowTodayMs) {
      const placedMs = availableToday.map(x => Date.parse(x));
      if (isFree(cursorMs, placedMs)) {
        const istDate = new Date(cursorMs + 330 * 60 * 1000);
        const curMin = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
        const nudgedMin = Math.min(winEndMin, Math.max(winStartMin, nudgeOffRoundTick(curMin)));
        const iso = buildIstSlotIso(todayYmd, minutesToHhMm(nudgedMin));
        const isoMs = Date.parse(iso);
        if (isoMs >= minLeadMs && isoMs <= endOfWindowTodayMs && isFree(isoMs, placedMs)) {
          availableToday.push(iso);
          // Human-like variable step instead of uniform fixed gap
          const extraJitterMin = 6 + Math.floor(Math.random() * 24);
          cursorMs = isoMs + gapMs + extraJitterMin * 60 * 1000;
          continue;
        }
      }
      cursorMs += (5 + Math.floor(Math.random() * 9)) * 60 * 1000;
    }
  }

  availableToday.sort((a, b) => Date.parse(a) - Date.parse(b));

  // Peak-first subsetting when desiredCount < availableToday.length (e.g., 10 reels -> prefer afternoon & evening prime)
  let selectedToday = availableToday;
  const wanted = desiredCount !== null && desiredCount !== undefined
    ? Math.max(0, Math.min(remainingQuotaToday, Number(desiredCount) || 0))
    : remainingQuotaToday;

  if (wanted > 0 && wanted < availableToday.length) {
    const midThresholdMin = winStartMin + Math.round((winEndMin - winStartMin) * 0.34);
    const eveThresholdMin = winStartMin + Math.round((winEndMin - winStartMin) * 0.66);
    const scored = availableToday.map(iso => {
      const min = parseHhMmToMinutes(new Date(Date.parse(iso) + 330 * 60 * 1000).toISOString().slice(11, 16), 720);
      const waveScore = min >= eveThresholdMin ? 300 : (min >= midThresholdMin ? 200 : 100);
      return { iso, rank: waveScore + Math.random() * 25 };
    });
    scored.sort((a, b) => b.rank - a.rank);
    selectedToday = scored.slice(0, wanted).map(x => x.iso).sort((a, b) => Date.parse(a) - Date.parse(b));
  } else {
    selectedToday = availableToday.slice(0, remainingQuotaToday);
  }

  const tomorrowCandidates = (cfg.humanRandomScheduling !== false
    ? generateHumanDailySlotsIst({
        targetCount: target,
        minGapMinutes: minGapMin,
        windowStartIst: cfg.windowStartIst,
        windowEndIst: cfg.windowEndIst
      })
    : slots)
    .slice(0, target)
    .map(hhmm => buildIstSlotIso(tomorrowYmd, hhmm))
    .filter(iso => isFree(Date.parse(iso)));

  return {
    dateIst: todayYmd,
    dailyTarget: target,
    minGapMinutes: minGapMin,
    windowIst: `${cfg.windowStartIst}-${cfg.windowEndIst}`,
    humanRandomScheduling: cfg.humanRandomScheduling !== false,
    usedToday: todayUsedCount,
    trialUsedToday: trialCountToday,
    maxTrialReelsPerDay: cfg.maxTrialReelsPerDay,
    remainingToday: remainingQuotaToday,
    availableSlotsToday: selectedToday,
    tomorrowSlots: tomorrowCandidates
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
  const trialCountToday = entries.filter(e => e.dateIst === dateIst && e.isTrial).length;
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
    recommendedIsTrial:
      Number(cfg.maxTrialReelsPerDay) > 0 &&
      trialCountToday < Number(cfg.maxTrialReelsPerDay) &&
      Number(cfg.trialAfterPostIndex) > 0 &&
      (dailyUsed + 1) > Number(cfg.trialAfterPostIndex),
    nextSafeSlotIso,
    captionHash,
    mediaHash
  };
}
