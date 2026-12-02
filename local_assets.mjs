import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';

export const LOCAL_ASSET_DIRS = {
  stickers: [
    '/sdcard/A1 Memes',
    '/sdcard/Memes Editing/A1 Memes'
  ],
  songs: [
    '/sdcard/A1 Memes/Memes Songs',
    '/sdcard/Insta Music',
    '/sdcard/Insta Music 2.0',
    '/sdcard/Fov Music',
    '/sdcard/Fv Songs',
    '/sdcard/Memes Editing/Insta Music'
  ],
  sfx: [
    '/sdcard/A1 Memes/Memes Sound Effects'
  ],
  clips: [
    '/sdcard/A1 Memes',
    '/sdcard/Memes Editing/A1 Memes'
  ],
  downloads: [
    '/sdcard/Download'
  ],
  fonts: [
    '/sdcard/Fonts',
    '/sdcard/Memes Editing/Burbank Font'
  ]
};

const EXT_FILTERS = {
  stickers: new Set(['.png', '.webp']),
  photos: new Set(['.png', '.jpg', '.jpeg', '.webp']),
  songs: new Set(['.mp3', '.m4a', '.wav', '.aac']),
  sfx: new Set(['.mp3', '.wav', '.ogg', '.m4a']),
  clips: new Set(['.mp4', '.mov', '.mkv']),
  downloads: new Set(['.mp4', '.mov']),
  fonts: new Set(['.ttf', '.otf'])
};

function scanDirs(dirs, extSet, { priorityRegex = null } = {}) {
  const results = [];
  const seen = new Set();

  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries;
    try {
      entries = readdirSync(dir);
    } catch (_) {
      continue;
    }

    for (const name of entries) {
      const fullPath = join(dir, name);
      const ext = extname(name).toLowerCase();
      if (!extSet.has(ext) || seen.has(fullPath)) continue;

      try {
        const st = statSync(fullPath);
        if (!st.isFile() || st.size < 1024) continue;
        seen.add(fullPath);
        results.push({
          name,
          path: fullPath,
          folder: basename(dir),
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          priority: priorityRegex ? priorityRegex.test(name) : false
        });
      } catch (_) {}
    }
  }

  return results;
}

/**
 * Scan user's local device folders (/sdcard/A1 Memes, /sdcard/Insta Music, SFX, Downloads, Fonts).
 */
export function scanLocalAssets({
  category = 'all',
  query = '',
  limit = 25,
  sortBy = 'priority'
} = {}) {
  const q = (query || '').trim().toLowerCase();
  const categories = category === 'all'
    ? ['stickers', 'songs', 'sfx', 'clips', 'downloads']
    : [category];

  const output = {};

  for (const cat of categories) {
    const dirs = LOCAL_ASSET_DIRS[cat] || [];
    const extSet = EXT_FILTERS[cat] || EXT_FILTERS.photos;
    const priorityRegex = cat === 'stickers' ? /(removebg|picsart)/i : null;

    let items = scanDirs(dirs, extSet, { priorityRegex });

    if (q) {
      items = items.filter(it => it.name.toLowerCase().includes(q) || it.folder.toLowerCase().includes(q));
    }

    if (sortBy === 'newest' || cat === 'downloads') {
      items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    } else {
      items.sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0) || b.mtimeMs - a.mtimeMs);
    }

    output[cat] = {
      totalFound: items.length,
      items: items.slice(0, limit).map(it => ({
        name: it.name,
        path: it.path,
        folder: it.folder,
        sizeKB: Math.round(it.sizeBytes / 1024)
      }))
    };
  }

  return output;
}

/**
 * Pick a matching or cutout-prioritized asset path from local phone folders.
 */
export function pickLocalAsset({ category, query = '' }) {
  const scanned = scanLocalAssets({ category, query, limit: 40 });
  const list = scanned[category]?.items || [];
  if (list.length === 0) return null;
  if (query) return list[0];
  const idx = Math.floor(Math.random() * Math.min(list.length, 15));
  return list[idx];
}
