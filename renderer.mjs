import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import {
  createRoundedRectPng,
  createCircleMaskPng,
  createVerifiedBadgePng
} from './lib/png-shapes.mjs';
import {
  wrapTextLines,
  measureWeightedChars,
  formatMixedScriptAss,
  hexToAssColor,
  writeAssFile
} from './lib/ass-builder.mjs';
import { generateInstagramSEO } from './seo_helper.mjs';
import { analyzeSongBestMoment, computeBeatSyncAlignment, selectDropForTwist } from './lib/beat-sync.mjs';
import { resolveSongForReel } from './lib/song-selector.mjs';
import { resolveStickerForReel } from './lib/sticker-selector.mjs';
import { detectGreenScreenClip, recommendReactionClipsForVideo } from './lib/reaction-selector.mjs';
import { getRecentlyUsedSongsToday, getRecentlyUsedStickers, recordRecentStickerUsed } from './lib/safety-guard.mjs';
import { probeMedia, detectCropBounds, detectSafeStickerCorner, detectCharacterFaceCrop, measureAudioLoudness, detectClipReactionWindow } from './lib/media-probe.mjs';
import { classifyReelType, decideAudioMode } from './lib/reel-classifier.mjs';
import { auditCaptionQuality } from './lib/caption-writer.mjs';
import { resolveEditingStyle } from './lib/styles-registry.mjs';
import { loadAnalysisPlan, cleanupAnalysisPlan } from './lib/video-analyzer.mjs';
import { generateAiVideoMatte } from './lib/video-bg-remover.mjs';
import { pickLocalAsset } from './local_assets.mjs';

const __filename = fileURLToPath(import.meta.url);
const STUDIO_DIR = dirname(__filename);
const FONTS_DIR = join(STUDIO_DIR, 'assets/fonts');
const EMOJI_DIR = join(STUDIO_DIR, 'assets/emojis');

// Automatically detect Android /sdcard or fallback to ~/Downloads/Memes
const DOWNLOAD_DIR = existsSync('/sdcard')
  ? '/sdcard/Download/Memes'
  : join(process.env.HOME || process.env.USERPROFILE || '.', 'Downloads', 'Memes');

const REELS_DOWNLOAD_DIR = join(DOWNLOAD_DIR, 'Reels');

for (const dir of [DOWNLOAD_DIR, REELS_DOWNLOAD_DIR]) {
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  } catch (_) {}
}

const THEMES = {
  yellow: { bg: '0xFFE600', hookHex: '#000000', punchHex: '#D32F2F', divider: '0x222222@0.35' },
  dark: { bg: '0x111111', hookHex: '#FFFFFF', punchHex: '#FFE600', divider: '0x333333@0.8' },
  light: { bg: '0xFFFFFF', hookHex: '#111111', punchHex: '#D32F2F', divider: '0xCCCCCC@0.8' }
};

function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => {
      if (code === 0) resolve(true);
      else reject(new Error(stderr.trim() || `Command failed with code ${code}`));
    });
    p.on('error', reject);
  });
}

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'memes_studio_'));
  try {
    return await fn(dir);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

function getEmojiPath(emojiName) {
  if (!emojiName || String(emojiName).toLowerCase() === 'none') return null;
  const clean = String(emojiName).toLowerCase().replace(/[^a-z]/g, '');
  if (!clean || clean === 'none') return null;
  const p = join(EMOJI_DIR, `${clean}.png`);
  return existsSync(p) ? p : join(EMOJI_DIR, 'joy.png');
}

const UNICODE_TO_EMOJI_KEY = new Map([
  ['😂', 'joy'],
  ['🤣', 'joy'],
  ['😭', 'sob'],
  ['😢', 'sob'],
  ['🔥', 'fire'],
  ['💀', 'skull'],
  ['☠', 'skull'],
  ['😈', 'devil'],
  ['🤡', 'clown'],
  ['🤯', 'mindblown'],
  ['😳', 'flushed'],
  ['😏', 'smirk'],
  ['👀', 'eyes'],
  ['💯', 'hundred'],
  ['💔', 'brokenheart'],
  ['🤤', 'drool'],
  ['🤑', 'money'],
  ['👉', 'pointright']
]);

function extractInlineEmojiAndCleanText(rawText, requestedEmoji = 'joy') {
  let text = String(rawText || '').trim();
  let autoKey = null;

  for (const [uni, key] of UNICODE_TO_EMOJI_KEY.entries()) {
    if (text.includes(uni)) {
      if (!autoKey) autoKey = key;
      text = text.replaceAll(uni, '');
    }
  }
  // Strip variation selectors & stray trailing emojis libass cannot render in Inter
  text = text
    .replace(/\uFE0F/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const reqLower = String(requestedEmoji || '').toLowerCase();
  const resolvedKey = reqLower === 'none'
    ? null
    : (autoKey && (!requestedEmoji || reqLower === 'auto' || reqLower === 'joy'))
      ? autoKey
      : (requestedEmoji || autoKey || 'joy');

  return { cleanCaption: text || String(rawText || '').trim(), resolvedEmojiKey: resolvedKey };
}

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = (s % 60).toFixed(2).padStart(5, '0');
  return `${h}:${String(m).padStart(2, '0')}:${rem}`;
}

/**
 * Probe tight bounding box of non-transparent pixels in a PNG/WEBP reaction cutout so
 * the character sits 100% flush on the video border with zero floating transparent margin.
 */
function detectOpaqueAlphaBounds(imagePath, fallbackW, fallbackH) {
  return new Promise(resolve => {
    const p = spawn(
      'ffmpeg',
      ['-v', 'info', '-loop', '1', '-t', '0.15', '-i', imagePath, '-vf', 'format=rgba,alphaextract,cropdetect=16:2:0', '-f', 'null', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', () => {
      const matches = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
      if (matches.length === 0) return resolve({ w: fallbackW, h: fallbackH, x: 0, y: 0, cropped: false });
      const last = matches[matches.length - 1];
      const w = parseInt(last[1], 10);
      const h = parseInt(last[2], 10);
      const x = parseInt(last[3], 10);
      const y = parseInt(last[4], 10);
      if (w >= 16 && h >= 16 && x >= 0 && y >= 0 && x + w <= fallbackW && y + h <= fallbackH) {
        const isDifferent = w < fallbackW - 4 || h < fallbackH - 4;
        return resolve({ w, h, x, y, cropped: isDifferent });
      }
      resolve({ w: fallbackW, h: fallbackH, x: 0, y: 0, cropped: false });
    });
    p.on('error', () => resolve({ w: fallbackW, h: fallbackH, x: 0, y: 0, cropped: false }));
  });
}

function escapeAssFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function copyOutputAndSeo({ outPath, subDir = '', seoParams }) {
  const targetDir = subDir ? join(DOWNLOAD_DIR, subDir) : DOWNLOAD_DIR;
  try {
    if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });
    const galleryTarget = join(targetDir, basename(outPath));
    copyFileSync(outPath, galleryTarget);
    const captionPath = galleryTarget.replace(/\.[^.]+$/, '_caption.txt');
    const seo = generateInstagramSEO({ ...seoParams, saveSidecarPath: captionPath });
    return { galleryPath: galleryTarget, seo };
  } catch (_) {
    const seo = generateInstagramSEO(seoParams);
    return { galleryPath: outPath, seo };
  }
}

/**
 * Compute wrapped lines, adaptive font size, and header height for top banner memes.
 */
function layoutBannerText(hookText, punchlineText) {
  const hookWordsLen = measureWeightedChars(hookText);
  const punchWordsLen = measureWeightedChars(punchlineText);
  const totalUnits = hookWordsLen + punchWordsLen;

  let fontSize = 46;
  let maxUnits = 34;
  if (totalUnits > 75) {
    fontSize = 38;
    maxUnits = 41;
  } else if (totalUnits > 50) {
    fontSize = 42;
    maxUnits = 37;
  }

  const hookLines = wrapTextLines(hookText, maxUnits);
  const punchLines = wrapTextLines(punchlineText, maxUnits - 3);
  const totalLines = hookLines.length + punchLines.length;
  const headerH = totalLines > 3 ? 330 : totalLines === 3 ? 296 : 270;

  return { hookLines, punchLines, fontSize, headerH };
}

/**
 * Build ASS file + emoji overlay coordinate for Yellow/Dark/Light header cards.
 */
function prepareHeaderAss({
  assPath,
  hookText,
  punchlineText,
  watermark,
  theme = 'yellow',
  topBadge = '',
  canvasWidth = 1080,
  canvasHeight = 1350,
  headerOffsetY = 0,
  watermarkY = null
}) {
  const themeCfg = THEMES[theme] || THEMES.yellow;
  const { hookLines, punchLines, fontSize, headerH } = layoutBannerText(hookText, punchlineText);

  const lineSpacing = Math.round(fontSize * 1.24);
  const blockH = (hookLines.length + punchLines.length) * lineSpacing;
  const startY = headerOffsetY + Math.max(24, Math.round((headerH - blockH) / 2));

  const styles = [
    {
      name: 'Hook',
      fontName: 'Inter 24pt Black',
      fontSize,
      primaryHex: themeCfg.hookHex,
      alignment: 8,
      marginL: 50,
      marginR: 50,
      marginV: 0
    },
    {
      name: 'Punch',
      fontName: 'Inter 24pt Black',
      fontSize: Math.max(34, fontSize - 2),
      primaryHex: themeCfg.punchHex,
      alignment: 8,
      marginL: 50,
      marginR: 50,
      marginV: 0
    },
    {
      name: 'Badge',
      fontName: 'Kabel',
      fontSize: 26,
      primaryHex: '#FFFFFF',
      alignment: 5,
      marginL: 10,
      marginR: 10,
      marginV: 0
    }
  ];

  const dialogues = [];

  hookLines.forEach((line, idx) => {
    const y = startY + idx * lineSpacing;
    dialogues.push({
      style: 'Hook',
      text: `{\\pos(${Math.round(canvasWidth / 2)},${y})}${formatMixedScriptAss(line)}`
    });
  });

  let lastPunchY = startY + hookLines.length * lineSpacing;
  let lastPunchWidth = 0;

  punchLines.forEach((line, idx) => {
    const isLast = idx === punchLines.length - 1;
    const y = startY + (hookLines.length + idx) * lineSpacing;
    lastPunchY = y;
    const textWithSuffix = isLast ? `${line} :` : line;
    const pxPerUnit = Math.max(34, fontSize - 2) * 0.48;
    lastPunchWidth = measureWeightedChars(textWithSuffix) * pxPerUnit;

    // Shift last line slightly left so emoji sits balanced beside it
    const centerX = isLast
      ? Math.round(canvasWidth / 2 - 28)
      : Math.round(canvasWidth / 2);

    dialogues.push({
      style: 'Punch',
      text: `{\\pos(${centerX},${y})}${formatMixedScriptAss(textWithSuffix)}`
    });
  });

  if (topBadge) {
    dialogues.push({
      style: 'Badge',
      text: `{\\pos(${canvasWidth - 68},${headerOffsetY + 38})\\fs24}${formatMixedScriptAss(topBadge)}`
    });
  }

  if (watermark) {
    const wmY = watermarkY !== null ? watermarkY : (canvasHeight - 44);
    dialogues.push({
      style: 'Badge',
      text: `{\\pos(${Math.round(canvasWidth / 2)},${wmY})}${formatMixedScriptAss(watermark)}`
    });
  }

  writeAssFile({ outPath: assPath, width: canvasWidth, height: canvasHeight, styles, dialogues });

  const emojiX = Math.min(
    canvasWidth - 78,
    Math.max(Math.round(canvasWidth / 2 + 40), Math.round((canvasWidth - 56 + lastPunchWidth) / 2 + 4))
  );
  const emojiY = Math.max(headerOffsetY + 12, lastPunchY - 2);

  return { headerH, emojiX, emojiY, themeCfg };
}

/**
 * 1. Signature Header Instagram Meme (1080x1350) - Upgraded with auto-wrap, Devanagari, themes & PNG logo
 */
export async function renderYellowHeaderMeme({
  imagePath,
  hookText,
  punchlineText,
  emoji = 'joy',
  watermark = '@soo_funny_memes',
  theme = 'yellow',
  logoPath = null,
  topic = '',
  outputPath
}) {
  if (!existsSync(imagePath)) {
    throw new Error(`Input image not found: ${imagePath}`);
  }

  const out = outputPath || join(STUDIO_DIR, `meme_${Date.now()}.png`);
  const emojiFile = getEmojiPath(emoji);
  const hasLogo = Boolean(logoPath && existsSync(logoPath));

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'header.ass');
    const pillPath = join(tmp, 'wm_pill.png');

    const { headerH, emojiX, emojiY, themeCfg } = prepareHeaderAss({
      assPath,
      hookText,
      punchlineText,
      watermark,
      theme
    });

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({
      width: pillW,
      height: 50,
      radius: 25,
      bgRgba: [0, 0, 0, 185],
      outPath: pillPath
    });

    const imgH = 1350 - headerH;
    const filters = [
      `[0:v]scale=1080:${imgH}:force_original_aspect_ratio=increase,crop=1080:${imgH},eq=contrast=1.05:saturation=1.1,pad=1080:1350:0:${headerH}:color=${themeCfg.bg}[base]`,
      `[1:v]scale=50:50[emo]`,
      `[base]drawbox=x=0:y=${headerH}:w=1080:h=2:color=${themeCfg.divider}:t=fill[bordered]`,
      `[bordered][2:v]overlay=x=(W-w)/2:y=H-69[withpill]`,
      `[withpill][emo]overlay=x=${emojiX}:y=${emojiY}[withemo]`
    ];

    let cur = '[withemo]';
    const inputs = ['-y', '-i', imagePath, '-i', emojiFile, '-i', pillPath];
    if (hasLogo) {
      inputs.push('-i', logoPath);
      filters.push(`[3:v]scale=-1:54,format=rgba,colorchannelmixer=aa=0.9[logo]`);
      filters.push(`${cur}[logo]overlay=x=24:y=${headerH + 20}[withlogo]`);
      cur = '[withlogo]';
    }

    filters.push(`${cur}ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`);

    await runCmd('ffmpeg', [...inputs, '-filter_complex', filters.join('; '), '-map', '[outv]', '-frames:v', '1', out]);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { topic, hookText, punchlineText, format: 'post', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    theme,
    dimensions: '1080x1350 (4:5 Portrait)',
    instagramSEO: seo
  };
}

