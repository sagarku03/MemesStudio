import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import { scanLocalAssets, tokenizeText } from '../local_assets.mjs';
import { detectClipReactionWindow, probeMedia } from './media-probe.mjs';
import { classifyReelType } from './reel-classifier.mjs';

const execFileAsync = promisify(execFile);

const STAGE_TOKEN_BOOSTS = {
  setup: [
    'dekh', 'smiling', 'akshay', 'gadbad', 'confused', 'ruko', 'sabar',
    'samjhe', 'tezz', 'kehna', 'cheat', 'cheating', 'malik', 'baat', 'sajjan'
  ],
  climax: [
    'shock', 'shocked', 'shocking', 'rajpal', 'baba', 'are_baba', 'yeh_kya',
    'yeh', 'kya', 'hai', 'omlette', 'maro', 'bezzati', 'khel', 'acp', 'god',
    'toot', 'galti', 'puneet', 'arpit', 'dhanyawad', 'green_screen'
  ],
  cutaway: [
    'black', 'boy', 'laughing', 'laugh', 'classroom', 'nana', 'salman',
    'big', 'guy', 'african', 'khatam', 'tata', 'bye', 'maza', 'aaya'
  ]
};

const MOOD_CLIP_TOKENS = {
  funny_comedy: ['akshay', 'rajpal', 'baba', 'carry', 'laugh', 'smiling', 'hera', 'pheri', 'dekh', 'showspeed'],
  savage_roast: ['bezzati', 'aukat', 'carry', 'savage', 'baap', 'khel', 'chup', 'acp', 'jhuk', 'jhukke'],
  shock_twist: ['shock', 'rajpal', 'baba', 'gadbad', 'kehna', 'kya', 'omg', 'god', 'showspeed', 'ruko'],
  relatable_daily: ['samajh', 'toot', 'baitha', 'kismat', 'takleef', 'padhai', 'job', 'ruko', 'dekha'],
  emotional_sad: ['crying', 'toot', 'gaya', 'zulm', 'maaf', 'leela', 'dil'],
  sigma_motivation: ['jhuk', 'baap', 'khel', 'line', 'sabbas']
};

const JUNK_CLIP_RE = /^(?:[0-9a-f]{6,10}|lv_0_\d+|instagram_\d+|video\.guru_|untitled\s+\d+|\d+)$/i;
const PACK_CLIP_RE = /(?:onlyonetap|no signal|explosion|mformemez\.(?:png|jpg)|subscribeplzzz)/i;
const VOCAL_REACTION_RE = /(?:yeh_kya_hai|are_baba|khatarnak|arpit|acp_pradyuman|puneet|omlette|samjhe|baat_kar_raha|sabar|laugh|maro|maza_aaya|carry)/i;
const NEAR_SILENT_RE = /(?:akshay kumar smiling|rajpal_yadav_shocked)/i;

function isCleanNamedReactionClip(fileName) {
  const stem = fileName.replace(/\.[a-z0-9]+$/i, '').trim();
  if (JUNK_CLIP_RE.test(stem)) return false;
  if (/onlyonetap|no signal/i.test(stem)) return false;
  return true;
}

/**
 * Sample perimeter corners of a clip frame at ~0.45s to verify whether it has a real
 * chroma-key green screen background vs normal full-frame video (used to auto-switch chromakey vs circle_pip).
 */
export async function detectGreenScreenClip(videoPath) {
  if (!videoPath || !existsSync(videoPath)) {
    return { isGreenScreen: false, keyHex: null, greenScore: 0 };
  }
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss', '0.45',
        '-i', videoPath,
        '-vframes', '1',
        '-vf', 'scale=16:16',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        '-'
      ],
      { encoding: 'buffer', maxBuffer: 64 * 1024, timeout: 5000 }
    );
    if (!stdout || stdout.length < 16 * 16 * 3) {
      return { isGreenScreen: false, keyHex: null, greenScore: 0 };
    }
    const pts = [
      [0, 0], [15, 0], [0, 15], [15, 15],
      [7, 0], [0, 7], [15, 7], [2, 2], [13, 2]
    ];
    const greens = [];
    for (const [x, y] of pts) {
      const i = (y * 16 + x) * 3;
      const r = stdout[i];
      const g = stdout[i + 1];
      const b = stdout[i + 2];
      if (g >= 135 && g > r * 1.38 && g > b * 1.38) {
        greens.push([r, g, b]);
      }
    }
    const ratio = greens.length / pts.length;
    if (greens.length >= 6) {
      const mid = greens[Math.floor(greens.length / 2)];
      const hex = '0x' + mid.map(v => v.toString(16).padStart(2, '0')).join('');
      return { isGreenScreen: true, keyHex: hex, greenScore: Number(ratio.toFixed(2)) };
    }
    return { isGreenScreen: false, keyHex: null, greenScore: Number(ratio.toFixed(2)) };
  } catch (_) {
    return { isGreenScreen: false, keyHex: null, greenScore: 0 };
  }
}

