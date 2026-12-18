import { existsSync, statSync } from 'node:fs';
import { resolveZernioCredentials, saveSecureCredentials, redactSecrets, maskSecret } from './security.mjs';
import { uploadLocalMedia, waitForJob, zernioRequest } from './zernio-client.mjs';
import { evaluatePublishSafety, getBrandConfig, recordPublishAttempt } from './safety-guard.mjs';

function requireAccountId(explicitAccountId) {
  const creds = resolveZernioCredentials();
  const id = explicitAccountId || creds.defaultAccountId;
  if (!id) {
    throw new Error('Missing Zernio accountId. Pass account_id or save defaultAccountId via zernio_auth_security (get it from zernio_accounts_and_queues list_accounts).');
  }
  return String(id).trim();
}

function requireProfileId(explicitProfileId) {
  const creds = resolveZernioCredentials();
  const id = explicitProfileId || creds.defaultProfileId;
  if (!id) {
    throw new Error('Missing Zernio profileId. Pass profile_id or save defaultProfileId via zernio_auth_security (get it from zernio_accounts_and_queues list_profiles).');
  }
  return String(id).trim();
}

// =========================================================================
// 1. Profiles, Connected Accounts & Queue Scheduler
// =========================================================================

export async function listProfiles() {
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: '/profiles' });
  return data;
}

export async function createProfile({ name, description = '', color = '' } = {}) {
  if (!name) throw new Error('Profile name is required.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: '/profiles',
    body: { name, ...(description ? { description } : {}), ...(color ? { color } : {}) }
  });
  return data;
}

export async function listAccounts({ platform = '', profileId = '', status = '', limit = 50, cursor = '' } = {}) {
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: '/accounts',
    query: { platform, profileId, status, limit, cursor, include: 'permissions' }
  });
  return data;
}

export async function getAccountCapabilities({ accountId } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/accounts/${encodeURIComponent(id)}/capabilities` });
  return data;
}

export async function getAccountHealth({ accountId = '', liveCheck = false } = {}) {
  if (!accountId) {
    const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: '/account-health' });
    return data;
  }
  const id = requireAccountId(accountId);
  if (liveCheck) {
    const { data } = await zernioRequest({ version: 'v2', method: 'POST', path: `/accounts/${encodeURIComponent(id)}/health-checks`, body: {} });
    return data;
  }
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/accounts/${encodeURIComponent(id)}/health` });
  return data;
}

export async function getPublishingLimits({ accountId } = {}) {
  const id = requireAccountId(accountId);
  const [liveRes, dailyRes] = await Promise.all([
    zernioRequest({ version: 'v2', method: 'GET', path: `/accounts/${encodeURIComponent(id)}/publishing-limits` }).catch(() => ({ data: null })),
    zernioRequest({ version: 'v2', method: 'GET', path: `/accounts/${encodeURIComponent(id)}/daily-post-usage` }).catch(() => ({ data: null }))
  ]);
  return { accountId: id, platformLimits: liveRes.data, dailyPostUsage: dailyRes.data };
}

export async function searchInstagramAudio({ accountId, query = '', audioType = 'music' } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/sounds`,
    query: { q: query, audioType }
  });
  return data;
}

export async function listInstagramStories({ accountId } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/accounts/${encodeURIComponent(id)}/stories` });
  return data;
}

export async function listQueues({ profileId } = {}) {
  const pid = requireProfileId(profileId);
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/profiles/${encodeURIComponent(pid)}/queues` });
  return data;
}

export async function createQueue({ profileId, name, timezone = 'Asia/Kolkata', slots = [] } = {}) {
  const pid = requireProfileId(profileId);
  if (!name || !Array.isArray(slots) || slots.length === 0) {
    throw new Error('name and non-empty slots ([{ dayOfWeek, time }]) are required for createQueue.');
  }
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: `/profiles/${encodeURIComponent(pid)}/queues`,
    body: { name, timezone, slots }
  });
  return data;
}

export async function getNextQueueSlot({ profileId, queueId } = {}) {
  const pid = requireProfileId(profileId);
  const qid = String(queueId || '').trim();
  if (!qid) throw new Error('queueId is required.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/profiles/${encodeURIComponent(pid)}/queues/${encodeURIComponent(qid)}/slots/next`
  });
  return data;
}