/**
 * 2. Left vs Right Comparison Meme (1080x1350)
 */
export async function renderComparisonMeme({
  leftImg,
  rightImg,
  leftLabel,
  rightLabel,
  headerTitle,
  emoji = 'joy',
  watermark = '@soo_funny_memes',
  theme = 'yellow',
  outputPath
}) {
  if (!existsSync(leftImg) || !existsSync(rightImg)) {
    throw new Error('Both left and right images must exist.');
  }

  const out = outputPath || join(STUDIO_DIR, `comparison_${Date.now()}.png`);
  const emojiFile = getEmojiPath(emoji);
  const themeCfg = THEMES[theme] || THEMES.yellow;

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'comp.ass');
    const pillPath = join(tmp, 'wm_pill.png');

    const titleLines = wrapTextLines(headerTitle, 32);
    const titleH = titleLines.length > 1 ? 150 : 120;
    const headerH = titleH + 85;
    const imgH = 1350 - headerH;

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 50, radius: 25, bgRgba: [0, 0, 0, 185], outPath: pillPath });

    const styles = [
      { name: 'Title', fontName: 'Inter 24pt Black', fontSize: 46, primaryHex: themeCfg.hookHex, alignment: 8 },
      { name: 'Left', fontName: 'Inter 24pt Black', fontSize: 34, primaryHex: themeCfg.hookHex, alignment: 8, marginL: 20, marginR: 20 },
      { name: 'Right', fontName: 'Inter 24pt Black', fontSize: 34, primaryHex: themeCfg.punchHex, alignment: 8, marginL: 20, marginR: 20 },
      { name: 'Badge', fontName: 'Kabel', fontSize: 26, primaryHex: '#FFFFFF', alignment: 5 }
    ];

    const dialogues = [];
    titleLines.forEach((line, idx) => {
      dialogues.push({
        style: 'Title',
        text: `{\\pos(${idx === titleLines.length - 1 ? 512 : 540},${42 + idx * 54})}${formatMixedScriptAss(line)}`
      });
    });

    const lastLine = titleLines[titleLines.length - 1] || '';
    const lastW = measureWeightedChars(lastLine) * 24;
    const emojiX = Math.min(1000, Math.round((1080 - 56 + lastW) / 2 + 12));
    const emojiY = 42 + (titleLines.length - 1) * 54 - 2;

    dialogues.push({ style: 'Left', text: `{\\pos(269,${titleH + 14})}${formatMixedScriptAss(leftLabel)}` });
    dialogues.push({ style: 'Right', text: `{\\pos(809,${titleH + 14})}${formatMixedScriptAss(rightLabel)}` });
    dialogues.push({ style: 'Badge', text: `{\\pos(540,1306)}${formatMixedScriptAss(watermark)}` });

    writeAssFile({ outPath: assPath, width: 1080, height: 1350, styles, dialogues });

    const filterComplex = [
      `[0:v]scale=538:${imgH}:force_original_aspect_ratio=increase,crop=538:${imgH}[left]`,
      `[1:v]scale=538:${imgH}:force_original_aspect_ratio=increase,crop=538:${imgH}[right]`,
      `[left][right]hstack=inputs=2[images]`,
      `[images]pad=1080:1350:0:${headerH}:color=${themeCfg.bg}[base]`,
      `[base]drawbox=x=0:y=${headerH}:w=1080:h=2:color=${themeCfg.divider}:t=fill,drawbox=x=538:y=${headerH}:w=4:h=${imgH}:color=0x111111:t=fill[splitline]`,
      `[2:v]scale=50:50[emo]`,
      `[splitline][3:v]overlay=x=(W-w)/2:y=H-69[withpill]`,
      `[withpill][emo]overlay=x=${emojiX}:y=${emojiY}[withemo]`,
      `[withemo]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`
    ].join('; ');

    await runCmd('ffmpeg', ['-y', '-i', leftImg, '-i', rightImg, '-i', emojiFile, '-i', pillPath, '-filter_complex', filterComplex, '-map', '[outv]', '-frames:v', '1', out]);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { topic: headerTitle, hookText: leftLabel, punchlineText: rightLabel, format: 'comparison', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    dimensions: '1080x1350 (4:5 Comparison)',
    instagramSEO: seo
  };
}

/**
 * 3. Top vs Bottom Split Meme (1080x1350)
 */
export async function renderSplitMeme({
  topImg,
  bottomImg,
  topLabel,
  bottomLabel,
  watermark = '@soo_funny_memes',
  outputPath
}) {
  if (!existsSync(topImg) || !existsSync(bottomImg)) {
    throw new Error('Both top and bottom images must exist.');
  }

  const out = outputPath || join(STUDIO_DIR, `split_${Date.now()}.png`);

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'split.ass');
    const pillPath = join(tmp, 'wm_pill.png');

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 46, radius: 23, bgRgba: [0, 0, 0, 175], outPath: pillPath });

    const styles = [
      { name: 'TopLbl', fontName: 'Inter 24pt Black', fontSize: 44, primaryHex: '#FFFFFF', outlineHex: '#000000', borderStyle: 1, outline: 5, shadow: 2, alignment: 2, marginL: 45, marginR: 45, marginV: 20 },
      { name: 'BotLbl', fontName: 'Inter 24pt Black', fontSize: 44, primaryHex: '#FFE600', outlineHex: '#000000', borderStyle: 1, outline: 5, shadow: 2, alignment: 2, marginL: 45, marginR: 45, marginV: 20 },
      { name: 'Badge', fontName: 'Kabel', fontSize: 24, primaryHex: '#FFFFFF', alignment: 5 }
    ];

    const topLines = wrapTextLines(topLabel, 34).join('\n');
    const botLines = wrapTextLines(bottomLabel, 34).join('\n');

    const dialogues = [
      { style: 'TopLbl', text: `{\\pos(540,648)}${formatMixedScriptAss(topLines)}` },
      { style: 'BotLbl', text: `{\\pos(540,1318)}${formatMixedScriptAss(botLines)}` },
      { style: 'Badge', text: `{\\pos(${1080 - Math.round(pillW / 2) - 24},47)}${formatMixedScriptAss(watermark)}` }
    ];

    writeAssFile({ outPath: assPath, width: 1080, height: 1350, styles, dialogues });

    const filterComplex = [
      `[0:v]scale=1080:673:force_original_aspect_ratio=increase,crop=1080:673[top]`,
      `[1:v]scale=1080:673:force_original_aspect_ratio=increase,crop=1080:673[bottom]`,
      `[top][bottom]vstack=inputs=2,pad=1080:1350:0:0:black[combined]`,
      `[combined]drawbox=x=0:y=673:w=1080:h=4:color=black:t=fill[seam]`,
      `[seam][2:v]overlay=x=W-w-24:y=24[withpill]`,
      `[withpill]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`
    ].join('; ');

    await runCmd('ffmpeg', ['-y', '-i', topImg, '-i', bottomImg, '-i', pillPath, '-filter_complex', filterComplex, '-map', '[outv]', '-frames:v', '1', out]);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { hookText: topLabel, punchlineText: bottomLabel, format: 'split', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    dimensions: '1080x1350 (4:5 Top-Bottom)',
    instagramSEO: seo
  };
}

/**
 * 4. Multi-Slide Carousel Meme Pack (1080x1350 per slide, 2-20 slides)
 */
export async function renderCarouselMeme({
  slides,
  albumTitle,
  watermark = '@soo_funny_memes',
  theme = 'yellow',
  outputDir
}) {
  if (!slides || !Array.isArray(slides) || slides.length < 2) {
    throw new Error('A carousel meme must have at least 2 slides.');
  }
  if (slides.length > 20) {
    throw new Error('Instagram supports up to 20 slides per carousel.');
  }

  const timestamp = Date.now();
  const folderName = `Carousel_${albumTitle ? albumTitle.replace(/[^a-zA-Z0-9_-]/g, '_') : timestamp}`;
  const targetDir = outputDir || join(STUDIO_DIR, folderName);
  const galleryTargetDir = join(DOWNLOAD_DIR, 'Carousels', folderName);

  if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });
  if (!existsSync(galleryTargetDir)) mkdirSync(galleryTargetDir, { recursive: true });

  const total = slides.length;
  const renderedSlides = [];

  await withTempDir(async tmp => {
    const pillPath = join(tmp, 'wm_pill.png');
    const slideBadgeBg = join(tmp, 'slide_badge.png');
    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 50, radius: 25, bgRgba: [0, 0, 0, 185], outPath: pillPath });
    createRoundedRectPng({ width: 92, height: 42, radius: 21, bgRgba: [0, 0, 0, 200], outPath: slideBadgeBg });

    for (let i = 0; i < total; i++) {
      const slide = slides[i];
      const slideNum = i + 1;
      const slideFileName = `slide_${String(slideNum).padStart(2, '0')}.png`;
      const slideOut = join(targetDir, slideFileName);

      const imagePath = slide.imagePath || slide.image_path;
      const hookText = slide.hookText || slide.hook_text || '';
      const punchlineText = slide.punchlineText || slide.punchline_text || '';

      if (!imagePath || !existsSync(imagePath)) {
        throw new Error(`Slide image not found: ${imagePath}`);
      }

      const emojiFile = getEmojiPath(slide.emoji || 'joy');
      const assPath = join(tmp, `slide_${slideNum}.ass`);

      const { headerH, emojiX, emojiY, themeCfg } = prepareHeaderAss({
        assPath,
        hookText,
        punchlineText,
        watermark,
        theme,
        topBadge: `${slideNum}/${total}`
      });

      const imgH = 1350 - headerH;
      const filterComplex = [
        `[0:v]scale=1080:${imgH}:force_original_aspect_ratio=increase,crop=1080:${imgH},eq=contrast=1.05:saturation=1.1,pad=1080:1350:0:${headerH}:color=${themeCfg.bg}[base]`,
        `[1:v]scale=50:50[emo]`,
        `[base]drawbox=x=0:y=${headerH}:w=1080:h=2:color=${themeCfg.divider}:t=fill[bordered]`,
        `[bordered][2:v]overlay=x=(W-w)/2:y=H-69[withpill]`,
        `[withpill][3:v]overlay=x=W-114:y=17[withnum]`,
        `[withnum][emo]overlay=x=${emojiX}:y=${emojiY}[withemo]`,
        `[withemo]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`
      ].join('; ');

      await runCmd('ffmpeg', ['-y', '-i', imagePath, '-i', emojiFile, '-i', pillPath, '-i', slideBadgeBg, '-filter_complex', filterComplex, '-map', '[outv]', '-frames:v', '1', slideOut]);

      const galleryFile = join(galleryTargetDir, slideFileName);
      try { copyFileSync(slideOut, galleryFile); } catch (_) {}

      renderedSlides.push({
        slide: slideNum,
        filePath: slideOut,
        galleryPath: galleryFile
      });
    }
  });

  const seo = generateInstagramSEO({
    topic: albumTitle || slides[0].hookText || slides[0].hook_text,
    hookText: slides[0].hookText || slides[0].hook_text || '',
    punchlineText: slides[0].punchlineText || slides[0].punchline_text || '',
    format: 'carousel',
    watermark,
    saveSidecarPath: join(galleryTargetDir, 'caption_seo.txt')
  });

  return {
    success: true,
    albumTitle,
    totalSlides: total,
    folderPath: targetDir,
    galleryFolder: galleryTargetDir,
    slides: renderedSlides,
    instagramSEO: seo
  };
}

/**
 * 5. NEW v3.0: Twitter / X Tweet Card Meme (1080x1350)
 */
