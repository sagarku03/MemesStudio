import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const STUDIO_DIR = dirname(dirname(__filename));
const CACHE_PATH = join(STUDIO_DIR, 'assets', 'song_drops_cache.json');

const ANALYSIS_VERSION = 2;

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

function parseDurationSec(stderr = '') {
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function scanRmsWindows(songPath, prefixFilter = '', maxScanSec = 120) {
  const args = [
    '-t', String(maxScanSec),
    '-i', songPath,
    '-af', `${prefixFilter}aresample=22050,asetnsamples=n=11025:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-`,
    '-f', 'null',
    '-'
  ];
  const { stdout, stderr } = await runFfmpegCapture(args);
  const durationSec = parseDurationSec(stderr);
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
  return { windows, durationSec };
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
 * Dual-band chorus-aware beat-drop analyzer (full-band + <=180Hz sub-bass in ~0.5s windows).
 * Ignores quiet/spoken intros and picks the song's true high-energy hook / beat drop so
 * reels never accidentally play from the boring 00:00 intro.
 */
export async function analyzeSongBestMoment(songPath, maxScanSec = 120) {
  if (!songPath || !existsSync(songPath)) {
    throw new Error(`Song file not found: ${songPath}`);
  }

  const st = statSync(songPath);
  const cacheKey = `${basename(songPath)}:${st.size}`;
  const cache = loadCache();
  if (cache[cacheKey] && cache[cacheKey].analysisVersion === ANALYSIS_VERSION) {
    return { ...cache[cacheKey], cached: true };
  }

  const [fullScan, bassScan] = await Promise.all([
    scanRmsWindows(songPath, '', maxScanSec),
    scanRmsWindows(songPath, 'lowpass=f=180,', maxScanSec)
  ]);

  const full = fullScan.windows;
  const bass = bassScan.windows;
  const n = Math.min(full.length, bass.length);
  if (n < 8) {
    return { songPath, bestDropSec: 0, candidates: [], durationSec: fullScan.durationSec, cached: false };
  }

  const lastWindowTime = full[n - 1]?.time || 0;
  const durationSec = fullScan.durationSec || lastWindowTime;

  const activeFull = full.slice(0, n).map(w => w.rms).filter(v => v > -55).sort((a, b) => a - b);
  const activeBass = bass.slice(0, n).map(w => w.rms).filter(v => v > -60).sort((a, b) => a - b);
  const medianFull = activeFull[Math.floor(activeFull.length * 0.5)] ?? -20;
  const peakFull90 = activeFull[Math.floor(activeFull.length * 0.88)] ?? -10;
  const medianBass = activeBass[Math.floor(activeBass.length * 0.5)] ?? -25;

  // Skip dead/spoken intros (e.g. 0-14s skits/coughs/buildups) and reserve >=18s tail room for full reels
  const minDropTime = durationSec >= 50 ? 15 : 6;
  const maxDropTime = durationSec >= 50
    ? Math.max(minDropTime + 5, Math.min(lastWindowTime - 4, durationSec - 18))
    : Math.max(minDropTime + 2, lastWindowTime - 2);

  const candidates = [];
  for (let i = 4; i < n - 6; i++) {
    const t = full[i].time;
    if (t < minDropTime || t > maxDropTime) continue;

    // 8-second sustained chorus energy after drop
    const endIdx = Math.min(n, i + 16);
    let sumFull = 0;
    let sumBass = 0;
    for (let k = i; k < endIdx; k++) {
      sumFull += full[k].rms;
      sumBass += bass[k].rms;
    }
    const sustainFull = sumFull / (endIdx - i);
    const sustainBass = sumBass / (endIdx - i);

    const immFull = (full[i].rms + full[i + 1].rms + full[i + 2].rms) / 3;
    const immBass = (bass[i].rms + bass[i + 1].rms + bass[i + 2].rms) / 3;

    // Clamp pre-drop floor so intro silence (-90dB) cannot spoof a huge jump
    const prevFullMin = Math.max(medianFull - 10, Math.min(full[i - 1].rms, full[i - 2].rms, full[i - 3].rms));
    const prevBassMin = Math.max(medianBass - 12, Math.min(bass[i - 1].rms, bass[i - 2].rms, bass[i - 3].rms));

    const jumpFull = Math.min(14, Math.max(0, immFull - prevFullMin));
    const jumpBass = Math.min(16, Math.max(0, immBass - prevBassMin));

    // Drop must enter an energetic chorus/hook section, not stay quiet
    if (sustainFull < medianFull - 0.5 && sustainFull < peakFull90 - 4.5) continue;
    if (jumpFull < 1.2 && jumpBass < 1.8) continue;

    const loudnessVsPeak = Math.max(-8, sustainFull - peakFull90);
    const loudnessAboveMed = Math.max(-2, sustainFull - medianFull);
    const bassAboveMed = Math.max(-2, sustainBass - medianBass);
    const sweetSpot = (t >= 18 && t <= 75) ? 3.5 : (t >= 14 && t <= 95 ? 1.5 : 0);

    const score =
      (loudnessVsPeak * 2.5) +
      (loudnessAboveMed * 1.8) +
      (bassAboveMed * 1.1) +
      (jumpFull * 0.9) +
      (jumpBass * 1.0) +
      sweetSpot;

    candidates.push({
      timeSec: Number(t.toFixed(2)),
      jumpDb: Number(Math.max(jumpFull, jumpBass).toFixed(2)),
      rmsDb: Number(sustainFull.toFixed(2)),
      bassRmsDb: Number(sustainBass.toFixed(2)),
      score: Number(score.toFixed(2))
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const uniquePeaks = [];
  for (const c of candidates) {
    if (!uniquePeaks.some(u => Math.abs(u.timeSec - c.timeSec) < 4.0)) {
      uniquePeaks.push(c);
    }
    if (uniquePeaks.length >= 5) break;
  }

  // Fallback for flat-mastered tracks: find start of the loudest 10s sustained chorus block in [minDropTime..maxDropTime]
  let bestDropSec = uniquePeaks[0]?.timeSec;
  if (bestDropSec === undefined) {
    let bestChorusAvg = -Infinity;
    let bestChorusTime = minDropTime;
    for (let i = 0; i < n - 8; i++) {
      const t = full[i].time;
      if (t < minDropTime || t > maxDropTime) continue;
      const endIdx = Math.min(n, i + 20);
      let s = 0;
      for (let k = i; k < endIdx; k++) s += full[k].rms;
      const avg = s / (endIdx - i);
      if (avg > bestChorusAvg) {
        bestChorusAvg = avg;
        bestChorusTime = t;
      }
    }
    bestDropSec = Number(bestChorusTime.toFixed(2));
  }

  const result = {
    analysisVersion: ANALYSIS_VERSION,
    songPath,
    songName: basename(songPath),
    durationSec: Number(durationSec.toFixed(2)),
    bestDropSec,
    medianFullRmsDb: Number(medianFull.toFixed(2)),
    medianBassRmsDb: Number(medianBass.toFixed(2)),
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
  videoDurationSec = 15,
  songDurationSec = null
}) {
  const drop = Math.max(0, Number(songDropSec) || 0);
  const twist = Math.max(0, Number(videoTwistSec) || 0);
  const dur = Math.max(1, Number(videoDurationSec) || 15);
  const sDur = Number(songDurationSec) > 0 ? Number(songDurationSec) : null;

  if (drop >= twist) {
    let startSec = Number((drop - twist).toFixed(2));
    // Ensure remaining song covers the reel cleanly without cutting short near track end
    if (sDur && sDur > dur + 2 && startSec + dur > sDur) {
      startSec = Number(Math.max(0, sDur - dur - 1).toFixed(2));
    }
    return {
      audioStartSec: startSec,
      delayMs: 0,
      fadeOutStartSec: Number(Math.max(0, dur - 0.6).toFixed(2)),
      alignedDropAtVideoSec: twist
    };
  }

  // If drop is earlier than twist and no later chorus existed, cap silence delay <=1.5s so video never opens with long dead air
  const rawDelayMs = Math.round((twist - drop) * 1000);
  return {
    audioStartSec: 0,
    delayMs: Math.min(1500, rawDelayMs),
    fadeOutStartSec: Number(Math.max(0, dur - 0.6).toFixed(2)),
    alignedDropAtVideoSec: rawDelayMs <= 1500 ? twist : Number((drop + 1.5).toFixed(2))
  };
}
