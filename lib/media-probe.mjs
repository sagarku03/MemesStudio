import { spawn } from 'node:child_process';

/**
 * Probe media file duration, dimensions, and audio presence via FFmpeg.
 */
export function probeMedia(mediaPath) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-i', mediaPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', () => {
      const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):([0-9.]+)/);
      const duration = durMatch
        ? parseInt(durMatch[1], 10) * 3600 + parseInt(durMatch[2], 10) * 60 + parseFloat(durMatch[3])
        : 0;
      const vidMatch = stderr.match(/Video:.*?,\s*(\d{2,5})x(\d{2,5})/);
      const width = vidMatch ? parseInt(vidMatch[1], 10) : 1080;
      const height = vidMatch ? parseInt(vidMatch[2], 10) : 1920;
      const hasAudio = /Stream\s+#0:\d+.*Audio:/i.test(stderr);
      resolve({ duration, width, height, hasAudio });
    });
    p.on('error', reject);
  });
}

/**
 * Detect baked black letterbox bars in raw downloaded reels using FFmpeg cropdetect.
 */
export function detectCropBounds(videoPath, sampleAtSec = 1.0) {
  return new Promise(resolve => {
    const p = spawn(
      'ffmpeg',
      ['-ss', String(sampleAtSec), '-t', '2', '-i', videoPath, '-vf', 'cropdetect=24:16:0', '-f', 'null', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', () => {
      const matches = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
      if (matches.length === 0) return resolve(null);
      const last = matches[matches.length - 1];
      resolve({
        w: parseInt(last[1], 10),
        h: parseInt(last[2], 10),
        x: parseInt(last[3], 10),
        y: parseInt(last[4], 10)
      });
    });
    p.on('error', () => resolve(null));
  });
}

/**
 * Measure mean & peak RMS volume (dB) over the active slice of a clip and compute
 * automatic makeup gain + audible speech guard so quiet meme dialogue clips cut cleanly
 * over steady 70-80% background music without amplifying silent noise floors.
 */
export function measureAudioLoudness(mediaPath, durationSec = 4.0) {
  const dur = Math.max(0.5, Number(durationSec) || 4.0);
  return new Promise(resolve => {
    const p = spawn(
      'ffmpeg',
      ['-v', 'info', '-ss', '0', '-t', String(dur), '-i', mediaPath, '-af', 'volumedetect', '-f', 'null', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', () => {
      const meanMatch = stderr.match(/mean_volume:\s*([-0-9.]+)\s*dB/i);
      const maxMatch = stderr.match(/max_volume:\s*([-0-9.]+)\s*dB/i);
      const meanDb = meanMatch ? parseFloat(meanMatch[1]) : -35;
      const maxDb = maxMatch ? parseFloat(maxMatch[1]) : -35;
      const hasAudibleSpeech = maxDb > -22 && meanDb > -38;
      // Target ~-10.5 dB mean speech presence; cap boost <= +19 dB (clipped safely via alimiter)
      const makeupDb = hasAudibleSpeech
        ? Number(Math.max(0, Math.min(19, -10.5 - meanDb)).toFixed(1))
        : 0;
      resolve({
        meanDb,
        maxDb,
        hasAudibleSpeech,
        makeupDb
      });
    });
    p.on('error', () => resolve({ meanDb: -30, maxDb: -25, hasAudibleSpeech: false, makeupDb: 0 }));
  });
}

/**
 * Analyze 0.2s RMS audio energy across a reaction clip to find the exact start &
 * completion of its spoken dialogue / reaction sound so we NEVER cut a meme actor
 * mid-sentence or mid-expression.
 */
