import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { probeMedia, detectCropBounds, detectSafeStickerCorner } from './media-probe.mjs';
import { classifyReelType, decideAudioMode } from './reel-classifier.mjs';
import { recommendSongsForVideo } from './song-selector.mjs';
import { analyzeSongBestMoment, selectDropForTwist } from './beat-sync.mjs';
import { recommendStickersForVideo } from './sticker-selector.mjs';
import { recommendReactionClipsForVideo, alignReactionCueTimings } from './reaction-selector.mjs';
import { getBrandConfig, getRecentlyUsedSongsToday, getRecentlyUsedStickers } from './safety-guard.mjs';
import { resolveEditingStyle } from './styles-registry.mjs';
import { auditCaptionQuality, suggestTopBarCaptions } from './caption-writer.mjs';
import { registerKnownSecret } from './security.mjs';

function runFfmpegCapture(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => {
      if (code === 0) resolve(stderr);
      else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
    });
    p.on('error', reject);
  });
}

function loadGroqApiKeySafely() {
  let key = String(process.env.GROQ_API_KEY || '').trim();
  if (!key) {
    try {
      const bashrc = join(homedir(), '.bashrc');
      if (existsSync(bashrc)) {
        const raw = readFileSync(bashrc, 'utf8');
        const m = raw.match(/(?:export\s+)?GROQ_API_KEY\s*=\s*["']?([^"'\s#]+)["']?/);
        if (m && m[1]) key = m[1].trim();
      }
    } catch (_) {}
  }
  if (key) registerKnownSecret(key);
  return key || null;
}

/**
 * Extract one chronological contact-sheet grid JPEG (4x2 frames with timestamp burn-in)
 * so AI/creator inspects the entire video timeline in 1 single image read.
 */
async function extractStoryboardStrip(videoPath, durationSec, outPath, frameCount = 0) {
  const safeDur = Math.max(2, Number(durationSec) || 10);
  const autoCount = Math.min(24, Math.max(8, Math.round(safeDur)));
  const count = frameCount && Number(frameCount) > 0
    ? Math.max(4, Math.min(24, Number(frameCount)))
    : autoCount;
  const cols = count >= 15 ? 5 : 4;
  const rows = Math.ceil(count / cols);
  const rate = (count / safeDur).toFixed(4);
  const filter = `fps=${rate},scale=360:-2,tile=${cols}x${rows}`;

  try {
    await runFfmpegCapture([
      '-y', '-i', videoPath,
      '-vf', filter,
      '-frames:v', '1',
      '-q:v', '3',
      outPath
    ]);
    return existsSync(outPath) ? outPath : null;
  } catch (_) {
    return null;
  }
}

/**
 * Extract compact 16kHz mono MP3 + optionally detect spoken language/transcript via Groq Whisper.
 */
