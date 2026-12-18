#!/usr/bin/env node

import readline from 'node:readline';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  getGoogleTrends,
  getTwitterXTrends,
  getAllIndiaTrends
} from './trend_hunter.mjs';
import {
  fetchTemplates,
  downloadTemplate
} from './template_fetcher.mjs';
import {
  renderYellowHeaderMeme,
  renderComparisonMeme,
  renderSplitMeme,
  renderCarouselMeme,
  renderTweetCardMeme,
  renderFakeChatMeme,
  renderThreePanelMeme,
  renderReelMeme,
  renderCapCutStyleReel
} from './renderer.mjs';
import { scanLocalAssets } from './local_assets.mjs';
import { analyzeSongBestMoment } from './lib/beat-sync.mjs';
import { recommendSongsForVideo } from './lib/song-selector.mjs';
import { downloadFromStream } from './media_downloader.mjs';
import { generateInstagramSEO } from './seo_helper.mjs';
import { publishToInstagram } from './ig_publisher.mjs';
import { analyzeRawVideoForMeme } from './lib/video-analyzer.mjs';
import { REEL_TYPE_PROFILES } from './lib/reel-classifier.mjs';
import { exportCutoutVideo } from './lib/video-bg-remover.mjs';
import { auditCaptionQuality, suggestTopBarCaptions } from './lib/caption-writer.mjs';
import { EDITING_STYLES } from './lib/styles-registry.mjs';
import {
  clearSecureCredentials,
  getCredentialSecurityStatus,
  redactSecrets,
  saveSecureCredentials,
  verifyZernioWebhookSignature
} from './lib/security.mjs';
import {
  createProfile,
  createQueue,
  deleteOrUnpublishPost,
  getAccountCapabilities,
  getAccountHealth,
  getMessagingProfile,
  getNextQueueSlot,
  getPost,
  getPostPoll,
  getPublishingLimits,
  getZernioAnalytics,
  handleZernioAutomationsAndWebhooks,
  handleZernioInbox,
  listAccountExternalPosts,
  listAccounts,
  listCollaborationInvites,
  listInstagramStories,
  listPosts,
  listProfiles,
  listQueues,
  lookupProfile,
  prepareMedia,
  publishOrSchedulePost,
  respondCollaborationInvite,
  retryPost,
  reviewPost,
  searchInstagramAudio,
  searchInstagramHashtag,
  setupDaily10Queue,
  stopPostRecycling,
  updateMessagingProfile,
  updatePost,
  updatePostCommentSettings,
  updatePostRecycling,
  validateMediaUrl
} from './lib/zernio-service.mjs';
import {
  configureDailyManager,
  getDailyDashboard,
  planDailyTenReels,
  runDailyBatch
} from './lib/daily-manager.mjs';

const __filename = fileURLToPath(import.meta.url);
const STUDIO_DIR = dirname(__filename);
let PKG_VERSION = '2.0.0';
try {
  const pkg = JSON.parse(readFileSync(join(STUDIO_DIR, 'package.json'), 'utf8'));
  PKG_VERSION = pkg.version || '2.0.0';
} catch (_) {}

const EMOJI_ENUM = [
  'auto', 'joy', 'sob', 'skull', 'drool', 'smirk', 'fire', 'eyes', 'money', 'devil', 'flushed',
  'clown', 'hundred', 'mindblown', 'brokenheart', 'pointright', 'none'
];

const REEL_TYPE_ENUM = Object.keys(REEL_TYPE_PROFILES);
const REGISTERED_STYLE_LABELS = Object.values(EDITING_STYLES).map(s => `${s.name} (${s.id})`).join(', ');