export function detectClipReactionWindow(mediaPath, rawDuration = 3.0) {
  const dur = Math.max(0.6, Number(rawDuration) || 3.0);
  const fallback = {
    clipStartSec: 0,
    naturalEndSec: dur,
    naturalDurationSec: Number(dur.toFixed(2)),
    firstActiveStart: 0,
    lastActiveEnd: dur,
    hasSpeechBurst: false
  };

  return new Promise(resolve => {
    const p = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', mediaPath, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const chunks = [];
    p.stdout.on('data', d => chunks.push(d));
    p.on('close', code => {
      try {
        const buf = Buffer.concat(chunks);
        const stepSamples = Math.round(8000 * 0.2); // 0.2s window
        const stepBytes = stepSamples * 2;
        if (code !== 0 || buf.length < stepBytes) return resolve(fallback);

        const windows = [];
        for (let off = 0; off + stepBytes <= buf.length; off += stepBytes) {
          let sq = 0;
          for (let i = off; i < off + stepBytes; i += 2) {
            const s = buf.readInt16LE(i) / 32768;
            sq += s * s;
          }
          const rms = Math.sqrt(sq / stepSamples);
          const db = rms > 1e-6 ? 20 * Math.log10(rms) : -90;
          windows.push({ t: Number(((off / 2) / 8000).toFixed(2)), db });
        }
        if (windows.length === 0) return resolve(fallback);

        const peakDb = Math.max(...windows.map(w => w.db));
        if (peakDb <= -32) {
          // Pure silent visual reaction clip: keep full natural clip (up to 2.8s)
          const end = Number(Math.min(dur, Math.max(1.8, dur * 0.92)).toFixed(2));
          return resolve({ ...fallback, naturalEndSec: end, naturalDurationSec: end });
        }

        const thresh = Math.max(-36, peakDb - 14);
        const active = windows.filter(w => w.db >= thresh);
        if (active.length === 0) return resolve(fallback);

        const firstActiveStart = active[0].t;
        const lastActiveEnd = Math.min(dur, active[active.length - 1].t + 0.25);

        // Trim only genuinely long dead intro pauses (>=1.5s before first word) while keeping >= 0.55s buildup
        const clipStartSec = firstActiveStart >= 1.5
          ? Number(Math.max(0, firstActiveStart - 0.55).toFixed(2))
          : 0;
        // Include +0.3s post-speech cushion so trailing syllables & expression settle never clip
        const naturalEndSec = Number(Math.min(dur, Math.max(lastActiveEnd + 0.3, Math.min(dur, 1.8))).toFixed(2));
        const naturalDurationSec = Number(Math.max(1.0, naturalEndSec - clipStartSec).toFixed(2));

        resolve({
          clipStartSec,
          naturalEndSec,
          naturalDurationSec,
          firstActiveStart,
          lastActiveEnd: Number(lastActiveEnd.toFixed(2)),
          hasSpeechBurst: true
        });
      } catch (_) {
        resolve(fallback);
      }
    });
    p.on('error', () => resolve(fallback));
  });
}

/**
 * Analyze bottom-left vs bottom-right visual busyness (spatial edges + temporal motion)
 * across evenly sampled frames so meme cutouts automatically avoid covering important
 * subjects, actions, faces, or subtitles on the bottom-left.
 */
export function detectSafeStickerCorner(videoPath, { duration = 0, cropBounds = null } = {}) {
  return new Promise(resolve => {
    const dur = Math.max(1, Number(duration) || 10);
    const sampleCount = 8;
    const sampleFps = Math.max(0.2, Math.min(2.0, sampleCount / dur));
    const W = 96;
    const H = 96;
    const cropFilter = (cropBounds && cropBounds.w >= 120 && cropBounds.h >= 120)
      ? `crop=${cropBounds.w}:${cropBounds.h}:${cropBounds.x}:${cropBounds.y},`
      : '';
    const vf = `${cropFilter}fps=${sampleFps.toFixed(3)},scale=${W}:${H}:flags=fast_bilinear,format=gray`;

    const p = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', videoPath, '-frames:v', String(sampleCount), '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const chunks = [];
    p.stdout.on('data', d => chunks.push(d));
    p.on('close', () => {
      try {
        const buf = Buffer.concat(chunks);
        const frameSize = W * H;
        const nFrames = Math.floor(buf.length / frameSize);
        if (nFrames < 1) {
          return resolve({
            recommendedPosition: 'bottom_left',
            recommendedAlign: 'flush_bottom_left',
            recommendedMirror: false,
            bottomLeftBusyScore: 0,
            bottomRightBusyScore: 0,
            reason: 'fallback_insufficient_frames'
          });
        }

        const yStart = Math.floor(H * 0.62); // bottom ~38% where cutout sits
        const leftXEnd = Math.floor(W * 0.38);
        const rightXStart = Math.floor(W * 0.62);

        const computeCornerStats = (xMin, xMax) => {
          let edgeSum = 0;
          let motionSum = 0;
          let edgeCount = 0;
          let motionCount = 0;
          for (let f = 0; f < nFrames; f++) {
            const base = f * frameSize;
            const prevBase = (f - 1) * frameSize;
            for (let y = yStart + 1; y < H; y++) {
              const row = base + y * W;
              const prevRowAbove = base + (y - 1) * W;
              for (let x = Math.max(1, xMin); x < xMax; x++) {
                const v = buf[row + x];
                edgeSum += Math.abs(v - buf[row + x - 1]) + Math.abs(v - buf[prevRowAbove + x]);
                edgeCount++;
                if (f > 0) {
                  motionSum += Math.abs(v - buf[prevBase + y * W + x]);
                  motionCount++;
                }
              }
            }
          }
          const meanEdge = edgeCount > 0 ? edgeSum / edgeCount : 0;
          const meanMotion = motionCount > 0 ? motionSum / motionCount : 0;
          return {
            meanEdge: Number(meanEdge.toFixed(2)),
            meanMotion: Number(meanMotion.toFixed(2)),
            busyScore: Number((meanEdge + meanMotion * 1.35).toFixed(2))
          };
        };

        const left = computeCornerStats(0, leftXEnd);
        const right = computeCornerStats(rightXStart, W);
        const moveRight = left.busyScore > right.busyScore * 1.15 && left.busyScore > 18;

        resolve({
          recommendedPosition: moveRight ? 'bottom_right' : 'bottom_left',
          recommendedAlign: moveRight ? 'flush_bottom_right' : 'flush_bottom_left',
          recommendedMirror: moveRight,
          bottomLeftBusyScore: left.busyScore,
          bottomRightBusyScore: right.busyScore,
          leftDetail: left,
          rightDetail: right,
          reason: moveRight ? 'bottom_left_has_active_subject_or_text' : 'bottom_left_clear'
        });
      } catch (_) {
        resolve({
          recommendedPosition: 'bottom_left',
          recommendedAlign: 'flush_bottom_left',
          recommendedMirror: false,
          bottomLeftBusyScore: 0,
          bottomRightBusyScore: 0,
          reason: 'fallback_probe_error'
        });
      }
    });
    p.on('error', () => resolve({
      recommendedPosition: 'bottom_left',
      recommendedAlign: 'flush_bottom_left',
      recommendedMirror: false,
      bottomLeftBusyScore: 0,
      bottomRightBusyScore: 0,
      reason: 'fallback_spawn_error'
    }));
  });
}

