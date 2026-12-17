import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { basename, extname, join } from 'node:path';
import {
  assertSafeExternalHttpsUrl,
  assertSafeZernioAuthUrl,
  redactSecrets,
  registerKnownSecret,
  resolveZernioCredentials
} from './security.mjs';

const UPLOAD_CACHE_TTL_MS = 30 * 60 * 1000;

function getUploadCachePath() {
  const baseTmp = process.env.TMPDIR || '/data/user/0/ai.antigem/files/usr/tmp';
  try {
    if (!existsSync(baseTmp)) mkdirSync(baseTmp, { recursive: true });
    return join(baseTmp, 'memes-studio-zernio-upload-cache.json');
  } catch (_) {
    return null;
  }
}

function buildUploadCacheKey(filePath, st, mime) {
  const origin = getZernioBaseUrl('v2');
  return createHash('sha256')
    .update(`${origin}|${filePath}|${st.size}|${Math.trunc(st.mtimeMs)}|${mime}`)
    .digest('hex')
    .slice(0, 24);
}

function readCachedUpload(cacheKey) {
  const cachePath = getUploadCachePath();
  if (!cachePath || !existsSync(cachePath)) return null;
  try {
    const db = JSON.parse(readFileSync(cachePath, 'utf8'));
    const entry = db?.[cacheKey];
    if (!entry?.url || !entry?.expiresAt) return null;
    if (Date.now() > Number(entry.expiresAt)) return null;
    return entry;
  } catch (_) {
    return null;
  }
}

function writeCachedUpload(cacheKey, record) {
  const cachePath = getUploadCachePath();
  if (!cachePath) return;
  try {
    const now = Date.now();
    let db = {};
    if (existsSync(cachePath)) {
      try {
        db = JSON.parse(readFileSync(cachePath, 'utf8')) || {};
      } catch (_) {
        db = {};
      }
    }
    for (const [k, v] of Object.entries(db)) {
      if (!v?.expiresAt || now > Number(v.expiresAt)) delete db[k];
    }
    db[cacheKey] = {
      uploadId: record.uploadId,
      filename: record.filename,
      contentType: record.contentType,
      sizeBytes: record.sizeBytes,
      url: record.url,
      expiresAt: now + UPLOAD_CACHE_TTL_MS
    };
    writeFileSync(cachePath, JSON.stringify(db, null, 2), { mode: 0o600 });
  } catch (_) {}
}

const MIME_MAP = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.srt': 'application/x-subrip',
  '.vtt': 'text/vtt',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav'
};

export function inferMimeType(filePath) {
  const ext = extname(filePath || '').toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

export function getZernioBaseUrl(version = 'v2') {
  const testOrigin = process.env.ZERNIO_TEST_ORIGIN;
  if (testOrigin) {
    return version === 'v1' ? `${testOrigin}/api/v1` : `${testOrigin}/v2`;
  }
  return version === 'v1' ? 'https://zernio.com/api/v1' : 'https://api.zernio.com/v2';
}

export class ZernioApiError extends Error {
  constructor(message, meta = {}) {
    super(redactSecrets(message));
    this.name = 'ZernioApiError';
    this.status = meta.status || 500;
    this.code = meta.code || 'api_error';
    this.type = meta.type || 'api_error';
    this.param = meta.param || null;
    this.requestId = meta.requestId || null;
    this.retryable = Boolean(meta.retryable);
    this.docUrl = meta.docUrl || null;
    this.details = redactSecrets(meta.details || null);
  }
}

function sendHttpRequest(urlObj, { method = 'GET', headers = {}, bodyBuffer = null, fileStreamPath = null, timeoutMs = 25000 } = {}) {
  const mod = urlObj.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const req = mod.request(urlObj, { method, headers, timeout: timeoutMs, agent: false }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          raw
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);

    if (fileStreamPath) {
      const rs = createReadStream(fileStreamPath);
      rs.on('error', err => req.destroy(err));
      rs.pipe(req);
    } else {
      if (bodyBuffer) req.write(bodyBuffer);
      req.end();
    }
  });
}