const TOOLS = [
  {
    name: 'meme_fetch_all_trends',
    description: 'Fetch multi-source real-time Indian trends from both Google Trends (Search surges) and Twitter/X India (Trending hashtags and topics).',
    inputSchema: {
      type: 'object',
      properties: {
        limit_per_source: { type: 'number', description: 'Trends per source (default: 8, max: 20)', default: 8 }
      }
    }
  },
  {
    name: 'meme_fetch_india_trends',
    description: 'Fetch real-time trending topics and viral search queries in India from Google Trends.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of trending topics (default: 10, max: 20)' }
      }
    }
  },
  {
    name: 'meme_fetch_twitter_trends',
    description: 'Fetch real-time Twitter/X trending hashtags and topics in India (via Trends24 India).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of Twitter trends (default: 10)' }
      }
    }
  },
  {
    name: 'meme_fetch_templates',
    description: 'Search and list free viral meme templates from Memegen.link & Imgflip (no API key needed, 24h local cache).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword filter (e.g. "drake", "stonks", "fine", "doge", "shaadi")' },
        source: { type: 'string', enum: ['all', 'memegen', 'imgflip'], default: 'all' },
        limit: { type: 'number', description: 'Max templates to return (default: 15)', default: 15 }
      }
    }
  },
  {
    name: 'meme_download_template',
    description: 'Download a blank meme template image locally by template_id or url so it can be rendered with custom Hinglish/Hindi text or converted into a Reel.',
    inputSchema: {
      type: 'object',
      properties: {
        template_id: { type: 'string', description: 'Template ID from meme_fetch_templates (e.g. "memegen:drake" or "drake")' },
        url: { type: 'string', description: 'Direct HTTPS image URL of template' },
        output_path: { type: 'string', description: 'Optional local save path' }
      }
    }
  },
  {
    name: 'meme_render_yellow_header',
    description: 'Render a 1080x1350 (4:5 Instagram Portrait) header meme with Inter 24pt Black + Kabel fonts, smart wrap, Google Noto Color Emoji, optional PNG logo, SEO caption, and watermark.',
    inputSchema: {
      type: 'object',
      properties: {
        image_path: { type: 'string', description: 'Absolute path of the meme photo / reaction visual' },
        hook_text: { type: 'string', description: 'Top setup / hook text line (supports English, Hinglish, and Hindi Devanagari)' },
        punchline_text: { type: 'string', description: 'Bottom punchline line' },
        emoji: { type: 'string', enum: EMOJI_ENUM, default: 'joy' },
        theme: { type: 'string', enum: ['yellow', 'dark', 'light'], default: 'yellow' },
        logo_path: { type: 'string', description: 'Optional PNG logo watermark path' },
        topic: { type: 'string', description: 'Optional topic context for Instagram SEO caption' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['image_path', 'hook_text', 'punchline_text']
    }
  },
  {
    name: 'meme_render_tweet_card',
    description: 'Render a viral 1080x1350 X/Twitter Card meme with verified badge, circular avatar, multi-line Hinglish/Hindi tweet text, engagement counters, and optional reaction photo below.',
    inputSchema: {
      type: 'object',
      properties: {
        tweet_text: { type: 'string', description: 'Main tweet punchline text (supports Hinglish & Hindi)' },
        display_name: { type: 'string', default: 'Soo Funny Memes' },
        handle: { type: 'string', default: '@soo_funny_memes' },
        avatar_path: { type: 'string', description: 'Optional circular avatar image path' },
        reaction_image_path: { type: 'string', description: 'Optional funny photo/reaction below the tweet card' },
        theme: { type: 'string', enum: ['dark', 'light'], default: 'dark' },
        verified: { type: 'boolean', default: true },
        likes: { type: 'string', default: '24.8K' },
        reposts: { type: 'string', default: '4.2K' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['tweet_text']
    }
  },
  {
    name: 'meme_render_fake_chat',
    description: 'Render a viral 1080x1350 WhatsApp / iMessage fake chat meme with authentic header, rounded message bubbles, and optional bottom reaction photo.',
    inputSchema: {
      type: 'object',
      properties: {
        contact_name: { type: 'string', default: 'Best Friend' },
        status_text: { type: 'string', default: 'online' },
        messages: {
          type: 'array',
          description: 'Up to 6 chat bubbles',
          items: {
            type: 'object',
            properties: {
              sender: { type: 'string', enum: ['them', 'me'] },
              text: { type: 'string' }
            },
            required: ['sender', 'text']
          }
        },
        reaction_image_path: { type: 'string', description: 'Optional reaction photo below chat bubbles' },
        theme: { type: 'string', enum: ['whatsapp_dark', 'whatsapp_light', 'imessage'], default: 'whatsapp_dark' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['messages']
    }
  },
  {
    name: 'meme_render_three_panel',
    description: 'Render a 1080x1350 3-Panel Stacked Comic Dialogue Meme (like Dog & Baby 3-panel fourth-wall memes) with thick outlined comic captions.',
    inputSchema: {
      type: 'object',
      properties: {
        panels: {
          type: 'array',
          description: 'Exactly 3 panel objects in order (top, middle, bottom)',
          items: {
            type: 'object',
            properties: {
              image_path: { type: 'string' },
              caption: { type: 'string' },
              caption_color: { type: 'string', description: 'Optional hex color (e.g. "#FFE600" or "#FFFFFF")' }
            },
            required: ['image_path', 'caption']
          }
        },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['panels']
    }
  },
  {
    name: 'meme_render_reel',
    description: 'Render a 1080x1920 (9:16) Instagram Reels Video Meme (MP4) with smooth FFmpeg zoompan Ken Burns motion, optional header + emoji, and optional audio/BGM.',
    inputSchema: {
      type: 'object',
      properties: {
        image_path: { type: 'string', description: 'Absolute path of visual image' },
        hook_text: { type: 'string', description: 'Optional top header hook text' },
        punchline_text: { type: 'string', description: 'Optional punchline text' },
        emoji: { type: 'string', enum: EMOJI_ENUM, default: 'joy' },
        theme: { type: 'string', enum: ['yellow', 'dark', 'light'], default: 'yellow' },
        audio_path: { type: 'string', description: 'Optional MP3/WAV/M4A audio track path (omit for silent MP4 ready for Instagram Trending Audio)' },
        song_query: { type: 'string', description: 'Optional keyword/mood to auto-pick a song from /sdcard/Insta Music and sync to its best hook/drop' },
        song_mood: { type: 'string', description: 'Optional explicit mood hint (e.g. "comedy", "sad", "gangster", "romantic", "party")' },
        song_drop_sec: { type: 'number', description: 'Optional explicit song beat-drop timestamp in seconds' },
        duration: { type: 'number', description: 'Duration in seconds (3 to 15, default 7)', default: 7 },
        motion: { type: 'string', enum: ['zoom_in', 'zoom_out', 'pan_right'], default: 'zoom_in' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['image_path']
    }
  },
  {
    name: 'meme_render_carousel',
    description: 'Render a 1080x1350 Multi-Slide Carousel Meme Pack (2 to 20 slides) with "1/N" badges, auto-wrap, Hindi/English support, and Instagram SEO caption.',
    inputSchema: {
      type: 'object',
      properties: {
        album_title: { type: 'string' },
        slides: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              hook_text: { type: 'string' },
              punchline_text: { type: 'string' },
              image_path: { type: 'string' },
              emoji: { type: 'string', default: 'joy' }
            },
            required: ['hook_text', 'punchline_text', 'image_path']
          }
        },
        theme: { type: 'string', enum: ['yellow', 'dark', 'light'], default: 'yellow' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_dir: { type: 'string' }
      },
      required: ['slides']
    }
  },
  {
    name: 'meme_render_comparison',
    description: 'Render a 1080x1350 Left vs Right comparison meme with dual columns, header, labels, and watermark.',
    inputSchema: {
      type: 'object',
      properties: {
        left_image: { type: 'string' },
        right_image: { type: 'string' },
        left_label: { type: 'string' },
        right_label: { type: 'string' },
        header_title: { type: 'string' },
        emoji: { type: 'string', enum: EMOJI_ENUM, default: 'joy' },
        theme: { type: 'string', enum: ['yellow', 'dark', 'light'], default: 'yellow' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['left_image', 'right_image', 'left_label', 'right_label', 'header_title']
    }
  },
  {
    name: 'meme_render_split',
    description: 'Render a 1080x1350 Top vs Bottom split meme with thick outlined labels and watermark.',
    inputSchema: {
      type: 'object',
      properties: {
        top_image: { type: 'string' },
        bottom_image: { type: 'string' },
        top_label: { type: 'string' },
        bottom_label: { type: 'string' },
        watermark: { type: 'string', default: '@soo_funny_memes' },
        output_path: { type: 'string' }
      },
      required: ['top_image', 'bottom_image', 'top_label', 'bottom_label']
    }
  },
  {
    name: 'meme_generate_seo',
    description: 'Generate 2025-2026 Instagram & Google Search SEO Pack: front-loaded <=125-char hook, long detailed full-video summary caption for dwell-time looping & semantic search, DM-share CTA, strictly 5 main video-related hashtags (zero generic spam tags), descriptive Alt Text, and best IST posting windows.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        hook_text: { type: 'string' },
        punchline_text: { type: 'string' },
        video_summary: { type: 'string', description: 'Long detailed summary of the entire video (plot, scene setup, action, twist/climax, comedy/reaction) for 2025-2026 Instagram SEO & Google indexing' },
        hashtags: { type: 'array', items: { type: 'string' }, description: 'Optional up to 5 main video-specific hashtags (auto-extracted from video_summary/topic if omitted; strictly capped at 5)' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'Optional search keywords describing the video' },
        niche: { type: 'string', enum: ['corporate', 'college', 'finance', 'relationship', 'family', 'cricket', 'desi_humor', 'emotional', 'wholesome', 'sigma'] },
        reel_type: { type: 'string', enum: REEL_TYPE_ENUM, description: 'Optional reel mood/tone category (funny_comedy, emotional_sad, wholesome_heartwarming, couple_romantic, sigma_motivation, savage_roast, shock_twist, relatable_daily)' },
        mood: { type: 'string', description: 'Optional mood hint if reel_type omitted' },
        format: { type: 'string', enum: ['post', 'reel', 'carousel'], default: 'post' },
        watermark: { type: 'string', default: '@soo_funny_memes' }
      },
      required: ['hook_text']
    }
  },
  {
    name: 'meme_publish_instagram',
    description: '1-shot Instagram publisher/scheduler for REELS, IMAGE, CAROUSEL, or STORY via Zernio API v2 (auto-uploads /sdcard MP4/PNG/JPG with presign URL cache + Safety Guard auto_space_schedule=true) or Meta Graph API v21.0.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: ['auto', 'zernio', 'graph_api'], default: 'auto' },
        media_type: { type: 'string', enum: ['IMAGE', 'CAROUSEL', 'REELS', 'STORY'], default: 'REELS' },
        media_path: { type: 'string', description: 'Local MP4/PNG/JPG path (uploaded securely via Zernio presign)' },
        carousel_paths: { type: 'array', items: { type: 'string' }, description: '2-20 local media paths for Carousel' },
        media_url: { type: 'string', description: 'Public HTTPS URL for IMAGE, STORY, or REELS' },
        carousel_urls: { type: 'array', items: { type: 'string' }, description: '2-20 public HTTPS URLs for CAROUSEL' },
        cover_path: { type: 'string', description: 'Optional local 1080x1920 Reel cover image path' },
        caption: { type: 'string' },
        alt_text: { type: 'string' },
        first_comment: { type: 'string', description: 'Optional auto first comment posted right after publishing' },
        share_to_feed: { type: 'boolean', default: true },
        scheduled_for: { type: 'string', description: 'Optional ISO 8601 schedule time (e.g. "2026-12-20T19:00:00")' },
        timezone: { type: 'string', default: 'Asia/Kolkata' },
        trial_graduation: { type: 'string', enum: ['MANUAL', 'SS_PERFORMANCE'], description: 'Publish as Instagram Trial Reel (non-followers first)' },
        collaborators: { type: 'array', items: { type: 'string' }, description: 'Up to 3 public Business/Creator Instagram usernames' },
        audio_name: { type: 'string', description: 'Custom name for Reel original audio' },
        mute_audio: { type: 'boolean' },
        is_ai_generated: { type: 'boolean' },
        auto_space_schedule: { type: 'boolean', default: true, description: 'Auto-shift to next safe IST slot when Safety Guard 75m gap triggers (prevents upload failures)' },
        song_name: { type: 'string', description: 'Song filename for same-day song diversity ledger' },
        account_id: { type: 'string', description: 'Optional Zernio accountId (uses vault default if omitted)' },
        profile_id: { type: 'string', description: 'Optional Zernio profileId (uses vault default if omitted)' }
      },
      required: ['media_type']
    }
  },
  {
    name: 'zernio_auth_security',
    description: 'Securely store, check, or clear Zernio API key, default account/profile IDs, webhook secret, and Meta credentials in an AES-256-GCM encrypted vault outside git (0600 permissions). Never returns plaintext secrets.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'save', 'clear'], default: 'status' },
        zernio_api_key: { type: 'string', description: 'Zernio API key (prefer ZERNIO_API_KEY env; saved encrypted at 0600 if provided)' },
        default_account_id: { type: 'string', description: 'Default Zernio Instagram accountId' },
        default_profile_id: { type: 'string', description: 'Default Zernio profileId' },
        webhook_secret: { type: 'string', description: 'Optional webhook signing secret (whsec_...)' },
        ig_user_id: { type: 'string', description: 'Optional Meta IG User ID for Graph API fallback' },
        ig_access_token: { type: 'string', description: 'Optional Meta Graph API access token (stored encrypted)' }
      }
    }
  },
  {
    name: 'zernio_accounts_and_queues',
    description: 'Manage Zernio profiles, connected Instagram/social accounts, capabilities, health checks, 10/day staggered IST Queue setup, hashtag/profile research, collaboration invites, messaging profile ice-breakers/menu, Instagram catalog audio search, and active Stories.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_profiles', 'create_profile', 'list_accounts', 'account_capabilities',
            'account_health', 'publishing_limits', 'search_audio', 'list_stories',
            'list_queues', 'create_queue', 'next_queue_slot', 'setup_daily_10_queue',
            'search_hashtag', 'lookup_profile', 'list_collabs', 'respond_collab',
            'get_messaging_profile', 'update_messaging_profile', 'external_posts'
          ],
          default: 'list_accounts'
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        queue_id: { type: 'string' },
        platform: { type: 'string' },
        status: { type: 'string' },
        name: { type: 'string', description: 'Profile or queue name' },
        description: { type: 'string' },
        timezone: { type: 'string', default: 'Asia/Kolkata' },
        slots: {
          type: 'array',
          description: 'Queue weekly slots: [{ dayOfWeek: 0..6, time: "HH:MM" }]',
          items: { type: 'object', properties: { dayOfWeek: { type: 'number' }, time: { type: 'string' } } }
        },
        slot_times: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional 10 custom HH:MM IST slot times for setup_daily_10_queue'
        },
        query: { type: 'string', description: 'Audio search keyword for Instagram music catalog' },
        audio_type: { type: 'string', enum: ['music', 'original'], default: 'music' },
        hashtag: { type: 'string', description: 'Hashtag for search_hashtag (without #)' },
        username: { type: 'string', description: 'Instagram username for lookup_profile' },
        url: { type: 'string', description: 'Profile URL for lookup_profile' },
        media_id: { type: 'string', description: 'Media ID for respond_collab' },
        accept: { type: 'boolean', default: true },
        ice_breakers: { type: 'array', items: { type: 'object' } },
        persistent_menu: { type: 'array', items: { type: 'object' } },
        live_check: { type: 'boolean', default: false },
        limit: { type: 'number', default: 50 },
        cursor: { type: 'string' }
      }
    }
  },
  {
    name: 'zernio_publish_or_schedule',
    description: 'Safety-guarded Zernio API v2 publisher: auto-upload local MP4/PNG/JPG via presign, enforce 10/day quota, burst spacing (>=75m), 14-day duplicate block & sensitive filter, update/review/recycle posts, or cross-post Reels/Trial Reels/Stories/Carousels.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'publish_or_schedule', 'validate_post', 'list_posts', 'get_post', 'update_post',
            'update_recycling', 'stop_recycling', 'review_post',
            'get_poll', 'toggle_comments', 'retry_post', 'unpublish_or_delete',
            'prepare_media', 'validate_media'
          ],
          default: 'publish_or_schedule'
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        post_id: { type: 'string' },
        queue_id: { type: 'string' },
        platform: { type: 'string', default: 'instagram' },
        additional_platforms: { type: 'array', items: { type: 'object' }, description: 'Extra cross-post targets: [{ platform, accountId, customContent?, customMedia?, platformOptions? }]' },
        content: { type: 'string', description: 'Post caption / text' },
        title: { type: 'string' },
        hashtags: { type: 'array', items: { type: 'string' } },
        media_path: { type: 'string', description: 'Local MP4/MOV/PNG/JPG file path' },
        media_paths: { type: 'array', items: { type: 'string' }, description: 'Multiple local files for Carousel' },
        media_url: { type: 'string' },
        media_urls: { type: 'array', items: { type: 'string' } },
        cover_path: { type: 'string', description: 'Local 1080x1920 Reel cover image path' },
        cover_url: { type: 'string' },
        alt_text: { type: 'string' },
        subtitles: { type: 'array', items: { type: 'object' }, description: '[{ url, language }]' },
        publish_now: { type: 'boolean', default: false },
        scheduled_for: { type: 'string', description: 'ISO 8601 timestamp' },
        timezone: { type: 'string', default: 'Asia/Kolkata' },
        queued_from_profile: { type: 'string' },
        is_draft: { type: 'boolean', default: false },
        requires_approval: { type: 'boolean', default: false },
        auto_space_schedule: { type: 'boolean', default: false, description: 'Automatically shift a too-close timestamp to next safe IST slot' },
        bypass_safety_guard: { type: 'boolean', default: false },
        song_name: { type: 'string', description: 'Song filename for same-day song diversity ledger' },
        is_trial: { type: 'boolean', default: false, description: 'Publish as Instagram Trial Reel (SS_PERFORMANCE)' },
        recycle_enabled: { type: 'boolean', default: true },
        interval_days: { type: 'number', default: 30 },
        max_repeats: { type: 'number', default: 3 },
        decision: { type: 'string', enum: ['approve', 'reject'], default: 'approve' },
        note: { type: 'string' },
        comments_enabled: { type: 'boolean', default: true },
        instagram_options: { type: 'object', description: 'Instagram platformOptions: contentType ONLY accepts "story" (omit for Reels/Feed — "reel" is auto-stripped before upload), shareToFeed, collaborators, userTags, trialParams/trialGraduation, thumbOffset, audioName, audioConfiguration, muteAudio, isAiGenerated, isPaidPartnership, brandedContentSponsors, locationId, firstComment, poll' },
        status: { type: 'string' },
        limit: { type: 'number', default: 25 },
        cursor: { type: 'string' }
      }
    }
  },
  {
    name: 'zernio_analytics',
    description: 'Read Zernio v2/v1 analytics: post metrics, account metrics, best-time heatmaps, format breakdown, content decay, daily metrics, external IG posts, follower history, demographics, IG insights, Story insights, share card KPIs, and inbox metrics.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'post_metrics', 'account_metrics', 'ig_insights', 'follower_history',
            'demographics', 'story_insights', 'share_card', 'inbox_metrics',
            'best_time', 'format_breakdown', 'content_decay', 'daily_metrics', 'external_posts'
          ],
          default: 'post_metrics'
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        platform: { type: 'string', default: 'instagram' },
        post_id: { type: 'string' },
        story_id: { type: 'string' },
        from_date: { type: 'string' },
        to_date: { type: 'string' },
        period: { type: 'string', default: '30d' },
        granularity: { type: 'string', default: 'day' },
        breakdown: { type: 'string', description: 'e.g. age, city, country, gender' }
      }
    }
  },
  {
    name: 'zernio_inbox_and_comments',
    description: 'Manage Zernio Unified Inbox for Instagram & social channels: list/reply/hide/like comments, send 7-day private replies, list DM conversations, read messages, send DMs (text, multi-image, buttons, quick replies, heart sticker, shared post, HUMAN_AGENT tag), and handover thread control.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_comments', 'create_comment', 'reply_comment', 'private_reply', 'moderate_comment',
            'list_conversations', 'get_messages', 'send_dm', 'mark_read', 'thread_control'
          ],
          required: true
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        platform: { type: 'string', default: 'instagram' },
        post_id: { type: 'string' },
        comment_id: { type: 'string' },
        conversation_id: { type: 'string' },
        message: { type: 'string' },
        media_urls: { type: 'array', items: { type: 'string' } },
        attachment_url: { type: 'string' },
        buttons: { type: 'array', items: { type: 'object' } },
        quick_replies: { type: 'array', items: { type: 'object' } },
        sticker: { type: 'string', description: 'e.g. like_heart' },
        shared_media_id: { type: 'string' },
        message_tag: { type: 'string', description: 'e.g. HUMAN_AGENT (7-day window)' },
        to: { type: 'string' },
        to_username: { type: 'string' },
        hidden: { type: 'boolean' },
        liked: { type: 'boolean' },
        thread_action: { type: 'string', enum: ['pass', 'take', 'release', 'request'] },
        target_app_id: { type: 'string' },
        limit: { type: 'number', default: 25 },
        cursor: { type: 'string' }
      },
      required: ['action']
    }
  },
  {
    name: 'zernio_automations_and_webhooks',
    description: 'Create and manage ManyChat-style Comment-to-DM / Story-Reply / Story-Mention automations (with anti-spam cooldowns & follow-gate verification), multi-step Workflows, and Standard Webhooks v2 (auto-securing signing secrets in encrypted vault).',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_comment_automations', 'create_comment_automation', 'toggle_comment_automation',
            'list_workflows', 'create_workflow', 'activate_workflow',
            'activate_automation', 'pause_automation', 'dry_run_automation', 'export_collected_contacts',
            'list_webhooks', 'create_webhook', 'test_webhook', 'verify_webhook_signature'
          ],
          required: true
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        automation_id: { type: 'string' },
        workflow_id: { type: 'string' },
        webhook_id: { type: 'string' },
        name: { type: 'string' },
        trigger: { type: 'string', enum: ['comment', 'live_comment', 'story_reply', 'story_mention'], default: 'comment' },
        platform_post_id: { type: 'string' },
        keywords: { type: 'array', items: { type: 'string' } },
        match_mode: { type: 'string', enum: ['word', 'contains', 'exact'], default: 'word' },
        dm_message: { type: 'string' },
        comment_reply: { type: 'string' },
        public_reply_policy: { type: 'string', enum: ['after_dm', 'always'], default: 'after_dm' },
        buttons: { type: 'array', items: { type: 'object' } },
        like_comment: { type: 'boolean', default: false },
        hide_comment: { type: 'boolean', default: false },
        repeat_policy: { type: 'object', description: 'e.g. { mode: "once" } or { mode: "every_comment", cooldownHours: 24 }' },
        dedupe_same_text_hours: { type: 'number', default: 24 },
        follow_gate: { type: 'object', description: 'Optional Instagram follow-gate verify config' },
        also_match_in_dms: { type: 'boolean', default: false },
        is_active: { type: 'boolean', default: true },
        nodes: { type: 'array', items: { type: 'object' } },
        edges: { type: 'array', items: { type: 'object' } },
        webhook_url: { type: 'string' },
        webhook_events: { type: 'array', items: { type: 'string' } },
        headers: { type: 'object' },
        raw_body: { type: 'string' }
      },
      required: ['action']
    }
  },
  {
    name: 'meme_scan_local_assets',
    description: 'Recursively scan creator mobile vaults (/sdcard/A1 Memes/Memes Images (background-removed stickers), /sdcard/A1 Memes, /sdcard/Documents/Sagar Memes, /sdcard/Insta Music (songs), /sdcard/Editing/Sound Effects, /sdcard/Editing/Materials/Animeted Emoji, /sdcard/Download, Fonts) with smart multi-word & Hinglish mood relevance scoring.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['all', 'stickers', 'animated_emojis', 'songs', 'sfx', 'clips', 'downloads', 'fonts'], default: 'all' },
        query: { type: 'string', description: 'Optional multi-word keyword or Hinglish mood filter (e.g. "ek khatola", "sad heartbreak", "dhappa roast", "brad pitt")' },
        limit: { type: 'number', default: 100 },
        sort_by: { type: 'string', enum: ['priority', 'newest'], default: 'priority' }
      }
    }
  },
  {
    name: 'meme_recommend_song',
    description: 'Recommend the top matching songs from /sdcard/Insta Music for a meme video by analyzing caption, full video summary, mood/vibe, Hinglish slang, language, and beat-drop twist alignment.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional song title, artist, vibe, or keywords (e.g. "sad heartbreak", "punjabi romantic", "dhappa", "ek khatola")' },
        mood: { type: 'string', description: 'Optional mood tag (e.g. "comedy", "roast", "sad", "heartbreak", "romantic", "gangster", "sigma", "party", "yaari", "chaos", "devotional", "chill")' },
        reel_type: { type: 'string', enum: REEL_TYPE_ENUM, description: 'Optional 8-category reel type for strict conflict filtering (e.g. keeps party/comedy tracks off emotional_sad reels)' },
        caption_text: { type: 'string', description: 'Meme caption text for automatic mood inference' },
        video_summary: { type: 'string', description: 'Video plot/summary for automatic archetype & mood matching' },
        topic: { type: 'string', description: 'Meme topic or niche' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'Extra keywords from the video' },
        emoji: { type: 'string', enum: EMOJI_ENUM, description: 'Reaction emoji matching the vibe' },
        language: { type: 'string', enum: ['any', 'hindi', 'punjabi', 'haryanvi', 'english', 'phonk', 'bhojpuri', 'tamil', 'marathi', 'malayalam', 'russian', 'spanish', 'telugu', 'instrumental'], default: 'any' },
        exclude_songs: { type: 'array', items: { type: 'string' }, description: 'Song filenames to exclude so daily reels never repeat the same track' },
        video_twist_sec: { type: 'number', description: 'Timestamp in seconds where climax/twist hits (used to score zero-silence beat-drop fit)' },
        video_duration_sec: { type: 'number', default: 15 },
        limit: { type: 'number', default: 5 }
      }
    }
  },
  {
    name: 'meme_analyze_song_drop',
    description: 'Dual-band chorus-aware FFmpeg RMS analyzer (full-band + sub-bass) that skips quiet/spoken intros and pinpoints a song\'s iconic chorus / Beat Drop ("Best Moment") timestamp in seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        song_path: { type: 'string', description: 'Absolute path to local MP3/audio file (from /sdcard/Insta Music)' },
        max_scan_sec: { type: 'number', description: 'Max seconds from song start to scan (default: 120)', default: 120 }
      },
      required: ['song_path']
    }
  },
  {
    name: 'meme_download_from_stream',
    description: 'Download a viral Instagram/web video stream (or merge separate DASH video_url + audio_url via FFmpeg) directly into /sdcard/Download/.',
    inputSchema: {
      type: 'object',
      properties: {
        video_url: { type: 'string', description: 'Direct HTTP/HTTPS stream URL captured from browser' },
        audio_url: { type: 'string', description: 'Optional separate DASH audio URL to merge' },
        referer: { type: 'string', default: 'https://www.instagram.com/' },
        cookie: { type: 'string', description: 'Optional Cookie header if needed' },
        output_filename: { type: 'string', description: 'Optional output .mp4 filename inside /sdcard/Download/' }
      },
      required: ['video_url']
    }
  },
  {
    name: 'meme_analyze_raw_video',
    description: 'Single-pass pre-edit analyzer BEFORE rendering: extracts 1 chronological storyboard contact-sheet image, detects spoken language/dialogue (Hindi/Hinglish -> preserve speech + ducked soft BGM vs English/Tamil/Telugu/non-Hindi -> 100% mute + full song), classifies reel mood (8 types: funny_comedy, emotional_sad, wholesome_heartwarming, couple_romantic, sigma_motivation, savage_roast, shock_twist, relatable_daily), pre-matches top Insta Music songs + Memes Images cutouts, and saves a temp .md/.json plan auto-deleted after render.',
    inputSchema: {
      type: 'object',
      properties: {
        video_path: { type: 'string', description: 'Absolute path of downloaded raw video' },
        style: { type: 'string', default: 'auto', description: `Editing style name or ID ("auto" or one of: ${REGISTERED_STYLE_LABELS}). "auto" picks Classic Cutout for emotional/aesthetic/short clips and Reaction Meme for multi-beat comedy/prank/roast/twist clips.` },
        reel_type: { type: 'string', enum: REEL_TYPE_ENUM, description: 'Optional override for 8-category reel mood classification' },
        spoken_language: { type: 'string', description: 'Optional spoken language override (e.g. "hi", "en", "ta", "te") if offline or pre-known' },
        caption_hint: { type: 'string' },
        video_summary_hint: { type: 'string' },
        topic: { type: 'string' },
        keywords: { type: 'array', items: { type: 'string' } },
        emoji: { type: 'string', enum: EMOJI_ENUM },
        frame_count: { type: 'number', default: 0, description: '0 = auto 1 frame/sec (up to 24 frames) for complete timeline coverage' },
        groq_transcribe: { type: 'boolean', default: true, description: 'Auto-detect language & transcript via Whisper if GROQ_API_KEY configured' },
        save_temp_plan: { type: 'boolean', default: true, description: 'Save temporary .md + .json analysis plan (auto-deleted after meme_render_reel_pro)' },
        exclude_songs: { type: 'array', items: { type: 'string' } },
        exclude_stickers: { type: 'array', items: { type: 'string' } }
      },
      required: ['video_path']
    }
  },
  {
    name: 'meme_render_reel_pro',
    description: 'Render Meme Reel in "Classic Cutout" (classic_cutout) OR upgraded "Reaction Meme" (reaction_meme) CapCut-Style v2.0 (60fps 1080p/2K/4K 9:16): pure black #000000 canvas, edge-to-edge full-width centered video, mood-matched single-line Inter 24pt Black/Kabel caption + Google Noto Emoji, either corner PNG cutout (Classic Cutout) OR ZERO static PNG with timed green-screen/Circular PiP video reaction memes + climax subtitle + laughing cutaway (Reaction Meme), smart audio, and auto-cleanup of temporary analysis_plan_path.',
    inputSchema: {
      type: 'object',
      properties: {
        video_path: { type: 'string', description: 'Absolute path of downloaded raw video reel' },
        caption_text: { type: 'string', description: 'Short punchy single-line caption placed directly on top black bar above video (e.g. "ATM card ka kya" or emotional caption)' },
        style: { type: 'string', default: 'auto', description: `Editing style name/ID ("auto" or one of: ${REGISTERED_STYLE_LABELS}). "auto" selects between Classic Cutout and Reaction Meme based on video mood/story complexity.` },
        emoji: { type: 'string', enum: EMOJI_ENUM, default: 'auto', description: 'Leave "auto" to auto-pick matching emoji from reel_type/caption (e.g. sob for sad, joy for funny)' },
        reel_type: { type: 'string', enum: REEL_TYPE_ENUM, description: 'Reel mood category so songs, cutouts, emojis & SEO stay 100% true to emotional vs funny vs sigma vs wholesome tone' },
        audio_mode: { type: 'string', enum: ['auto', 'mute_music_only', 'hindi_dialogue_bgm', 'original_only'], default: 'auto', description: 'hindi_dialogue_bgm keeps Hindi dialogue + sidechain-ducked soft BGM bed; mute_music_only mutes English/Tamil/Telugu/non-Hindi clips 100%; auto uses analysis plan or mute_original' },
        spoken_language: { type: 'string', description: 'Detected/known speech language ("hi" keeps Hindi dialogue + soft BGM; "en"/"ta"/"te" mutes original speech 100%)' },
        analysis_plan_path: { type: 'string', description: 'Path returned by meme_analyze_raw_video; skips redundant probing and auto-deletes temp .json/.md/storyboard after render' },
        auto_cleanup_plan: { type: 'boolean', default: true, description: 'Automatically delete temporary analysis_plan_path & storyboard after render completes' },
        caption_font: { type: 'string', enum: ['inter_black', 'kabel'], default: 'inter_black', description: 'Use ONLY bundled Inter 24pt Black or Kabel font' },
        sticker_path: { type: 'string', description: 'Optional bottom-left reaction cutout PNG path (auto-picks varied mood-matched PNG exclusively from /sdcard/A1 Memes/Memes Images if omitted)' },
        sticker_query: { type: 'string', description: 'Optional reaction/mood/character keyword (e.g. "laugh", "crying", "smug", "shy", "sigma", "awkward"); leave empty for automatic video-mood matching & non-repeating rotation across all 90+ Memes Images cutouts, or pass "none" to disable' },
        sticker_align: { type: 'string', enum: ['flush', 'flush_bottom_left', 'flush_bottom_right', 'overlap'], default: 'flush', description: 'Cutout edge alignment: "flush" auto-chooses flush_bottom_left or mirrored flush_bottom_right from video analysis' },
        sticker_position: { type: 'string', enum: ['auto', 'bottom_left', 'bottom_right'], default: 'auto', description: 'Auto-detects whether bottom-left has important action/subject and moves cutout to bottom-right if needed' },
        sticker_mirror: { type: 'string', enum: ['auto', 'always', 'never'], default: 'auto', description: 'Auto horizontally mirrors (hflip) the cutout when placed on bottom_right so character faces inward toward video' },
        exclude_stickers: { type: 'array', items: { type: 'string' }, description: 'Sticker filenames to exclude during batch or varied rendering' },
        avoid_recent_stickers: { type: 'boolean', default: false, description: 'Optional: exclude recent cutouts (default false so best mood cutout for the video is always chosen)' },
        song_path: { type: 'string', description: 'Optional MP3 song path from /sdcard/Insta Music (or "none" for silent)' },
        song_query: { type: 'string', description: 'Optional multi-word keyword/mood to match song in /sdcard/Insta Music (e.g. "sad heartbreak", "dhappa", "ek khatola", "punjabi swag", "romantic crush"); auto-picks by video context if omitted, or pass "none" to disable' },
        song_mood: { type: 'string', description: 'Optional explicit mood hint for song selection (e.g. "comedy", "sad", "gangster", "romantic", "sigma", "yaari", "party", "chaos")' },
        exclude_songs: { type: 'array', items: { type: 'string' }, description: 'Song filenames to exclude during batch rendering' },
        avoid_recent_songs_today: { type: 'boolean', default: false, description: 'Optional: exclude songs used earlier today (default false so the exact best-matching song for the video is never replaced)' },
        video_twist_sec: { type: 'number', description: 'Exact timestamp in video (seconds) where climax/twist happens so song beat drop lands right on it!' },
        song_drop_sec: { type: 'number', description: 'Optional explicit song beat-drop timestamp in seconds (auto-detected if omitted)' },
        sfx_path: { type: 'string', description: 'Optional SFX file from Sound Effects folders' },
        sfx_query: { type: 'string', description: 'Optional SFX keyword to auto-pick from mobile Sound Effects folders (e.g. "whoosh", "hit", "suspense")' },
        sfx_at_sec: { type: 'number', description: 'Timestamp in seconds for SFX cue' },
        cutaway_clip_path: { type: 'string', description: 'Optional meme reaction video .mp4 from A1 Memes to splice cleanly right after main clip (pass "none" to disable auto cutaway in Reaction Meme style)' },
        cutaway_clip_query: { type: 'string', description: 'Optional keyword to pick a meme reaction .mp4 clip (e.g. "salman", "rajpal", "laughing")' },
        cutaway_max_sec: { type: 'number', default: 3.5 },
        reaction_cues: {
          type: 'array',
          description: 'Optional timed animated video reaction overlays for "Reaction Meme" style (auto-selected from /sdcard/A1 Memes if omitted): [{ clipPath, query, startSec, durationSec, position ("auto"|"bottom_left"|"bottom_right"|"upper_center"), mode ("auto"|"greenscreen"|"ai_cutout"|"circle_pip"), muteAudio, volume }]. In mode:"auto" (with default reaction_bg_remove:true), clips that pass the AI matte cleanliness gate render as background-removed "ai_cutout" overlays, while hazy/cluttered clips automatically stay "circle_pip".',
          items: { type: 'object' }
        },
        reaction_bg_remove: { type: 'boolean', default: true, description: 'Default true: prioritizes AI background removal ("ai_cutout") for non-green-screen Reaction Meme clips that pass edge cleanliness & base grounding checks, automatically falling back to "circle_pip" for clips that look cleaner framed inside a circle' },
        climax_text: { type: 'string', description: 'Optional punchy bold white outlined subtitle displayed inside lower video during final climax (e.g. "Hamla achanak se ho gaya 😂")' },
        climax_text_at_sec: { type: 'number', description: 'Optional timestamp (seconds) when climax_text appears (defaults to ~72% of main video duration)' },
        climax_text_duration_sec: { type: 'number', default: 3.5 },
        trim_start: { type: 'number', default: 0 },
        trim_end: { type: 'number', description: 'Optional end time in seconds to cut dead/non-engaging tail' },
        crop_top_pct: { type: 'number', default: 0 },
        crop_bottom_pct: { type: 'number', default: 0 },
        crop_left_pct: { type: 'number', default: 0 },
        crop_right_pct: { type: 'number', default: 0 },
        auto_crop_black_bars: { type: 'boolean', default: true },
        fit_mode: { type: 'string', enum: ['capcut_fullwidth', 'contain'], default: 'capcut_fullwidth' },
        vertical_focus: { type: 'number', description: '0.0=top, 0.5=center, 1.0=bottom when fitting tall source to 1080 full-width (default 0.38)', default: 0.38 },
        mute_original: { type: 'boolean', description: 'Optional override (when omitted, audio_mode / analysis_plan_path Hindi-dialogue rule decides automatically)' },
        caption_bg: { type: 'boolean', default: false },
        watermark: { type: 'string', default: '' },
        fps: { type: 'number', default: 60 },
        quality_preset: { type: 'string', enum: ['1080p', '2k', '4k'], default: '1080p' },
        audio_fade_out_sec: { type: 'number', default: 0.35 },
        topic: { type: 'string' },
        video_summary: { type: 'string', description: 'Long detailed summary of the entire video (scene setup, action, twist/climax, reaction) used to build the 2025-2026 Instagram SEO Pack delivered with the final video' },
        hashtags: { type: 'array', items: { type: 'string' }, description: 'Optional up to 5 main video-related hashtags (strictly 5 relevant tags, zero spam tags)' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'Optional SEO search keywords matching the video plot' },
        output_path: { type: 'string' }
      },
      required: ['video_path', 'caption_text']
    }
  },
  {
    name: 'meme_write_meme_captions',
    description: 'Generate multi-angle, subject-matched Hinglish top-bar meme captions (<= 42 chars, 4-7 words) AND strictly audit any candidate caption against BOTH hook strength and video subject/age/domain relevance (catches adult-on-child or romantic-on-sad mismatches BEFORE rendering).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['suggest', 'audit'], default: 'suggest' },
        reel_type: { type: 'string', enum: REEL_TYPE_ENUM },
        topic: { type: 'string', description: 'Exact characters/setting/plot of the clip (e.g. "two small barefoot kids working with stones", "puppy eating", etc.)' },
        video_summary: { type: 'string', description: 'Full detailed summary of what happens start-to-end in the video so captions match the exact subject/age/emotion' },
        transcript: { type: 'string' },
        caption_text: { type: 'string', description: 'Candidate top-bar caption to score & check for context/age/tone match (for action: "audit")' },
        limit: { type: 'number', default: 6 }
      }
    }
  },
  {
    name: 'meme_daily_manager',
    description: 'Autonomous Flexible 1-20 Reels/Day Page Manager for @pakamatbro: inspect daily quota/ledger + Zernio scheduled slots, plan 1-20 human-like randomized IST slots (06:00-22:00 IST 3-wave weighted jitter, min 22m floor, peak-first when <20, max 5 Trial Reels/day), batch-render Pro Reels + schedule safely, or configure limits.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'plan_today', 'render_and_schedule_batch', 'configure'],
          default: 'status'
        },
        account_id: { type: 'string' },
        profile_id: { type: 'string' },
        include_remote: { type: 'boolean', default: true },
        count: { type: 'number', description: 'How many slots to plan (flexible 1-20/day; defaults to remaining slots up to dailyTarget)' },
        topics: { type: 'array', items: { type: 'string' } },
        fetch_trends: { type: 'boolean', default: false },
        preferred_moods: { type: 'array', items: { type: 'string' } },
        items: {
          type: 'array',
          items: { type: 'object' },
          description: 'Batch items for render_and_schedule_batch (each has videoPath+captionText or pre-rendered mediaPath)'
        },
        dry_run: { type: 'boolean', default: false },
        auto_space_schedule: { type: 'boolean', default: true },
        default_mood: { type: 'string', default: 'comedy' },
        caption_font: { type: 'string', enum: ['inter_black', 'kabel'], default: 'inter_black' },
        quality_preset: { type: 'string', enum: ['1080p', '2k', '4k'], default: '1080p' },
        fps: { type: 'number', default: 60 },
        watermark: { type: 'string', default: '' },
        config_patch: {
          type: 'object',
          description: 'Settings update for configure: { dailyTarget, minGapMinutes, windowStartIst, windowEndIst, humanRandomScheduling, dailySlotsIst, trialAfterPostIndex, maxTrialReelsPerDay, defaultStyle, avoidRecentSongsToday, avoidRecentStickers, approvalRequired, duplicateWindowDays, handle, captionFont, qualityPreset }'
        }
      }
    }
  },
  {
    name: 'meme_remove_video_background',
    description: 'AI Video Background Remover (NO green screen required!): removes arbitrary real-world/movie/room backgrounds from any meme video clip using RobustVideoMatting ONNX, crops tight around the foreground subject, preserves audio, and saves a clean green-screen MP4 (universal Android/CapCut/Reels) or transparent VP9 WebM / alpha matte into /sdcard/Download/Memes/Cutouts/.',
    inputSchema: {
      type: 'object',
      required: ['video_path'],
      properties: {
        video_path: { type: 'string', description: 'Absolute path to input video clip (no green screen required)' },
        clip_start_sec: { type: 'number', default: 0, description: 'Optional start timestamp in seconds' },
        duration_sec: { type: 'number', description: 'Optional duration limit in seconds (defaults to full clip)' },
        output_format: {
          type: 'string',
          enum: ['greenscreen_mp4', 'transparent_webm', 'alpha_matte'],
          default: 'greenscreen_mp4',
          description: 'greenscreen_mp4 (default, Android/CapCut/Instagram compatible #00D800), transparent_webm (RGBA VP9 alpha), or alpha_matte (grayscale alpha video)'
        },
        output_name: { type: 'string', description: 'Optional output filename prefix' },
        auto_crop_black_bars: { type: 'boolean', default: true },
        tight_foreground_crop: { type: 'boolean', default: true },
        bg_color_hex: { type: 'string', default: '0x00D800', description: 'Background fill hex color when output_format=greenscreen_mp4' },
        target_fps: { type: 'number', default: 24 }
      }
    }
  }
];