/**
 * Strip black letterbox/pillarbox bars from a reaction clip and dynamically track
 * the active speaking/reacting character's face across start -> mid -> end of the cue
 * so Circular PiP overlays stay locked on the face with zero black borders.
 */
export async function detectCharacterFaceCrop(videoPath, durationSec = 2.2, rawWidth = 640, rawHeight = 480) {
  const probeW = Math.max(64, Number(rawWidth) || 640);
  const probeH = Math.max(64, Number(rawHeight) || 480);
  const dur = Math.max(0.8, Number(durationSec) || 2.2);

  // 1. Strip letterbox/pillarbox bars first + small safety inset so zero dark border leaks into PiP circle
  const crop = await detectCropBounds(videoPath, Math.min(0.55, dur * 0.3));
  const rawAx = crop ? crop.x : 0;
  const rawAy = crop ? crop.y : 0;
  const rawAw = crop ? crop.w : probeW;
  const rawAh = crop ? crop.h : probeH;

  const ax = rawAx + Math.round(rawAw * 0.01);
  const ay = rawAy + Math.round(rawAh * 0.025);
  const aw = Math.max(64, Math.floor((rawAw * 0.98) / 2) * 2);
  const ah = Math.max(64, Math.floor((rawAh * 0.95) / 2) * 2);

  const boxSize = Math.max(64, Math.floor((Math.min(aw, ah) * 0.88) / 2) * 2);
  const clampX = val => Math.max(0, Math.min(aw - boxSize, Math.round(val)));
  const clampY = val => Math.max(0, Math.min(ah - boxSize, Math.round(val)));
  const defaultX = Math.floor(clampX((aw - boxSize) / 2) / 2) * 2;
  const defaultY = Math.floor(clampY((ah - boxSize) * 0.2) / 2) * 2;

  try {
    const gw = 48;
    const gh = 36;
    const times = [
      Math.max(0.08, dur * 0.12),
      Math.max(0.25, dur * 0.36),
      Math.max(0.45, dur * 0.62),
      Math.min(dur - 0.08, dur * 0.85)
    ].map(t => Number(t.toFixed(2)));

    const frames = await Promise.all(times.map(t => new Promise(resolve => {
      const args = [
        '-y', '-ss', String(t), '-i', videoPath, '-frames:v', '1',
        '-vf', `crop=${aw}:${ah}:${ax}:${ay},scale=${gw}:${gh}`,
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'
      ];
      const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = [];
      p.stdout.on('data', c => chunks.push(c));
      p.on('close', code => {
        const buf = Buffer.concat(chunks);
        resolve(code === 0 && buf.length >= gw * gh * 3 ? buf : null);
      });
      p.on('error', () => resolve(null));
    })));

    const [b0, b1, b2, b3] = frames;
    if (!b0 || !b1 || !b2 || !b3) {
      return {
        activeBounds: { x: ax, y: ay, w: aw, h: ah },
        boxSize,
        x0: defaultX,
        y0: defaultY,
        x1: defaultX,
        y1: defaultY,
        xExpr: String(defaultX),
        yExpr: String(defaultY),
        method: 'default_active_crop'
      };
    }

    const scorePair = (bufA, bufB, anchorCx = null) => {
      const scores = new Float32Array(gw * gh);
      for (let y = 0; y < gh; y++) {
        const ny = y / (gh - 1);
        const facePrior = ny >= 0.08 && ny <= 0.48 ? 1.8 : (ny <= 0.62 ? 0.7 : 0.2);
        for (let x = 0; x < gw; x++) {
          const nx = x / (gw - 1);
          const edgePrior = (nx < 0.14 || nx > 0.78) ? 0.22 : 1.0;
          const idx = (y * gw + x) * 3;
          let skin = 0;
          for (const b of [bufA, bufB]) {
            const r = b[idx];
            const g = b[idx + 1];
            const bl = b[idx + 2];
            const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * bl;
            const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * bl;
            if (cr >= 133 && cr <= 173 && cb >= 77 && cb <= 127 && r > 55) skin += 0.5;
          }
          const mot = (Math.abs(bufB[idx] - bufA[idx]) + Math.abs(bufB[idx + 1] - bufA[idx + 1]) + Math.abs(bufB[idx + 2] - bufA[idx + 2])) / 3;
          const motWeight = 0.25 + Math.min(4.0, Math.pow(mot / 6, 1.35));
          scores[y * gw + x] = skin * facePrior * edgePrior * motWeight;
        }
      }

      const half = 4;
      let best = -1;
      let bx = Math.floor(gw * 0.5);
      let by = Math.floor(gh * 0.32);
      for (let y = half; y < gh - half - 1; y++) {
        for (let x = half; x < gw - half - 1; x++) {
          const nx = x / (gw - 1);
          if (anchorCx !== null && Math.abs(nx - anchorCx) > 0.28) continue;
          let sum = 0;
          for (let dy = -half; dy <= half; dy++) {
            for (let dx = -half; dx <= half; dx++) {
              sum += scores[(y + dy) * gw + (x + dx)];
            }
          }
          if (sum > best) {
            best = sum;
            bx = x;
            by = y;
          }
        }
      }
      return { cx: bx / (gw - 1), cy: Math.min(0.45, by / (gh - 1)) };
    };

    const p0 = scorePair(b0, b1, null);
    const p1 = scorePair(b2, b3, p0.cx);

    const x0 = Math.floor(clampX(p0.cx * aw - boxSize / 2) / 2) * 2;
    const y0 = Math.floor(clampY(p0.cy * ah - boxSize / 2) / 2) * 2;
    const x1 = Math.floor(clampX(p1.cx * aw - boxSize / 2) / 2) * 2;
    const y1 = Math.floor(clampY(p1.cy * ah - boxSize / 2) / 2) * 2;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const safeDur = Number(dur.toFixed(2));
    const xExpr = Math.abs(dx) >= 8 ? `'${x0}+(${dx})*min(1,t/${safeDur})'` : String(x0);
    const yExpr = Math.abs(dy) >= 8 ? `'${y0}+(${dy})*min(1,t/${safeDur})'` : String(y0);

    return {
      activeBounds: { x: ax, y: ay, w: aw, h: ah },
      boxSize,
      x0,
      y0,
      x1,
      y1,
      xExpr,
      yExpr,
      faceStartNorm: { x: Number(p0.cx.toFixed(2)), y: Number(p0.cy.toFixed(2)) },
      faceEndNorm: { x: Number(p1.cx.toFixed(2)), y: Number(p1.cy.toFixed(2)) },
      method: 'tracked_skin_motion_face'
    };
  } catch (_) {
    return {
      activeBounds: { x: ax, y: ay, w: aw, h: ah },
      boxSize,
      x0: defaultX,
      y0: defaultY,
      x1: defaultX,
      y1: defaultY,
      xExpr: String(defaultX),
      yExpr: String(defaultY),
      method: 'fallback_active_crop'
    };
  }
}