async function analyzeAudioSpeechAndLanguage(videoPath, durationSec, tempDir, groqTranscribe = true) {
  const sampleDur = Math.min(35, Math.max(3, Number(durationSec) || 15));
  const audioSamplePath = join(tempDir, 'speech_sample.mp3');

  let volumeStats = { meanVolumeDb: null, maxVolumeDb: null };
  try {
    const stderr = await runFfmpegCapture([
      '-y', '-i', videoPath,
      '-t', String(sampleDur),
      '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k',
      '-af', 'volumedetect',
      audioSamplePath
    ]);
    const meanM = stderr.match(/mean_volume:\s*([-\d.]+)\s*dB/);
    const maxM = stderr.match(/max_volume:\s*([-\d.]+)\s*dB/);
    if (meanM) volumeStats.meanVolumeDb = Number(meanM[1]);
    if (maxM) volumeStats.maxVolumeDb = Number(maxM[1]);
  } catch (_) {
    return {
      analyzed: false,
      detectedLanguage: '',
      transcript: '',
      segments: [],
      volumeStats,
      method: 'audio_extract_failed'
    };
  }

  const groqKey = groqTranscribe ? loadGroqApiKeySafely() : null;
  if (!groqKey || !existsSync(audioSamplePath)) {
    return {
      analyzed: true,
      detectedLanguage: '',
      transcript: '',
      segments: [],
      volumeStats,
      method: groqTranscribe ? 'ffmpeg_volume_only_no_groq_key' : 'ffmpeg_volume_only'
    };
  }

  try {
    const audioBuf = readFileSync(audioSamplePath);
    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: 'audio/mpeg' }), 'speech_sample.mp3');
    form.append('model', 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 16000);
    let data;
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: form,
        signal: ctrl.signal
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
    } finally {
      clearTimeout(timer);
    }

    const segments = Array.isArray(data?.segments)
      ? data.segments.slice(0, 15).map(s => ({
          start: Number((s.start || 0).toFixed(2)),
          end: Number((s.end || 0).toFixed(2)),
          text: String(s.text || '').trim()
        }))
      : [];

    return {
      analyzed: true,
      detectedLanguage: String(data?.language || '').toLowerCase(),
      transcript: String(data?.text || '').trim(),
      segments,
      volumeStats,
      method: 'groq_whisper_v3_turbo'
    };
  } catch (err) {
    return {
      analyzed: true,
      detectedLanguage: '',
      transcript: '',
      segments: [],
      volumeStats,
      method: `groq_fallback_volume_only:${err?.message || 'error'}`
    };
  } finally {
    try { unlinkSync(audioSamplePath); } catch (_) {}
  }
}

/**
 * Single-pass raw video analyzer:
 * 1) Probes video/audio + detects baked black bars + generates 1-image storyboard contact sheet
 * 2) Detects spoken language (Hindi/Hinglish dialogue vs English/Tamil/Telugu/non-Hindi)
 * 3) Classifies reel type (funny, emotional_sad, wholesome, sigma, roast, romantic, twist, relatable)
 * 4) Pre-picks top mood-matched Insta Music tracks + Memes Images cutouts (excluding recent/today repeats)
 * 5) Writes a short-term working .md + .json plan file for single-shot fast rendering (auto-deleted after render!)
 */
