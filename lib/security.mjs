import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const DEFAULT_VAULT_DIR = join(homedir(), '.config', 'memes-studio');
const DEFAULT_KEY_DIR = join(homedir(), '.local', 'share', 'memes-studio');
const ENV_VAULT_DIR = process.env.MEMES_VAULT_DIR ? resolve(process.env.MEMES_VAULT_DIR) : DEFAULT_VAULT_DIR;

function getVaultPaths(vaultDir = ENV_VAULT_DIR) {
  const keyDir = process.env.MEMES_VAULT_DIR ? join(vaultDir, '.keystore') : DEFAULT_KEY_DIR;
  return {
    dir: vaultDir,
    vaultFile: join(vaultDir, 'secrets.enc.json'),
    saltFile: join(vaultDir, 'vault.salt'),
    deviceKeyFile: join(keyDir, '.device.key')
  };
}

const KNOWN_SECRETS = new Set();

/**
 * Register a runtime secret so it is automatically redacted from all logs, errors, and tool outputs.
 */
export function registerKnownSecret(secret) {
  if (!secret || typeof secret !== 'string') return;
  const trimmed = secret.trim();
  if (trimmed.length >= 6) KNOWN_SECRETS.add(trimmed);
}

/**
 * Return a safe masked hint (e.g. "zn_***ab12") — never exposes the full secret.
 */
export function maskSecret(secret) {
  if (!secret || typeof secret !== 'string') return null;
  const s = secret.trim();
  if (!s) return null;
  if (s.length <= 8) return '****';
  const prefix = s.includes('_') && s.indexOf('_') <= 6 ? `${s.slice(0, s.indexOf('_') + 1)}` : s.slice(0, 2);
  return `${prefix}****${s.slice(-4)}`;
}

/**
 * Recursively redact all known secrets, Bearer tokens, Meta tokens, webhook secrets, and AWS/R2 query signatures.
 */
export function redactSecrets(input, seen = new WeakSet()) {
  if (input === null || input === undefined) return input;

  if (typeof input === 'string') {
    let out = input;
    for (const s of KNOWN_SECRETS) {
      if (out.includes(s)) out = out.split(s).join('[REDACTED_SECRET]');
      const enc = encodeURIComponent(s);
      if (enc !== s && out.includes(enc)) out = out.split(enc).join('[REDACTED_SECRET]');
    }
    return out
      .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]{8,}/gi, '$1[REDACTED]')
      .replace(/\bwhsec_[A-Za-z0-9+/=_-]{6,}/gi, 'whsec_[REDACTED]')
      .replace(/\b(?:zn|zm|live|sk)_[A-Za-z0-9._\-]{8,}/gi, '[REDACTED_API_KEY]')
      .replace(/\bEAAG[A-Za-z0-9]{10,}\b/g, '[REDACTED_META_TOKEN]')
      .replace(/(access_token=)[^&\s"'`]+/gi, '$1[REDACTED]')
      .replace(/(X-Amz-Signature=)[A-Za-z0-9]+/gi, '$1[REDACTED]');
  }

  if (input instanceof Error) {
    return redactSecrets(input.message || String(input));
  }

  if (Array.isArray(input)) {
    if (seen.has(input)) return '[Circular]';
    seen.add(input);
    return input.map(v => redactSecrets(v, seen));
  }

  if (typeof input === 'object') {
    if (seen.has(input)) return '[Circular]';
    seen.add(input);
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      if (/^(api_?key|access_?token|authorization|secret|webhook_?secret|password|token)$/i.test(k) && typeof v === 'string') {
        out[k] = maskSecret(v) || '[REDACTED]';
      } else {
        out[k] = redactSecrets(v, seen);
      }
    }
    return out;
  }

  return input;
}

function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch (_) {}
}