function scoreClipForStage(item, { stage = 'climax', queryTokens = [], moodTokens = [], textTokens = [] } = {}) {
  const stem = item.name.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  const itemTokens = new Set(tokenizeText(stem));
  const reasons = [];
  let score = 0;

  if (/green\s*screen/i.test(stem)) {
    score += stage === 'cutaway' ? 1 : 6;
    if (stage !== 'cutaway') reasons.push('green_screen_ready');
  }

  const stageList = STAGE_TOKEN_BOOSTS[stage] || [];
  for (const tk of stageList) {
    if (itemTokens.has(tk) || stem.includes(tk)) {
      score += stage === 'cutaway' ? 12 : 8;
      reasons.push(`stage:${tk}`);
    }
  }

  for (const qt of queryTokens) {
    if (itemTokens.has(qt) || stem.includes(qt)) {
      score += 18;
      reasons.push(`query:${qt}`);
    }
  }

  for (const mt of moodTokens) {
    if (itemTokens.has(mt) || stem.includes(mt)) {
      score += 6;
      reasons.push(`mood:${mt}`);
    }
  }

  for (const tt of textTokens) {
    if (tt.length >= 4 && (itemTokens.has(tt) || stem.includes(tt))) {
      score += 4;
      reasons.push(`ctx:${tt}`);
    }
  }

  if (PACK_CLIP_RE.test(stem)) score -= 8;
  if (VOCAL_REACTION_RE.test(stem)) {
    score += 7;
    reasons.push('audible_dialogue');
  } else if (NEAR_SILENT_RE.test(stem)) {
    score -= 4;
  }
  return { ...item, score, reasons: Array.from(new Set(reasons)).slice(0, 6) };
}

/**
 * Recommend non-overlapping timed animated video reaction cues + optional laughing ending
 * cutaway for "Reaction Meme" style reels from local /sdcard/A1 Memes & Green Screen vaults.
 */
export function recommendReactionClipsForVideo({
  reelType = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = 'joy',
  durationSec = 15,
  twistSec = null,
  safePosition = 'bottom_right',
  altPosition = 'bottom_left',
  excludeClips = []
} = {}) {
  const scanned = scanLocalAssets({ category: 'clips', limit: 300 });
  const rawItems = scanned.clips?.items || [];
  const excluded = new Set((excludeClips || []).map(s => String(s || '').toLowerCase()));

  const cleanItems = rawItems.filter(it => {
    if (!isCleanNamedReactionClip(it.name)) return false;
    if (excluded.has(it.name.toLowerCase()) || excluded.has(it.path.toLowerCase())) return false;
    return true;
  });

  if (cleanItems.length === 0) {
    return { totalClips: 0, cues: [], cutawayClip: null };
  }

  const profile = classifyReelType({ reelType, captionText, videoSummary, topic, keywords, emoji });
  const moodTokens = MOOD_CLIP_TOKENS[profile.id] || MOOD_CLIP_TOKENS.funny_comedy;
  const fullContext = [captionText, videoSummary, topic, ...(Array.isArray(keywords) ? keywords : [])].filter(Boolean).join(' ');
  const textTokens = tokenizeText(fullContext);

  const dur = Math.max(2, Number(durationSec) || 12);
  const effectiveTwist = (twistSec !== null && twistSec !== undefined)
    ? Math.max(1.2, Math.min(dur - 1.5, Number(twistSec)))
    : Number((dur * 0.48).toFixed(2));

  const usedPaths = new Set();
  const cues = [];

  // Stage 1 (setup reaction) on clips >= 8.5s with generous room so speech/reaction never cuts early
  let stage1Actor = '';
  if (dur >= 8.5) {
    const stage1Start = Number(Math.max(0.8, Math.min(dur * 0.16, effectiveTwist - 3.0)).toFixed(2));
    const stage1Dur = Number(Math.min(3.4, Math.max(1.6, effectiveTwist - stage1Start - 0.3)).toFixed(2));
    if (stage1Dur >= 1.5) {
      const setupCandidates = cleanItems
        .map(it => scoreClipForStage(it, { stage: 'setup', moodTokens, textTokens }))
        .filter(it => it.score > 0 && !usedPaths.has(it.path))
        .sort((a, b) => b.score - a.score);
      const picked1 = setupCandidates[0] || cleanItems[0];
      if (picked1) {
        usedPaths.add(picked1.path);
        const m = picked1.name.toLowerCase().match(/(akshay|rajpal|carry|arpit|puneet|acp|salman|nana|bhau|speed|bhuvan|ashish)/);
        stage1Actor = m ? m[1] : '';
        cues.push({
          stage: 'setup',
          clipPath: picked1.path,
          clipName: basename(picked1.path),
          startSec: stage1Start,
          durationSec: stage1Dur,
          position: altPosition,
          mode: 'auto',
          muteAudio: false,
          volume: 1.15,
          reasons: picked1.reasons
        });
      }
    }
  }

  // Stage 2 (main climax / twist reaction) centered on effectiveTwist — avoid duplicating stage1 actor when alternatives exist
  const minStage2Start = cues.length > 0 ? Number((cues[0].startSec + cues[0].durationSec + 0.35).toFixed(2)) : 0.8;
  const stage2Start = Number(Math.max(minStage2Start, Math.min(dur - 2.2, effectiveTwist)).toFixed(2));
  const stage2Dur = Number(Math.max(1.6, Math.min(3.6, dur - stage2Start - 0.15)).toFixed(2));
  if (stage2Dur >= 1.5 && stage2Start < dur - 1.2) {
    const climaxCandidates = cleanItems
      .filter(it => !usedPaths.has(it.path))
      .map(it => {
        const sc = scoreClipForStage(it, { stage: 'climax', moodTokens, textTokens });
        if (stage1Actor && it.name.toLowerCase().includes(stage1Actor)) sc.score -= 10;
        return sc;
      })
      .filter(it => it.score > 0)
      .sort((a, b) => b.score - a.score);
    const picked2 = climaxCandidates[0] || cleanItems.find(it => !usedPaths.has(it.path));
    if (picked2) {
      usedPaths.add(picked2.path);
      cues.push({
        stage: 'climax',
        clipPath: picked2.path,
        clipName: basename(picked2.path),
        startSec: stage2Start,
        durationSec: stage2Dur,
        position: safePosition,
        mode: 'auto',
        muteAudio: false,
        volume: 1.15,
        reasons: picked2.reasons
      });
    }
  }

  // Optional Ending Cutaway (laughing / punchline cutaway for comedy/roast/twist reels)
  let cutawayClip = null;
  if (['funny_comedy', 'savage_roast', 'shock_twist', 'relatable_daily'].includes(profile.id)) {
    const cutCandidates = cleanItems
      .filter(it => !usedPaths.has(it.path))
      .map(it => scoreClipForStage(it, { stage: 'cutaway', moodTokens, textTokens }))
      .filter(it => it.score >= 10)
      .sort((a, b) => b.score - a.score);
    if (cutCandidates[0]) {
      cutawayClip = {
        clipPath: cutCandidates[0].path,
        clipName: basename(cutCandidates[0].path),
        maxSec: 2.6,
        reasons: cutCandidates[0].reasons
      };
    }
  }

  return {
    totalClips: cleanItems.length,
    reelType: profile.id,
    cues,
    cutawayClip
  };
}