export async function renderTweetCardMeme({
  tweetText,
  displayName = 'Soo Funny Memes',
  handle = '@soo_funny_memes',
  avatarPath = null,
  reactionImagePath = null,
  theme = 'dark',
  verified = true,
  likes = '24.8K',
  reposts = '4.2K',
  watermark = '@soo_funny_memes',
  outputPath
}) {
  if (!tweetText) throw new Error('tweetText is required.');
  const out = outputPath || join(STUDIO_DIR, `tweet_${Date.now()}.png`);
  const isDark = theme !== 'light';
  const hasReaction = Boolean(reactionImagePath && existsSync(reactionImagePath));

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'tweet.ass');
    const cardBgPath = join(tmp, 'card_bg.png');
    const avatarCirclePath = join(tmp, 'avatar.png');
    const badgePath = join(tmp, 'verified.png');
    const pillPath = join(tmp, 'wm_pill.png');

    const wrappedTweet = wrapTextLines(tweetText, 38);
    const tweetFontSize = wrappedTweet.length > 4 ? 38 : 42;
    const lineH = Math.round(tweetFontSize * 1.35);
    const cardW = 980;
    const cardPadX = 50;
    const cardX = 50;
    const cardH = Math.max(360, 210 + wrappedTweet.length * lineH);
    const cardY = hasReaction ? 55 : Math.round((1350 - cardH) / 2);

    createRoundedRectPng({
      width: cardW,
      height: cardH,
      radius: 34,
      bgRgba: isDark ? [22, 24, 28, 255] : [255, 255, 255, 255],
      borderRgba: isDark ? [47, 51, 54, 255] : [215, 222, 228, 255],
      borderWidth: 2,
      outPath: cardBgPath
    });

    if (verified) {
      createVerifiedBadgePng({ size: 40, outPath: badgePath });
    }

    // Create circular avatar (from image or sleek fallback colored badge)
    if (avatarPath && existsSync(avatarPath)) {
      const maskPath = join(tmp, 'circle_mask.png');
      createCircleMaskPng({ size: 96, outPath: maskPath });
      await runCmd('ffmpeg', [
        '-y', '-i', avatarPath, '-i', maskPath,
        '-filter_complex', '[0:v]scale=96:96:force_original_aspect_ratio=increase,crop=96:96,format=rgba[a];[1:v]format=rgba[m];[a][m]alphamerge[out]',
        '-map', '[out]', '-frames:v', '1', avatarCirclePath
      ]);
    } else {
      createRoundedRectPng({
        width: 96,
        height: 96,
        radius: 48,
        bgRgba: [255, 230, 0, 255],
        outPath: avatarCirclePath
      });
    }

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 48, radius: 24, bgRgba: [0, 0, 0, 185], outPath: pillPath });

    const styles = [
      { name: 'Name', fontName: 'Inter 24pt Black', fontSize: 34, primaryHex: isDark ? '#E7E9EA' : '#0F1419', alignment: 7, marginL: 0, marginR: 0 },
      { name: 'Handle', fontName: 'Kabel', fontSize: 28, primaryHex: isDark ? '#71767B' : '#536471', alignment: 7 },
      { name: 'Tweet', fontName: 'Inter 24pt Black', fontSize: tweetFontSize, primaryHex: isDark ? '#E7E9EA' : '#0F1419', alignment: 7 },
      { name: 'Meta', fontName: 'Kabel', fontSize: 25, primaryHex: isDark ? '#71767B' : '#536471', alignment: 7 },
      { name: 'Badge', fontName: 'Kabel', fontSize: 26, primaryHex: '#FFFFFF', alignment: 5 }
    ];

    const nameX = cardX + 46 + 96 + 22;
    const dialogues = [
      { style: 'Name', text: `{\\pos(${nameX},${cardY + 46})}${formatMixedScriptAss(displayName)}` },
      { style: 'Handle', text: `{\\pos(${nameX},${cardY + 90})}${formatMixedScriptAss(handle)}` },
      { style: 'Meta', text: `{\\pos(${cardX + 46},${cardY + cardH - 58})}${reposts} Reposts   •   ${likes} Likes` },
      { style: 'Badge', text: `{\\pos(540,1306)}${formatMixedScriptAss(watermark)}` }
    ];

    if (!avatarPath || !existsSync(avatarPath)) {
      const initial = (displayName || 'M')[0].toUpperCase();
      dialogues.push({
        style: 'Badge',
        text: `{\\pos(${cardX + 46 + 48},${cardY + 44 + 48})\\fs48\\c&H000000&}${initial}`
      });
    }

    wrappedTweet.forEach((line, idx) => {
      dialogues.push({
        style: 'Tweet',
        text: `{\\pos(${cardX + 46},${cardY + 168 + idx * lineH})}${formatMixedScriptAss(line)}`
      });
    });

    writeAssFile({ outPath: assPath, width: 1080, height: 1350, styles, dialogues });

    const bgColor = isDark ? '0x000000' : '0xF2F4F7';
    const inputs = ['-y', '-f', 'lavfi', '-i', `color=c=${bgColor}:s=1080x1350:d=1`, '-i', cardBgPath, '-i', avatarCirclePath, '-i', pillPath];
    const filters = [
      `[0:v][1:v]overlay=x=${cardX}:y=${cardY}[withcard]`,
      `[withcard][2:v]overlay=x=${cardX + 46}:y=${cardY + 44}[withdp]`
    ];

    let cur = '[withdp]';
    let idx = 4;

    if (verified) {
      inputs.push('-i', badgePath);
      const badgeX = Math.min(cardX + cardW - 70, Math.round(nameX + measureWeightedChars(displayName) * 19 + 12));
      filters.push(`${cur}[${idx}:v]overlay=x=${badgeX}:y=${cardY + 46}[withver]`);
      cur = '[withver]';
      idx++;
    }

    if (hasReaction) {
      inputs.push('-i', reactionImagePath);
      const reactY = cardY + cardH + 30;
      const reactH = Math.max(320, 1350 - reactY - 24);
      const reactW = 980;
      filters.push(`[${idx}:v]scale=${reactW}:${reactH}:force_original_aspect_ratio=increase,crop=${reactW}:${reactH},eq=contrast=1.04:saturation=1.08[react]`);
      filters.push(`${cur}[react]overlay=x=50:y=${reactY}[withreact]`);
      cur = '[withreact]';
      idx++;
    }

    filters.push(`${cur}[3:v]overlay=x=(W-w)/2:y=H-68[withpill]`);
    filters.push(`[withpill]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`);

    await runCmd('ffmpeg', [...inputs, '-filter_complex', filters.join('; '), '-map', '[outv]', '-frames:v', '1', out]);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { hookText: tweetText.slice(0, 80), punchlineText: handle, format: 'tweet_card', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    theme,
    dimensions: '1080x1350 (4:5 Tweet Card)',
    instagramSEO: seo
  };
}

/**
 * 6. NEW v3.0: WhatsApp / iMessage Fake Chat Meme (1080x1350)
 * messages: Array of { sender: 'them' | 'me', text: string, time?: string }
 */
export async function renderFakeChatMeme({
  contactName = 'Best Friend 😂',
  statusText = 'online',
  messages = [],
  reactionImagePath = null,
  theme = 'whatsapp_dark',
  watermark = '@soo_funny_memes',
  outputPath
}) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('At least 1 chat message is required.');
  }

  const out = outputPath || join(STUDIO_DIR, `chat_${Date.now()}.png`);
  const hasReaction = Boolean(reactionImagePath && existsSync(reactionImagePath));

  const chatPalettes = {
    whatsapp_dark: {
      bg: '0x0B141A',
      header: '0x202C33',
      headerText: '#E9EDEF',
      subText: '#8696A0',
      inBg: [32, 44, 51, 255],
      outBg: [0, 92, 75, 255],
      msgText: '#E9EDEF'
    },
    whatsapp_light: {
      bg: '0xECE5DD',
      header: '0x075E54',
      headerText: '#FFFFFF',
      subText: '#D0ECE7',
      inBg: [255, 255, 255, 255],
      outBg: [217, 253, 211, 255],
      msgText: '#111B21'
    },
    imessage: {
      bg: '0xFFFFFF',
      header: '0xF2F2F7',
      headerText: '#000000',
      subText: '#8E8E93',
      inBg: [233, 233, 235, 255],
      outBg: [0, 122, 255, 255],
      msgText: '#000000',
      outText: '#FFFFFF'
    }
  };
  const pal = chatPalettes[theme] || chatPalettes.whatsapp_dark;

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'chat.ass');
    const avatarPath = join(tmp, 'dp.png');
    const pillPath = join(tmp, 'wm_pill.png');

    createRoundedRectPng({ width: 82, height: 82, radius: 41, bgRgba: [255, 230, 0, 255], outPath: avatarPath });
    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 48, radius: 24, bgRgba: [0, 0, 0, 185], outPath: pillPath });

    const styles = [
      { name: 'HeaderName', fontName: 'Inter 24pt Black', fontSize: 36, primaryHex: pal.headerText, alignment: 7 },
      { name: 'HeaderSub', fontName: 'Kabel', fontSize: 24, primaryHex: pal.subText, alignment: 7 },
      { name: 'MsgIn', fontName: 'Inter 24pt Black', fontSize: 34, primaryHex: pal.msgText, alignment: 7 },
      { name: 'MsgOut', fontName: 'Inter 24pt Black', fontSize: 34, primaryHex: pal.outText || pal.msgText, alignment: 7 },
      { name: 'Badge', fontName: 'Kabel', fontSize: 26, primaryHex: '#FFFFFF', alignment: 5 }
    ];

    const dialogues = [
      { style: 'HeaderName', text: `{\\pos(156,34)}${formatMixedScriptAss(contactName)}` },
      { style: 'HeaderSub', text: `{\\pos(156,78)}${formatMixedScriptAss(statusText)}` },
      { style: 'Badge', text: `{\\pos(85,68)\\fs40\\c&H000000&\\an5}${(contactName || 'B')[0].toUpperCase()}` },
      { style: 'Badge', text: `{\\pos(540,1306)}${formatMixedScriptAss(watermark)}` }
    ];

    const inputs = ['-y', '-f', 'lavfi', '-i', `color=c=${pal.bg}:s=1080x1350:d=1`, '-i', avatarPath, '-i', pillPath];
    const filters = [
      `[0:v]drawbox=x=0:y=0:w=1080:h=136:color=${pal.header}:t=fill[hdr]`,
      `[hdr][1:v]overlay=x=44:y=27[withdp]`
    ];

    let cur = '[withdp]';
    let inpIdx = 3;
    let curY = 175;

    for (let i = 0; i < Math.min(6, messages.length); i++) {
      const m = messages[i];
      const isMe = (m.sender || '').toLowerCase() === 'me';
      const lines = wrapTextLines(m.text, 28);
      const maxLineW = Math.max(...lines.map(l => measureWeightedChars(l))) * 18.5;
      const bubbleW = Math.min(760, Math.max(220, Math.round(maxLineW + 64)));
      const lineH = 44;
      const bubbleH = Math.max(78, 36 + lines.length * lineH);
      const bx = isMe ? 1080 - 44 - bubbleW : 44;

      const bubblePng = join(tmp, `bubble_${i}.png`);
      createRoundedRectPng({
        width: bubbleW,
        height: bubbleH,
        radius: 26,
        bgRgba: isMe ? pal.outBg : pal.inBg,
        outPath: bubblePng
      });

      inputs.push('-i', bubblePng);
      filters.push(`${cur}[${inpIdx}:v]overlay=x=${bx}:y=${curY}[b${i}]`);
      cur = `[b${i}]`;
      inpIdx++;

      lines.forEach((line, li) => {
        dialogues.push({
          style: isMe ? 'MsgOut' : 'MsgIn',
          text: `{\\pos(${bx + 30},${curY + 20 + li * lineH})}${formatMixedScriptAss(line)}`
        });
      });

      curY += bubbleH + 22;
    }

    if (hasReaction && curY < 1050) {
      inputs.push('-i', reactionImagePath);
      const reactH = 1350 - curY - 30;
      filters.push(`[${inpIdx}:v]scale=992:${reactH}:force_original_aspect_ratio=increase,crop=992:${reactH}[react]`);
      filters.push(`${cur}[react]overlay=x=44:y=${curY}[withreact]`);
      cur = '[withreact]';
      inpIdx++;
    }

    writeAssFile({ outPath: assPath, width: 1080, height: 1350, styles, dialogues });

    filters.push(`${cur}[2:v]overlay=x=(W-w)/2:y=H-68[withpill]`);
    filters.push(`[withpill]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`);

    await runCmd('ffmpeg', [...inputs, '-filter_complex', filters.join('; '), '-map', '[outv]', '-frames:v', '1', out]);
  });

  const summary = messages.map(m => m.text).join(' / ').slice(0, 90);
  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { topic: contactName, hookText: summary, punchlineText: statusText, format: 'fake_chat', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    theme,
    dimensions: '1080x1350 (4:5 Fake Chat)',
    instagramSEO: seo
  };
}

/**
 * 7. NEW v3.0: 3-Panel Stacked Comic Meme (1080x1350)
 * panels: Array of 3 objects { imagePath, caption, captionColor }
 */