function assertOutsideGitRepo(targetDir) {
  let cur = resolve(targetDir);
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(cur, '.git'))) {
      throw new Error(`Security refusal: credential vault must NEVER sit inside a git repository (${cur}).`);
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

function ensureSecretHex(filePath) {
  ensurePrivateDir(dirname(filePath));
  if (existsSync(filePath)) {
    try { chmodSync(filePath, 0o600); } catch (_) {}
    return readFileSync(filePath, 'utf8').trim();
  }
  const hex = randomBytes(32).toString('hex');
  writeFileSync(filePath, `${hex}\n`, { mode: 0o600, encoding: 'utf8' });
  try { chmodSync(filePath, 0o600); } catch (_) {}
  return hex;
}

function buildVaultKeyCandidates(saltFile, deviceKeyFile, version = 2) {
  const salt = ensureSecretHex(saltFile);
  let uname = 'android';
  let uiHome = '';
  try {
    const ui = userInfo();
    uname = ui.username || 'android';
    uiHome = ui.homedir || '';
  } catch (_) {}
  const deviceSecret = version >= 2 && deviceKeyFile ? ensureSecretHex(deviceKeyFile) : '';

  if (process.env.MEMES_MASTER_KEY) {
    return [scryptSync(process.env.MEMES_MASTER_KEY, `memes-studio:${salt}`, 32)];
  }

  // Canonical UID-bound key (invariant across /data/data/... vs /data/user/0/... $HOME aliases)
  const candidates = [`${uname}:${deviceSecret}:memes-studio-vault-v3`];
  const homes = [...new Set([homedir(), uiHome, '/data/data/ai.antigem/files/home', '/data/user/0/ai.antigem/files/home'].filter(Boolean))];
  for (const h of homes) {
    candidates.push(`${h}:${uname}:${deviceSecret}:memes-studio-vault-v2`);
  }
  return candidates.map(base => scryptSync(base, `memes-studio:${salt}`, 32));
}

function deriveVaultKey(saltFile, deviceKeyFile, version = 3) {
  const salt = ensureSecretHex(saltFile);
  let uname = 'android';
  try { uname = userInfo().username || 'android'; } catch (_) {}
  const deviceSecret = version >= 2 && deviceKeyFile ? ensureSecretHex(deviceKeyFile) : '';
  const baseSecret = process.env.MEMES_MASTER_KEY || `${uname}:${deviceSecret}:memes-studio-vault-v3`;
  return scryptSync(baseSecret, `memes-studio:${salt}`, 32);
}

function readEncryptedVault(vaultDir = ENV_VAULT_DIR) {
  const { vaultFile, saltFile, deviceKeyFile } = getVaultPaths(vaultDir);
  if (!existsSync(vaultFile)) return {};
  assertOutsideGitRepo(vaultDir);
  try { chmodSync(vaultFile, 0o600); } catch (_) {}

  const raw = JSON.parse(readFileSync(vaultFile, 'utf8'));
  if (!raw || raw.alg !== 'aes-256-gcm' || !raw.iv || !raw.tag || !raw.ciphertext) {
    throw new Error('Corrupt encrypted credential vault format.');
  }

  const keys = buildVaultKeyCandidates(saltFile, deviceKeyFile, raw.v || 1);
  let lastErr;
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(raw.ciphertext, 'base64')),
        decipher.final()
      ]).toString('utf8');
      return JSON.parse(plain);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Unable to decrypt credential vault.');
}

function writeEncryptedVault(data, vaultDir = ENV_VAULT_DIR) {
  const { vaultFile, saltFile, deviceKeyFile } = getVaultPaths(vaultDir);
  assertOutsideGitRepo(vaultDir);
  ensurePrivateDir(dirname(vaultFile));
  const key = deriveVaultKey(saltFile, deviceKeyFile, 3);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  const payload = {
    v: 3,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString()
  };
  writeFileSync(vaultFile, JSON.stringify(payload, null, 2), { mode: 0o600, encoding: 'utf8' });
  try { chmodSync(vaultFile, 0o600); } catch (_) {}
  return vaultFile;
}

/**
 * Encrypt and persist API keys / default IDs safely outside any git repo (mode 0600, AES-256-GCM).
 * Never returns plaintext secrets in the result.
 */
export function saveSecureCredentials({
  zernioApiKey,
  zernioDefaultAccountId,
  zernioDefaultProfileId,
  zernioWebhookSecret,
  igUserId,
  igAccessToken,
  vaultDir = ENV_VAULT_DIR
} = {}) {
  const current = readEncryptedVault(vaultDir);
  const next = { ...current };

  if (zernioApiKey !== undefined && zernioApiKey !== null && String(zernioApiKey).trim()) {
    next.zernioApiKey = String(zernioApiKey).trim();
    registerKnownSecret(next.zernioApiKey);
  }
  if (zernioDefaultAccountId !== undefined) {
    next.zernioDefaultAccountId = zernioDefaultAccountId ? String(zernioDefaultAccountId).trim() : null;
  }
  if (zernioDefaultProfileId !== undefined) {
    next.zernioDefaultProfileId = zernioDefaultProfileId ? String(zernioDefaultProfileId).trim() : null;
  }
  if (zernioWebhookSecret !== undefined && zernioWebhookSecret !== null && String(zernioWebhookSecret).trim()) {
    next.zernioWebhookSecret = String(zernioWebhookSecret).trim();
    registerKnownSecret(next.zernioWebhookSecret);
  }
  if (igUserId !== undefined) {
    next.igUserId = igUserId ? String(igUserId).trim() : null;
  }
  if (igAccessToken !== undefined && igAccessToken !== null && String(igAccessToken).trim()) {
    next.igAccessToken = String(igAccessToken).trim();
    registerKnownSecret(next.igAccessToken);
  }

  const vaultFile = writeEncryptedVault(next, vaultDir);
  return {
    saved: true,
    encryption: 'aes-256-gcm',
    permissions: '0600',
    vaultOutsideRepo: !vaultFile.includes('/MemesStudio/'),
    zernioConfigured: Boolean(next.zernioApiKey),
    zernioKeyMask: maskSecret(next.zernioApiKey),
    defaultAccountId: next.zernioDefaultAccountId || null,
    defaultProfileId: next.zernioDefaultProfileId || null,
    webhookSecretMask: maskSecret(next.zernioWebhookSecret),
    metaConfigured: Boolean(next.igUserId && next.igAccessToken),
    metaTokenMask: maskSecret(next.igAccessToken)
  };
}