export async function setupDaily10Queue({
  profileId,
  name = 'pakamatbro-10-daily',
  timezone = 'Asia/Kolkata',
  slotTimes = null
} = {}) {
  const cfg = getBrandConfig();
  const times = (Array.isArray(slotTimes) && slotTimes.length > 0 ? slotTimes : cfg.dailySlotsIst)
    .map(t => String(t).trim())
    .filter(Boolean);
  const slots = [];
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek++) {
    for (const time of times) {
      slots.push({ dayOfWeek, time });
    }
  }
  const created = await createQueue({ profileId, name, timezone, slots });
  return {
    success: true,
    queueName: name,
    timezone,
    slotsPerDay: times.length,
    weeklySlotsCount: slots.length,
    slotTimes: times,
    queue: created
  };
}

export async function searchInstagramHashtag({ accountId, hashtag = '', limit = 20 } = {}) {
  const id = requireAccountId(accountId);
  const cleanTag = String(hashtag || '').replace(/^#/, '').trim();
  if (!cleanTag) throw new Error('hashtag is required for searchInstagramHashtag.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/hashtags/${encodeURIComponent(cleanTag)}`,
    query: { limit }
  });
  return data;
}

export async function lookupProfile({ accountId, username = '', url = '' } = {}) {
  const id = requireAccountId(accountId);
  if (!username && !url) throw new Error('username or url is required for lookupProfile.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/profile-lookups`,
    query: { username: String(username || '').replace(/^@/, ''), url }
  });
  return data;
}

export async function listCollaborationInvites({ accountId } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/collaboration-invites`
  });
  return data;
}

export async function respondCollaborationInvite({ accountId, mediaId, accept = true } = {}) {
  const id = requireAccountId(accountId);
  if (!mediaId) throw new Error('mediaId is required for respondCollaborationInvite.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: `/accounts/${encodeURIComponent(id)}/collaboration-invites/${encodeURIComponent(mediaId)}/responses`,
    body: { accept: Boolean(accept) }
  });
  return data;
}

export async function getMessagingProfile({ accountId } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/messaging-profile`
  });
  return data;
}

export async function updateMessagingProfile({ accountId, iceBreakers = null, persistentMenu = null } = {}) {
  const id = requireAccountId(accountId);
  const body = {};
  if (iceBreakers !== null) body.iceBreakers = iceBreakers;
  if (persistentMenu !== null) body.persistentMenu = persistentMenu;
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'PATCH',
    path: `/accounts/${encodeURIComponent(id)}/messaging-profile`,
    body
  });
  return data;
}

export async function listAccountExternalPosts({ accountId, limit = 25, cursor = '' } = {}) {
  const id = requireAccountId(accountId);
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: `/accounts/${encodeURIComponent(id)}/posts`,
    query: { limit, cursor }
  });
  return data;
}

// =========================================================================
// 2. Media Preparation, Publishing & Post Lifecycle (v2)
// =========================================================================

export async function prepareMedia({ url, target = 'instagram', wait = true } = {}) {
  if (!url) throw new Error('Public media url is required.');
  const res = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: '/media/preparations',
    body: { url, target }
  });
  if (wait && res.status === 202 && (res.location || res.data?.id)) {
    return waitForJob(res.location || res.data.id);
  }
  return res.data;
}

export async function validateMediaUrl({ url } = {}) {
  if (!url) throw new Error('Media url is required.');
  const { data } = await zernioRequest({ version: 'v2', method: 'POST', path: '/media/validations', body: { url } });
  return data;
}

function buildInstagramPlatformOptions(opts = {}) {
  const out = {};
  if (opts.contentType !== undefined && opts.contentType !== null && opts.contentType !== '') {
    const ct = String(opts.contentType).trim().toLowerCase();
    if (ct === 'story' || ct === 'stories') {
      out.contentType = 'story';
    } else if (!['reel', 'reels', 'feed', 'post', 'carousel', 'image', 'video'].includes(ct)) {
      throw new Error(`Invalid instagramOptions.contentType "${opts.contentType}". Only 'story' is accepted (omit for Reel/Feed).`);
    }
    // Note: For Reel/Feed/Carousel, Zernio determines type from media — omitting avoids costly post-upload rejections.
  }
  if (opts.shareToFeed !== undefined) out.shareToFeed = Boolean(opts.shareToFeed);
  if (Array.isArray(opts.collaborators) && opts.collaborators.length > 0) out.collaborators = opts.collaborators.slice(0, 3);
  if (Array.isArray(opts.userTags) && opts.userTags.length > 0) out.userTags = opts.userTags;
  if (opts.trialGraduation) out.trialParams = { graduationStrategy: opts.trialGraduation }; // 'MANUAL' | 'SS_PERFORMANCE'
  if (opts.thumbOffset !== undefined && opts.thumbOffset !== null) out.thumbOffset = Number(opts.thumbOffset);
  if (opts.instagramThumbnail) out.instagramThumbnail = opts.instagramThumbnail;
  if (opts.audioName) out.audioName = opts.audioName;
  if (opts.audioConfiguration) out.audioConfiguration = opts.audioConfiguration;
  if (opts.muteAudio !== undefined) out.muteAudio = Boolean(opts.muteAudio);
  if (opts.isAiGenerated !== undefined) out.isAiGenerated = Boolean(opts.isAiGenerated);
  if (opts.isPaidPartnership !== undefined) out.isPaidPartnership = Boolean(opts.isPaidPartnership);
  if (Array.isArray(opts.brandedContentSponsors) && opts.brandedContentSponsors.length > 0) {
    out.brandedContentSponsors = opts.brandedContentSponsors.slice(0, 2);
  }
  if (opts.commentsEnabled !== undefined) out.commentsEnabled = Boolean(opts.commentsEnabled);
  if (opts.locationId) out.locationId = String(opts.locationId);
  if (opts.firstComment) out.firstComment = String(opts.firstComment);
  if (opts.poll) out.poll = opts.poll;
  return out;
}