export async function renderThreePanelMeme({
  panels,
  watermark = '@soo_funny_memes',
  outputPath
}) {
  if (!Array.isArray(panels) || panels.length !== 3) {
    throw new Error('Exactly 3 panels are required for renderThreePanelMeme.');
  }
  for (const p of panels) {
    const img = p.imagePath || p.image_path;
    if (!img || !existsSync(img)) {
      throw new Error(`Panel image not found: ${img}`);
    }
  }

  const out = outputPath || join(STUDIO_DIR, `comic3_${Date.now()}.png`);

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'comic3.ass');
    const pillPath = join(tmp, 'wm_pill.png');

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 46, radius: 23, bgRgba: [0, 0, 0, 175], outPath: pillPath });

    const styles = [
      { name: 'PanelCap', fontName: 'Inter 24pt Black', fontSize: 40, primaryHex: '#FFFFFF', outlineHex: '#000000', borderStyle: 1, outline: 5, shadow: 2, alignment: 2, marginL: 40, marginR: 40, marginV: 14 },
      { name: 'Badge', fontName: 'Kabel', fontSize: 24, primaryHex: '#FFFFFF', alignment: 5 }
    ];

    const dialogues = [
      { style: 'Badge', text: `{\\pos(${1080 - Math.round(pillW / 2) - 20},43)}${formatMixedScriptAss(watermark)}` }
    ];

    const panelH = 448;
    panels.forEach((p, idx) => {
      const cap = (p.caption || '').trim();
      if (!cap) return;
      const lines = wrapTextLines(cap, 36).join('\n');
      const bottomY = (idx + 1) * panelH - 18;
      const colorTag = p.captionColor ? `\\c${hexToAssColor(p.captionColor)}` : '';
      dialogues.push({
        style: 'PanelCap',
        text: `{\\pos(540,${bottomY})${colorTag}}${formatMixedScriptAss(lines)}`
      });
    });

    writeAssFile({ outPath: assPath, width: 1080, height: 1350, styles, dialogues });

    const inputs = [
      '-y',
      '-i', panels[0].imagePath || panels[0].image_path,
      '-i', panels[1].imagePath || panels[1].image_path,
      '-i', panels[2].imagePath || panels[2].image_path,
      '-i', pillPath
    ];

    const filterComplex = [
      `[0:v]scale=1080:448:force_original_aspect_ratio=increase,crop=1080:448[p0]`,
      `[1:v]scale=1080:448:force_original_aspect_ratio=increase,crop=1080:448[p1]`,
      `[2:v]scale=1080:448:force_original_aspect_ratio=increase,crop=1080:448[p2]`,
      `[p0][p1][p2]vstack=inputs=3,pad=1080:1350:0:0:black[stacked]`,
      `[stacked]drawbox=x=0:y=447:w=1080:h=4:color=black:t=fill,drawbox=x=0:y=895:w=1080:h=4:color=black:t=fill[borders]`,
      `[borders][3:v]overlay=x=W-w-20:y=20[withpill]`,
      `[withpill]ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`
    ].join('; ');

    await runCmd('ffmpeg', [...inputs, '-filter_complex', filterComplex, '-map', '[outv]', '-frames:v', '1', out]);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    seoParams: { hookText: panels[0].caption || '', punchlineText: panels[2].caption || '', format: '3_panel_comic', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    dimensions: '1080x1350 (4:5 3-Panel Comic)',
    instagramSEO: seo
  };
}

/**
 * 8. NEW v3.0: Instagram Reels 9:16 Video Meme Engine (1080x1920 MP4)
 * Uses FFmpeg zoompan (Ken Burns motion) + optional background audio/SFX.
 */
export async function renderReelMeme({
  imagePath,
  hookText = '',
  punchlineText = '',
  emoji = 'joy',
  watermark = '@soo_funny_memes',
  theme = 'yellow',
  audioPath = null,
  songQuery = '',
  songMood = '',
  songDropSec = null,
  videoTwistSec = null,
  duration = 7,
  motion = 'zoom_in',
  outputPath
}) {
  if (!existsSync(imagePath)) {
    throw new Error(`Input image not found: ${imagePath}`);
  }

  const out = outputPath || join(STUDIO_DIR, `reel_${Date.now()}.mp4`);
  const emojiFile = getEmojiPath(emoji);
  const fps = 30;
  const totalFrames = Math.max(90, Math.min(450, Math.round(duration * fps))); // 3s to 15s

  let resolvedAudio = audioPath;
  if (!resolvedAudio && (songQuery || songMood)) {
    const picked = resolveSongForReel({
      songQuery,
      songMood,
      captionText: `${hookText} ${punchlineText}`.trim(),
      emoji,
      videoTwistSec: videoTwistSec ?? Number((duration * 0.35).toFixed(2)),
      videoDurationSec: duration
    });
    if (picked.songPath) resolvedAudio = picked.songPath;
  }
  const hasAudio = Boolean(resolvedAudio && existsSync(resolvedAudio));
  let audioAlignment = null;
  if (hasAudio) {
    const twistSec = (videoTwistSec !== null && videoTwistSec !== undefined)
      ? Number(videoTwistSec)
      : Number((duration * 0.35).toFixed(2));
    let dropSec = songDropSec;
    let songDur = null;
    if (dropSec === null || dropSec === undefined) {
      const analysis = await analyzeSongBestMoment(resolvedAudio);
      dropSec = selectDropForTwist(analysis, twistSec);
      songDur = analysis.durationSec || null;
    }
    audioAlignment = computeBeatSyncAlignment({
      songDropSec: dropSec,
      videoTwistSec: twistSec,
      videoDurationSec: duration,
      songDurationSec: songDur
    });
  }

  let zoomExpr = `min(zoom+0.0012,1.22)`;
  let xExpr = `(iw-iw/zoom)/2`;
  let yExpr = `(ih-ih/zoom)/2`;

  if (motion === 'zoom_out') {
    zoomExpr = `if(eq(on,1),1.22,max(zoom-0.0012,1.0))`;
  } else if (motion === 'pan_right') {
    zoomExpr = `1.18`;
    xExpr = `min(iw-iw/zoom, on*1.5)`;
  }

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'reel.ass');
    const pillPath = join(tmp, 'wm_pill.png');

    const pillW = Math.min(540, Math.max(240, Math.round(measureWeightedChars(watermark) * 18 + 44)));
    createRoundedRectPng({ width: pillW, height: 50, radius: 25, bgRgba: [0, 0, 0, 185], outPath: pillPath });

    // Place meme card inside Instagram 9:16 Safe Zone (top margin 260px, height 1350px)
    const cardTopY = 260;
    const hasHeader = Boolean(hookText || punchlineText);

    let headerH = 0;
    let emojiX = 500;
    let emojiY = 300;
    const themeCfg = THEMES[theme] || THEMES.yellow;

    if (hasHeader) {
      const res = prepareHeaderAss({
        assPath,
        hookText: hookText || ' ',
        punchlineText: punchlineText || ' ',
        watermark,
        theme,
        canvasWidth: 1080,
        canvasHeight: 1920,
        headerOffsetY: cardTopY,
        watermarkY: cardTopY + 1350 - 44
      });
      headerH = res.headerH;
      emojiX = res.emojiX;
      emojiY = res.emojiY;
    } else {
      writeAssFile({
        outPath: assPath,
        width: 1080,
        height: 1920,
        styles: [{ name: 'Badge', fontName: 'Kabel', fontSize: 26, primaryHex: '#FFFFFF', alignment: 5 }],
        dialogues: [{ style: 'Badge', text: `{\\pos(540,1566)}${formatMixedScriptAss(watermark)}` }]
      });
    }

    const visualH = hasHeader ? (1350 - headerH) : 1350;
    const visualY = cardTopY + headerH;

    const filterParts = [
      // Ambient blurred 9:16 background from source photo
      `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:5,eq=brightness=-0.22[bg]`,
      // Smooth Ken Burns zoompan on the meme visual
      `[0:v]scale=2160:-1,zoompan=z='${zoomExpr}':x='${xExpr}':y='${yExpr}':d=${totalFrames}:s=1080x${visualH}:fps=${fps},eq=contrast=1.05:saturation=1.1[anim]`
    ];

    let canvas = '[bg]';
    if (hasHeader) {
      filterParts.push(`${canvas}drawbox=x=0:y=${cardTopY}:w=1080:h=${headerH}:color=${themeCfg.bg}:t=fill[hdrbg]`);
      canvas = '[hdrbg]';
    }

    filterParts.push(`${canvas}[anim]overlay=x=0:y=${visualY}[withanim]`);
    filterParts.push(`[withanim][2:v]overlay=x=(W-w)/2:y=${cardTopY + 1350 - 69}[withpill]`);

    let cur = '[withpill]';
    if (hasHeader && punchlineText) {
      filterParts.push(`[1:v]scale=50:50[emo]`);
      filterParts.push(`${cur}[emo]overlay=x=${emojiX}:y=${emojiY}[withemo]`);
      cur = '[withemo]';
    }

    filterParts.push(`${cur}ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`);

    const inputs = ['-y', '-i', imagePath, '-i', emojiFile, '-i', pillPath];
    let audioFilterOut = '3:a';
    if (hasAudio) {
      inputs.push('-ss', String(audioAlignment.audioStartSec), '-t', String(duration + 2), '-i', resolvedAudio);
      const fadeSt = Math.max(0, duration - 0.35).toFixed(2);
      const delayF = audioAlignment.delayMs > 0 ? `,adelay=${audioAlignment.delayMs}|${audioAlignment.delayMs}` : '';
      filterParts.push(`[3:a]aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS${delayF},atrim=0:${duration},afade=t=out:st=${fadeSt}:d=0.35[outa]`);
      audioFilterOut = '[outa]';
    } else {
      inputs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    }

    const args = [
      ...inputs,
      '-filter_complex', filterParts.join('; '),
      '-map', '[outv]',
      '-map', audioFilterOut,
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-t', String(duration),
      '-shortest',
      '-movflags', '+faststart',
      out
    ];

    await runCmd('ffmpeg', args);
  });

  const { galleryPath, seo } = copyOutputAndSeo({
    outPath: out,
    subDir: 'Reels',
    seoParams: { hookText, punchlineText, format: 'reel', watermark }
  });

  return {
    success: true,
    outputPath: out,
    galleryPath,
    durationSeconds: duration,
    motion,
    hasCustomAudio: hasAudio,
    songUsed: hasAudio ? resolvedAudio : null,
    beatSync: audioAlignment,
    dimensions: '1080x1920 (9:16 Instagram Reel)',
    instagramSEO: seo
  };
}

const QUALITY_PRESETS = {
  '1080p': { width: 1080, height: 1920, crf: '17', preset: 'veryfast' },
  '2k': { width: 1440, height: 2560, crf: '17', preset: 'veryfast' },
  '4k': { width: 2160, height: 3840, crf: '18', preset: 'veryfast' }
};

/**
 * 9. UPGRADED v2.0: Creator's Exact CapCut-Style Pro Meme Reel (9:16 60fps 1080p/2K/4K)
 * Exact visual & audio structure:
 *  - Pure solid #000000 Black 9:16 canvas
 *  - Edge-to-edge full-width centered action video with dead intro/tail trimmed & clutter cropped
 *  - Strictly SINGLE-LINE Big Bold White (#FFFFFF) caption in Inter 24pt Black / Kabel + Google Noto Color Emoji (NO pill bg by default)
 *  - Auto alpha-trimmed transparent reaction PNG cutout placed 100% FLUSH at bottom-left inside video edge
 *  - Smart audio logic: preserves Hindi dialogue + sidechain-ducked soft BGM bed, mutes non-Hindi audio 100% + full beat-synced song
 *  - Optional reaction video cutaway (.mp4 from A1 Memes) appended seamlessly after main punchline
 */
/**
 * Resolve timed reaction video cues (auto or explicit) for Reaction Meme style.
 */
