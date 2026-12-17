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