function inferMediaTypeFromPathOrUrl(target) {
  return /\.(mp4|mov|mkv|webm)(?:[?#]|$)/i.test(String(target || '')) ? 'video' : 'image';
}

/**
 * Full Zernio v2 Instagram + Cross-Platform Publisher:
 * Supports local files (auto presigned upload), public URLs, Drive files, Feed/Reel/Trial Reel/Story/Carousel,
 * custom cover, collaborators, audio mix/mute, firstComment, scheduling, queue slots, approval & dry-run validation.
 */
export async function publishOrSchedulePost({
  accountId,
  profileId = null,
  platform = 'instagram',
  additionalPlatforms = [],
  content = '',
  title = '',
  hashtags = [],
  tags = [],
  mediaPath = null,
  mediaPaths = [],
  mediaUrl = null,
  mediaUrls = [],
  mediaItems = [],
  coverPath = null,
  coverUrl = null,
  altText = '',
  subtitles = [],
  publishNow = false,
  scheduledFor = null,
  timezone = 'Asia/Kolkata',
  queuedFromProfile = null,
  queueId = null,
  isDraft = false,
  requiresApproval = false,
  validateOnly = false,
  waitForCompletion = true,
  autoSpaceSchedule = false,
  bypassSafetyGuard = false,
  songName = null,
  isTrial = false,
  instagramOptions = {}
} = {}) {
  const localFiles = [
    ...(mediaPath ? [mediaPath] : []),
    ...(Array.isArray(mediaPaths) ? mediaPaths : [])
  ];
  const remoteUrls = [
    ...(mediaUrl ? [mediaUrl] : []),
    ...(Array.isArray(mediaUrls) ? mediaUrls : [])
  ];

  // -1. Fail-fast BEFORE any network/upload work (prevents wasting 60s uploading 18MB only to fail parameter checks)
  const platformlessDraft = Boolean(isDraft && profileId && !accountId);
  const primaryAccountId = platformlessDraft ? null : requireAccountId(accountId);
  const preValidatedIgOpts = (!platformlessDraft && platform === 'instagram')
    ? buildInstagramPlatformOptions({
        ...instagramOptions,
        ...(isTrial && !instagramOptions.trialGraduation ? { trialGraduation: 'SS_PERFORMANCE' } : {})
      })
    : {};
  for (const lf of localFiles) {
    if (!lf || !existsSync(lf)) throw new Error(`Local media file not found: ${lf}`);
    const st = statSync(lf);
    if (!st.isFile() || st.size === 0) throw new Error(`Media file is empty or invalid: ${lf}`);
  }
  if (coverPath) {
    if (!existsSync(coverPath)) throw new Error(`Local cover image not found: ${coverPath}`);
    const st = statSync(coverPath);
    if (!st.isFile() || st.size === 0) throw new Error(`Cover image is empty or invalid: ${coverPath}`);
  }

  // 0. Pre-flight Safety Guard (10/day quota, burst spacing >= 75m, duplicate media/caption guard, sensitive policy)
  let effectiveScheduledFor = scheduledFor;
  let effectivePublishNow = Boolean(publishNow);
  let safetyReport = null;

  if (!isDraft && !validateOnly) {
    let externalScheduledIsos = [];
    if (autoSpaceSchedule || effectiveScheduledFor || effectivePublishNow || (!queuedFromProfile && !queueId)) {
      try {
        const scheduledRes = await listPosts({
          accountId: accountId || '',
          profileId: profileId || '',
          status: 'scheduled',
          limit: 50
        });
        const items = scheduledRes?.posts || scheduledRes?.data || [];
        if (Array.isArray(items)) {
          externalScheduledIsos = items.map(p => p?.scheduledFor).filter(Boolean);
        }
      } catch (_) {}
    }

    const wantsImmediate = Boolean(
      !effectiveScheduledFor && !queuedFromProfile && !queueId && !requiresApproval
    );

    safetyReport = evaluatePublishSafety({
      mediaPath: localFiles[0] || null,
      mediaUrl: remoteUrls[0] || null,
      content,
      scheduledFor: effectiveScheduledFor,
      publishNow: effectivePublishNow || wantsImmediate,
      externalScheduledIsos,
      bypassSafetyGuard
    });

    if (!safetyReport.allowed) {
      if (autoSpaceSchedule && safetyReport.code === 'burst_spacing_guard' && safetyReport.nextSafeSlotIso) {
        effectiveScheduledFor = safetyReport.nextSafeSlotIso;
        effectivePublishNow = false;
        safetyReport = evaluatePublishSafety({
          mediaPath: localFiles[0] || null,
          mediaUrl: remoteUrls[0] || null,
          content,
          scheduledFor: effectiveScheduledFor,
          publishNow: false,
          externalScheduledIsos,
          bypassSafetyGuard
        });
      }
      if (!safetyReport.allowed) {
        const hasNextNote = String(safetyReport.reason || '').includes('Next safe slot');
        throw new Error(
          `[SAFETY_GUARD:${safetyReport.code}] ${safetyReport.reason}` +
          (!hasNextNote && safetyReport.nextSafeSlotIso ? ` Next safe slot: ${safetyReport.nextSafeSlotIso}` : '')
        );
      }
    }
  }

  const resolvedMedia = [];

  // 1. Auto-upload any local files securely via Zernio presign (never leaks API key to storage bucket)
  for (let i = 0; i < localFiles.length; i++) {
    const uploaded = await uploadLocalMedia({ filePath: localFiles[i] });
    const item = {
      type: inferMediaTypeFromPathOrUrl(uploaded.url),
      url: uploaded.url,
      filename: uploaded.filename,
      mimeType: uploaded.contentType,
      size: uploaded.sizeBytes
    };
    if (altText && item.type === 'image') item.altText = String(altText).slice(0, 1000);
    if (i === 0 && Array.isArray(subtitles) && subtitles.length > 0 && item.type === 'video') {
      item.subtitles = subtitles;
    }
    resolvedMedia.push(item);
  }

  // 2. Append explicit public URLs or pre-built mediaItems
  for (const u of remoteUrls) {
    const item = { type: inferMediaTypeFromPathOrUrl(u), url: u };
    if (altText && item.type === 'image') item.altText = String(altText).slice(0, 1000);
    resolvedMedia.push(item);
  }
  if (Array.isArray(mediaItems) && mediaItems.length > 0) {
    resolvedMedia.push(...mediaItems);
  }

  // 3. Auto-upload local custom cover image if provided
  let resolvedCoverUrl = coverUrl || preValidatedIgOpts.instagramThumbnail || null;
  if (!resolvedCoverUrl && coverPath) {
    const upCover = await uploadLocalMedia({ filePath: coverPath });
    resolvedCoverUrl = upCover.url;
  }

  const igOpts = {
    ...preValidatedIgOpts,
    ...(resolvedCoverUrl ? { instagramThumbnail: resolvedCoverUrl } : {})
  };

  const destinations = platformlessDraft
    ? []
    : [
        {
          platform,
          accountId: primaryAccountId,
          ...(platform === 'instagram' && Object.keys(igOpts).length > 0 ? { platformOptions: igOpts } : {})
        },
        ...(Array.isArray(additionalPlatforms) ? additionalPlatforms : [])
      ];

  const payload = {
    ...(content ? { content } : {}),
    ...(title ? { title } : {}),
    ...(resolvedMedia.length > 0 ? { mediaItems: resolvedMedia } : {}),
    ...(destinations.length > 0 ? { platforms: destinations } : {}),
    ...(Array.isArray(hashtags) && hashtags.length > 0 ? { hashtags } : {}),
    ...(Array.isArray(tags) && tags.length > 0 ? { tags } : {}),
    ...(destinations.length === 0 && profileId ? { profileId } : {}),
    ...(timezone ? { timezone } : {})
  };

  if (isDraft) {
    payload.isDraft = true;
  } else if (requiresApproval) {
    payload.requiresApproval = true;
    if (effectiveScheduledFor) payload.scheduledFor = effectiveScheduledFor;
  } else if (queuedFromProfile || queueId) {
    payload.queuedFromProfile = queuedFromProfile || requireProfileId(profileId);
    if (queueId) payload.queueId = queueId;
  } else if (effectiveScheduledFor) {
    payload.scheduledFor = effectiveScheduledFor;
  } else {
    payload.publishNow = Boolean(effectivePublishNow || !isDraft);
  }

  if (validateOnly) {
    const { data } = await zernioRequest({
      version: 'v2',
      method: 'POST',
      path: '/posts/validations',
      body: payload
    });
    return { validated: true, payloadPreview: redactSecrets(payload), result: data };
  }

  const createRes = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: '/posts',
    body: payload
  });

  let jobResult = null;
  let finalPost = createRes.data;
  const postId = createRes.data?.id || createRes.data?.post?.id;

  if (waitForCompletion && createRes.status === 202 && (createRes.location || postId)) {
    const jobTarget = createRes.location || `job_post_${postId}`;
    jobResult = await waitForJob(jobTarget);
    if (postId) {
      const refreshed = await zernioRequest({ version: 'v2', method: 'GET', path: `/posts/${encodeURIComponent(postId)}` });
      finalPost = refreshed.data;
    }
  }

  const recordedStatus = isDraft
    ? 'draft'
    : (effectiveScheduledFor || queuedFromProfile || queueId ? 'scheduled' : 'published');
  const ledgerEntry = (!isDraft && !validateOnly)
    ? recordPublishAttempt({
        postId: finalPost?.id || postId || null,
        status: recordedStatus,
        targetTimeIso: effectiveScheduledFor || finalPost?.scheduledFor || new Date().toISOString(),
        mediaHash: safetyReport?.mediaHash || null,
        captionHash: safetyReport?.captionHash || null,
        mediaPath: localFiles[0] || null,
        songName,
        isTrial: Boolean(isTrial || igOpts?.trialParams),
        platform
      })
    : null;

  return redactSecrets({
    success: true,
    provider: 'zernio-v2',
    statusCode: createRes.status,
    postId: finalPost?.id || postId || null,
    status: finalPost?.status || createRes.data?.status || null,
    scheduledFor: finalPost?.scheduledFor || effectiveScheduledFor || null,
    platforms: finalPost?.platforms || createRes.data?.platforms || [],
    warnings: finalPost?.warnings || createRes.data?.warnings || [],
    mediaUploadedCount: localFiles.length + (coverPath ? 1 : 0),
    safetyGuard: safetyReport ? { allowed: safetyReport.allowed, code: safetyReport.code, dailyUsed: safetyReport.dailyUsed, dailyLimit: safetyReport.dailyLimit, nextSafeSlotIso: safetyReport.nextSafeSlotIso } : null,
    ledgerEntry,
    jobResult
  });
}

