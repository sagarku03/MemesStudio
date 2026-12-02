import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';

export const LOCAL_ASSET_DIRS = {
  stickers: [
    '/sdcard/A1 Memes',
    '/sdcard/Memes Editing/A1 Memes',
    '/sdcard/Documents/Sagar Memes',
    '/sdcard/Editing/Materials/2D Character Png',
    '/sdcard/Editing/Materials/Character Png',
    '/sdcard/Pictures/Picsart'
  ],
  animated_emojis: [
    '/sdcard/Editing/Materials/Animeted Emoji',
    '/sdcard/Editing/Thumbnail/Emojis'
  ],
  songs: [
    '/sdcard/A1 Memes/Memes Songs',
    '/sdcard/Insta Music',
    '/sdcard/Insta Music 2.0',
    '/sdcard/Fov Music',
    '/sdcard/Fv Songs',
    '/sdcard/Memes Editing/Insta Music',
    '/sdcard/Editing/Music',
    '/sdcard/Download/1DM/Music'
  ],
  sfx: [
    '/sdcard/A1 Memes/Memes Sound Effects',
    '/sdcard/Editing/Sound Effects'
  ],
  clips: [
    '/sdcard/A1 Memes',
    '/sdcard/Memes Editing/A1 Memes',
    '/sdcard/Documents/Sagar Memes',
    '/sdcard/Editing/Materials/Green Screen',
    '/sdcard/Editing/Materials/Videos'
  ],
  downloads: [
    '/sdcard/Download'
  ],
  fonts: [
    '/sdcard/Fonts',
    '/sdcard/Memes Editing/Burbank Font',
    '/sdcard/Download/Burbank Font',
    '/sdcard/Editing/Fonts'
  ]
};

const EXT_FILTERS = {
  stickers: new Set(['.png', '.webp']),
  animated_emojis: new Set(['.png', '.webp', '.gif', '.mp4', '.mov']),
  photos: new Set(['.png', '.jpg', '.jpeg', '.webp']),
  songs: new Set(['.mp3', '.m4a', '.wav', '.aac']),
  sfx: new Set(['.mp3', '.wav', '.ogg', '.m4a']),
  clips: new Set(['.mp4', '.mov', '.mkv']),
  downloads: new Set(['.mp4', '.mov']),
  fonts: new Set(['.ttf', '.otf'])
};

function walkDirFiles(dir, extSet, { priorityRegex = null, dirRank = 0, maxDepth = 3, depth = 0, seenPaths, seenFingerprints, results }) {
  if (!existsSync(dir) || depth > maxDepth) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }

  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('.')) continue;
    const fullPath = join(dir, name);

    if (entry.isDirectory()) {
      // Avoid recursing into unrelated Meme Sub-vaults when scanning top-level Downloads or mixed A1 folders cleanly
      if (depth === 0 && (name === 'Memes' || name === 'Sagar World')) continue;
      walkDirFiles(fullPath, extSet, { priorityRegex, dirRank, maxDepth, depth: depth + 1, seenPaths, seenFingerprints, results });
      continue;
    }

    const ext = extname(name).toLowerCase();
    if (!extSet.has(ext) || seenPaths.has(fullPath)) continue;

    try {
      const st = statSync(fullPath);
      if (!st.isFile() || st.size < 1024) continue;
      // Deduplicate mirrored folders (e.g. A1 Memes vs Sagar Memes) by basename+size, keeping first (highest priority dir)
      const fp = `${name.toLowerCase()}:${st.size}`;
      if (seenFingerprints.has(fp)) continue;

      seenPaths.add(fullPath);
      seenFingerprints.add(fp);
      results.push({
        name,
        path: fullPath,
        folder: basename(dir),
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
        dirRank,
        priority: priorityRegex ? priorityRegex.test(name) || priorityRegex.test(dir) : false
      });
    } catch (_) {}
  }
}

function scanDirs(dirs, extSet, { priorityRegex = null, maxDepth = 3 } = {}) {
  const results = [];
  const seenPaths = new Set();
  const seenFingerprints = new Set();

  dirs.forEach((dir, idx) => {
    walkDirFiles(dir, extSet, { priorityRegex, dirRank: idx, maxDepth, depth: 0, seenPaths, seenFingerprints, results });
  });

  return results;
}

/**
 * Recursively scan user's local device folders (/sdcard/A1 Memes, /sdcard/Insta Music, /sdcard/Editing/*, Downloads, Fonts).
 */
export function scanLocalAssets({
  category = 'all',
  query = '',
  limit = 25,
  sortBy = 'priority'
} = {}) {
  const q = (query || '').trim().toLowerCase();
  const categories = category === 'all'
    ? ['stickers', 'animated_emojis', 'songs', 'sfx', 'clips', 'downloads']
    : [category];

  const output = {};

  for (const cat of categories) {
    const dirs = LOCAL_ASSET_DIRS[cat] || [];
    const extSet = EXT_FILTERS[cat] || EXT_FILTERS.photos;
    const priorityRegex = cat === 'stickers' ? /(removebg|picsart|cutout|character)/i : null;
    const maxDepth = cat === 'downloads' ? 0 : 3;

    let items = scanDirs(dirs, extSet, { priorityRegex, maxDepth });

    if (q) {
      items = items.filter(it =>
        it.name.toLowerCase().includes(q) ||
        it.folder.toLowerCase().includes(q) ||
        it.path.toLowerCase().includes(q)
      );
    }

    if (sortBy === 'newest' || cat === 'downloads') {
      items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    } else {
      items.sort((a, b) =>
        (a.dirRank - b.dirRank) ||
        ((b.priority ? 1 : 0) - (a.priority ? 1 : 0)) ||
        (b.mtimeMs - a.mtimeMs)
      );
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