/**
 * Align cues chronologically so every reaction meme completes its full spoken line
 * or reaction before exiting (never truncated mid-word or overlapping the next cue).
 */
export async function alignReactionCueTimings(cues = [], mainDurationSec = 15) {
  const mainDur = Math.max(2, Number(mainDurationSec) || 15);
  const validItems = (Array.isArray(cues) ? cues : [])
    .map((item) => ({ item, clipPath: item?.clipPath || item?.clip_path }))
    .filter(({ clipPath }) => Boolean(clipPath && existsSync(clipPath)));
  if (validItems.length === 0) return [];

  // Probe duration & speech/reaction window for all cue clips in parallel before sequential timeline placement
  const analyzedItems = await Promise.all(
    validItems.map(async ({ item, clipPath }) => {
      const cProbe = await probeMedia(clipPath);
      const rawClipDur = Math.max(0.6, cProbe.duration || 3.0);
      const win = await detectClipReactionWindow(clipPath, rawClipDur);
      return { item, clipPath, rawClipDur, win };
    })
  );

  const aligned = [];
  let cursorEndSec = 0;

  for (const { item, clipPath, rawClipDur, win } of analyzedItems) {
    const clipStartSec = item?.clipStartSec !== undefined
      ? Math.max(0, Math.min(rawClipDur - 0.6, Number(item.clipStartSec)))
      : win.clipStartSec;
    const availClipDur = Math.max(0.6, Number((rawClipDur - clipStartSec).toFixed(2)));
    const naturalDur = Math.min(availClipDur, Math.max(win.naturalDurationSec, Number((win.naturalEndSec - clipStartSec).toFixed(2))));

    const requestedDur = Number(item?.durationSec ?? item?.duration_sec ?? naturalDur);
    // Guarantee full speech/reaction finishes unless caller explicitly requested strictDuration
    const desiredDur = item?.strictDuration === true
      ? Math.min(availClipDur, Math.max(0.6, requestedDur))
      : Math.min(availClipDur, Math.max(requestedDur || naturalDur, naturalDur));

    let startSec = Math.max(0, Number(item?.startSec ?? item?.start_sec ?? 0));
    if (cursorEndSec > 0 && startSec < cursorEndSec + 0.25) {
      startSec = Number((cursorEndSec + 0.25).toFixed(2));
    }

    const roomLeft = mainDur - startSec - 0.05;
    // Skip an extra crowding cue instead of amputating a reaction mid-dialogue
    if (roomLeft < Math.min(desiredDur, 1.35)) continue;

    const finalDur = Number(Math.min(desiredDur, roomLeft).toFixed(2));
    cursorEndSec = Number((startSec + finalDur).toFixed(2));

    aligned.push({
      ...item,
      clipPath,
      clipName: basename(clipPath),
      clipStartSec,
      startSec,
      durationSec: finalDur,
      endSec: cursorEndSec,
      naturalEndSec: win.naturalEndSec,
      rawClipDurationSec: Number(rawClipDur.toFixed(2))
    });
  }

  return aligned;
}
