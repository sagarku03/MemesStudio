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
