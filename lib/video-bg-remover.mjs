import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectCropBounds, probeMedia } from './media-probe.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RVM_SCRIPT_PATH = join(__dirname, 'rvm_matte.py');
const RVM_MODEL_URL = 'https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx';

function getCacheRoot() {
  return process.env.MEMES_CACHE_DIR || join(homedir(), '.cache', 'memes-studio') || tmpdir();
}

function getModelPath() {
  return join(getCacheRoot(), 'models', 'rvm_mobilenetv3_fp32.onnx');
}

function runCmd(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          try { p.kill('SIGKILL'); } catch (_) {}
          reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs)
      : null;
    p.stdout.on('data', d => { stdout += d.toString(); });
    p.stderr.on('data', d => { stderr += d.toString(); });
    p.on('error', err => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    p.on('close', code => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-400) || stdout.slice(-300)}`));
    });
  });
}

let modelDownloadPromise = null;

/**
 * Ensure RobustVideoMatting ONNX model (~14 MB) exists locally in cache.
 */
export async function ensureRvmModel() {
  const modelPath = getModelPath();
  try {
    if (existsSync(modelPath) && statSync(modelPath).size > 5_000_000) {
      return modelPath;
    }
  } catch (_) {}

  // Fallback check to standard ~/.cache/memes-studio if MEMES_CACHE_DIR was overridden in tests/envs
  const homeModelPath = join(homedir(), '.cache', 'memes-studio', 'models', 'rvm_mobilenetv3_fp32.onnx');
  try {
    if (homeModelPath !== modelPath && existsSync(homeModelPath) && statSync(homeModelPath).size > 5_000_000) {
      mkdirSync(dirname(modelPath), { recursive: true });
      copyFileSync(homeModelPath, modelPath);
      return modelPath;
    }
  } catch (_) {}

  if (!modelDownloadPromise) {
    modelDownloadPromise = (async () => {
      mkdirSync(dirname(modelPath), { recursive: true });
      await runCmd('curl', ['-fL', '--retry', '3', '-o', modelPath, RVM_MODEL_URL], 120000);
      if (!existsSync(modelPath) || statSync(modelPath).size < 5_000_000) {
        throw new Error(`Downloaded RVM model looks incomplete at ${modelPath}`);
      }
      return modelPath;
    })().finally(() => {
      modelDownloadPromise = null;
    });
  }
  return modelDownloadPromise;
}

const inFlightMattes = new Map();

/**
 * Generate (or reuse cached) RVM grayscale H.264 alpha matte + tight foreground crop
 * for any video clip WITHOUT requiring a green screen.
 */
export async function generateAiVideoMatte({
  clipPath,
  clipStartSec = 0,
  durationSec = 4.0,
  targetFps = 24,
  targetWidth = 384,
  downsampleRatio = 0.75,
  cropBounds = null,
  threads = 6
}) {
  if (!clipPath || !existsSync(clipPath)) {
    throw new Error(`AI background removal clip not found: ${clipPath}`);
  }

  const st = statSync(clipPath);
  const startRounded = Number(Math.max(0, Number(clipStartSec) || 0).toFixed(2));
  const durRounded = Number(Math.max(0.5, Number(durationSec) || 3.0).toFixed(2));
  const cropKey = cropBounds && cropBounds.w >= 64 && cropBounds.h >= 64
    ? `${cropBounds.x}_${cropBounds.y}_${cropBounds.w}_${cropBounds.h}`
    : 'full';

  const hash = createHash('sha1')
    .update(`v2:${clipPath}:${st.size}:${Math.round(st.mtimeMs)}:${startRounded}:${durRounded}:${targetFps}:${targetWidth}:${downsampleRatio}:${cropKey}`)
    .digest('hex')
    .slice(0, 16);

  const matteDir = join(getCacheRoot(), 'mattes');
  mkdirSync(matteDir, { recursive: true });
  const alphaPath = join(matteDir, `matte_${hash}.mp4`);
  const metaPath = join(matteDir, `matte_${hash}.json`);

  if (existsSync(alphaPath) && existsSync(metaPath)) {
    try {
      const cached = JSON.parse(readFileSync(metaPath, 'utf8'));
      if (cached && cached.alphaPath === alphaPath && existsSync(cached.alphaPath)) {
        return { ...cached, fromCache: true };
      }
    } catch (_) {}
  }

  if (inFlightMattes.has(hash)) {
    return inFlightMattes.get(hash);
  }

  const job = (async () => {
    const modelPath = await ensureRvmModel();
    const pyArgs = [
      RVM_SCRIPT_PATH,
      '--input', clipPath,
      '--model', modelPath,
      '--alpha-out', alphaPath,
      '--meta-out', metaPath,
      '--start', String(startRounded),
      '--duration', String(durRounded),
      '--target-width', String(targetWidth),
      '--target-fps', String(targetFps),
      '--downsample-ratio', String(downsampleRatio),
      '--threads', String(threads)
    ];
    if (cropBounds && cropBounds.w >= 64 && cropBounds.h >= 64) {
      pyArgs.push(
        '--crop-x', String(cropBounds.x),
        '--crop-y', String(cropBounds.y),
        '--crop-w', String(cropBounds.w),
        '--crop-h', String(cropBounds.h)
      );
    }

    await runCmd('python3', pyArgs, 180000);
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    return { ...meta, fromCache: false };
  })().finally(() => {
    inFlightMattes.delete(hash);
  });

  inFlightMattes.set(hash, job);
  return job;
}

/**
 * Standalone AI Video Background Remover (no green screen needed).
 * Exports a clean cutout video (`greenscreen_mp4`, `transparent_webm`, or `alpha_matte`)
 * with tight foreground cropping & preserved audio into /sdcard/Download/Memes/Cutouts/.
 */
export async function exportCutoutVideo({
  videoPath,
  clipStartSec = 0,
  durationSec = null,
  outputFormat = 'greenscreen_mp4',
  outputName = null,
  targetFps = 24,
  targetWidth = 480,
  autoCropBlackBars = true,
  tightForegroundCrop = true,
  bgColorHex = '0x00D800',
  outputDir = '/sdcard/Download/Memes/Cutouts'
}) {
  if (!videoPath || !existsSync(videoPath)) {
    throw new Error(`Input video not found: ${videoPath}`);
  }

  const probe = await probeMedia(videoPath);
  const startSec = Math.max(0, Number(clipStartSec) || 0);
  const maxAvailDur = Math.max(0.5, (probe.duration || 5) - startSec);
  const durSec = durationSec ? Math.max(0.5, Math.min(maxAvailDur, Number(durationSec))) : maxAvailDur;

  const letterboxCrop = autoCropBlackBars
    ? await detectCropBounds(videoPath, Math.min(durSec * 0.4, Math.max(0.2, (probe.duration || 3) * 0.25)))
    : null;

  const matte = await generateAiVideoMatte({
    clipPath: videoPath,
    clipStartSec: startSec,
    durationSec: durSec,
    targetFps,
    targetWidth,
    downsampleRatio: 0.75,
    cropBounds: letterboxCrop
  });

  const base = (outputName || basename(videoPath, extname(videoPath)))
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'clip';

  mkdirSync(outputDir, { recursive: true });
  const fmt = String(outputFormat || 'greenscreen_mp4').toLowerCase();

  if (fmt === 'alpha_matte') {
    const out = join(outputDir, `${base}_alpha.mp4`);
    copyFileSync(matte.alphaPath, out);
    return { outputPath: out, outputFormat: fmt, durationSec: matte.durationSec, width: matte.matteW, height: matte.matteH, matte };
  }

  const sc = tightForegroundCrop && matte.srcCrop ? matte.srcCrop : { x: 0, y: 0, w: matte.origW, h: matte.origH };
  const mc = tightForegroundCrop && matte.matteCrop ? matte.matteCrop : { x: 0, y: 0, w: matte.matteW, h: matte.matteH };
  const outW = Math.max(64, Math.floor(Math.min(1080, sc.w) / 2) * 2);
  const outH = Math.max(64, Math.floor((outW * (sc.h / Math.max(1, sc.w))) / 2) * 2);
  const renderFps = matte.fps || targetFps;

  const ffArgs = [];
  if (startSec > 0) ffArgs.push('-ss', String(startSec));
  ffArgs.push('-t', String(durSec), '-i', videoPath, '-i', matte.alphaPath);

  const audioMap = probe.hasAudio ? ['-map', '0:a:0'] : ['-an'];

  if (fmt === 'transparent_webm' || fmt === 'webm') {
    const out = join(outputDir, `${base}_nobg.webm`);
    const fc = [
      `[0:v]fps=${renderFps},crop=${sc.w}:${sc.h}:${sc.x}:${sc.y},scale=${outW}:${outH},setsar=1,format=rgba[fg]`,
      `[1:v]crop=${mc.w}:${mc.h}:${mc.x}:${mc.y},scale=${outW}:${outH}:flags=bilinear,format=gray[amask]`,
      `[fg][amask]alphamerge,format=yuva420p[outv]`
    ].join('; ');
    await runCmd('ffmpeg', [
      '-y', ...ffArgs,
      '-filter_complex', fc,
      '-map', '[outv]', ...audioMap,
      '-c:v', 'libvpx-vp9', '-crf', '24', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '5', '-row-mt', '1',
      ...(probe.hasAudio ? ['-c:a', 'libopus', '-b:a', '128k'] : []),
      '-shortest', out
    ], 180000);
    return { outputPath: out, outputFormat: 'transparent_webm', durationSec: durSec, width: outW, height: outH, hasAudio: probe.hasAudio, matte };
  }

  // Default: universal '#00D800' green-screen MP4 (Android Gallery, CapCut, Instagram & MemesStudio compatible)
  const out = join(outputDir, `${base}_nobg_gs.mp4`);
  const fc = [
    `color=c=${bgColorHex}:s=${outW}x${outH}:r=${renderFps}:d=${matte.durationSec || durSec}[gsbg]`,
    `[0:v]fps=${renderFps},crop=${sc.w}:${sc.h}:${sc.x}:${sc.y},scale=${outW}:${outH},setsar=1,format=rgba[fg]`,
    `[1:v]crop=${mc.w}:${mc.h}:${mc.x}:${mc.y},scale=${outW}:${outH}:flags=bilinear,format=gray[amask]`,
    `[fg][amask]alphamerge[fgcut]`,
    `[gsbg][fgcut]overlay=0:0:shortest=1,format=yuv420p[outv]`
  ].join('; ');
  await runCmd('ffmpeg', [
    '-y', ...ffArgs,
    '-filter_complex', fc,
    '-map', '[outv]', ...audioMap,
    '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '0', '-crf', '17',
    ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : []),
    '-movflags', '+faststart', '-shortest', out
  ], 180000);
  return { outputPath: out, outputFormat: 'greenscreen_mp4', durationSec: durSec, width: outW, height: outH, hasAudio: probe.hasAudio, matte };
}
