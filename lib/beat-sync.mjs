import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const STUDIO_DIR = dirname(dirname(__filename));
const CACHE_PATH = join(STUDIO_DIR, 'assets', 'song_drops_cache.json');

function runFfmpegCapture(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', d => stdout += d.toString());
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
    });
    p.on('error', reject);
  });
}

function loadCache() {
  if (!existsSync(CACHE_PATH)) return {};
  try { return JSON.parse(readFileSync(CACHE_PATH, 'utf8')); } catch (_) { return {}; }
}

function saveCache(cache) {
  try {
    mkdirSync(dirname(CACHE_PATH), { recursive: true });
    writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8');
  } catch (_) {}
}

/**
 * Analyze sub-bass RMS energy (<= 180Hz) in ~0.5s windows to locate the sharpest beat drop ("Best Moment")
 * in any song, matching the creator's workflow of syncing music beat drop to video twist moment.
 */
export async function analyzeSongBestMoment(songPath, maxScanSec = 75) {
  if (!songPath || !existsSync(songPath)) {
    throw new Error(`Song file not found: ${songPath}`);
  }

  const st = statSync(songPath);
  const cacheKey = `${basename(songPath)}:${st.size}`;
  const cache = loadCache();
  if (cache[cacheKey]) {
    return { ...cache[cacheKey], cached: true };
  }

  const args = [
    '-t', String(maxScanSec),
    '-i', songPath,
    '-af', 'lowpass=f=180,asetnsamples=n=22050:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-',
    '-f', 'null',
    '-'
  ];

  const { stdout } = await runFfmpegCapture(args);

  const windows = [];
  let curTime = 0;
  for (const line of stdout.split('\n')) {
    const tMatch = line.match(/pts_time:([0-9.]+)/);
    if (tMatch) {
      curTime = parseFloat(tMatch[1]);
      continue;
    }
    const rmsMatch = line.match(/RMS_level=(-?[0-9.]+|-inf)/);
    if (rmsMatch) {
      const val = rmsMatch[1] === '-inf' ? -90 : parseFloat(rmsMatch[1]);
      windows.push({ time: curTime, rms: val });
    }
  }

  if (windows.length < 4) {
    return { songPath, bestDropSec: 0, candidates: [], cached: false };
  }

  // Median sub-bass RMS
  const sortedRms = [...windows].map(w => w.rms).sort((a, b) => a - b);
  const medianRms = sortedRms[Math.floor(sortedRms.length * 0.5)];

  // Score sharp energy jumps preceded by a quiet dip (classic pre-drop pause / buildup)
  const candidates = [];
  for (let i = 3; i < windows.length - 1; i++) {
    const w = windows[i];
    if (w.time < 5) continue; // prefer drops that allow >=5s buildup before drop

    const prevMin = Math.min(windows[i - 1].rms, windows[i - 2].rms);
    const jumpDb = w.rms - prevMin;
    const sustainNext = (w.rms + windows[i + 1].rms) * 0.5;

    // Must rise noticeably above median and have a meaningful jump
    if (jumpDb >= 2.5 && sustainNext >= medianRms) {
      // Bonus for sweet spot 8s..45s so buildup + drop fit comfortably in 15-30s reels
      const sweetSpotBonus = (w.time >= 8 && w.time <= 45) ? 2.5 : 0;
      const score = jumpDb + (sustainNext - medianRms) * 0.8 + sweetSpotBonus;
      candidates.push({
        timeSec: Number(w.time.toFixed(2)),
        jumpDb: Number(jumpDb.toFixed(2)),
        rmsDb: Number(w.rms.toFixed(2)),
        score: Number(score.toFixed(2))
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Deduplicate peaks within 3 seconds of a stronger candidate
  const uniquePeaks = [];
  for (const c of candidates) {
    if (!uniquePeaks.some(u => Math.abs(u.timeSec - c.timeSec) < 3.0)) {
      uniquePeaks.push(c);
    }
    if (uniquePeaks.length >= 5) break;
  }

  // Fallback to loudest sustained window after 5s if track has flat mastering
  let bestDropSec = uniquePeaks[0]?.timeSec;
  if (bestDropSec === undefined) {
    const loudest = windows.filter(w => w.time >= 5).sort((a, b) => b.rms - a.rms)[0];
    bestDropSec = loudest ? Number(loudest.time.toFixed(2)) : 0;
  }

  const result = {
    songPath,
    songName: basename(songPath),
    bestDropSec,
    medianBassRmsDb: Number(medianRms.toFixed(2)),
    candidates: uniquePeaks
  };

  const latestCache = loadCache();
  latestCache[cacheKey] = result;
  saveCache(latestCache);
  return { ...result, cached: false };
}

export function getCachedSongDrop(songPath) {
  if (!songPath || !existsSync(songPath)) return null;
  try {
    const st = statSync(songPath);
    const cacheKey = `${basename(songPath)}:${st.size}`;
    const cache = loadCache();
    return cache[cacheKey] || null;
  } catch (_) {
    return null;
  }
}

/**
 * Pick the highest-scoring beat-drop candidate that happens at or after videoTwistSec
 * so the track opens smoothly from 0s without silent dead air before the drop.
 */
export function selectDropForTwist(analysis, videoTwistSec = null) {
  if (!analysis) return 0;
  const fallback = Number(analysis.bestDropSec) || 0;
  if (videoTwistSec === null || videoTwistSec === undefined) return fallback;

  const twist = Math.max(0, Number(videoTwistSec) || 0);
  if (fallback >= twist) return fallback;

  const candidates = Array.isArray(analysis.candidates) ? analysis.candidates : [];
  const valid = candidates.filter(c => Number(c.timeSec) >= twist);
  if (valid.length > 0) {
    valid.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
    return Number(valid[0].timeSec);
  }
  return fallback;
}

/**
 * Compute audio trim/delay alignment so songDropSec lands EXACTLY on videoTwistSec.
 */
export function computeBeatSyncAlignment({
  songDropSec = 0,
  videoTwistSec = 0,
  videoDurationSec = 15
}) {
  const drop = Math.max(0, Number(songDropSec) || 0);
  const twist = Math.max(0, Number(videoTwistSec) || 0);
  const dur = Math.max(1, Number(videoDurationSec) || 15);

  if (drop >= twist) {
    return {
      audioStartSec: Number((drop - twist).toFixed(2)),
      delayMs: 0,
      fadeOutStartSec: Number(Math.max(0, dur - 0.6).toFixed(2)),
      alignedDropAtVideoSec: twist
    };
  }

  // If song drops earlier than video twist (e.g. drop at 3s, twist at 7s), delay audio or start at 0
  return {
    audioStartSec: 0,
    delayMs: Math.round((twist - drop) * 1000),
    fadeOutStartSec: Number(Math.max(0, dur - 0.6).toFixed(2)),
    alignedDropAtVideoSec: twist
  };
}