function parseJsonSafe(raw) {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (_) { return { raw: redactSecrets(raw) }; }
}

/**
 * Call Zernio API v2 or v1 with strict host verification, automatic Idempotency-Key retries,
 * rate-limit backoff, and recursive secret redaction.
 */
export async function zernioRequest({
  version = 'v2',
  method = 'GET',
  path,
  query = {},
  body = null,
  idempotencyKey = null,
  apiKey = null,
  maxRetries = 2
} = {}) {
  const creds = resolveZernioCredentials();
  const token = (apiKey || creds.apiKey || '').trim();
  if (!token) {
    throw new ZernioApiError(
      'Zernio API key not configured. Call zernio_auth_security or set ZERNIO_API_KEY env.',
      { status: 401, code: 'missing_api_key', type: 'authentication_error' }
    );
  }
  registerKnownSecret(token);

  const upperMethod = String(method || 'GET').toUpperCase();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const urlObj = assertSafeZernioAuthUrl(`${getZernioBaseUrl(version)}${cleanPath}`);

  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) {
        if (v.length > 0) urlObj.searchParams.set(k, v.join(','));
      } else {
        urlObj.searchParams.set(k, String(v));
      }
    }
  }

  const idemKey = idempotencyKey || ((upperMethod === 'POST' || upperMethod === 'PATCH') ? randomUUID() : null);
  const bodyBuffer = (body !== null && body !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD')
    ? Buffer.from(JSON.stringify(body), 'utf8')
    : null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-Request-Id': randomUUID()
    };
    if (idemKey) headers['Idempotency-Key'] = idemKey;
    if (bodyBuffer) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(bodyBuffer.length);
    }

    let res;
    try {
      res = await sendHttpRequest(urlObj, { method: upperMethod, headers, bodyBuffer, timeoutMs: 25000 });
    } catch (netErr) {
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      throw new ZernioApiError(netErr.message || 'Network request failed', {
        status: 504,
        code: 'network_error',
        retryable: true
      });
    }
    const parsed = parseJsonSafe(res.raw);

    if (res.status >= 200 && res.status < 300) {
      return {
        status: res.status,
        location: res.headers.location || null,
        data: parsed,
        rateLimit: {
          limit: res.headers['x-ratelimit-limit'] ? Number(res.headers['x-ratelimit-limit']) : null,
          remaining: res.headers['x-ratelimit-remaining'] ? Number(res.headers['x-ratelimit-remaining']) : null,
          reset: res.headers['x-ratelimit-reset'] ? Number(res.headers['x-ratelimit-reset']) : null
        }
      };
    }

    // Handle Zernio v2 { error: {...} } or v1 { error: "..." }
    const errObj = (parsed && typeof parsed.error === 'object' && parsed.error !== null)
      ? parsed.error
      : {
          code: parsed?.code || (res.status === 429 ? 'rate_limited' : 'api_error'),
          type: parsed?.type || 'api_error',
          message: typeof parsed?.error === 'string' ? parsed.error : (parsed?.message || `HTTP ${res.status}`),
          details: parsed?.details || null,
          retryable: res.status === 429 || res.status >= 500
        };

    const shouldRetry = attempt < maxRetries && (res.status === 429 || res.status >= 502 || errObj.retryable);
    if (shouldRetry) {
      const retryAfterSec = Number(res.headers['retry-after'] || errObj.details?.retryAfterSeconds || 1);
      const waitMs = Math.min(5000, Math.max(300, retryAfterSec * 1000));
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }

    throw new ZernioApiError(errObj.message || `Zernio API HTTP ${res.status}`, {
      status: res.status,
      code: errObj.code,
      type: errObj.type,
      param: errObj.param || null,
      requestId: errObj.requestId || res.headers['x-request-id'] || null,
      retryable: Boolean(errObj.retryable),
      docUrl: errObj.docUrl || null,
      details: errObj.details || null
    });
  }
}