export async function listPosts({ accountId = '', profileId = '', status = '', platform = '', limit = 25, cursor = '' } = {}) {
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'GET',
    path: '/posts',
    query: { accountId, profileId, status, platform, limit, cursor }
  });
  return data;
}

export async function getPost({ postId } = {}) {
  if (!postId) throw new Error('postId is required.');
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/posts/${encodeURIComponent(postId)}` });
  return data;
}

export async function getPostPoll({ postId } = {}) {
  if (!postId) throw new Error('postId is required.');
  const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: `/posts/${encodeURIComponent(postId)}/poll` });
  return data;
}

export async function updatePostCommentSettings({ postId, enabled = true } = {}) {
  if (!postId) throw new Error('postId is required.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'PATCH',
    path: `/posts/${encodeURIComponent(postId)}/comment-settings`,
    body: { enabled: Boolean(enabled) }
  });
  return data;
}

export async function retryPost({ postId, wait = true } = {}) {
  if (!postId) throw new Error('postId is required.');
  const res = await zernioRequest({ version: 'v2', method: 'POST', path: `/posts/${encodeURIComponent(postId)}/retries`, body: {} });
  if (wait && res.status === 202 && res.location) return waitForJob(res.location);
  return res.data;
}

export async function deleteOrUnpublishPost({ postId, platform = '' } = {}) {
  if (!postId) throw new Error('postId is required.');
  if (platform) {
    const res = await zernioRequest({
      version: 'v2',
      method: 'POST',
      path: `/posts/${encodeURIComponent(postId)}/platform-deletions`,
      body: { platform }
    });
    return res.data;
  }
  const { data } = await zernioRequest({ version: 'v2', method: 'DELETE', path: `/posts/${encodeURIComponent(postId)}` });
  return data;
}

export async function updatePost({
  postId,
  content = null,
  title = null,
  scheduledFor = null,
  timezone = null,
  hashtags = null,
  isDraft = null
} = {}) {
  if (!postId) throw new Error('postId is required for updatePost.');
  const body = {};
  if (content !== null && content !== '') body.content = content;
  if (title !== null && title !== '') body.title = title;
  if (scheduledFor !== null && scheduledFor !== '') body.scheduledFor = scheduledFor;
  if (timezone !== null && timezone !== '') body.timezone = timezone;
  if (Array.isArray(hashtags) && hashtags.length > 0) body.hashtags = hashtags;
  if (isDraft !== null && isDraft !== undefined) body.isDraft = Boolean(isDraft);
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'PATCH',
    path: `/posts/${encodeURIComponent(postId)}`,
    body
  });
  return data;
}

export async function updatePostRecycling({
  postId,
  enabled = true,
  intervalDays = 30,
  maxRepeats = 3,
  queueId = ''
} = {}) {
  if (!postId) throw new Error('postId is required for updatePostRecycling.');
  const body = {
    enabled: Boolean(enabled),
    intervalDays: Number(intervalDays || 30),
    maxRepeats: Number(maxRepeats || 3),
    ...(queueId ? { queueId } : {})
  };
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'PATCH',
    path: `/posts/${encodeURIComponent(postId)}/recycling`,
    body
  });
  return data;
}

export async function stopPostRecycling({ postId } = {}) {
  if (!postId) throw new Error('postId is required for stopPostRecycling.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'DELETE',
    path: `/posts/${encodeURIComponent(postId)}/recycling`
  });
  return data;
}

export async function reviewPost({ postId, decision = 'approve', note = '' } = {}) {
  if (!postId) throw new Error('postId is required for reviewPost.');
  const { data } = await zernioRequest({
    version: 'v2',
    method: 'POST',
    path: `/posts/${encodeURIComponent(postId)}/reviews`,
    body: { decision, ...(note ? { note } : {}) }
  });
  return data;
}

// =========================================================================
// 3. Analytics & Instagram Insights (v2 + v1 IG specialties)
// =========================================================================

export async function getZernioAnalytics({
  action = 'post_metrics',
  accountId = '',
  profileId = '',
  platform = 'instagram',
  postId = '',
  storyId = '',
  fromDate = '',
  toDate = '',
  period = '30d',
  granularity = 'day',
  breakdown = ''
} = {}) {
  switch (action) {
    case 'post_metrics': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/metrics/posts',
        query: { accountId, profileId, platform, postId, fromDate, toDate }
      });
      return data;
    }
    case 'account_metrics': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/metrics/accounts',
        query: { accountId, profileId, platform, fromDate, toDate, granularity }
      });
      return data;
    }
    case 'ig_insights': {
      const id = requireAccountId(accountId);
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/metrics/insights',
        query: { accountId: id, platformPostId: postId, fromDate, toDate, breakdown }
      });
      return data;
    }
    case 'follower_history': {
      const id = requireAccountId(accountId);
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/instagram/follower-history',
        query: { accountId: id, fromDate, toDate }
      });
      return data;
    }
    case 'demographics': {
      const id = requireAccountId(accountId);
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/instagram/demographics',
        query: { accountId: id, breakdown: breakdown || 'age' }
      });
      return data;
    }
    case 'story_insights': {
      const id = requireAccountId(accountId);
      if (!storyId) throw new Error('storyId is required for story_insights.');
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: `/accounts/${encodeURIComponent(id)}/instagram/stories/${encodeURIComponent(storyId)}/insights`
      });
      return data;
    }
    case 'share_card': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/metrics/share-card',
        query: { accountId, profileId, platform, period }
      });
      return data;
    }
    case 'inbox_metrics': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/metrics/inbox',
        query: { accountId, profileId, platform, fromDate, toDate }
      });
      return data;
    }
    case 'best_time': {
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/best-time',
        query: { accountId, profileId, platform }
      });
      return data;
    }
    case 'format_breakdown': {
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/format-breakdown',
        query: { accountId, profileId, platform, fromDate, toDate }
      });
      return data;
    }
    case 'content_decay': {
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/content-decay',
        query: { accountId, profileId, platform, postId }
      });
      return data;
    }
    case 'daily_metrics': {
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/analytics/daily-metrics',
        query: { accountId, profileId, platform, fromDate, toDate }
      });
      return data;
    }
    case 'external_posts': {
      return listAccountExternalPosts({ accountId });
    }
    default:
      throw new Error(`Unsupported analytics action: ${action}`);
  }
}

// =========================================================================
// 4. Unified Inbox (Comments & DMs)
// =========================================================================

export async function handleZernioInbox({
  action,
  accountId = '',
  profileId = '',
  platform = 'instagram',
  postId = '',
  commentId = '',
  conversationId = '',
  message = '',
  mediaUrls = [],
  attachmentUrl = '',
  buttons = [],
  quickReplies = [],
  sticker = '',
  sharedMediaId = '',
  messageTag = '',
  to = '',
  toUsername = '',
  hidden = undefined,
  liked = undefined,
  threadAction = '',
  targetAppId = '',
  limit = 25,
  cursor = ''
} = {}) {
  switch (action) {
    case 'list_comments': {
      const path = postId ? '/comments' : '/comments/posts';
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path,
        query: { accountId, profileId, platform, postId, limit, cursor }
      });
      return data;
    }
    case 'create_comment': {
      const id = requireAccountId(accountId);
      if (!postId || !message) throw new Error('postId and message are required for create_comment.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: '/comments',
        body: { accountId: id, postId, message }
      });
      return data;
    }
    case 'reply_comment': {
      if (!commentId || !message) throw new Error('commentId and message are required for reply_comment.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/comments/${encodeURIComponent(commentId)}/replies`,
        body: { message }
      });
      return data;
    }
    case 'private_reply': {
      if (!commentId || !message) throw new Error('commentId and message are required for private_reply.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/comments/${encodeURIComponent(commentId)}/private-replies`,
        body: {
          message,
          ...(buttons.length > 0 ? { buttons } : {}),
          ...(quickReplies.length > 0 ? { quickReplies } : {})
        }
      });
      return data;
    }
    case 'moderate_comment': {
      if (!commentId) throw new Error('commentId is required for moderate_comment.');
      const body = {};
      if (hidden !== undefined) body.hidden = Boolean(hidden);
      if (liked !== undefined) body.liked = Boolean(liked);
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'PATCH',
        path: `/comments/${encodeURIComponent(commentId)}`,
        body
      });
      return data;
    }
    case 'list_conversations': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/conversations',
        query: { accountId, profileId, platform, limit, cursor }
      });
      return data;
    }
    case 'get_messages': {
      if (!conversationId) throw new Error('conversationId is required for get_messages.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: `/conversations/${encodeURIComponent(conversationId)}/messages`,
        query: { accountId: accountId || undefined, limit, cursor }
      });
      return data;
    }
    case 'send_dm': {
      const body = {
        ...(conversationId ? { conversationId } : { accountId: requireAccountId(accountId) }),
        ...(to ? { to } : {}),
        ...(toUsername ? { toUsername } : {}),
        ...(message ? { message } : {}),
        ...(mediaUrls.length > 0 ? { mediaUrls } : {}),
        ...(attachmentUrl ? { attachmentUrl } : {}),
        ...(buttons.length > 0 ? { buttons } : {}),
        ...(quickReplies.length > 0 ? { quickReplies } : {}),
        ...(sticker ? { sticker } : {}),
        ...(sharedMediaId ? { sharedMediaId } : {}),
        ...(messageTag ? { messageTag } : {})
      };
      const { data } = await zernioRequest({ version: 'v2', method: 'POST', path: '/messages', body });
      return data;
    }
    case 'mark_read': {
      if (!conversationId) throw new Error('conversationId is required.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/conversations/${encodeURIComponent(conversationId)}/reads`,
        body: {}
      });
      return data;
    }
    case 'thread_control': {
      if (!conversationId || !threadAction) throw new Error('conversationId and threadAction are required.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/conversations/${encodeURIComponent(conversationId)}/thread-control`,
        body: {
          accountId: requireAccountId(accountId),
          action: threadAction,
          ...(targetAppId ? { targetAppId } : {})
        }
      });
      return data;
    }
    default:
      throw new Error(`Unsupported inbox action: ${action}`);
  }
}