async function prepareReactionCues({
  isReactionMemeStyle,
  reactionCues,
  reactionBgRemove = true,
  plan,
  mainDuration,
  twistSec,
  activeReelType,
  captionText,
  activeSummary,
  topic,
  keywords,
  effectiveEmoji,
  safeCorner,
  altCorner
}) {
  let rawCues = Array.isArray(reactionCues) && reactionCues.length > 0 ? reactionCues : null;
  if (!rawCues && isReactionMemeStyle) {
    const planCues = plan?.selectedAssets?.recommendedReactionCues;
    if (Array.isArray(planCues) && planCues.length > 0) {
      rawCues = planCues;
    } else {
      rawCues = recommendReactionClipsForVideo({
        reelType: activeReelType,
        captionText,
        videoSummary: activeSummary,
        topic,
        keywords,
        emoji: effectiveEmoji,
        durationSec: mainDuration,
        twistSec,
        safePosition: safeCorner,
        altPosition: altCorner
      }).cues;
    }
  }
  if (!rawCues || rawCues.length === 0) return [];

  const candidates = rawCues
    .slice(0, 4)
    .map((item) => {
      let clipPath = item?.clipPath || item?.clip_path || null;
      const query = item?.query || item?.clipQuery || item?.clip_query || '';
      if ((!clipPath || !existsSync(clipPath)) && query) {
        const picked = pickLocalAsset({ category: 'clips', query });
        if (picked) clipPath = picked.path;
      }
      return { item, clipPath };
    })
    .filter(({ clipPath }) => Boolean(clipPath && existsSync(clipPath)));
  if (candidates.length === 0) return [];

  // Stage 1: parallel probe, reaction-window detection, and green-screen check across all cue clips
  const stage1 = await Promise.all(
    candidates.map(async ({ item, clipPath }) => {
      const reqMode = String(item?.mode || 'auto').toLowerCase();
      const cProbe = await probeMedia(clipPath);
      const rawClipDur = Math.max(0.6, cProbe.duration || 3.0);
      const [win, gs] = await Promise.all([
        detectClipReactionWindow(clipPath, rawClipDur),
        (reqMode === 'auto' || reqMode === 'greenscreen') ? detectGreenScreenClip(clipPath) : Promise.resolve(null)
      ]);
      return { item, clipPath, reqMode, cProbe, rawClipDur, win, gs };
    })
  );

  // Stage 2: sequential non-overlapping timeline placement on main video
  const planned = [];
  let minNextStartSec = 0;
  for (const entry of stage1) {
    const { item, clipPath, reqMode, cProbe, rawClipDur, win, gs } = entry;
    const clipStartSec = item?.clipStartSec !== undefined || item?.clip_start_sec !== undefined
      ? Math.max(0, Math.min(rawClipDur - 0.6, Number(item?.clipStartSec ?? item?.clip_start_sec ?? 0)))
      : win.clipStartSec;
    const availClipDur = Math.max(0.6, Number((rawClipDur - clipStartSec).toFixed(2)));
    const naturalDur = Math.min(availClipDur, Math.max(win.naturalDurationSec, Number((win.naturalEndSec - clipStartSec).toFixed(2))));

    let startSec = Math.max(0, Number(item?.startSec ?? item?.start_sec ?? 0));
    if (minNextStartSec > 0 && startSec < minNextStartSec + 0.25) {
      startSec = Number((minNextStartSec + 0.25).toFixed(2));
    }
    if (startSec >= mainDuration - 0.8) continue;

    const maxAvailOnMain = Math.max(0.6, Math.min(availClipDur, mainDuration - startSec - 0.05));
    const reqDur = item?.durationSec ?? item?.duration_sec;
    // Never cut off spoken meme dialogue or expression early unless caller forces strictDuration
    const minNeededDur = item?.strictDuration === true
      ? Number(reqDur ?? naturalDur)
      : Math.max(Number(reqDur || 0), naturalDur);
    if (maxAvailOnMain < Math.min(naturalDur * 0.85, 1.35) && item?.strictDuration !== true) {
      continue;
    }

    const cueDur = Number(Math.max(0.6, Math.min(minNeededDur, maxAvailOnMain)).toFixed(2));
    const endSec = Number((startSec + cueDur).toFixed(2));
    minNextStartSec = endSec;

    const reqRaw = String(item?.mode || 'auto').toLowerCase();
    const isAiCutoutAlias = ['ai_cutout', 'remove_bg', 'nobg', 'cutout', 'transparent', 'matte'].includes(reqRaw);
    let mode = isAiCutoutAlias ? 'ai_cutout' : reqRaw;
    let keyHex = item?.keyHex || null;
    if (mode === 'auto' || mode === 'greenscreen') {
      if (gs?.isGreenScreen) {
        mode = 'greenscreen';
        keyHex = keyHex || gs.keyHex || '0x00D800';
      } else if (reqRaw === 'auto') {
        mode = reactionBgRemove ? 'ai_cutout' : 'circle_pip';
      }
    }

    const posRaw = String(item?.position || 'auto').toLowerCase();
    const position = posRaw === 'auto'
      ? (planned.length % 2 === 0 ? altCorner : safeCorner)
      : posRaw;

    planned.push({
      item,
      clipPath,
      cProbe,
      rawClipDur,
      win,
      clipStartSec,
      startSec,
      cueDur,
      endSec,
      mode,
      isExplicitAiCutout: isAiCutoutAlias,
      keyHex,
      position
    });
  }

  // Stage 3: parallel face-tracking / crop-bounds / AI matte resolution + smart cutout-vs-circle quality gate
  return Promise.all(
    planned.map(async (p) => {
      const { item, clipPath, cProbe, rawClipDur, win, clipStartSec, startSec, cueDur, endSec, keyHex, position, isExplicitAiCutout } = p;
      let resolvedMode = p.mode;
      let cutoutQuality = null;
      const wantsAudio = Boolean(cProbe.hasAudio) && !(item?.muteAudio === true || item?.mute_audio === true);
      const hasWinLoudness = typeof win?.hasAudibleSpeech === 'boolean' && typeof win?.makeupDb === 'number';

      const resolveVisual = async () => {
        if (resolvedMode === 'ai_cutout') {
          try {
            const lbCrop = await detectCropBounds(clipPath, Math.min(rawClipDur - 0.2, clipStartSec + Math.min(0.55, cueDur * 0.3)));
            const aiMatte = await generateAiVideoMatte({
              clipPath,
              clipStartSec,
              durationSec: cueDur,
              targetFps: 24,
              targetWidth: 384,
              downsampleRatio: 0.75,
              cropBounds: lbCrop
            });
            cutoutQuality = aiMatte?.cutoutQuality || null;
            const isCleanCutout = cutoutQuality ? cutoutQuality.isClean !== false : true;
            if (isExplicitAiCutout || isCleanCutout) {
              return { type: 'ai_cutout', data: aiMatte };
            }
            // Auto fallback to clean circular PiP when BG removal has hazy halos or messy framing
            resolvedMode = 'circle_pip';
          } catch (_) {
            resolvedMode = 'circle_pip';
          }
        }
        if (resolvedMode === 'circle_pip') {
          return {
            type: 'circle_pip',
            data: await detectCharacterFaceCrop(clipPath, Math.min(rawClipDur, clipStartSec + cueDur), cProbe.width || 640, cProbe.height || 480)
          };
        }
        if (resolvedMode === 'greenscreen') {
          return {
            type: 'greenscreen',
            data: await detectCropBounds(clipPath, Math.min(rawClipDur - 0.2, clipStartSec + Math.min(0.55, cueDur * 0.3)))
          };
        }
        return { type: 'none', data: null };
      };

      const [visualRes, audioStats] = await Promise.all([
        resolveVisual(),
        wantsAudio
          ? (hasWinLoudness
              ? Promise.resolve({ hasAudibleSpeech: win.hasAudibleSpeech, makeupDb: win.makeupDb })
              : measureAudioLoudness(clipPath, Math.min(rawClipDur, clipStartSec + cueDur)))
          : Promise.resolve({ hasAudibleSpeech: false, makeupDb: 0 })
      ]);

      return {
        clipPath,
        clipName: basename(clipPath),
        clipStartSec,
        startSec,
        durationSec: cueDur,
        endSec,
        position,
        mode: resolvedMode,
        cutoutQuality,
        keyHex,
        activeCrop: visualRes.type === 'greenscreen' ? visualRes.data : null,
        faceTrack: visualRes.type === 'circle_pip' ? visualRes.data : null,
        aiMatte: visualRes.type === 'ai_cutout' ? visualRes.data : null,
        hasAudio: Boolean(cProbe.hasAudio),
        hasAudibleSpeech: audioStats.hasAudibleSpeech,
        makeupDb: audioStats.makeupDb,
        width: cProbe.width || 640,
        height: cProbe.height || 640,
        muteAudio: item?.muteAudio === true || item?.mute_audio === true,
        volume: Math.max(0.1, Math.min(2.0, Number(item?.volume ?? 1.15)))
      };
    })
  );
}

/**
 * CapCut-Style Pro 9:16 Reel Renderer (`Classic Cutout` & `Reaction Meme` Styles)
 */
