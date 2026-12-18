# 🚀 MemesStudio v2.0 — Autonomous Indian Viral Meme & CapCut-Style Pro Reels Studio

> **Strictly Two Bundled Fonts (`Inter 24pt Black` & `Kabel`) · Official Google Noto Color Emojis · Single-Line Bold Top Captions · Automatic Song Beat-Drop Sync · Recursive Mobile Vaults Scanner (`A1 Memes`, `Sagar Memes`, `Insta Music`, `Editing/Sound Effects`, `Animeted Emoji`) · Edge-to-Edge 9:16 60fps (`1080p`/`2K`/`4K`) Black-Letterbox Pro Reels · Sequential `+0.0.1` Auto-Versioning.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/Version-2.0.0-orange.svg)](https://github.com/sagarku03/MemesStudio/releases)
[![Auto Version](https://img.shields.io/badge/SemVer-Auto--Bump%20+0.0.1%20on%20Push-blue.svg)](https://github.com/sagarku03/MemesStudio/actions)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-green.svg)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/Protocol-MCP%2029%20Tools-blue.svg)](https://modelcontextprotocol.io)

---

## ⚡ Zero-Friction One-Command Setup

```bash
curl -sL https://raw.githubusercontent.com/sagarku03/MemesStudio/main/install.sh | bash
```
Or clone and run `./setup.sh`. Auto-installs FFmpeg, registers all **29 MCP tools**, installs `SKILL.md`, and creates `/sdcard/Download/Memes/` + `Carousels/` + `Reels/`.

---

## 🔥 What's New in v2.0 (Clean Creator Standard)

- **🎬 Two Registered Editing Styles via `meme_render_reel_pro` (`style: 'classic_cutout' | 'reaction_meme' | 'auto'`):**
  - **Style #1 — `Classic Cutout` (`classic_cutout`):** Single-line bold white `Inter 24pt Black` / `Kabel` caption (`caption_bg: false`) + Google Noto Color Emojis hugging right above edge-to-edge 9:16 centered video on pure `#000000` black bars, 60fps `1080p/2K/4K`, smart corner auto-mirrored PNG cutout (`Memes Images`), and Hindi sidechain-ducked BGM or beat-synced song.
  - **Style #2 — `Reaction Meme` (`reaction_meme`):** Upgraded version of `Classic Cutout` keeping the identical `#000000` black theme & single-line top white caption + Noto emoji, **disabling static PNG stickers (`0` PNG)**, and dynamically overlaying **2–3 timed animated video meme reactions** (`reaction_cues`: auto `chromakey` green-screen OR anti-aliased Circular PiP bubbles from `226+` `/sdcard/A1 Memes` templates with BGM-ducked meme dialogues), optional timed `climax_text` subtitle inside video, and auto-spliced laughing reaction ending cutaway.
  - **100% Google Noto Color Emojis:** Official Google Noto Color Emoji PNGs crisp-blended inline right next to captions & headers.
  - **60 fps Ultra-Smooth Export + `1080p` / `2K` / `4K` Quality Presets (`CRF 17`):** Matches CapCut `2K/4K @ 60fps` export pipeline cleanly.
  - **Edge-to-Edge Full-Width Center Framing (`fit_mode: 'capcut_fullwidth'`):** Fits action footage across the entire horizontal canvas width inside pure solid `#000000` top & bottom bars—no cramped side pillars!
  - **Smart Auto-Corner & Auto-Mirrored Cutout / Safe PiP (`sticker_position: 'auto'`, `sticker_mirror: 'auto'`):** Analyzes video bottom-left vs bottom-right activity during `meme_analyze_raw_video` so neither PNG cutouts nor animated `Reaction Meme` overlays cover key foreground action!
  - **Reaction Video Cutaways & SFX (`cutaway_clip_query`, `sfx_query`):** Seamlessly splices viral reaction `.mp4` clips from `/sdcard/A1 Memes/` right after the main punchline with crisp `0.35s` audio fade.
- **🎵 Automatic Song Beat-Drop Detector & Sync (`meme_analyze_song_drop`):**
  - Profiles sub-bass RMS energy (`<= 180Hz`) to pinpoint the exact **Best Moment / Beat Drop** of any local track and lands it dead-on `video_twist_sec` with seamless buildup from `00:00`.
- **📂 Recursive Deduplicated Phone Vault Scanner (`meme_scan_local_assets`):**
  - Recursively scans `/sdcard/A1 Memes/Memes Images/` (exclusive background-removed stickers vault), `/sdcard/A1 Memes/`, `/sdcard/Documents/Sagar Memes/`, `/sdcard/Editing/Materials/*` (including `Animeted Emoji`), `/sdcard/Insta Music/` (exclusive songs vault), `/sdcard/Editing/Sound Effects/` (all SFX packs), `/sdcard/Fonts/`, and `/sdcard/Download/`.
- **⬇️ Browser-to-Download Video & DASH Stream Merger (`meme_download_from_stream`):**
  - Downloads progressive MP4s or merges split Instagram DASH video+audio streams directly into `/sdcard/Download/` using FFmpeg.

---

## 🏗️ v2.0 Architecture

```mermaid
flowchart TD
    IG["1. Built-in Browser: Instagram <=2d Old & 1M+ Views Discovery"] --> DL["2. media_downloader.mjs -> /sdcard/Download/"]
    DL --> Watch["3. AI Watches Video -> Plot, Clutter Crop, Dead-Tail Trim & Twist Sec"]
    Assets["Recursive Phone Vaults: Memes Images + A1 Memes + Insta Music + Editing SFX + Animeted Emoji"] --> Beat["4. beat-sync.mjs -> Song Best Moment Beat Drop"]
    Watch --> Render["5. renderCapCutStyleReel (Single-Line Inter Black/Kabel + Google Emojis, 60fps)"]
    Beat --> Render
    Render --> Out["6. /sdcard/Download/Memes/Reels/ + Detailed Video Summary SEO Pack (5 Video Hashtags)"]
```

---

## 🛠️ Complete MCP Tools Reference (29 Tools)

| Category | Tool Name | Purpose |
| :--- | :--- | :--- |
| **Viral Hook Writer** | `meme_write_meme_captions` | Generates & audits non-spoiler single-line Hinglish meme captions (`<=42` chars, Desi POV Metaphor / Dialogue Colon / Emotional hooks; blocks boring video narration) |
| **Pre-Edit Video Analyzer** | `meme_analyze_raw_video` | One-pass raw video analyzer: 1-fps dense storyboard strip + Hindi vs non-Hindi speech detection + 8-type mood classifier (`emotional_sad`, `funny_comedy`, `wholesome_heartwarming`, `sigma_motivation`, etc.) + temp `.md`/`.json` brief auto-cleaned after render |
| **1–20 Reels/Day Human Scheduler** | `meme_daily_manager` | Flexible `1–20 Reels/day` `@pakamatbro` dashboard, human-like `06:00–22:00 IST` 3-wave randomized slot planner (min `22m` floor, max `5` Trial Reels/day), batch `Classic Cutout` renderer & publisher |
| **`Classic Cutout` & `Reaction Meme` Pro Reel** | `meme_render_reel_pro` | 60fps (`1080p/2K/4K`) `#000000` black canvas, Single-Line Inter Black / Kabel + Google Emojis: supports `Classic Cutout` (corner PNG) & `Reaction Meme` (0 PNG + timed video reaction overlays, climax text & ending cutaway) |
| **Smart Song Picker** | `meme_recommend_song` | Context, mood, Hinglish slang, language & beat-drop twist matcher across `/sdcard/Insta Music/` |
| **Beat Sync (v2.0)** | `meme_analyze_song_drop` | FFmpeg sub-bass RMS analyzer to find any song's Beat Drop / Best Moment |
| **Local Assets (v2.0)** | `meme_scan_local_assets` | Recursive vault scanner (`A1 Memes/Memes Images`, `A1 Memes`, `Sagar Memes`, `Insta Music`, `Editing/SFX`, `Animeted Emoji`, `Downloads`) |
| **Downloader (v2.0)** | `meme_download_from_stream` | Save progressive MP4 or merge DASH video+audio stream to `/sdcard/Download/` |
| **Trends** | `meme_fetch_all_trends`, `meme_fetch_india_trends`, `meme_fetch_twitter_trends` | Google Trends India + Twitter/X India real-time discovery |
| **Templates** | `meme_fetch_templates`, `meme_download_template` | Free Memegen.link & Imgflip template library |
| **Posts & Albums** | `meme_render_yellow_header`, `meme_render_tweet_card`, `meme_render_fake_chat`, `meme_render_three_panel`, `meme_render_comparison`, `meme_render_split`, `meme_render_carousel` | 1080×1350 4:5 Instagram posts & multi-slide carousels |
| **Photo Reel** | `meme_render_reel` | 1080×1920 Ken Burns `zoompan` photo-to-reel |
| **Growth & Direct Publish** | `meme_generate_seo`, `meme_publish_instagram` | 2025–2026 long detailed video-summary SEO Pack + Zernio v2 / Meta Graph API publishing |
| **Zernio v2/v1 Full Suite** | `zernio_auth_security`, `zernio_accounts_and_queues`, `zernio_publish_or_schedule`, `zernio_analytics`, `zernio_inbox_and_comments`, `zernio_automations_and_webhooks` | Encrypted AES-256-GCM vault (`0600`), 10/day Safety Guard & Queue setup, hashtag/profile research, collabs, post recycling/reviews, best-time/format/decay analytics, Comment-to-DM, Inbox & Webhooks |

---

## 📄 License

MIT License © 2026 [sagarku03](https://github.com/sagarku03).