// =========================================================================
// 5. ManyChat-Style Comment Automations, Workflows & Webhooks
// =========================================================================

export async function handleZernioAutomationsAndWebhooks({
  action,
  accountId = '',
  profileId = '',
  automationId = '',
  workflowId = '',
  webhookId = '',
  name = '',
  trigger = 'comment',
  platformPostId = '',
  keywords = [],
  matchMode = 'word',
  dmMessage = '',
  commentReply = '',
  publicReplyPolicy = 'after_dm',
  buttons = [],
  likeComment = false,
  hideComment = false,
  repeatPolicy = { mode: 'once' },
  dedupeSameTextHours = 24,
  followGate = null,
  alsoMatchInDms = false,
  isActive = true,
  nodes = [],
  edges = [],
  webhookUrl = '',
  webhookEvents = ['post.published', 'post.failed', 'post.partial', 'account.disconnected', 'comment.received', 'message.received']
} = {}) {
  switch (action) {
    case 'list_comment_automations': {
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'GET',
        path: '/comment-automations',
        query: { accountId, profileId }
      });
      return data;
    }
    case 'create_comment_automation': {
      const aid = requireAccountId(accountId);
      const pid = requireProfileId(profileId);
      if (!name || !dmMessage) throw new Error('name and dmMessage are required for create_comment_automation.');
      const body = {
        profileId: pid,
        accountId: aid,
        name,
        trigger,
        ...(platformPostId ? { platformPostId } : {}),
        keywords,
        matchMode,
        dmMessage,
        ...(commentReply ? { commentReply, publicReplyPolicy } : {}),
        ...(buttons.length > 0 ? { buttons } : {}),
        actions: { likeComment: Boolean(likeComment), hideComment: Boolean(hideComment) },
        repeatPolicy,
        dedupeSameTextHours,
        alsoMatchInDms: Boolean(alsoMatchInDms),
        isActive: Boolean(isActive),
        ...(followGate ? {
          audience: { followerStatus: 'follower', whenUnknown: 'verify' },
          followGate
        } : {})
      };
      const { data } = await zernioRequest({ version: 'v1', method: 'POST', path: '/comment-automations', body });
      return data;
    }
    case 'toggle_comment_automation': {
      if (!automationId) throw new Error('automationId is required.');
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'PATCH',
        path: `/comment-automations/${encodeURIComponent(automationId)}`,
        body: { isActive: Boolean(isActive) }
      });
      return data;
    }
    case 'list_workflows': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/automations',
        query: { kind: 'workflow', accountId, profileId }
      });
      return data;
    }
    case 'create_workflow': {
      const aid = requireAccountId(accountId);
      const pid = requireProfileId(profileId);
      if (!name || nodes.length === 0 || edges.length === 0) {
        throw new Error('name, nodes, and edges are required for create_workflow.');
      }
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'POST',
        path: '/workflows',
        body: { profileId: pid, accountId: aid, platform: 'instagram', name, nodes, edges }
      });
      return data;
    }
    case 'activate_workflow': {
      if (!workflowId) throw new Error('workflowId is required.');
      const { data } = await zernioRequest({
        version: 'v1',
        method: 'POST',
        path: `/workflows/${encodeURIComponent(workflowId)}/activate`,
        body: {}
      });
      return data;
    }
    case 'list_webhooks': {
      const { data } = await zernioRequest({ version: 'v2', method: 'GET', path: '/webhooks' });
      return data;
    }
    case 'create_webhook': {
      if (!webhookUrl) throw new Error('webhookUrl is required.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: '/webhooks',
        body: { url: webhookUrl, events: webhookEvents, ...(name ? { name } : {}) }
      });
      // Automatically store returned signing secret safely inside encrypted vault & redact from tool output!
      const rawSecret = data?.webhook?.secret || data?.secret;
      if (rawSecret) {
        saveSecureCredentials({ zernioWebhookSecret: rawSecret });
      }
      const safeOut = redactSecrets(data);
      return {
        ...safeOut,
        webhookSecretStoredInEncryptedVault: Boolean(rawSecret),
        webhookSecretMask: rawSecret ? maskSecret(rawSecret) : null
      };
    }
    case 'test_webhook': {
      if (!webhookId) throw new Error('webhookId is required.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/webhooks/${encodeURIComponent(webhookId)}/tests`,
        body: {}
      });
      return data;
    }
    case 'activate_automation': {
      if (!automationId) throw new Error('automationId is required for activate_automation.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/automations/${encodeURIComponent(automationId)}/activate`,
        body: {}
      });
      return data;
    }
    case 'pause_automation': {
      if (!automationId) throw new Error('automationId is required for pause_automation.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/automations/${encodeURIComponent(automationId)}/pause`,
        body: {}
      });
      return data;
    }
    case 'dry_run_automation': {
      if (!automationId) throw new Error('automationId is required for dry_run_automation.');
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'POST',
        path: `/automations/${encodeURIComponent(automationId)}/dry-runs`,
        body: {}
      });
      return data;
    }
    case 'export_collected_contacts': {
      const { data } = await zernioRequest({
        version: 'v2',
        method: 'GET',
        path: '/automations/collected-contacts/export',
        query: { accountId, profileId, automationId }
      });
      return data;
    }
    default:
      throw new Error(`Unsupported automation/webhook action: ${action}`);
  }
}