export async function renderCapCutStyleReel({
  videoPath,
  captionText,
  style = 'auto',
  emoji = '',
  reelType = '',
  audioMode = 'auto',
  spokenLanguage = '',
  analysisPlanPath = null,
  autoCleanupPlan = true,
  stickerPath = null,
  stickerQuery = '',
  stickerAlign = 'flush',
  stickerPosition = 'auto',
  stickerMirror = 'auto',
  excludeStickers = [],
  avoidRecentStickers = false,
  reactionCues = null,
  reactionBgRemove = true,
  climaxText = '',
  climaxTextAtSec = null,
  climaxTextDurationSec = 3.5,
  songPath = null,
  songQuery = '',
  songMood = '',
  excludeSongs = [],
  avoidRecentSongsToday = false,
  videoTwistSec = null,
  songDropSec = null,
  sfxPath = null,
  sfxQuery = '',
  sfxAtSec = null,
  cutawayClipPath = null,
  cutawayClipQuery = '',
  cutawayMaxSec = 3.5,
  trimStart = null,
  trimEnd = null,
  cropTopPct = 0,
  cropBottomPct = 0,
  cropLeftPct = 0,
  cropRightPct = 0,
  autoCropBlackBars = true,
  fitMode = 'capcut_fullwidth',
  verticalFocus = 0.38,
  muteOriginal = undefined,
  captionBg = false,
  captionFont = 'inter_black',
  watermark = '',
  fps = 60,
  qualityPreset = '1080p',
  audioFadeOutSec = 0.35,
  topic = '',
  videoSummary = '',
  hashtags = [],
  keywords = [],
  outputPath
}) {
  if (!videoPath || !existsSync(videoPath)) {
    throw new Error(`Input video not found: ${videoPath}`);
  }
  if (!captionText) {
    throw new Error('captionText is required for CapCut-style meme reel.');
  }

  const plan = analysisPlanPath ? loadAnalysisPlan(analysisPlanPath) : null;
  let tempPlanCleaned = false;

  try {
    const out = outputPath || join(STUDIO_DIR, `pro_reel_${Date.now()}.mp4`);
    const presetCfg = QUALITY_PRESETS[String(qualityPreset || '1080p').toLowerCase()] || QUALITY_PRESETS['1080p'];
    const canvasW = presetCfg.width;
    const canvasH = presetCfg.height;
    const scaleFactor = canvasW / 1080;
    const targetFps = Math.max(24, Math.min(60, Number(fps) || 60));

    const effectiveTrimStart = trimStart !== null && trimStart !== undefined
      ? trimStart
      : (plan?.timeline?.suggestedTrimStart ?? 0);
    const hasManualCrop = (cropTopPct + cropBottomPct + cropLeftPct + cropRightPct) > 0;

    // Reuse cached probe & cropBounds from analysisPlanPath when available, else run in parallel for max speed
    let probe = plan?.probe || null;
    let detectedCrop = plan?.cropBounds || null;
    if (!probe) {
      if (!hasManualCrop && autoCropBlackBars && !detectedCrop) {
        [probe, detectedCrop] = await Promise.all([
          probeMedia(videoPath),
          detectCropBounds(videoPath, Math.min((Number(effectiveTrimStart) || 0) + 1.0, 1.0))
        ]);
      } else {
        probe = await probeMedia(videoPath);
      }
    } else if (!hasManualCrop && autoCropBlackBars && !detectedCrop) {
      detectedCrop = await detectCropBounds(videoPath, Math.min((Number(effectiveTrimStart) || 0) + 1.0, (probe.duration || 10) * 0.4));
    }

    const rawDur = probe.duration > 0 ? probe.duration : 15;
    const effectiveTrimEnd = trimEnd !== null && trimEnd !== undefined
      ? trimEnd
      : (plan?.timeline?.suggestedTrimEnd ?? null);

    const tStart = Math.max(0, Number(effectiveTrimStart) || 0);
    const tEnd = (effectiveTrimEnd !== null && effectiveTrimEnd !== undefined)
      ? Math.min(rawDur, Number(effectiveTrimEnd))
      : rawDur;
    const mainDuration = Math.max(1.5, Number((tEnd - tStart).toFixed(2)));

    const activeSummary = videoSummary || plan?.speech?.transcript || '';
    const typeProfile = classifyReelType({
      reelType: reelType || plan?.classification?.reelType || '',
      mood: songMood,
      captionText,
      videoSummary: activeSummary,
      topic,
      keywords,
      transcript: plan?.speech?.transcript || '',
      emoji: emoji && emoji !== 'auto' ? emoji : ''
    });
    const activeReelType = typeProfile.id;
    const resolvedStyle = resolveEditingStyle({
      style: (style && style !== 'auto') ? style : (plan?.editingStyle?.id || 'auto'),
      reelType: activeReelType,
      captionText,
      videoSummary: activeSummary,
      topic,
      durationSec: mainDuration
    });
    const isReactionMemeStyle = resolvedStyle.id === 'reaction_meme';
    const effectiveEmoji = (emoji && emoji !== 'auto') ? emoji : (plan?.classification?.suggestedEmoji || typeProfile.defaultEmoji || 'joy');
    const effectiveSongMood = songMood || typeProfile.songMoods[0] || '';

    const effectiveSpokenLang = spokenLanguage || plan?.speech?.detectedLanguage || '';
    const requestedMode = (audioMode && audioMode !== 'auto')
      ? audioMode
      : (plan?.audioPlan?.audioMode || 'auto');
    const audioDecision = decideAudioMode({
      requestedAudioMode: requestedMode,
      muteOriginal,
      spokenLanguage: effectiveSpokenLang,
      transcript: plan?.speech?.transcript || '',
      hasAudio: probe.hasAudio
    });
    const effectiveMuteOrig = audioDecision.muteOriginal;

    // Optional reaction video cutaway (.mp4 from /sdcard/A1 Memes; auto-suggested in Reaction Meme style)
    const cutawayDisabled = String(cutawayClipPath || '').toLowerCase() === 'none' || String(cutawayClipQuery || '').toLowerCase() === 'none';
    let resolvedCutaway = cutawayDisabled ? null : cutawayClipPath;
    if (!cutawayDisabled && !resolvedCutaway && cutawayClipQuery) {
      const pickedCut = pickLocalAsset({ category: 'clips', query: cutawayClipQuery });
      if (pickedCut) resolvedCutaway = pickedCut.path;
    }
    if (!cutawayDisabled && !resolvedCutaway && isReactionMemeStyle) {
      const planCut = plan?.selectedAssets?.recommendedCutawayClip;
      if (planCut?.clipPath && existsSync(planCut.clipPath)) {
        resolvedCutaway = planCut.clipPath;
      } else {
        const autoRecs = recommendReactionClipsForVideo({
          reelType: activeReelType,
          captionText,
          videoSummary: activeSummary,
          topic,
          keywords,
          emoji: effectiveEmoji,
          durationSec: mainDuration
        });
        if (autoRecs.cutawayClip?.clipPath) resolvedCutaway = autoRecs.cutawayClip.clipPath;
      }
    }
    const hasCutaway = Boolean(resolvedCutaway && existsSync(resolvedCutaway));
    let cutProbe = null;
    let cutawayDur = 0;
    if (hasCutaway) {
      cutProbe = await probeMedia(resolvedCutaway);
      const defaultCutCap = isReactionMemeStyle ? 2.6 : 3.5;
      cutawayDur = Math.max(0.8, Math.min(Number(cutawayMaxSec) || defaultCutCap, cutProbe.duration || defaultCutCap));
      cutawayDur = Number(cutawayDur.toFixed(2));
    }

    const totalDuration = Number((mainDuration + cutawayDur).toFixed(2));

    // Resolve initial crop region (manual percentages take priority, else pre-detected/optional cropdetect)
    let cropW = probe.width;
    let cropH = probe.height;
    let cropX = 0;
    let cropY = 0;

    if (hasManualCrop) {
      cropX = Math.round(probe.width * (cropLeftPct / 100));
      cropY = Math.round(probe.height * (cropTopPct / 100));
      cropW = Math.max(64, Math.round(probe.width * (1 - (cropLeftPct + cropRightPct) / 100)));
      cropH = Math.max(64, Math.round(probe.height * (1 - (cropTopPct + cropBottomPct) / 100)));
    } else if (autoCropBlackBars && detectedCrop && detectedCrop.w >= 120 && detectedCrop.h >= 120) {
      cropW = detectedCrop.w;
      cropH = detectedCrop.h;
      cropX = detectedCrop.x;
      cropY = detectedCrop.y;
    }

  // Ensure initial crop coordinates stay valid even dimensions
  cropW = Math.max(64, Math.floor(cropW / 2) * 2);
  cropH = Math.max(64, Math.floor(cropH / 2) * 2);

  // Fit video onto 9:16 pure black canvas matching CapCut Resize workflow
  const maxVideoH = Math.floor((1320 * scaleFactor) / 2) * 2;
  let scaledW = canvasW;
  let scaledH = Math.round(canvasW * (cropH / cropW));

  if (fitMode === 'contain') {
    if (scaledH > maxVideoH) {
      scaledH = maxVideoH;
      scaledW = Math.round(maxVideoH * (cropW / cropH));
    }
  } else {
    // 'capcut_fullwidth': edge-to-edge full width with clean top/bottom black bars (gently trim tall aspect excess)
    if (scaledH > maxVideoH) {
      const targetSrcH = Math.max(64, Math.floor((cropW * (maxVideoH / canvasW)) / 2) * 2);
      if (targetSrcH < cropH) {
        const excessSrcH = cropH - targetSrcH;
        const focus = Math.max(0, Math.min(1, Number(verticalFocus ?? 0.38)));
        cropY = Math.min(Math.max(0, cropY + Math.round(excessSrcH * focus)), Math.max(0, probe.height - targetSrcH));
        cropH = targetSrcH;
      }
      scaledH = maxVideoH;
    }
  }

  scaledW = Math.max(64, Math.floor(scaledW / 2) * 2);
  scaledH = Math.max(64, Math.floor(scaledH / 2) * 2);

  const videoX = Math.round((canvasW - scaledW) / 2);
  const videoY = Math.round((canvasH - scaledH) / 2);

  // Static PNG cutout is used in Classic Cutout ONLY; Reaction Meme explicitly disables static PNG overlays
  let stickerSelection = {
    stickerPath: null,
    method: isReactionMemeStyle ? 'disabled_in_reaction_meme' : 'none',
    matchedReasons: isReactionMemeStyle ? ['reaction_meme_uses_video_overlays'] : [],
    excludedRecentCount: 0,
    alternatives: []
  };
  let resolvedSticker = null;
  let hasSticker = false;

  if (!isReactionMemeStyle) {
    const mergedExcludeStickers = [
      ...(Array.isArray(excludeStickers) ? excludeStickers : []),
      ...(avoidRecentStickers ? getRecentlyUsedStickers(35) : [])
    ];
    const canReusePlanSticker = !stickerPath && !stickerQuery && plan?.selectedAssets?.recommendedStickerPath && plan?.classification?.reelType === activeReelType && existsSync(plan.selectedAssets.recommendedStickerPath);
    stickerSelection = canReusePlanSticker
      ? { stickerPath: plan.selectedAssets.recommendedStickerPath, method: 'analysis_plan_locked', matchedReasons: ['from_temp_analysis_plan'], excludedRecentCount: mergedExcludeStickers.length, alternatives: plan.selectedAssets.stickerAlternatives || [] }
      : resolveStickerForReel({
          stickerPath,
          stickerQuery,
          reelType: activeReelType,
          captionText,
          videoSummary: activeSummary,
          topic,
          keywords,
          emoji: effectiveEmoji,
          songMood: effectiveSongMood,
          excludeStickers: mergedExcludeStickers
        });
    resolvedSticker = stickerSelection.stickerPath;
    hasSticker = Boolean(resolvedSticker && existsSync(resolvedSticker));
    if (hasSticker && !stickerPath && avoidRecentStickers) {
      recordRecentStickerUsed(basename(resolvedSticker));
    }
  }

  let stickerCrop = null;
  let stkW = 0;
  let stkH = 0;
  let resolvedStickerPosition = 'bottom_left';
  let resolvedStickerAlign = 'flush_bottom_left';
  let resolvedStickerMirror = false;
  let stickerPlacementAnalysis = plan?.stickerPlacement || null;

  if (!stickerPlacementAnalysis && (hasSticker || isReactionMemeStyle)) {
    stickerPlacementAnalysis = await detectSafeStickerCorner(videoPath, {
      duration: mainDuration,
      cropBounds: { x: cropX, y: cropY, w: cropW, h: cropH }
    });
  }

  if (hasSticker) {
    const stkProbe = await probeMedia(resolvedSticker);
    stickerCrop = await detectOpaqueAlphaBounds(resolvedSticker, stkProbe.width, stkProbe.height);
    const maxStkW = Math.round(375 * scaleFactor);
    const maxStkH = Math.round(395 * scaleFactor);
    const ratio = Math.min(maxStkW / Math.max(1, stickerCrop.w), maxStkH / Math.max(1, stickerCrop.h));
    stkW = Math.max(32, Math.floor((stickerCrop.w * ratio) / 2) * 2);
    stkH = Math.max(32, Math.floor((stickerCrop.h * ratio) / 2) * 2);

    const normAlign = String(stickerAlign || 'flush').toLowerCase();
    const normPos = String(stickerPosition || 'auto').toLowerCase();
    if (normAlign === 'flush_bottom_right' || normPos === 'bottom_right' || normPos === 'right') {
      resolvedStickerPosition = 'bottom_right';
    } else if (normAlign === 'flush_bottom_left' || normPos === 'bottom_left' || normPos === 'left') {
      resolvedStickerPosition = 'bottom_left';
    } else {
      resolvedStickerPosition = stickerPlacementAnalysis?.recommendedPosition === 'bottom_right'
        ? 'bottom_right'
        : 'bottom_left';
    }

    resolvedStickerAlign = normAlign === 'overlap'
      ? (resolvedStickerPosition === 'bottom_right' ? 'overlap_bottom_right' : 'overlap')
      : (resolvedStickerPosition === 'bottom_right' ? 'flush_bottom_right' : 'flush_bottom_left');

    const normMirror = typeof stickerMirror === 'boolean'
      ? (stickerMirror ? 'always' : 'never')
      : String(stickerMirror || 'auto').toLowerCase();
    resolvedStickerMirror = normMirror === 'always' || normMirror === 'true'
      ? true
      : (normMirror === 'never' || normMirror === 'false'
          ? false
          : resolvedStickerPosition === 'bottom_right');
  }

  // Resolve song path cleanly (reuses pre-locked analysis plan song OR resolves mood-strictly) & compute exact beat-drop sync
  const twistSec = (videoTwistSec !== null && videoTwistSec !== undefined)
    ? Number(videoTwistSec)
    : (plan?.timeline?.estimatedTwistSec !== undefined ? Number(plan.timeline.estimatedTwistSec) : Number((mainDuration * 0.45).toFixed(2)));

  // Timed animated video reaction cues (core of Reaction Meme style, or explicit override)
  const safeReactCorner = stickerPlacementAnalysis?.recommendedPosition === 'bottom_left' ? 'bottom_left' : 'bottom_right';
  const altReactCorner = safeReactCorner === 'bottom_right' ? 'bottom_left' : 'bottom_right';
  const resolvedReactionCues = await prepareReactionCues({
    isReactionMemeStyle,
    reactionCues,
    reactionBgRemove,
    plan,
    mainDuration,
    twistSec,
    activeReelType,
    captionText,
    activeSummary,
    topic,
    keywords,
    effectiveEmoji,
    safeCorner: safeReactCorner,
    altCorner: altReactCorner
  });

  let songSelection = {
    songPath: null,
    method: 'original_only_no_bgm',
    matchScore: null,
    matchedReasons: [],
    alternatives: []
  };
  const wantsSong = audioDecision.audioMode !== 'original_only' && String(songPath || '').toLowerCase() !== 'none' && String(songQuery || '').toLowerCase() !== 'none';
  const canReusePlanSong = wantsSong && !songPath && !songQuery && !songMood && plan?.selectedAssets?.recommendedSongPath && plan?.classification?.reelType === activeReelType && existsSync(plan.selectedAssets.recommendedSongPath);

  if (canReusePlanSong) {
    songSelection = {
      songPath: plan.selectedAssets.recommendedSongPath,
      method: 'analysis_plan_locked',
      matchScore: null,
      matchedReasons: ['from_temp_analysis_plan'],
      alternatives: plan.selectedAssets.songAlternatives || []
    };
  } else if (wantsSong) {
    const mergedExcludeSongs = [
      ...(Array.isArray(excludeSongs) ? excludeSongs : []),
      ...(avoidRecentSongsToday ? getRecentlyUsedSongsToday() : [])
    ];
    songSelection = resolveSongForReel({
      songPath,
      songQuery,
      songMood: effectiveSongMood,
      reelType: activeReelType,
      captionText,
      videoSummary: activeSummary,
      topic,
      keywords,
      emoji: effectiveEmoji,
      videoTwistSec: twistSec,
      videoDurationSec: mainDuration,
      excludeSongs: mergedExcludeSongs
    });
  }

  const resolvedSong = songSelection.songPath;
  const hasSong = Boolean(resolvedSong && existsSync(resolvedSong));

  let beatAlignment = null;
  let detectedDropSec = songDropSec ?? (canReusePlanSong ? plan?.selectedAssets?.recommendedSongDropSec : null);
  if (hasSong) {
    let songDur = null;
    if (detectedDropSec === null || detectedDropSec === undefined) {
      const analysis = await analyzeSongBestMoment(resolvedSong);
      detectedDropSec = selectDropForTwist(analysis, twistSec);
      songDur = analysis.durationSec || null;
    }

    beatAlignment = computeBeatSyncAlignment({
      songDropSec: detectedDropSec,
      videoTwistSec: twistSec,
      videoDurationSec: mainDuration,
      songDurationSec: songDur
    });
  }

  // Resolve SFX from local SFX vaults if sfxQuery passed
  let resolvedSfx = sfxPath;
  if (!resolvedSfx && sfxQuery) {
    const pickedSfx = pickLocalAsset({ category: 'sfx', query: sfxQuery });
    if (pickedSfx) resolvedSfx = pickedSfx.path;
  }
  const hasSfx = Boolean(resolvedSfx && existsSync(resolvedSfx));

  // Extract inline emojis & resolve crisp Twemoji overlay
  const { cleanCaption, resolvedEmojiKey } = extractInlineEmojiAndCleanText(captionText, effectiveEmoji);
  const cleanClimaxText = String(climaxText || '')
    .replace(/\uFE0F/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const emojiFile = resolvedEmojiKey ? getEmojiPath(resolvedEmojiKey) : null;
  const hasEmoji = Boolean(emojiFile && existsSync(emojiFile));

  await withTempDir(async tmp => {
    const assPath = join(tmp, 'capcut_reel.ass');
    const capBgPath = join(tmp, 'cap_bg.png');

    // Strictly SINGLE-LINE caption using ONLY bundled 'Inter 24pt Black' or 'Kabel' + Google Noto Color Emoji
    const useKabel = String(captionFont || '').toLowerCase() === 'kabel';
    const captionFontName = useKabel ? 'Kabel' : 'Inter 24pt Black';
    const pxUnitRatio = useKabel ? 0.55 : 0.422;
    const rawEmojiRatio = 0.92;
    const rawGap = Math.round(14 * scaleFactor);

    const singleLineText = cleanCaption.replace(/\s*\r?\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const wrappedLines = [singleLineText];
    const lineUnits = Math.max(1, measureWeightedChars(singleLineText));

    // Start big & bold (~80px at 1080p) and smoothly scale down only as needed to guarantee ONE crisp line
    const targetMaxWidth = Math.round(960 * scaleFactor);
    const preferredFontSize = lineUnits <= 16 ? 82 : lineUnits <= 22 ? 72 : 66;
    const rawFontSize = Math.round(preferredFontSize * scaleFactor);
    const estWidth = lineUnits * rawFontSize * pxUnitRatio + (hasEmoji ? rawFontSize * rawEmojiRatio + rawGap : 0);
    const fitScale = estWidth > targetMaxWidth ? (targetMaxWidth / estWidth) : 1;

    const fontSize = Math.max(Math.round(34 * scaleFactor), Math.round(rawFontSize * fitScale));
    const lineH = Math.round(fontSize * 1.18);
    const textBlockH = lineH;

    const lastLineUnits = lineUnits;
    const pxPerUnit = fontSize * pxUnitRatio;
    const emojiSize = Math.round(fontSize * rawEmojiRatio);
    const emojiGap = rawGap;

    // Position single-line bold white caption hugging directly above video top edge (matching creator red-mark guide)
    const visualHalfH = Math.round(Math.max(fontSize * 0.78, hasEmoji ? emojiSize : 0) / 2);
    const capMarginAboveVid = Math.round(12 * scaleFactor);
    const minTopY = Math.round(105 * scaleFactor);
    const capCenterY = Math.max(minTopY, videoY - visualHalfH - capMarginAboveVid);

    const pillW = Math.min(Math.round(1000 * scaleFactor), Math.max(Math.round(280 * scaleFactor), Math.round(lineUnits * pxPerUnit + (hasEmoji ? emojiSize + 56 * scaleFactor : 64 * scaleFactor))));
    const pillH = Math.max(Math.round(80 * scaleFactor), textBlockH + Math.round(34 * scaleFactor));

    if (captionBg) {
      createRoundedRectPng({
        width: pillW,
        height: pillH,
        radius: Math.round(20 * scaleFactor),
        bgRgba: [24, 24, 28, 225],
        outPath: capBgPath
      });
    }

    const styles = [
      {
        name: 'Cap',
        fontName: captionFontName,
        bold: 0,
        fontSize,
        primaryHex: '#FFFFFF',
        outlineHex: '#000000',
        outline: 0,
        shadow: 0,
        alignment: 5,
        marginL: Math.round(40 * scaleFactor),
        marginR: Math.round(40 * scaleFactor),
        marginV: 0
      },
      {
        name: 'WM',
        fontName: 'Kabel',
        fontSize: Math.round(22 * scaleFactor),
        primaryHex: '#AAAAAA',
        alignment: 5
      },
      {
        name: 'Climax',
        fontName: captionFontName,
        bold: 0,
        fontSize: Math.round(44 * scaleFactor),
        primaryHex: '#FFFFFF',
        outlineHex: '#000000',
        outline: Math.max(2, Math.round(4 * scaleFactor)),
        shadow: Math.max(1, Math.round(2 * scaleFactor)),
        alignment: 2,
        marginL: Math.round(40 * scaleFactor),
        marginR: Math.round(40 * scaleFactor),
        marginV: Math.round(24 * scaleFactor)
      }
    ];

    const assEnd = formatAssTime(totalDuration + 2);
    const dialogues = [];
    const cx = Math.round(canvasW / 2);
    const startLineY = capCenterY;
    const lineX = hasEmoji ? Math.round(cx - (emojiGap + emojiSize) / 2) : cx;

    dialogues.push({
      style: 'Cap',
      end: assEnd,
      text: `{\\pos(${lineX},${capCenterY})}${formatMixedScriptAss(singleLineText)}`
    });

    if (cleanClimaxText) {
      const cStart = Math.max(0.2, Math.min(mainDuration - 0.8, Number(climaxTextAtSec ?? (mainDuration * 0.72))));
      const cEnd = Math.min(mainDuration, cStart + Math.max(1.2, Number(climaxTextDurationSec) || 3.5));
      const climaxY = Math.min(videoY + scaledH - Math.round(48 * scaleFactor), canvasH - Math.round(140 * scaleFactor));
      dialogues.push({
        style: 'Climax',
        start: formatAssTime(cStart),
        end: formatAssTime(cEnd),
        text: `{\\pos(${cx},${climaxY})}${formatMixedScriptAss(cleanClimaxText)}`
      });
    }

    if (watermark) {
      dialogues.push({
        style: 'WM',
        end: assEnd,
        text: `{\\pos(${cx},${Math.min(canvasH - Math.round(90 * scaleFactor), videoY + scaledH + Math.round(135 * scaleFactor))})}${formatMixedScriptAss(watermark)}`
      });
    }

    writeAssFile({ outPath: assPath, width: canvasW, height: canvasH, styles, dialogues });

    const inputs = ['-y', '-ss', String(tStart), '-t', String(mainDuration), '-i', videoPath];
    let nextIdx = 1;

    let capBgIdx = -1;
    if (captionBg) {
      inputs.push('-i', capBgPath);
      capBgIdx = nextIdx++;
    }

    let emojiIdx = -1;
    if (hasEmoji) {
      inputs.push('-i', emojiFile);
      emojiIdx = nextIdx++;
    }

    let stickerIdx = -1;
    if (hasSticker) {
      inputs.push('-i', resolvedSticker);
      stickerIdx = nextIdx++;
    }

    let cutIdx = -1;
    if (hasCutaway) {
      inputs.push('-ss', '0', '-t', String(cutawayDur), '-i', resolvedCutaway);
      cutIdx = nextIdx++;
    }

    let songIdx = -1;
    if (hasSong) {
      inputs.push('-ss', String(beatAlignment.audioStartSec), '-t', String(totalDuration + 2), '-i', resolvedSong);
      songIdx = nextIdx++;
    }

    let sfxIdx = -1;
    if (hasSfx) {
      inputs.push('-i', resolvedSfx);
      sfxIdx = nextIdx++;
    }

    let silentIdx = -1;
    const pipSize = Math.floor((252 * scaleFactor) / 2) * 2;
    const pipCues = resolvedReactionCues.filter(c => c.mode === 'circle_pip');
    let pipMaskIdx = -1;
    let pipRingIdx = -1;
    const pipFps = Math.min(targetFps, 30);
    if (pipCues.length > 0) {
      const pipMaskPath = join(tmp, 'pip_circle_mask.png');
      const pipRingPath = join(tmp, 'pip_circle_ring.png');
      const maxPipCueDur = Number((Math.max(...pipCues.map(c => c.durationSec || 3.0)) + 0.25).toFixed(2));
      createCircleMaskPng({ size: pipSize, outPath: pipMaskPath });
      createRoundedRectPng({
        width: pipSize,
        height: pipSize,
        radius: Math.floor(pipSize / 2),
        bgRgba: [0, 0, 0, 0],
        borderRgba: [255, 255, 255, 255],
        borderWidth: Math.max(3, Math.round(5 * scaleFactor)),
        outPath: pipRingPath
      });
      inputs.push('-loop', '1', '-framerate', String(pipFps), '-t', String(maxPipCueDur), '-i', pipMaskPath);
      pipMaskIdx = nextIdx++;
      inputs.push('-loop', '1', '-framerate', String(pipFps), '-t', String(maxPipCueDur), '-i', pipRingPath);
      pipRingIdx = nextIdx++;
    }

    for (const rc of resolvedReactionCues) {
      inputs.push('-ss', String(rc.clipStartSec || 0), '-t', String(rc.durationSec), '-i', rc.clipPath);
      rc.inputIdx = nextIdx++;
      if (rc.mode === 'ai_cutout' && rc.aiMatte?.alphaPath && existsSync(rc.aiMatte.alphaPath)) {
        inputs.push('-i', rc.aiMatte.alphaPath);
        rc.alphaIdx = nextIdx++;
      } else {
        rc.alphaIdx = -1;
      }
    }

    const useOrigAudio = !effectiveMuteOrig && probe.hasAudio;
    const useCutAudio = hasCutaway && cutProbe?.hasAudio;
    const cutAudioStats = useCutAudio ? await measureAudioLoudness(resolvedCutaway, cutawayDur) : { hasAudibleSpeech: false, makeupDb: 0 };
    const audibleCues = resolvedReactionCues.filter(c => c.hasAudio && !c.muteAudio);
    if (!hasSong && !useOrigAudio && !hasSfx && !useCutAudio && audibleCues.length === 0) {
      inputs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
      silentIdx = nextIdx++;
    }

    const filterParts = [
      `color=c=0x000000:s=${canvasW}x${canvasH}:r=${targetFps}:d=${mainDuration}[bg]`,
      `[0:v]crop=${cropW}:${cropH}:${cropX}:${cropY},scale=${scaledW}:${scaledH},fps=${targetFps},setsar=1[vid]`,
      `[bg][vid]overlay=x=${videoX}:y=${videoY}[base]`
    ];

    let mainCur = '[base]';

    // Bottom-left or auto-mirrored Bottom-right reaction meme PNG cutout (Classic Cutout only)
    if (hasSticker) {
      const isRightSide = resolvedStickerPosition === 'bottom_right';
      const isOverlap = String(stickerAlign || '').toLowerCase() === 'overlap';
      const stickerX = isOverlap
        ? (isRightSide
            ? Math.min(canvasW - stkW - Math.round(12 * scaleFactor), videoX + scaledW - stkW - Math.round(12 * scaleFactor))
            : Math.max(Math.round(12 * scaleFactor), videoX + Math.round(12 * scaleFactor)))
        : (isRightSide ? (videoX + scaledW - stkW) : videoX);
      const stickerY = isOverlap
        ? Math.min(canvasH - stkH - Math.round(20 * scaleFactor), videoY + scaledH - Math.round(stkH * 0.58))
        : (videoY + scaledH - stkH);
      const cropStk = stickerCrop.cropped
        ? `crop=${stickerCrop.w}:${stickerCrop.h}:${stickerCrop.x}:${stickerCrop.y},`
        : '';
      const hflipFilter = resolvedStickerMirror ? ',hflip' : '';
      filterParts.push(`[${stickerIdx}:v]format=rgba,${cropStk}scale=${stkW}:${stkH}${hflipFilter},format=rgba[stk]`);
      filterParts.push(`${mainCur}[stk]overlay=x=${stickerX}:y=${stickerY}[withstk]`);
      mainCur = '[withstk]';
    }

    // Dynamic Timed Animated Video Reaction Memes (Reaction Meme style: chromakey green-screen or Circular PiP)
    if (resolvedReactionCues.length > 0) {
      let pipMaskLabels = [];
      let pipRingLabels = [];
      if (pipCues.length > 0) {
        if (pipCues.length === 1) {
          filterParts.push(`[${pipMaskIdx}:v]format=rgba,alphaextract[pipmask_0]`);
          pipMaskLabels = ['[pipmask_0]'];
          pipRingLabels = [`[${pipRingIdx}:v]`];
        } else {
          const mOuts = pipCues.map((_, k) => `[pipmask_${k}]`);
          const rOuts = pipCues.map((_, k) => `[pipring_${k}]`);
          filterParts.push(`[${pipMaskIdx}:v]format=rgba,alphaextract,split=${pipCues.length}${mOuts.join('')}`);
          filterParts.push(`[${pipRingIdx}:v]split=${pipCues.length}${rOuts.join('')}`);
          pipMaskLabels = mOuts;
          pipRingLabels = rOuts;
        }
      }

      let pipCounter = 0;
      const pipMargin = Math.round(24 * scaleFactor);
      const gsW = Math.floor((320 * scaleFactor) / 2) * 2;
      for (let i = 0; i < resolvedReactionCues.length; i++) {
        const rc = resolvedReactionCues[i];
        const isRight = rc.position === 'bottom_right' || rc.position === 'right';
        const isUpperCenter = rc.position === 'upper_center';

        if (rc.mode === 'greenscreen') {
          const gsSrcW = rc.activeCrop?.w || rc.width;
          const gsSrcH = rc.activeCrop?.h || rc.height;
          const gsActiveCrop = rc.activeCrop && rc.activeCrop.w >= 120 && rc.activeCrop.h >= 120
            ? `crop=${rc.activeCrop.w}:${rc.activeCrop.h}:${rc.activeCrop.x}:${rc.activeCrop.y},`
            : '';
          const gsH = Math.max(64, Math.floor((gsW * (gsSrcH / Math.max(1, gsSrcW))) / 2) * 2);
          const gx = isRight ? (videoX + scaledW - gsW) : videoX;
          const gy = videoY + scaledH - gsH;
          const hflipFilter = isRight ? ',hflip' : '';
          filterParts.push(
            `[${rc.inputIdx}:v]${gsActiveCrop}scale=${gsW}:${gsH},fps=${pipFps},setsar=1,format=rgba${hflipFilter},chromakey=${rc.keyHex || '0x00D800'}:0.16:0.08,trim=0:${rc.durationSec},setpts=PTS-STARTPTS+${rc.startSec}/TB[rcvid_${i}]`,
            `${mainCur}[rcvid_${i}]overlay=x=${gx}:y=${gy}:eof_action=pass:enable='between(t,${rc.startSec},${rc.endSec})'[withrc_${i}]`
          );
          mainCur = `[withrc_${i}]`;
        } else if (rc.mode === 'ai_cutout' && rc.alphaIdx >= 0) {
          const matteFps = Math.min(targetFps, rc.aiMatte?.fps || 24);
          const sc = rc.aiMatte?.srcCrop || { x: 0, y: 0, w: rc.width, h: rc.height };
          const mc = rc.aiMatte?.matteCrop || { x: 0, y: 0, w: rc.aiMatte?.matteW || 384, h: rc.aiMatte?.matteH || 216 };
          const cutW = Math.floor((330 * scaleFactor) / 2) * 2;
          const cutH = Math.max(64, Math.floor((cutW * (sc.h / Math.max(1, sc.w))) / 2) * 2);
          const gx = isUpperCenter
            ? Math.round((canvasW - cutW) / 2)
            : (isRight ? (videoX + scaledW - cutW) : videoX);
          const gy = isUpperCenter
            ? (videoY + Math.round(28 * scaleFactor))
            : (videoY + scaledH - cutH);
          const hflipFilter = isRight ? ',hflip' : '';
          filterParts.push(
            `[${rc.inputIdx}:v]fps=${matteFps},crop=${sc.w}:${sc.h}:${sc.x}:${sc.y},scale=${cutW}:${cutH},setsar=1,format=rgba[rccolor_${i}]`,
            `[${rc.alphaIdx}:v]crop=${mc.w}:${mc.h}:${mc.x}:${mc.y},scale=${cutW}:${cutH}:flags=bilinear,format=yuv420p,lutyuv=y='if(lt(val,22),0,if(gt(val,246),255,val))',format=gray[rcalpha_${i}]`,
            `[rccolor_${i}][rcalpha_${i}]alphamerge${hflipFilter},trim=0:${rc.durationSec},setpts=PTS-STARTPTS+${rc.startSec}/TB[rcvid_${i}]`,
            `${mainCur}[rcvid_${i}]overlay=x=${gx}:y=${gy}:eof_action=pass:enable='between(t,${rc.startSec},${rc.endSec})'[withrc_${i}]`
          );
          mainCur = `[withrc_${i}]`;
        } else {
          const px = isUpperCenter
            ? Math.round((canvasW - pipSize) / 2)
            : (isRight ? (videoX + scaledW - pipSize - pipMargin) : (videoX + pipMargin));
          const py = isUpperCenter
            ? (videoY + Math.round(28 * scaleFactor))
            : (videoY + scaledH - pipSize - pipMargin);
          const mLabel = pipMaskLabels[pipCounter];
          const rLabel = pipRingLabels[pipCounter];
          pipCounter++;
          const ab = rc.faceTrack?.activeBounds;
          const faceBox = rc.faceTrack?.boxSize;
          const pipCropChain = (ab && faceBox)
            ? `crop=${ab.w}:${ab.h}:${ab.x}:${ab.y},crop=${faceBox}:${faceBox}:${rc.faceTrack.xExpr}:${rc.faceTrack.yExpr},`
            : `crop='min(iw,ih)':'min(iw,ih)':'(iw-ow)/2':'(ih-oh)*0.18',`;
          filterParts.push(
            `[${rc.inputIdx}:v]${pipCropChain}scale=${pipSize}:${pipSize},fps=${pipFps},setsar=1,format=rgba[rcraw_${i}]`,
            `[rcraw_${i}]${mLabel}alphamerge,trim=0:${rc.durationSec}[rcmasked_${i}]`,
            `[rcmasked_${i}]${rLabel}overlay=0:0:shortest=1,trim=0:${rc.durationSec},setpts=PTS-STARTPTS+${rc.startSec}/TB[rcvid_${i}]`,
            `${mainCur}[rcvid_${i}]overlay=x=${px}:y=${py}:eof_action=pass:enable='between(t,${rc.startSec},${rc.endSec})'[withrc_${i}]`
          );
          mainCur = `[withrc_${i}]`;
        }
      }
    }

    // Concat optional reaction video cutaway matching exact main video frame dimensions (scaledW x scaledH at videoX, videoY)
    let cur = mainCur;
    if (hasCutaway) {
      let cutCropFilter = '';
      if (autoCropBlackBars) {
        const cutCrop = await detectCropBounds(resolvedCutaway, Math.min(0.6, (cutProbe.duration || 2) * 0.3));
        if (cutCrop && cutCrop.w >= 120 && cutCrop.h >= 120) {
          cutCropFilter = `crop=${cutCrop.w}:${cutCrop.h}:${cutCrop.x}:${cutCrop.y},`;
        }
      }
      filterParts.push(
        `color=c=0x000000:s=${canvasW}x${canvasH}:r=${targetFps}:d=${cutawayDur}[cutbg]`,
        `[${cutIdx}:v]${cutCropFilter}scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase,crop=${scaledW}:${scaledH}:(iw-${scaledW})/2:(ih-${scaledH})*0.2,fps=${targetFps},setsar=1,trim=0:${cutawayDur},setpts=PTS-STARTPTS[cutvid]`,
        `[cutbg][cutvid]overlay=x=${videoX}:y=${videoY}:eof_action=pass,trim=0:${cutawayDur},setpts=PTS-STARTPTS,format=yuv420p[cutready]`,
        `${mainCur}trim=0:${mainDuration},setpts=PTS-STARTPTS,format=yuv420p[mainready]`,
        `[mainready][cutready]concat=n=2:v=1:a=0[timelinev]`
      );
      cur = '[timelinev]';
    }

    if (captionBg) {
      filterParts.push(`${cur}[${capBgIdx}:v]overlay=x=(W-w)/2:y=${capCenterY - Math.round(pillH / 2)}[withcapbg]`);
      cur = '[withcapbg]';
    }

    if (hasEmoji) {
      const lastLinePx = lastLineUnits * pxPerUnit;
      const emojiX = Math.min(canvasW - emojiSize - Math.round(24 * scaleFactor), Math.round(cx + (lastLinePx + emojiGap - emojiSize) / 2));
      const emojiY = startLineY + (wrappedLines.length - 1) * lineH - Math.round(emojiSize / 2);
      filterParts.push(`[${emojiIdx}:v]scale=${emojiSize}:${emojiSize}[emo]`);
      filterParts.push(`${cur}[emo]overlay=x=${emojiX}:y=${emojiY}[withemo]`);
      cur = '[withemo]';
    }

    filterParts.push(`${cur}ass='${escapeAssFilterPath(assPath)}':fontsdir='${escapeAssFilterPath(FONTS_DIR)}'[outv]`);

    // Audio Graph Mixing (supports sidechain-ducked subtle BGM under Hindi speech, or 100% muted non-Hindi + full beat-synced song)
    const audioBranches = [];
    const useSidechainDucking = Boolean(useOrigAudio && hasSong && audioDecision.duckSong);

    if (useOrigAudio) {
      if (useSidechainDucking) {
        filterParts.push(`[0:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${mainDuration},highpass=f=85,volume=${audioDecision.origVolume}[orig_raw]`);
        filterParts.push(`[orig_raw]asplit=2[origa][origsc_raw]`);
        filterParts.push(`[origsc_raw]apad=whole_dur=${totalDuration}[origsc]`);
      } else {
        filterParts.push(`[0:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${mainDuration},highpass=f=85,volume=${audioDecision.origVolume}[origa]`);
      }
      audioBranches.push('[origa]');
    }
    if (hasSong) {
      const delayFilter = beatAlignment.delayMs > 0 ? `,adelay=${beatAlignment.delayMs}|${beatAlignment.delayMs}` : '';
      const hasAudibleOverlayOrCut = audibleCues.length > 0 || useCutAudio;
      const songVol = useOrigAudio ? audioDecision.songVolume : (hasAudibleOverlayOrCut ? 0.74 : 0.96);
      const songTrimDur = totalDuration;
      if (useSidechainDucking) {
        filterParts.push(`[${songIdx}:a]aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS${delayFilter},atrim=0:${songTrimDur},volume=${songVol}[song_pre]`);
        filterParts.push(`[song_pre][origsc]sidechaincompress=threshold=0.03:ratio=4:attack=35:release=320[songa]`);
      } else {
        filterParts.push(`[${songIdx}:a]aresample=44100,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS${delayFilter},atrim=0:${songTrimDur},volume=${songVol}[songa]`);
      }
      audioBranches.push('[songa]');
    }
    for (let i = 0; i < audibleCues.length; i++) {
      const rc = audibleCues[i];
      const rcDelayMs = Math.max(0, Math.round(rc.startSec * 1000));
      const boostFilter = rc.makeupDb > 0 ? `,volume=${rc.makeupDb}dB` : '';
      filterParts.push(`[${rc.inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${rc.durationSec}${boostFilter},alimiter=limit=0.92,volume=${rc.volume},adelay=${rcDelayMs}|${rcDelayMs}[rcaud_${i}]`);
      audioBranches.push(`[rcaud_${i}]`);
    }
    if (hasSfx) {
      const sfxDelay = Math.max(0, Math.round((Number(sfxAtSec) || 0) * 1000));
      filterParts.push(`[${sfxIdx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${sfxDelay}|${sfxDelay},volume=1.0[sfxa]`);
      audioBranches.push('[sfxa]');
    }
    if (useCutAudio) {
      const cutDelayMs = Math.round(mainDuration * 1000);
      const cutBoostFilter = cutAudioStats.makeupDb > 0 ? `,volume=${cutAudioStats.makeupDb}dB` : '';
      filterParts.push(`[${cutIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${cutawayDur}${cutBoostFilter},alimiter=limit=0.92,volume=1.1,adelay=${cutDelayMs}|${cutDelayMs}[cuta]`);
      audioBranches.push('[cuta]');
    }

    const fadeDur = Math.max(0.05, Math.min(1.0, Number(audioFadeOutSec ?? 0.35)));
    const fadeSt = Math.max(0, totalDuration - fadeDur).toFixed(2);
    let finalAudioLabel;
    if (audioBranches.length === 0) {
      finalAudioLabel = `${silentIdx}:a`;
    } else if (audioBranches.length === 1) {
      filterParts.push(`${audioBranches[0]}atrim=0:${totalDuration},afade=t=out:st=${fadeSt}:d=${fadeDur.toFixed(2)}[outa]`);
      finalAudioLabel = '[outa]';
    } else {
      filterParts.push(`${audioBranches.join('')}amix=inputs=${audioBranches.length}:duration=longest:normalize=0,alimiter=limit=0.95,atrim=0:${totalDuration},afade=t=out:st=${fadeSt}:d=${fadeDur.toFixed(2)}[outa]`);
      finalAudioLabel = '[outa]';
    }

    const args = [
      ...inputs,
      '-filter_complex', filterParts.join('; '),
      '-map', '[outv]',
      '-map', finalAudioLabel,
      '-c:v', 'libx264',
      '-preset', presetCfg.preset,
      '-threads', '0',
      '-crf', presetCfg.crf,
      '-r', String(targetFps),
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-t', String(totalDuration),
      '-movflags', '+faststart',
      out
    ];

    await runCmd('ffmpeg', args);
  });

    const { galleryPath, seo } = copyOutputAndSeo({
      outPath: out,
      subDir: 'Reels',
      seoParams: {
        topic,
        hookText: cleanCaption,
        punchlineText: '',
        videoSummary: activeSummary,
        customHashtags: hashtags,
        keywords,
        reelType: activeReelType,
        mood: effectiveSongMood,
        format: 'reel',
        watermark: watermark || '@soo_funny_memes'
      }
    });

    const captionQuality = auditCaptionQuality(cleanCaption, {
      videoSummary: activeSummary,
      topic,
      transcript: plan?.speech?.transcript || '',
      reelType: activeReelType
    });

    return {
      success: true,
      outputPath: out,
      galleryPath,
      styleUsed: resolvedStyle.id,
      styleName: resolvedStyle.name,
      reelType: activeReelType,
      captionQuality,
      captionAuditWarnings: captionQuality.warnings || [],
      audioMode: audioDecision.audioMode,
      audioDecision,
      durationSeconds: totalDuration,
      mainVideoDurationSeconds: mainDuration,
      cutawayClipUsed: hasCutaway ? resolvedCutaway : null,
      croppedRegion: { x: cropX, y: cropY, w: cropW, h: cropH },
      videoBox: { x: videoX, y: videoY, w: scaledW, h: scaledH },
      stickerUsed: hasSticker ? resolvedSticker : null,
      stickerSelection: {
        method: stickerSelection.method,
        matchedReasons: stickerSelection.matchedReasons,
        excludedRecentCount: stickerSelection.excludedRecentCount,
        alternatives: stickerSelection.alternatives
      },
      stickerAlign: hasSticker ? resolvedStickerAlign : null,
      stickerPosition: hasSticker ? resolvedStickerPosition : null,
      stickerMirror: hasSticker ? resolvedStickerMirror : false,
      stickerPlacementAnalysis,
      reactionCuesUsed: resolvedReactionCues.map(c => ({
        clipName: c.clipName,
        clipPath: c.clipPath,
        clipStartSec: c.clipStartSec,
        startSec: c.startSec,
        durationSec: c.durationSec,
        endSec: c.endSec,
        position: c.position,
        mode: c.mode,
        cutoutQuality: c.cutoutQuality || null,
        faceTrack: c.faceTrack ? {
          boxSize: c.faceTrack.boxSize,
          method: c.faceTrack.method,
          faceStartNorm: c.faceTrack.faceStartNorm,
          faceEndNorm: c.faceTrack.faceEndNorm
        } : null
      })),
      climaxText: cleanClimaxText || null,
      songUsed: hasSong ? resolvedSong : null,
      songSelection: {
        method: songSelection.method,
        matchScore: songSelection.matchScore,
        matchedReasons: songSelection.matchedReasons,
        alternatives: songSelection.alternatives
      },
      sfxUsed: hasSfx ? resolvedSfx : null,
      beatSync: beatAlignment ? { songDropSec: detectedDropSec, ...beatAlignment } : null,
      captionBg,
      tempPlanCleaned: Boolean(analysisPlanPath && autoCleanupPlan),
      dimensions: `${canvasW}x${canvasH} (${String(qualityPreset).toUpperCase()} 9:16 CapCut Pro Reel @ ${targetFps}fps)`,
      seoPack: seo,
      instagramSEO: seo
    };
  } finally {
    if (analysisPlanPath && autoCleanupPlan) {
      cleanupAnalysisPlan(analysisPlanPath);
    }
  }
}
