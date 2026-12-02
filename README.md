# 🚀 MemesStudio v4.0 — Autonomous Indian Viral Meme & CapCut-Style Pro Reels Studio

> **Built from Real Creator Workflow · Automatic Song Beat-Drop Sync · Mobile Assets Scanner (`A1 Memes`, `Insta Music`, SFX) · Black-Letterbox 9:16 Pro Reels · Browser Stream Downloader · Tweet/Chat/Carousel Formats · Hindi Devanagari + Montserrat Black 900 · 2025–2026 Instagram SEO.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/Version-4.0.0-orange.svg)](https://github.com/sagarku03/MemesStudio/releases)
[![Auto Version](https://img.shields.io/badge/SemVer-Auto--Bump%20on%20Push-blue.svg)](https://github.com/sagarku03/MemesStudio/actions)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-green.svg)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/Protocol-MCP%2019%20Tools-blue.svg)](https://modelcontextprotocol.io)

---

## ⚡ Zero-Friction One-Command Setup

```bash
curl -sL https://raw.githubusercontent.com/sagarku03/MemesStudio/main/install.sh | bash
```
Or clone and run `./setup.sh`. Auto-installs FFmpeg, registers all **19 MCP tools**, installs `SKILL.md`, and creates `/sdcard/Download/Memes/` + `Carousels/` + `Reels/`.

---

## 🔥 What's New in v4.0 (Creator's Exact Workflow Engine)

- **🎬 CapCut-Style Pro Meme Reel Engine (`meme_render_reel_pro`):**
  - **9:16 (`1080×1920`) Pure Solid Black `#000000` Canvas** with smart auto-cropped/trimmed action video centered full-width and original audio muted by default.
  - **White Bold Hinglish/Hindi Caption + Color Twemoji** placed in the top black bar directly above the video.
  - **Bottom-Left Reaction Meme PNG Cutout** auto-pulled from `/sdcard/A1 Memes/` overlapping the bottom-left edge of the video frame.
- **🎵 Automatic Song Beat-Drop Detector & Sync (`meme_analyze_song_drop`):**
  - Uses FFmpeg sub-bass RMS energy profiling (`<= 180Hz`) to locate the exact **Best Moment / Beat Drop** of any song in your phone folders.
  - Automatically trims and aligns the song so its **Beat Drop lands on your video's exact twist/climax second (`video_twist_sec`)**!
- **📂 Mobile Asset Scanner (`meme_scan_local_assets`):**
  - Scans `/sdcard/A1 Memes/`, `/sdcard/A1 Memes/Memes Songs/`, `/sdcard/A1 Memes/Memes Sound Effects/`, `/sdcard/Insta Music/`, `/sdcard/Insta Music 2.0/`, `/sdcard/Fov Music/`, and `/sdcard/Download/`.
- **⬇️ Browser-to-Download Video & DASH Stream Merger (`meme_download_from_stream`):**
  - Downloads progressive MP4s or merges split Instagram DASH video+audio streams directly into `/sdcard/Download/` using FFmpeg.
- **📱 Complete Creator SOP in `SKILL.md`:** Permanently encodes the step-by-step Instagram discovery rule (2-day-old + 1M+ views filter), video plot understanding before editing, dead-tail trimming, and beat-synced editing formula.

---

## 🏗️ v4.0 Architecture

```mermaid
flowchart TD
    IG["1. Built-in Browser: Instagram 2-Day-Old & 1M+ Views Discovery"] --> DL["2. media_downloader.mjs -> /sdcard/Download/"]
    DL --> Watch["3. AI Watches Video -> Finds Plot, Crops & Twist Timestamp"]
    Assets["Local Phone Assets: A1 Memes PNGs + Insta Music + SFX"] --> Beat["4. beat-sync.mjs -> Auto-Detects Song Beat Drop"]
    Watch --> Render["5. renderCapCutStyleReel (1080x1920 Black Letterbox)"]
    Beat --> Render
    Render --> Out["6. /sdcard/Download/Memes/Reels/ + SEO Caption (3-5 Hashtags)"]
```

---

## 🛠️ Complete MCP Tools Reference (19 Tools)

| Category | Tool Name | Purpose |
| :--- | :--- | :--- |
| **Pro Reel (v4.0)** | `meme_render_reel_pro` | Creator CapCut-style Black-Letterbox 9:16 Reel + Bottom-Left Sticker + Beat Sync |
| **Beat Sync (v4.0)** | `meme_analyze_song_drop` | FFmpeg sub-bass RMS analyzer to find any song's Beat Drop / Best Moment |
| **Local Assets (v4.0)** | `meme_scan_local_assets` | Scan mobile folders (`A1 Memes`, `Insta Music`, `SFX`, `Downloads`) |
| **Downloader (v4.0)** | `meme_download_from_stream` | Save progressive MP4 or merge DASH video+audio stream to `/sdcard/Download/` |
| **Trends** | `meme_fetch_all_trends`, `meme_fetch_india_trends`, `meme_fetch_twitter_trends` | Google Trends India + Twitter/X India real-time discovery |
| **Templates** | `meme_fetch_templates`, `meme_download_template` | Free Memegen.link & Imgflip template library |
| **Posts & Albums** | `meme_render_yellow_header`, `meme_render_tweet_card`, `meme_render_fake_chat`, `meme_render_three_panel`, `meme_render_comparison`, `meme_render_split`, `meme_render_carousel` | 1080×1350 4:5 Instagram posts & multi-slide carousels |
| **Photo Reel** | `meme_render_reel` | 1080×1920 Ken Burns `zoompan` photo-to-reel |
| **Growth & API** | `meme_generate_seo`, `meme_publish_instagram` | 2025–2026 DM-share captions (3–5 tags) + Meta Graph API publisher |

---

## 📄 License

MIT License © 2026 [sagarku03](https://github.com/sagarku03).
