import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import https from 'node:https';
import http from 'node:http';

const DOWNLOAD_DIR = existsSync('/sdcard/Download')
  ? '/sdcard/Download'
  : join(process.env.HOME || process.env.USERPROFILE || '.', 'Downloads');

function fetchToFile(urlStr, destPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const client = urlStr.startsWith('https') ? https : http;
    const reqHeaders = {
      'User-Agent': headers.userAgent || 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
      'Referer': headers.referer || 'https://www.instagram.com/',
      'Origin': 'https://www.instagram.com',
      ...(headers.cookie ? { Cookie: headers.cookie } : {})
    };

    client.get(urlStr, { headers: reqHeaders }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchToFile(res.headers.location, destPath, headers).then(resolve, reject);
      }
      if (res.statusCode >= 400) {
        return reject(new Error(`HTTP ${res.statusCode} downloading stream`));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        writeFileSync(destPath, buf);
        resolve({ path: destPath, sizeBytes: buf.length });
      });
    }).on('error', reject);
  });
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => {
      if (code === 0) resolve(true);
      else reject(new Error(stderr.trim() || `FFmpeg failed (${code})`));
    });
    p.on('error', reject);
  });
}

/**
 * Download an Instagram/web video stream (or merge separate DASH video + audio URLs via FFmpeg)
 * cleanly into /sdcard/Download/.
 */
export async function downloadFromStream({
  videoUrl,
  audioUrl = null,
  referer = 'https://www.instagram.com/',
  userAgent = '',
  cookie = '',
  outputFilename = null
}) {
  if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) {
    throw new Error('Valid http/https videoUrl is required.');
  }

  if (!existsSync(DOWNLOAD_DIR)) mkdirSync(DOWNLOAD_DIR, { recursive: true });

  const safeName = (outputFilename || `ig_reel_${Date.now()}.mp4`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.+$/, '');
  const finalName = safeName.endsWith('.mp4') ? safeName : `${safeName}.mp4`;
  const finalPath = join(DOWNLOAD_DIR, finalName);

  const stamp = Date.now();
  const tmpVid = join(tmpdir(), `dl_vid_${stamp}.mp4`);
  const tmpAud = join(tmpdir(), `dl_aud_${stamp}.m4a`);

  try {
    const vidInfo = await fetchToFile(videoUrl, tmpVid, { referer, userAgent, cookie });

    if (audioUrl && /^https?:\/\//i.test(audioUrl)) {
      await fetchToFile(audioUrl, tmpAud, { referer, userAgent, cookie });
      await runFfmpeg([
        '-y',
        '-i', tmpVid,
        '-i', tmpAud,
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-shortest',
        '-movflags', '+faststart',
        finalPath
      ]);
    } else {
      await runFfmpeg([
        '-y',
        '-i', tmpVid,
        '-c', 'copy',
        '-movflags', '+faststart',
        finalPath
      ]).catch(() => {
        // Fallback re-encode if stream container copy fails
        return runFfmpeg([
          '-y',
          '-i', tmpVid,
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-movflags', '+faststart',
          finalPath
        ]);
      });
    }

    return {
      success: true,
      outputPath: finalPath,
      mergedAudio: Boolean(audioUrl),
      downloadedVideoBytes: vidInfo.sizeBytes
    };
  } finally {
    try { rmSync(tmpVid, { force: true }); } catch (_) {}
    try { rmSync(tmpAud, { force: true }); } catch (_) {}
  }
}