async function handleMcpRequest(req) {
  const { id, method, params } = req;
  const respond = result => ({ jsonrpc: '2.0', id, result });

  switch (method) {
    case 'initialize':
      return respond({
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'meme_studio_mcp', version: PKG_VERSION }
      });

    case 'notifications/initialized':
      return null;

    case 'tools/list':
      return respond({ tools: TOOLS });

    case 'tools/call': {
      const toolName = params?.name;
      const args = params?.arguments || {};

      try {
        let res;
        switch (toolName) {
          case 'meme_fetch_all_trends': {
            const limit = Math.min(20, Math.max(1, args.limit_per_source || 8));
            res = await getAllIndiaTrends(limit);
            break;
          }
          case 'meme_fetch_india_trends': {
            const limit = Math.min(20, Math.max(1, args.limit || 10));
            const trends = await getGoogleTrends(limit);
            res = { count: trends.length, trends };
            break;
          }
          case 'meme_fetch_twitter_trends': {
            const limit = Math.min(20, Math.max(1, args.limit || 10));
            const trends = await getTwitterXTrends(limit);
            res = { count: trends.length, trends };
            break;
          }
          case 'meme_fetch_templates': {
            res = await fetchTemplates({
              query: args.query || '',
              source: args.source || 'all',
              limit: Math.min(50, Math.max(1, args.limit || 15))
            });
            break;
          }
          case 'meme_download_template': {
            res = await downloadTemplate({
              templateId: args.template_id,
              url: args.url,
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_yellow_header': {
            res = await renderYellowHeaderMeme({
              imagePath: args.image_path,
              hookText: args.hook_text,
              punchlineText: args.punchline_text,
              emoji: args.emoji || 'joy',
              theme: args.theme || 'yellow',
              logoPath: args.logo_path || null,
              topic: args.topic || '',
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_tweet_card': {
            res = await renderTweetCardMeme({
              tweetText: args.tweet_text,
              displayName: args.display_name || 'Soo Funny Memes',
              handle: args.handle || '@soo_funny_memes',
              avatarPath: args.avatar_path || null,
              reactionImagePath: args.reaction_image_path || null,
              theme: args.theme || 'dark',
              verified: args.verified !== false,
              likes: args.likes || '24.8K',
              reposts: args.reposts || '4.2K',
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_fake_chat': {
            res = await renderFakeChatMeme({
              contactName: args.contact_name || 'Best Friend',
              statusText: args.status_text || 'online',
              messages: args.messages,
              reactionImagePath: args.reaction_image_path || null,
              theme: args.theme || 'whatsapp_dark',
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_three_panel': {
            const panels = (args.panels || []).map(p => ({
              imagePath: p.image_path || p.imagePath,
              caption: p.caption,
              captionColor: p.caption_color || p.captionColor
            }));
            res = await renderThreePanelMeme({
              panels,
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_reel': {
            res = await renderReelMeme({
              imagePath: args.image_path,
              hookText: args.hook_text || '',
              punchlineText: args.punchline_text || '',
              emoji: args.emoji || 'joy',
              theme: args.theme || 'yellow',
              audioPath: args.audio_path || null,
              songQuery: args.song_query || '',
              songMood: args.song_mood || '',
              songDropSec: args.song_drop_sec ?? null,
              duration: args.duration || 7,
              motion: args.motion || 'zoom_in',
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_carousel': {
            res = await renderCarouselMeme({
              slides: args.slides,
              albumTitle: args.album_title,
              theme: args.theme || 'yellow',
              watermark: args.watermark || '@soo_funny_memes',
              outputDir: args.output_dir
            });
            break;
          }
          case 'meme_render_comparison': {
            res = await renderComparisonMeme({
              leftImg: args.left_image,
              rightImg: args.right_image,
              leftLabel: args.left_label,
              rightLabel: args.right_label,
              headerTitle: args.header_title,
              emoji: args.emoji || 'joy',
              theme: args.theme || 'yellow',
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_render_split': {
            res = await renderSplitMeme({
              topImg: args.top_image,
              bottomImg: args.bottom_image,
              topLabel: args.top_label,
              bottomLabel: args.bottom_label,
              watermark: args.watermark || '@soo_funny_memes',
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_generate_seo': {
            res = generateInstagramSEO({
              topic: args.topic || '',
              hookText: args.hook_text || '',
              punchlineText: args.punchline_text || '',
              videoSummary: args.video_summary || '',
              customHashtags: args.hashtags || [],
              keywords: args.keywords || [],
              niche: args.niche || 'desi_humor',
              reelType: args.reel_type || '',
              mood: args.mood || '',
              format: args.format || 'post',
              watermark: args.watermark || '@soo_funny_memes'
            });
            break;
          }
          case 'meme_publish_instagram': {
            res = await publishToInstagram({
              provider: args.provider || 'auto',
              mediaType: args.media_type || 'REELS',
              mediaPath: args.media_path || null,
              carouselPaths: args.carousel_paths || [],
              mediaUrl: args.media_url || null,
              carouselUrls: args.carousel_urls || [],
              coverPath: args.cover_path || null,
              caption: args.caption || '',
              altText: args.alt_text || '',
              firstComment: args.first_comment || '',
              shareToFeed: args.share_to_feed !== false,
              scheduledFor: args.scheduled_for || null,
              timezone: args.timezone || 'Asia/Kolkata',
              trialGraduation: args.trial_graduation || null,
              collaborators: args.collaborators || [],
              audioName: args.audio_name || '',
              muteAudio: args.mute_audio,
              isAiGenerated: args.is_ai_generated,
              autoSpaceSchedule: args.auto_space_schedule !== false,
              songName: args.song_name || null,
              accountId: args.account_id || null,
              profileId: args.profile_id || null
            });
            break;
          }
          case 'zernio_auth_security': {
            const act = args.action || 'status';
            if (act === 'save') {
              res = saveSecureCredentials({
                zernioApiKey: args.zernio_api_key,
                zernioDefaultAccountId: args.default_account_id,
                zernioDefaultProfileId: args.default_profile_id,
                zernioWebhookSecret: args.webhook_secret,
                igUserId: args.ig_user_id,
                igAccessToken: args.ig_access_token
              });
            } else if (act === 'clear') {
              res = clearSecureCredentials();
            } else {
              res = getCredentialSecurityStatus({ repoDir: STUDIO_DIR });
            }
            break;
          }
          case 'zernio_accounts_and_queues': {
            const act = args.action || 'list_accounts';
            if (act === 'list_profiles') res = await listProfiles();
            else if (act === 'create_profile') res = await createProfile({ name: args.name, description: args.description });
            else if (act === 'list_accounts') res = await listAccounts({ platform: args.platform, profileId: args.profile_id, status: args.status, limit: args.limit, cursor: args.cursor });
            else if (act === 'account_capabilities') res = await getAccountCapabilities({ accountId: args.account_id });
            else if (act === 'account_health') res = await getAccountHealth({ accountId: args.account_id, liveCheck: args.live_check === true });
            else if (act === 'publishing_limits') res = await getPublishingLimits({ accountId: args.account_id });
            else if (act === 'search_audio') res = await searchInstagramAudio({ accountId: args.account_id, query: args.query, audioType: args.audio_type });
            else if (act === 'list_stories') res = await listInstagramStories({ accountId: args.account_id });
            else if (act === 'list_queues') res = await listQueues({ profileId: args.profile_id });
            else if (act === 'create_queue') res = await createQueue({ profileId: args.profile_id, name: args.name, timezone: args.timezone, slots: args.slots });
            else if (act === 'next_queue_slot') res = await getNextQueueSlot({ profileId: args.profile_id, queueId: args.queue_id });
            else if (act === 'setup_daily_10_queue') res = await setupDaily10Queue({ profileId: args.profile_id, name: args.name || 'pakamatbro-10-daily', timezone: args.timezone || 'Asia/Kolkata', slotTimes: args.slot_times });
            else if (act === 'search_hashtag') res = await searchInstagramHashtag({ accountId: args.account_id, hashtag: args.hashtag, limit: args.limit || 20 });
            else if (act === 'lookup_profile') res = await lookupProfile({ accountId: args.account_id, username: args.username, url: args.url });
            else if (act === 'list_collabs') res = await listCollaborationInvites({ accountId: args.account_id });
            else if (act === 'respond_collab') res = await respondCollaborationInvite({ accountId: args.account_id, mediaId: args.media_id, accept: args.accept !== false });
            else if (act === 'get_messaging_profile') res = await getMessagingProfile({ accountId: args.account_id });
            else if (act === 'update_messaging_profile') res = await updateMessagingProfile({ accountId: args.account_id, iceBreakers: args.ice_breakers ?? null, persistentMenu: args.persistent_menu ?? null });
            else if (act === 'external_posts') res = await listAccountExternalPosts({ accountId: args.account_id, limit: args.limit || 25, cursor: args.cursor || '' });
            else throw new Error(`Unknown action for zernio_accounts_and_queues: ${act}`);
            break;
          }
          case 'zernio_publish_or_schedule': {
            const act = args.action || 'publish_or_schedule';
            if (act === 'publish_or_schedule' || act === 'validate_post') {
              res = await publishOrSchedulePost({
                accountId: args.account_id,
                profileId: args.profile_id,
                platform: args.platform || 'instagram',
                additionalPlatforms: args.additional_platforms || [],
                content: args.content || '',
                title: args.title || '',
                hashtags: args.hashtags || [],
                mediaPath: args.media_path || null,
                mediaPaths: args.media_paths || [],
                mediaUrl: args.media_url || null,
                mediaUrls: args.media_urls || [],
                coverPath: args.cover_path || null,
                coverUrl: args.cover_url || null,
                altText: args.alt_text || '',
                subtitles: args.subtitles || [],
                publishNow: Boolean(args.publish_now),
                scheduledFor: args.scheduled_for || null,
                timezone: args.timezone || 'Asia/Kolkata',
                queuedFromProfile: args.queued_from_profile || null,
                queueId: args.queue_id || null,
                isDraft: Boolean(args.is_draft),
                requiresApproval: Boolean(args.requires_approval),
                validateOnly: act === 'validate_post',
                autoSpaceSchedule: Boolean(args.auto_space_schedule),
                bypassSafetyGuard: Boolean(args.bypass_safety_guard),
                songName: args.song_name || null,
                isTrial: Boolean(args.is_trial),
                instagramOptions: args.instagram_options || {}
              });
            } else if (act === 'list_posts') res = await listPosts({ accountId: args.account_id, profileId: args.profile_id, status: args.status, platform: args.platform, limit: args.limit, cursor: args.cursor });
            else if (act === 'get_post') res = await getPost({ postId: args.post_id });
            else if (act === 'update_post') res = await updatePost({ postId: args.post_id, content: args.content ?? null, title: args.title ?? null, scheduledFor: args.scheduled_for ?? null, timezone: args.timezone ?? null, hashtags: args.hashtags ?? null, isDraft: args.is_draft });
            else if (act === 'update_recycling') res = await updatePostRecycling({ postId: args.post_id, enabled: args.recycle_enabled !== false, intervalDays: args.interval_days || 30, maxRepeats: args.max_repeats || 3, queueId: args.queue_id || '' });
            else if (act === 'stop_recycling') res = await stopPostRecycling({ postId: args.post_id });
            else if (act === 'review_post') res = await reviewPost({ postId: args.post_id, decision: args.decision || 'approve', note: args.note || '' });
            else if (act === 'get_poll') res = await getPostPoll({ postId: args.post_id });
            else if (act === 'toggle_comments') res = await updatePostCommentSettings({ postId: args.post_id, enabled: args.comments_enabled !== false });
            else if (act === 'retry_post') res = await retryPost({ postId: args.post_id });
            else if (act === 'unpublish_or_delete') res = await deleteOrUnpublishPost({ postId: args.post_id, platform: args.platform });
            else if (act === 'prepare_media') res = await prepareMedia({ url: args.media_url, target: args.platform || 'instagram' });
            else if (act === 'validate_media') res = await validateMediaUrl({ url: args.media_url });
            else throw new Error(`Unknown action for zernio_publish_or_schedule: ${act}`);
            break;
          }
          case 'zernio_analytics': {
            res = await getZernioAnalytics({
              action: args.action || 'post_metrics',
              accountId: args.account_id || '',
              profileId: args.profile_id || '',
              platform: args.platform || 'instagram',
              postId: args.post_id || '',
              storyId: args.story_id || '',
              fromDate: args.from_date || '',
              toDate: args.to_date || '',
              period: args.period || '30d',
              granularity: args.granularity || 'day',
              breakdown: args.breakdown || ''
            });
            break;
          }
          case 'zernio_inbox_and_comments': {
            res = await handleZernioInbox({
              action: args.action,
              accountId: args.account_id || '',
              profileId: args.profile_id || '',
              platform: args.platform || 'instagram',
              postId: args.post_id || '',
              commentId: args.comment_id || '',
              conversationId: args.conversation_id || '',
              message: args.message || '',
              mediaUrls: args.media_urls || [],
              attachmentUrl: args.attachment_url || '',
              buttons: args.buttons || [],
              quickReplies: args.quick_replies || [],
              sticker: args.sticker || '',
              sharedMediaId: args.shared_media_id || '',
              messageTag: args.message_tag || '',
              to: args.to || '',
              toUsername: args.to_username || '',
              hidden: args.hidden,
              liked: args.liked,
              threadAction: args.thread_action || '',
              targetAppId: args.target_app_id || '',
              limit: args.limit || 25,
              cursor: args.cursor || ''
            });
            break;
          }
          case 'zernio_automations_and_webhooks': {
            if (args.action === 'verify_webhook_signature') {
              res = verifyZernioWebhookSignature({ headers: args.headers || {}, rawBody: args.raw_body || '' });
            } else {
              res = await handleZernioAutomationsAndWebhooks({
                action: args.action,
                accountId: args.account_id || '',
                profileId: args.profile_id || '',
                automationId: args.automation_id || '',
                workflowId: args.workflow_id || '',
                webhookId: args.webhook_id || '',
                name: args.name || '',
                trigger: args.trigger || 'comment',
                platformPostId: args.platform_post_id || '',
                keywords: args.keywords || [],
                matchMode: args.match_mode || 'word',
                dmMessage: args.dm_message || '',
                commentReply: args.comment_reply || '',
                publicReplyPolicy: args.public_reply_policy || 'after_dm',
                buttons: args.buttons || [],
                likeComment: Boolean(args.like_comment),
                hideComment: Boolean(args.hide_comment),
                repeatPolicy: args.repeat_policy || { mode: 'once' },
                dedupeSameTextHours: args.dedupe_same_text_hours ?? 24,
                followGate: args.follow_gate || null,
                alsoMatchInDms: Boolean(args.also_match_in_dms),
                isActive: args.is_active !== false,
                nodes: args.nodes || [],
                edges: args.edges || [],
                webhookUrl: args.webhook_url || '',
                webhookEvents: args.webhook_events
              });
            }
            break;
          }
          case 'meme_scan_local_assets': {
            res = scanLocalAssets({
              category: args.category || 'all',
              query: args.query || '',
              limit: Math.min(250, Math.max(1, args.limit || 100)),
              sortBy: args.sort_by || 'priority'
            });
            break;
          }
          case 'meme_recommend_song': {
            res = recommendSongsForVideo({
              query: args.query || '',
              mood: args.mood || '',
              reelType: args.reel_type || '',
              captionText: args.caption_text || '',
              videoSummary: args.video_summary || '',
              topic: args.topic || '',
              keywords: args.keywords || [],
              emoji: args.emoji || '',
              language: args.language || 'any',
              excludeSongs: args.exclude_songs || [],
              videoTwistSec: args.video_twist_sec ?? null,
              videoDurationSec: args.video_duration_sec ?? 15,
              limit: args.limit || 5
            });
            break;
          }
          case 'meme_analyze_song_drop': {
            res = await analyzeSongBestMoment(args.song_path, args.max_scan_sec || 120);
            break;
          }
          case 'meme_download_from_stream': {
            res = await downloadFromStream({
              videoUrl: args.video_url,
              audioUrl: args.audio_url || null,
              referer: args.referer || 'https://www.instagram.com/',
              cookie: args.cookie || '',
              outputFilename: args.output_filename || null
            });
            break;
          }
          case 'meme_analyze_raw_video': {
            res = await analyzeRawVideoForMeme({
              videoPath: args.video_path,
              style: args.style || 'auto',
              reelType: args.reel_type || '',
              spokenLanguage: args.spoken_language || '',
              captionHint: args.caption_hint || '',
              videoSummaryHint: args.video_summary_hint || '',
              topic: args.topic || '',
              keywords: args.keywords || [],
              emoji: args.emoji || '',
              frameCount: args.frame_count || 0,
              groqTranscribe: args.groq_transcribe !== false,
              saveTempPlan: args.save_temp_plan !== false,
              excludeSongs: args.exclude_songs || [],
              excludeStickers: args.exclude_stickers || []
            });
            break;
          }
          case 'meme_render_reel_pro': {
            res = await renderCapCutStyleReel({
              videoPath: args.video_path,
              captionText: args.caption_text,
              style: args.style || 'auto',
              emoji: args.emoji || 'auto',
              reelType: args.reel_type || '',
              audioMode: args.audio_mode || 'auto',
              spokenLanguage: args.spoken_language || '',
              analysisPlanPath: args.analysis_plan_path || null,
              autoCleanupPlan: args.auto_cleanup_plan !== false,
              stickerPath: args.sticker_path || null,
              stickerQuery: args.sticker_query || '',
              stickerAlign: args.sticker_align || 'flush',
              stickerPosition: args.sticker_position || 'auto',
              stickerMirror: args.sticker_mirror || 'auto',
              excludeStickers: args.exclude_stickers || [],
              avoidRecentStickers: args.avoid_recent_stickers === true,
              songPath: args.song_path || null,
              songQuery: args.song_query || '',
              songMood: args.song_mood || '',
              excludeSongs: args.exclude_songs || [],
              avoidRecentSongsToday: args.avoid_recent_songs_today === true,
              videoTwistSec: args.video_twist_sec ?? null,
              songDropSec: args.song_drop_sec ?? null,
              sfxPath: args.sfx_path || null,
              sfxQuery: args.sfx_query || '',
              sfxAtSec: args.sfx_at_sec ?? null,
              cutawayClipPath: args.cutaway_clip_path || null,
              cutawayClipQuery: args.cutaway_clip_query || '',
              cutawayMaxSec: args.cutaway_max_sec ?? 3.5,
              reactionCues: Array.isArray(args.reaction_cues) ? args.reaction_cues : null,
              reactionBgRemove: args.reaction_bg_remove !== false,
              climaxText: args.climax_text || '',
              climaxTextAtSec: args.climax_text_at_sec ?? null,
              climaxTextDurationSec: args.climax_text_duration_sec ?? 3.5,
              trimStart: args.trim_start || 0,
              trimEnd: args.trim_end ?? null,
              cropTopPct: args.crop_top_pct || 0,
              cropBottomPct: args.crop_bottom_pct || 0,
              cropLeftPct: args.crop_left_pct || 0,
              cropRightPct: args.crop_right_pct || 0,
              autoCropBlackBars: args.auto_crop_black_bars !== false,
              fitMode: args.fit_mode || 'capcut_fullwidth',
              verticalFocus: args.vertical_focus ?? 0.38,
              muteOriginal: args.mute_original,
              captionBg: args.caption_bg === true,
              captionFont: args.caption_font || 'inter_black',
              watermark: args.watermark || '',
              fps: args.fps || 60,
              qualityPreset: args.quality_preset || '1080p',
              audioFadeOutSec: args.audio_fade_out_sec ?? 0.35,
              topic: args.topic || '',
              videoSummary: args.video_summary || '',
              hashtags: args.hashtags || [],
              keywords: args.keywords || [],
              outputPath: args.output_path
            });
            break;
          }
          case 'meme_write_meme_captions': {
            const act = args.action || 'suggest';
            if (act === 'audit') {
              res = auditCaptionQuality(args.caption_text || '', {
                videoSummary: args.video_summary || '',
                topic: args.topic || '',
                transcript: args.transcript || '',
                reelType: args.reel_type || ''
              });
            } else {
              res = suggestTopBarCaptions({
                reelType: args.reel_type || '',
                topic: args.topic || '',
                videoSummary: args.video_summary || '',
                transcript: args.transcript || '',
                limit: args.limit || 6
              });
            }
            break;
          }
          case 'meme_daily_manager': {
            const act = args.action || 'status';
            if (act === 'status') {
              res = await getDailyDashboard({
                accountId: args.account_id || '',
                profileId: args.profile_id || '',
                includeRemote: args.include_remote !== false
              });
            } else if (act === 'plan_today') {
              res = await planDailyTenReels({
                count: args.count ?? null,
                topics: args.topics || [],
                fetchTrends: Boolean(args.fetch_trends),
                preferredMoods: args.preferred_moods || [],
                accountId: args.account_id || '',
                profileId: args.profile_id || '',
                includeRemote: args.include_remote !== false
              });
            } else if (act === 'render_and_schedule_batch') {
              res = await runDailyBatch({
                items: args.items || [],
                accountId: args.account_id || '',
                profileId: args.profile_id || '',
                dryRun: Boolean(args.dry_run),
                autoSpaceSchedule: args.auto_space_schedule !== false,
                defaultMood: args.default_mood || 'comedy',
                captionFont: args.caption_font || 'inter_black',
                qualityPreset: args.quality_preset || '1080p',
                fps: args.fps || 60,
                watermark: args.watermark || ''
              });
            } else if (act === 'configure') {
              res = configureDailyManager(args.config_patch || {});
            } else {
              throw new Error(`Unknown action for meme_daily_manager: ${act}`);
            }
            break;
          }
          case 'meme_remove_video_background': {
            res = await exportCutoutVideo({
              videoPath: args.video_path,
              clipStartSec: args.clip_start_sec ?? 0,
              durationSec: args.duration_sec ?? null,
              outputFormat: args.output_format || 'greenscreen_mp4',
              outputName: args.output_name || null,
              autoCropBlackBars: args.auto_crop_black_bars !== false,
              tightForegroundCrop: args.tight_foreground_crop !== false,
              bgColorHex: args.bg_color_hex || '0x00D800',
              targetFps: args.target_fps || 24
            });
            break;
          }
          default:
            throw new Error(`Unknown tool: ${toolName}`);
        }

        return respond({
          content: [{ type: 'text', text: JSON.stringify(redactSecrets(res), null, 2) }]
        });
      } catch (err) {
        return respond({
          isError: true,
          content: [{ type: 'text', text: `Error: ${redactSecrets(err.message || String(err))}` }]
        });
      }
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      };
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of rl) {
  if (!line.trim()) continue;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    continue;
  }

  Promise.resolve()
    .then(() => handleMcpRequest(request))
    .then(value => {
      if (value) process.stdout.write(JSON.stringify(value) + '\n');
    }, error => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id ?? null, error: { code: -32603, message: redactSecrets(error.message || String(error)) } }) + '\n');
    });
}