/**
 * Poll Zernio v2 async job (`GET /v2/jobs/{jobId}`) until status is succeeded or failed.
 */
export async function waitForJob(jobIdOrLocation, { timeoutMs = 120000, intervalMs = 2000, apiKey = null } = {}) {
  const raw = String(jobIdOrLocation || '').trim();
  const jobId = raw.includes('/') ? raw.split('/').pop() : raw;
  if (!jobId) throw new Error('Missing jobId for waitForJob.');

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await zernioRequest({
      version: 'v2',
      method: 'GET',
      path: `/jobs/${encodeURIComponent(jobId)}`,
      apiKey
    });
    const status = data?.status;
    if (status === 'succeeded' || status === 'completed') return data;
    if (status === 'failed' || status === 'error') {
      throw new ZernioApiError(
        data?.errors?.[0]?.message || data?.error || `Zernio job ${jobId} failed`,
        {
          status: 422,
          code: data?.errors?.[0]?.code || 'job_failed',
          details: data?.errors || data
        }
      );
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new ZernioApiError(`Timed out polling Zernio job ${jobId}`, {
    status: 504,
    code: 'job_timeout',
    retryable: true
  });
}

/**
 * Upload a local phone file (/sdcard/...) securely via Zernio v2 presigned upload flow:
 * 1) POST /v2/media/uploads -> gets { id, uploadUrl, url }
 * 2) Stream PUT file directly to uploadUrl WITHOUT sending Zernio Authorization header
 * 3) POST /v2/media/uploads/{id}/complete -> confirms upload and returns public url
 */
export async function uploadLocalMedia({
  filePath,
  filename = null,
  contentType = null,
  apiKey = null,
  bypassCache = false
} = {}) {
  if (!filePath || !existsSync(filePath)) {
    throw new Error(`Local media file not found: ${filePath}`);
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size === 0) {
    throw new Error(`Media file is empty or invalid: ${filePath}`);
  }
  if (st.size > 5 * 1024 * 1024 * 1024) {
    throw new Error(`Media file exceeds Zernio 5 GB presign limit.`);
  }

  const resolvedName = filename || basename(filePath);
  const mime = contentType || inferMimeType(filePath);
  const cacheKey = !bypassCache ? buildUploadCacheKey(filePath, st, mime) : null;
  if (cacheKey) {
    const cached = readCachedUpload(cacheKey);
    if (cached) {
      return {
        uploadId: cached.uploadId,
        filename: cached.filename || resolvedName,
        contentType: cached.contentType || mime,
        sizeBytes: cached.sizeBytes || st.size,
        url: cached.url,
        cacheHit: true
      };
    }
  }

  const startRes = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: '/media/uploads',
    body: {
      filename: resolvedName,
      contentType: mime,
      size: st.size
    },
    apiKey
  });

  const { id, uploadUrl, url } = startRes.data || {};
  if (!id || !uploadUrl) {
    throw new ZernioApiError('Zernio /v2/media/uploads did not return id and uploadUrl.');
  }

  const safePutUrl = assertSafeExternalHttpsUrl(uploadUrl);
  // CRITICAL SECURITY: NEVER send Authorization Bearer API key to external storage uploadUrl!
  const putRes = await sendHttpRequest(safePutUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': mime,
      'Content-Length': String(st.size)
    },
    fileStreamPath: filePath,
    timeoutMs: 300000
  });

  if (putRes.status < 200 || putRes.status >= 300) {
    throw new ZernioApiError(`Direct media PUT failed with HTTP ${putRes.status}`, {
      status: putRes.status || 502,
      code: 'media_put_failed'
    });
  }

  const completeRes = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: `/media/uploads/${encodeURIComponent(id)}/complete`,
    body: {},
    apiKey
  });

  const publicUrl = completeRes.data?.url || url;
  const result = {
    uploadId: id,
    filename: resolvedName,
    contentType: mime,
    sizeBytes: st.size,
    url: publicUrl,
    cacheHit: false
  };
  if (cacheKey && publicUrl) writeCachedUpload(cacheKey, result);
  return result;
}