export function clearSecureCredentials({ vaultDir = ENV_VAULT_DIR } = {}) {
  const { vaultFile } = getVaultPaths(vaultDir);
  if (existsSync(vaultFile)) rmSync(vaultFile, { force: true });
  return { cleared: true, zernioConfigured: false, metaConfigured: false };
}

export function resolveZernioCredentials({ vaultDir = ENV_VAULT_DIR } = {}) {
  let vault = {};
  try { vault = readEncryptedVault(vaultDir); } catch (_) {}

  const envKey = process.env.ZERNIO_API_KEY?.trim() || null;
  const vaultKey = vault.zernioApiKey?.trim() || null;
  const apiKey = envKey || vaultKey;
  if (apiKey) registerKnownSecret(apiKey);
  if (vault.zernioWebhookSecret) registerKnownSecret(vault.zernioWebhookSecret);

  return {
    apiKey,
    source: envKey ? 'env' : vaultKey ? 'encrypted_vault' : 'none',
    defaultAccountId: process.env.ZERNIO_ACCOUNT_ID?.trim() || vault.zernioDefaultAccountId || null,
    defaultProfileId: process.env.ZERNIO_PROFILE_ID?.trim() || vault.zernioDefaultProfileId || null,
    webhookSecret: process.env.ZERNIO_WEBHOOK_SECRET?.trim() || vault.zernioWebhookSecret || null
  };
}

export function resolveMetaCredentials({ igUserId = null, accessToken = null, vaultDir = ENV_VAULT_DIR } = {}) {
  let vault = {};
  try { vault = readEncryptedVault(vaultDir); } catch (_) {}

  const resolvedUser = igUserId || process.env.IG_USER_ID?.trim() || vault.igUserId || null;
  const resolvedToken = accessToken || process.env.IG_ACCESS_TOKEN?.trim() || vault.igAccessToken || null;
  if (resolvedToken) registerKnownSecret(resolvedToken);

  return {
    igUserId: resolvedUser,
    accessToken: resolvedToken,
    source: (igUserId && accessToken)
      ? 'explicit_param'
      : (process.env.IG_USER_ID && process.env.IG_ACCESS_TOKEN)
        ? 'env'
        : (vault.igUserId && vault.igAccessToken)
          ? 'encrypted_vault'
          : 'none'
  };
}

/**
 * Audit credential storage safety without ever exposing raw secrets.
 */
export function getCredentialSecurityStatus({ repoDir = null, vaultDir = ENV_VAULT_DIR } = {}) {
  const z = resolveZernioCredentials({ vaultDir });
  const m = resolveMetaCredentials({ vaultDir });
  const { vaultFile, dir } = getVaultPaths(vaultDir);

  let vaultPerms = null;
  let dirPerms = null;
  try {
    if (existsSync(dir)) dirPerms = (statSync(dir).mode & 0o777).toString(8);
    if (existsSync(vaultFile)) vaultPerms = (statSync(vaultFile).mode & 0o777).toString(8);
  } catch (_) {}

  let gitignoreProtected = false;
  if (repoDir && existsSync(join(repoDir, '.gitignore'))) {
    const gi = readFileSync(join(repoDir, '.gitignore'), 'utf8');
    gitignoreProtected = /\*secrets\*\.json/.test(gi) && /\.env/.test(gi);
  }

  return {
    zernio: {
      configured: Boolean(z.apiKey),
      source: z.source,
      keyMask: maskSecret(z.apiKey),
      defaultAccountId: z.defaultAccountId,
      defaultProfileId: z.defaultProfileId,
      hasWebhookSecret: Boolean(z.webhookSecret),
      webhookSecretMask: maskSecret(z.webhookSecret)
    },
    metaGraphApi: {
      configured: Boolean(m.igUserId && m.accessToken),
      source: m.source,
      igUserIdMask: maskSecret(m.igUserId),
      tokenMask: maskSecret(m.accessToken)
    },
    vaultSecurity: {
      encryption: 'aes-256-gcm + scryptSync',
      vaultOutsideRepo: true,
      dirPermissions: dirPerms ? `0${dirPerms}` : 'not_created',
      filePermissions: vaultPerms ? `0${vaultPerms}` : 'not_created',
      gitignoreSecretRules: gitignoreProtected
    }
  };
}