export async function analyzeRawVideoForMeme({
  videoPath,
  style = 'auto',
  reelType = '',
  spokenLanguage = '',
  captionHint = '',
  videoSummaryHint = '',
  topic = '',
  keywords = [],
  emoji = '',
  frameCount = 0,
  groqTranscribe = true,
  saveTempPlan = true,
  excludeSongs = [],
  excludeStickers = [],
  avoidRecentSongsToday = null,
  avoidRecentStickers = null
} = {}) {
  if (!videoPath || !existsSync(videoPath)) {
    throw new Error(`Input video not found: ${videoPath}`);
  }

  const planId = `${Date.now()}_${createHash('sha1').update(videoPath).digest('hex').slice(0, 8)}`;
  const plansRoot = join(tmpdir(), 'meme_studio_plans');
  const workDir = join(plansRoot, planId);
  mkdirSync(workDir, { recursive: true });

  const probe = await probeMedia(videoPath);
  const rawDur = probe.duration > 0 ? probe.duration : 12;

  const storyboardOut = join(workDir, 'storyboard.jpg');
  const cropBounds = await detectCropBounds(videoPath, Math.min(1.0, rawDur * 0.4));
  const [storyboardPath, speechInfo, stickerPlacement] = await Promise.all([
    extractStoryboardStrip(videoPath, rawDur, storyboardOut, frameCount),
    probe.hasAudio
      ? analyzeAudioSpeechAndLanguage(videoPath, rawDur, workDir, groqTranscribe)
      : Promise.resolve({ analyzed: false, detectedLanguage: '', transcript: '', segments: [], volumeStats: {}, method: 'no_audio' }),
    detectSafeStickerCorner(videoPath, { duration: rawDur, cropBounds })
  ]);

  const effectiveLang = String(spokenLanguage || speechInfo.detectedLanguage || '').trim().toLowerCase();
  const transcript = speechInfo.transcript || '';

  const typeProfile = classifyReelType({
    reelType,
    captionText: captionHint,
    videoSummary: videoSummaryHint,
    topic,
    keywords,
    transcript,
    emoji
  });

  const audioPlan = decideAudioMode({
    requestedAudioMode: 'auto',
    spokenLanguage: effectiveLang,
    transcript,
    hasAudio: probe.hasAudio
  });

  const editingStyle = resolveEditingStyle({
    style: style && style !== 'auto' ? style : (getBrandConfig().defaultStyle || 'auto'),
    reelType: typeProfile.id,
    captionText: captionHint || transcript,
    videoSummary: videoSummaryHint || transcript,
    topic,
    durationSec: rawDur
  });

  const estimatedTwistSec = Number((rawDur * 0.45).toFixed(2));
  const brandCfg = getBrandConfig();
  const skipRecentSongs = avoidRecentSongsToday !== null ? Boolean(avoidRecentSongsToday) : Boolean(brandCfg.avoidRecentSongsToday);
  const skipRecentStickers = avoidRecentStickers !== null ? Boolean(avoidRecentStickers) : Boolean(brandCfg.avoidRecentStickers);
  const mergedExcludeSongs = [
    ...(Array.isArray(excludeSongs) ? excludeSongs : []),
    ...(skipRecentSongs ? getRecentlyUsedSongsToday() : [])
  ];
  const mergedExcludeStickers = [
    ...(Array.isArray(excludeStickers) ? excludeStickers : []),
    ...(skipRecentStickers ? getRecentlyUsedStickers(35) : [])
  ];

  const songRecs = recommendSongsForVideo({
    mood: typeProfile.songMoods[0],
    reelType: typeProfile.id,
    captionText: captionHint || transcript,
    videoSummary: videoSummaryHint || transcript,
    topic,
    keywords,
    emoji: emoji || typeProfile.defaultEmoji,
    videoTwistSec: estimatedTwistSec,
    videoDurationSec: rawDur,
    excludeSongs: mergedExcludeSongs,
    limit: 3
  });

  const topSong = songRecs.recommendations[0] || null;
  let topSongDropSec = topSong?.recommendedDropSec ?? topSong?.bestDropSec ?? null;
  if (topSong?.songPath && topSongDropSec === null) {
    try {
      const dropInfo = await analyzeSongBestMoment(topSong.songPath);
      topSongDropSec = selectDropForTwist(dropInfo, estimatedTwistSec);
    } catch (_) {}
  }

  const stickerRecs = recommendStickersForVideo({
    reelType: typeProfile.id,
    captionText: captionHint || transcript,
    videoSummary: videoSummaryHint || transcript,
    topic,
    keywords,
    emoji: emoji || typeProfile.defaultEmoji,
    songMood: typeProfile.songMoods[0],
    excludeStickers: mergedExcludeStickers,
    limit: 3
  });
  const topSticker = stickerRecs.recommendations[0] || null;
  const safeCorner = stickerPlacement?.recommendedPosition || 'bottom_right';
  const altCorner = safeCorner === 'bottom_right' ? 'bottom_left' : 'bottom_right';
  const reactionPlan = recommendReactionClipsForVideo({
    reelType: typeProfile.id,
    captionText: captionHint || transcript,
    videoSummary: videoSummaryHint || transcript,
    topic,
    keywords,
    emoji: emoji || typeProfile.defaultEmoji,
    durationSec: rawDur,
    twistSec: estimatedTwistSec,
    safePosition: safeCorner,
    altPosition: altCorner
  });
  reactionPlan.cues = await alignReactionCueTimings(reactionPlan.cues, rawDur);

  const captionIdeas = suggestTopBarCaptions({
    reelType: typeProfile.id,
    topic: topic || captionHint,
    videoSummary: videoSummaryHint,
    transcript,
    limit: 6
  });
  const captionHintAudit = captionHint
    ? auditCaptionQuality(captionHint, {
        videoSummary: videoSummaryHint,
        topic: topic || captionHint,
        transcript,
        reelType: typeProfile.id
      })
    : null;

  const planData = {
    planId,
    videoPath,
    createdAt: new Date().toISOString(),
    probe,
    cropBounds,
    storyboardPath,
    speech: {
      detectedLanguage: effectiveLang || 'unknown',
      transcript,
      segments: speechInfo.segments || [],
      volumeStats: speechInfo.volumeStats || {},
      method: speechInfo.method
    },
    classification: {
      reelType: typeProfile.id,
      subTone: typeProfile.subTone || typeProfile.id,
      subjectDomain: captionIdeas.subjectDomain || 'general',
      label: typeProfile.label,
      familySafe: Boolean(typeProfile.familySafe),
      suggestedEmoji: typeProfile.defaultEmoji,
      seoTone: typeProfile.seoTone
    },
    editingStyle: {
      id: editingStyle.id,
      name: editingStyle.name,
      selectedBy: editingStyle.selectedBy,
      summary: editingStyle.summary
    },
    audioPlan,
    timeline: {
      rawDurationSec: rawDur,
      preserveFullDuration: true,
      suggestedTrimStart: 0,
      suggestedTrimEnd: Number(rawDur.toFixed(2)),
      estimatedTwistSec
    },
    selectedAssets: {
      recommendedSongPath: topSong?.songPath || null,
      recommendedSongName: topSong?.songName || null,
      recommendedSongDropSec: topSongDropSec,
      songAlternatives: songRecs.recommendations.map(s => ({ songName: s.songName, songPath: s.songPath, score: s.score, reasons: s.reasons })),
      recommendedStickerPath: topSticker?.path || null,
      recommendedStickerName: topSticker?.name || null,
      recommendedStickerPosition: stickerPlacement?.recommendedPosition || 'bottom_left',
      recommendedStickerAlign: stickerPlacement?.recommendedAlign || 'flush_bottom_left',
      recommendedStickerMirror: Boolean(stickerPlacement?.recommendedMirror),
      stickerAlternatives: stickerRecs.recommendations.map(st => ({ name: st.name, path: st.path, score: st.totalScore, reasons: st.reasons })),
      recommendedReactionCues: reactionPlan.cues,
      recommendedCutawayClip: reactionPlan.cutawayClip
    },
    stickerPlacement,
    captionIdeas,
    captionHintAudit
  };

  let tempPlanJsonPath = null;
  let tempPlanMdPath = null;
  if (saveTempPlan) {
    tempPlanJsonPath = join(workDir, 'analysis_plan.json');
    tempPlanMdPath = join(workDir, 'analysis_plan.md');
    writeFileSync(tempPlanJsonPath, JSON.stringify(planData, null, 2), 'utf8');

    const mdLines = [
      `# Temp Meme Edit Analysis Plan (${planId})`,
      `- **Source Video:** \`${basename(videoPath)}\` (${rawDur.toFixed(2)}s, ${probe.width}x${probe.height}, audio=${probe.hasAudio})`,
      `- **Crop Reference:** Raw height = \`${probe.height}px\` (every \`10%\` crop_top_pct = \`${Math.round(probe.height * 0.1)}px\`; inspect storyboard top/bottom if raw video has burned-in text to hide in pass #1!)`,
      `- **Editing Style:** \`${editingStyle.name}\` (\`${editingStyle.id}\`, selectedBy=${editingStyle.selectedBy})`,
      `- **Storyboard Strip:** \`${storyboardPath || 'none'}\``,
      `- **Detected Reel Type & Subject:** \`${typeProfile.id}\` / \`${typeProfile.subTone || typeProfile.id}\` | Subject Domain: \`${captionIdeas.subjectDomain}\` -> Suggested Emoji: \`${typeProfile.defaultEmoji}\``,
      ...(typeProfile.subTone === 'sad_life_reality'
        ? [`- **Song Safety Guard (\`sad_life_reality\`):** STRICTLY NO romantic/breakup/love tracks — use life-pain, childhood, parental, or pure emotional sad audio only!`]
        : []),
      `- **Speech Language:** \`${effectiveLang || 'unknown'}\` (${speechInfo.method})`,
      `- **Audio Mode Rule:** \`${audioPlan.audioMode}\` (${audioPlan.reason}) | muteOriginal=${audioPlan.muteOriginal}`,
      `- **Transcript:** ${transcript ? transcript.slice(0, 400) : '(no speech detected)'}`,
      `- **Estimated Twist Sec:** ${estimatedTwistSec}s`,
      `- **Locked Song:** \`${topSong?.songName || 'none'}\` (drop @ ${topSongDropSec ?? 'auto'}s)`,
      editingStyle.id === 'reaction_meme'
        ? `- **Reaction Video Cues (Static PNG OFF):** ${reactionPlan.cues.map(c => `\`${c.clipName}\` @ ${c.startSec}s (${c.durationSec}s, ${c.position})`).join(' | ') || 'none'}${reactionPlan.cutawayClip ? ` + Ending Cutaway: \`${reactionPlan.cutawayClip.clipName}\`` : ''}`
        : `- **Locked Cutout:** \`${topSticker?.name || 'none'}\` -> Placement: \`${stickerPlacement?.recommendedAlign || 'flush_bottom_left'}\` (mirror=${Boolean(stickerPlacement?.recommendedMirror)}, reason=${stickerPlacement?.reason || 'default'})`,
      `- **Multi-Angle Non-Spoiler Hinglish Hook Ideas (Compare angles & audit with FULL video_summary before render!):**`,
      ...captionIdeas.candidates.slice(0, 5).map(c => `  - \`${c.captionText}\` (${c.emoji}, angle=${c.angle}, ${c.formula})`),
      ...(captionHintAudit?.warnings?.length ? [`- **Caption Hint Warnings:** ${captionHintAudit.warnings.join(' | ')}`] : []),
      '',
      '> Auto-deletes permanently right after `meme_render_reel_pro` completes using `analysis_plan_path`.'
    ];
    writeFileSync(tempPlanMdPath, mdLines.join('\n'), 'utf8');
  }

  return {
    success: true,
    ...planData,
    analysisPlanPath: tempPlanJsonPath,
    tempMarkdownPath: tempPlanMdPath,
    workDir,
    nextStepHint: 'MANDATORY: Watch & listen to BOTH the original videoPath via read_file AND storyboardPath before rendering! Preserve natural video duration (never force 10s/15s cuts on active story/expressions — trim only actual dead tails), verify chosen song has zero vulgar/mismatched lyrics for this clip, and pass analysis_plan_path into meme_render_reel_pro.'
  };
}

/**
 * Load cached pre-analysis plan JSON when provided to renderCapCutStyleReel.
 */
export function loadAnalysisPlan(planPath) {
  if (!planPath || !existsSync(planPath)) return null;
  try {
    return JSON.parse(readFileSync(planPath, 'utf8'));
  } catch (_) {
    return null;
  }
}

/**
 * Permanently delete temporary analysis files (.json, .md, storyboard.jpg) after rendering finishes.
 */
export function cleanupAnalysisPlan(planPath) {
  if (!planPath) return false;
  try {
    const plan = loadAnalysisPlan(planPath);
    const dir = plan?.workDir || join(planPath, '..');
    if (dir && dir.includes('meme_studio_plans') && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
      return true;
    }
    if (existsSync(planPath)) unlinkSync(planPath);
    return true;
  } catch (_) {
    return false;
  }
}
