import https from 'node:https';
import { redactSecrets, resolveMetaCredentials, resolveZernioCredentials } from './lib/security.mjs';
import { publishOrSchedulePost } from './lib/zernio-service.mjs';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

function graphRequest(method, path, params = {}) {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams(params).toString();
    const urlStr = method === 'GET' ? `${GRAPH_BASE}${path}?${query}` : `${GRAPH_BASE}${path}`;
    const url = new URL(urlStr);

    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}
    };

    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (res.statusCode >= 400 || json.error) {
            return reject(new Error(redactSecrets(json.error?.message || `HTTP ${res.statusCode}: ${data}`)));
          }
          resolve(json);
        } catch (err) {
          reject(new Error(redactSecrets(err.message)));
        }
      });
    });

    req.on('error', err => reject(new Error(redactSecrets(err.message))));
    if (method === 'POST') req.write(query);
    req.end();
  });
}

async function waitForContainerReady(containerId, accessToken, maxAttempts = 20, intervalMs = 3000) {
  for (let i = 0; i < maxAttempts; i++) {
    const status = await graphRequest('GET', `/${containerId}`, {
      fields: 'status_code,status',
      access_token: accessToken
    });
    if (status.status_code === 'FINISHED') return status;
    if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
      throw new Error(`Instagram container failed: ${status.status_code} (${status.status || 'unknown'})`);
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for Instagram container ${containerId} to finish processing.`);
}

/**
 * Unified Instagram Publisher (Zernio API v2 recommended with local presigned upload, or direct Meta Graph API v21.0).
 * Reads credentials safely from env or encrypted vault (AES-256-GCM) and redacts all secrets from responses/errors.
 */
export async function publishToInstagram({
  provider = 'auto',
  mediaType = 'IMAGE',
  mediaPath = null,
  carouselPaths = [],
  mediaUrl = null,
  carouselUrls = [],
  caption = '',
  altText = '',
  shareToFeed = true,
  scheduledFor = null,
  timezone = 'Asia/Kolkata',
  accountId = null,
  profileId = null,
  coverPath = null,
  firstComment = '',
  trialGraduation = null,
  collaborators = [],
  audioName = '',
  muteAudio = undefined,
  isAiGenerated = undefined,
  autoSpaceSchedule = true,
  bypassSafetyGuard = false,
  songName = null,
  igUserId = null,
  accessToken = null
}) {
  const zernioCreds = resolveZernioCredentials();
  const metaCreds = resolveMetaCredentials({ igUserId, accessToken });

  const wantsZernio =
    provider === 'zernio' ||
    (provider === 'auto' && Boolean(zernioCreds.apiKey));

  if (wantsZernio) {
    if (!zernioCreds.apiKey) {
      return {
        success: false,
        configured: false,
        provider: 'zernio',
        message: 'Zernio API key missing. Store it safely with zernio_auth_security or set ZERNIO_API_KEY env.'
      };
    }

    const type = String(mediaType || 'IMAGE').toUpperCase();
    const igOpts = {
      ...(type === 'STORY' ? { contentType: 'story' } : {}),
      ...(type === 'REELS' ? { shareToFeed } : {}),
      ...(firstComment ? { firstComment } : {}),
      ...(trialGraduation ? { trialGraduation } : {}),
      ...(collaborators.length > 0 ? { collaborators } : {}),
      ...(audioName ? { audioName } : {}),
      ...(muteAudio !== undefined ? { muteAudio } : {}),
      ...(isAiGenerated !== undefined ? { isAiGenerated } : {})
    };

    return publishOrSchedulePost({
      accountId,
      profileId,
      platform: 'instagram',
      content: caption,
      mediaPath,
      mediaPaths: carouselPaths,
      mediaUrl,
      mediaUrls: carouselUrls,
      coverPath,
      altText,
      publishNow: !scheduledFor,
      scheduledFor,
      timezone,
      autoSpaceSchedule: Boolean(autoSpaceSchedule),
      bypassSafetyGuard: Boolean(bypassSafetyGuard),
      songName,
      instagramOptions: igOpts
    });
  }

  const resolvedUser = metaCreds.igUserId;
  const resolvedToken = metaCreds.accessToken;

  if (!resolvedUser || !resolvedToken) {
    return {
      success: false,
      configured: false,
      message: 'Neither Zernio API nor Meta Graph API credentials are configured.',
      setupSteps: [
        'Option A (Recommended - Direct Local Upload + Scheduling): Get free Zernio API key at zernio.com, connect Instagram, and store key securely via zernio_auth_security (encrypted AES-256-GCM vault, 0600 permissions) or ZERNIO_API_KEY env.',
        'Option B (Direct Meta Graph API): Set IG_USER_ID and IG_ACCESS_TOKEN via zernio_auth_security or env, and pass a public https:// media URL.'
      ]
    };
  }

  const type = mediaType.toUpperCase();
  const validateHttps = u => typeof u === 'string' && u.startsWith('https://');

  if (type === 'CAROUSEL') {
    if (!Array.isArray(carouselUrls) || carouselUrls.length < 2 || carouselUrls.length > 10) {
      throw new Error('Instagram Graph API requires 2 to 10 public HTTPS URLs for CAROUSEL publishing.');
    }
    if (!carouselUrls.every(validateHttps)) {
      throw new Error('All carouselUrls must be publicly accessible https:// URLs.');
    }
  } else if (!validateHttps(mediaUrl)) {
    throw new Error('Meta Graph API requires a publicly accessible https:// media_url. For local /sdcard files, configure Zernio API.');
  }

  // 1. Check 24h rate limit headroom before creating containers
  const limitInfo = await graphRequest('GET', `/${resolvedUser}/content_publishing_limit`, {
    fields: 'quota_usage,config',
    access_token: resolvedToken
  });

  let creationId;

  if (type === 'IMAGE') {
    const params = { image_url: mediaUrl, caption, access_token: resolvedToken };
    if (altText) params.alt_text = altText;
    const container = await graphRequest('POST', `/${resolvedUser}/media`, params);
    creationId = container.id;
  } else if (type === 'REELS') {
    const container = await graphRequest('POST', `/${resolvedUser}/media`, {
      media_type: 'REELS',
      video_url: mediaUrl,
      caption,
      share_to_feed: shareToFeed ? 'true' : 'false',
      access_token: resolvedToken
    });
    creationId = container.id;
    await waitForContainerReady(creationId, resolvedToken);
  } else if (type === 'CAROUSEL') {
    const childIds = [];
    for (const slideUrl of carouselUrls) {
      const isVideo = /\.(mp4|mov)(?:[?#]|$)/i.test(slideUrl);
      const childParams = isVideo
        ? { media_type: 'VIDEO', video_url: slideUrl, is_carousel_item: 'true', access_token: resolvedToken }
        : { image_url: slideUrl, is_carousel_item: 'true', access_token: resolvedToken };
      const child = await graphRequest('POST', `/${resolvedUser}/media`, childParams);
      if (isVideo) await waitForContainerReady(child.id, resolvedToken);
      childIds.push(child.id);
    }

    const parent = await graphRequest('POST', `/${resolvedUser}/media`, {
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption,
      access_token: resolvedToken
    });
    creationId = parent.id;
    await waitForContainerReady(creationId, resolvedToken, 10, 2000);
  } else {
    throw new Error(`Unsupported mediaType: ${mediaType}. Use IMAGE, CAROUSEL, STORY (Zernio), or REELS.`);
  }

  // 2. Publish the container
  const published = await graphRequest('POST', `/${resolvedUser}/media_publish`, {
    creation_id: creationId,
    access_token: resolvedToken
  });

  return redactSecrets({
    success: true,
    configured: true,
    provider: 'graph_api',
    mediaType: type,
    mediaId: published.id,
    publishingQuota: limitInfo.data?.[0] || limitInfo
  });
}