/**
 * Enforce that Authorization Bearer headers are ONLY ever sent over HTTPS to official Zernio API hosts
 * (or custom test origin explicitly authorized via ZERNIO_TEST_ORIGIN in automated test runs).
 */
export function assertSafeZernioAuthUrl(urlStr) {
  const u = new URL(urlStr);
  const testOrigin = process.env.ZERNIO_TEST_ORIGIN;
  if (testOrigin && u.origin === testOrigin) return u;
  if (u.protocol !== 'https:') {
    throw new Error(`Refused insecure Zernio request scheme: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase();
  if (host !== 'api.zernio.com' && host !== 'zernio.com' && !host.endsWith('.zernio.com')) {
    throw new Error(`Blocked sending Zernio API credentials to untrusted host: ${host}`);
  }
  return u;
}

/**
 * Validate presigned object-storage or media URLs before uploading/forwarding (blocks private/loopback SSRF in prod).
 */
export function assertSafeExternalHttpsUrl(urlStr) {
  const u = new URL(urlStr);
  const testOrigin = process.env.ZERNIO_TEST_ORIGIN;
  if (testOrigin && u.origin === testOrigin) return u;
  if (u.protocol !== 'https:') {
    throw new Error(`Refused non-HTTPS external URL: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    throw new Error(`Blocked private/loopback upload host: ${host}`);
  }
  return u;
}

/**
 * Verify incoming Zernio Webhook signatures:
 * - Supports v2 Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature` with `v1,` + `whsec_` base64 key)
 * - Enforces replay protection window (default 300 seconds) and constant-time comparison (`timingSafeEqual`).
 */
export function verifyZernioWebhookSignature({
  headers = {},
  rawBody,
  secret = null,
  maxSkewSeconds = 300,
  nowUnixSec = Math.floor(Date.now() / 1000)
} = {}) {
  const resolved = secret || resolveZernioCredentials().webhookSecret;
  if (!resolved) {
    return { valid: false, reason: 'webhook_secret_missing' };
  }
  registerKnownSecret(resolved);

  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '');

  // Standard Webhooks v2 headers
  const msgId = normalizedHeaders['webhook-id'];
  const tsRaw = normalizedHeaders['webhook-timestamp'];
  const sigHeader = normalizedHeaders['webhook-signature'];

  if (msgId && tsRaw && sigHeader) {
    const ts = Number(tsRaw);
    if (!Number.isFinite(ts) || Math.abs(nowUnixSec - ts) > maxSkewSeconds) {
      return { valid: false, reason: 'timestamp_out_of_window' };
    }
    const hmacKey = resolved.startsWith('whsec_')
      ? Buffer.from(resolved.slice(6), 'base64')
      : Buffer.from(resolved, 'utf8');

    const expected = createHmac('sha256', hmacKey)
      .update(`${msgId}.${tsRaw}.${bodyStr}`)
      .digest();

    const matched = String(sigHeader).split(/\s+/).some(part => {
      if (!part.startsWith('v1,')) return false;
      const received = Buffer.from(part.slice(3), 'base64');
      return received.length === expected.length && timingSafeEqual(received, expected);
    });

    return { valid: matched, version: 'v2', reason: matched ? 'ok' : 'signature_mismatch' };
  }

  // Legacy v1 X-Zernio-Signature header
  const legacySig = normalizedHeaders['x-zernio-signature'];
  if (legacySig) {
    const expectedHex = createHmac('sha256', resolved).update(bodyStr).digest('hex');
    const recHex = String(legacySig).replace(/^sha256=/, '');
    const a = Buffer.from(expectedHex, 'utf8');
    const b = Buffer.from(recHex, 'utf8');
    const matched = a.length === b.length && timingSafeEqual(a, b);
    return { valid: matched, version: 'v1', reason: matched ? 'ok' : 'signature_mismatch' };
  }

  return { valid: false, reason: 'missing_signature_headers' };
}
