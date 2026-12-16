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

const __filename = fileURLToPath(import.meta.url);
const STUDIO_DIR = dirname(__filename);
let PKG_VERSION = '2.0.0';
try {
  const pkg = JSON.parse(readFileSync(join(STUDIO_DIR, 'package.json'), 'utf8'));
  PKG_VERSION = pkg.version || '2.0.0';
} catch (_) {}

const EMOJI_ENUM = [
  'joy', 'sob', 'skull', 'drool', 'smirk', 'fire', 'eyes', 'money', 'devil', 'flushed',
  'clown', 'hundred', 'mindblown', 'brokenheart', 'pointright', 'none'
];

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
        niche: { type: 'string', enum: ['corporate', 'college', 'finance', 'relationship', 'family', 'cricket', 'desi_humor'] },
        format: { type: 'string', enum: ['post', 'reel', 'carousel'], default: 'post' },
        watermark: { type: 'string', default: '@soo_funny_memes' }
      },
      required: ['hook_text']
    }
  },
  {
    name: 'meme_publish_instagram',
    description: 'Publish an IMAGE, CAROUSEL (2-10 HTTPS URLs), or REELS post directly via Official Meta Instagram Graph API v21.0 (requires IG_USER_ID, IG_ACCESS_TOKEN, and public HTTPS media URLs).',
    inputSchema: {
      type: 'object',
      properties: {
        media_type: { type: 'string', enum: ['IMAGE', 'CAROUSEL', 'REELS'], default: 'IMAGE' },
        media_url: { type: 'string', description: 'Public HTTPS URL for IMAGE or REELS' },
        carousel_urls: { type: 'array', items: { type: 'string' }, description: '2-10 public HTTPS URLs for CAROUSEL' },
        caption: { type: 'string' },
        alt_text: { type: 'string' },
        share_to_feed: { type: 'boolean', default: true }
      },
      required: ['media_type']
    }
  },
  {
    name: 'meme_scan_local_assets',
    description: 'Recursively scan creator mobile vaults (/sdcard/A1 Memes, /sdcard/Documents/Sagar Memes, /sdcard/Insta Music (songs), /sdcard/Editing/Sound Effects, /sdcard/Editing/Materials/Animeted Emoji, /sdcard/Download, Fonts) with smart multi-word & Hinglish mood relevance scoring.',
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
        caption_text: { type: 'string', description: 'Meme caption text for automatic mood inference' },
        video_summary: { type: 'string', description: 'Video plot/summary for automatic archetype & mood matching' },
        topic: { type: 'string', description: 'Meme topic or niche' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'Extra keywords from the video' },
        emoji: { type: 'string', enum: EMOJI_ENUM, description: 'Reaction emoji matching the vibe' },
        language: { type: 'string', enum: ['any', 'hindi', 'punjabi', 'haryanvi', 'english', 'phonk', 'bhojpuri', 'tamil', 'marathi', 'malayalam', 'russian', 'spanish', 'telugu', 'instrumental'], default: 'any' },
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
    name: 'meme_render_reel_pro',
    description: 'Render creator exact CapCut-Style Pro Meme Reel v2.0 (60fps 1080p/2K/4K 9:16): pure black #000000 canvas, full-width centered muted video, strictly SINGLE-LINE bold white caption in Inter 24pt Black or Kabel + Google Noto Color Emoji on black bar (NO grey pill by default), alpha-trimmed bottom-left reaction cutout flush inside video corner, auto Beat-Drop synced song hitting exact video_twist_sec, SFX cue, and optional A1 Memes video cutaway.',
    inputSchema: {
      type: 'object',
      properties: {
        video_path: { type: 'string', description: 'Absolute path of downloaded raw video reel' },
        caption_text: { type: 'string', description: 'Short punchy single-line caption placed directly on top black bar above video (e.g. "ATM card ka kya")' },
        emoji: { type: 'string', enum: EMOJI_ENUM, default: 'joy' },
        caption_font: { type: 'string', enum: ['inter_black', 'kabel'], default: 'inter_black', description: 'Use ONLY bundled Inter 24pt Black or Kabel font' },
        sticker_path: { type: 'string', description: 'Optional bottom-left reaction cutout PNG path (auto-picks from A1 Memes if omitted)' },
        sticker_query: { type: 'string', description: 'Optional keyword to match sticker filename, or "none" to disable' },
        sticker_align: { type: 'string', enum: ['flush_bottom_left', 'overlap'], default: 'flush_bottom_left' },
        song_path: { type: 'string', description: 'Optional MP3 song path from /sdcard/Insta Music (or "none" for silent)' },
        song_query: { type: 'string', description: 'Optional multi-word keyword/mood to match song in /sdcard/Insta Music (e.g. "sad heartbreak", "dhappa", "ek khatola", "punjabi swag", "romantic crush"); auto-picks by video context if omitted, or pass "none" to disable' },
        song_mood: { type: 'string', description: 'Optional explicit mood hint for song selection (e.g. "comedy", "sad", "gangster", "romantic", "sigma", "yaari", "party", "chaos")' },
        video_twist_sec: { type: 'number', description: 'Exact timestamp in video (seconds) where climax/twist happens so song beat drop lands right on it!' },
        song_drop_sec: { type: 'number', description: 'Optional explicit song beat-drop timestamp in seconds (auto-detected if omitted)' },
        sfx_path: { type: 'string', description: 'Optional SFX file from Sound Effects folders' },
        sfx_query: { type: 'string', description: 'Optional SFX keyword to auto-pick from mobile Sound Effects folders (e.g. "whoosh", "hit", "suspense")' },
        sfx_at_sec: { type: 'number', description: 'Timestamp in seconds for SFX cue' },
        cutaway_clip_path: { type: 'string', description: 'Optional meme reaction video .mp4 from A1 Memes to splice cleanly right after main clip' },
        cutaway_clip_query: { type: 'string', description: 'Optional keyword to pick a meme reaction .mp4 clip (e.g. "salman", "rajpal")' },
        cutaway_max_sec: { type: 'number', default: 3.5 },
        trim_start: { type: 'number', default: 0 },
        trim_end: { type: 'number', description: 'Optional end time in seconds to cut dead/non-engaging tail' },
        crop_top_pct: { type: 'number', default: 0 },
        crop_bottom_pct: { type: 'number', default: 0 },
        crop_left_pct: { type: 'number', default: 0 },
        crop_right_pct: { type: 'number', default: 0 },
        auto_crop_black_bars: { type: 'boolean', default: true },
        fit_mode: { type: 'string', enum: ['capcut_fullwidth', 'contain'], default: 'capcut_fullwidth' },
        vertical_focus: { type: 'number', description: '0.0=top, 0.5=center, 1.0=bottom when fitting tall source to 1080 full-width (default 0.38)', default: 0.38 },
        mute_original: { type: 'boolean', default: true },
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
              format: args.format || 'post',
              watermark: args.watermark || '@soo_funny_memes'
            });
            break;
          }
          case 'meme_publish_instagram': {
            res = await publishToInstagram({
              mediaType: args.media_type || 'IMAGE',
              mediaUrl: args.media_url,
              carouselUrls: args.carousel_urls || [],
              caption: args.caption || '',
              altText: args.alt_text || '',
              shareToFeed: args.share_to_feed !== false
            });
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
              captionText: args.caption_text || '',
              videoSummary: args.video_summary || '',
              topic: args.topic || '',
              keywords: args.keywords || [],
              emoji: args.emoji || '',
              language: args.language || 'any',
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
          case 'meme_render_reel_pro': {
            res = await renderCapCutStyleReel({
              videoPath: args.video_path,
              captionText: args.caption_text,
              emoji: args.emoji || 'joy',
              stickerPath: args.sticker_path || null,
              stickerQuery: args.sticker_query || '',
              stickerAlign: args.sticker_align || 'flush_bottom_left',
              songPath: args.song_path || null,
              songQuery: args.song_query || '',
              songMood: args.song_mood || '',
              videoTwistSec: args.video_twist_sec ?? null,
              songDropSec: args.song_drop_sec ?? null,
              sfxPath: args.sfx_path || null,
              sfxQuery: args.sfx_query || '',
              sfxAtSec: args.sfx_at_sec ?? null,
              cutawayClipPath: args.cutaway_clip_path || null,
              cutawayClipQuery: args.cutaway_clip_query || '',
              cutawayMaxSec: args.cutaway_max_sec ?? 3.5,
              trimStart: args.trim_start || 0,
              trimEnd: args.trim_end ?? null,
              cropTopPct: args.crop_top_pct || 0,
              cropBottomPct: args.crop_bottom_pct || 0,
              cropLeftPct: args.crop_left_pct || 0,
              cropRightPct: args.crop_right_pct || 0,
              autoCropBlackBars: args.auto_crop_black_bars !== false,
              fitMode: args.fit_mode || 'capcut_fullwidth',
              verticalFocus: args.vertical_focus ?? 0.38,
              muteOriginal: args.mute_original !== false,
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
          default:
            throw new Error(`Unknown tool: ${toolName}`);
        }

        return respond({
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
        });
      } catch (err) {
        return respond({
          isError: true,
          content: [{ type: 'text', text: `Error: ${err.message}` }]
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
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id ?? null, error: { code: -32603, message: error.message } }) + '\n');
    });
}
