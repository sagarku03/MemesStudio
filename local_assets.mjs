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
    '/sdcard/Insta Music'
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

export const TOKEN_SYNONYMS = {
  funny: ['comedy', 'skit', 'roast', 'dhappa', 'flirt', 'lassi', 'brainrot'],
  comedy: ['funny', 'skit', 'roast', 'dhappa', 'lassi', 'flirt'],
  hasna: ['comedy', 'funny', 'skit', 'roast', 'dhappa'],
  mazaak: ['comedy', 'skit', 'roast', 'dhappa'],
  bakchodi: ['chaos', 'brainrot', 'comedy', 'roast', 'skit', 'wild'],
  kalesh: ['chaos', 'road', 'rage', 'skit', 'threat', 'wild'],
  twist: ['dhappa', 'twist', 'skit', 'fake', 'dialogue'],
  dhappa: ['dhappa', 'twist', 'fake', 'sad', 'roast', 'comedy'],
  prank: ['dhappa', 'twist', 'fake', 'skit', 'comedy'],
  sad: ['sad', 'heartbreak', 'emotional', 'pain', 'lonely', 'tragic', 'betrayal', 'yearning', 'breakup'],
  dukhi: ['sad', 'heartbreak', 'emotional', 'pain', 'lonely', 'tragic'],
  rona: ['sad', 'heartbreak', 'emotional', 'pain', 'tragic', 'sorry'],
  emotional: ['emotional', 'sad', 'heartbreak', 'sufi', 'violin', 'mother', 'tragic', 'yearning'],
  breakup: ['breakup', 'heartbreak', 'betrayal', 'sad', 'dhokha', 'jhuthi'],
  dhokha: ['betrayal', 'heartbreak', 'dhokha', 'warning', 'savage', 'jhuthi'],
  betrayal: ['betrayal', 'dhokha', 'jhuthi', 'heartbreak', 'warning'],
  love: ['romantic', 'crush', 'love', 'couple', 'cute', 'pyaar', 'wholesome', 'flirt', 'sufi'],
  pyaar: ['romantic', 'crush', 'pyaar', 'love', 'couple', 'cute', 'wholesome'],
  ishq: ['romantic', 'sufi', 'love', 'crush', 'yearning'],
  crush: ['crush', 'romantic', 'cute', 'flirt', 'wholesome', 'smile'],
  romantic: ['romantic', 'crush', 'love', 'couple', 'cute', 'pyaar', 'sufi', 'wholesome'],
  cute: ['cute', 'wholesome', 'innocent', 'smile', 'acoustic', 'happy'],
  wholesome: ['wholesome', 'cute', 'innocent', 'smile', 'happy'],
  shaadi: ['dance', 'party', 'bhangra', 'couple', 'classic'],
  yaari: ['yaari', 'brotherhood', 'friendship', 'loyalty', 'squad', 'villagers'],
  dost: ['yaari', 'brotherhood', 'friendship', 'loyalty', 'squad'],
  friend: ['yaari', 'brotherhood', 'friendship', 'loyalty', 'squad'],
  bhai: ['yaari', 'brotherhood', 'friendship', 'gangster', 'squad'],
  bhaichara: ['yaari', 'brotherhood', 'loyalty', 'friendship'],
  gangster: ['gangster', 'swag', 'boss', 'entry', 'flex', 'badass', 'mafia', 'dakku', 'menace', 'don'],
  badmas: ['gangster', 'badass', 'swag', 'entry', 'boss', 'flex'],
  badmashi: ['gangster', 'badass', 'swag', 'entry', 'boss', 'flex'],
  gunda: ['gangster', 'badass', 'mafia', 'dakku', 'menace'],
  attitude: ['attitude', 'swag', 'flex', 'boss', 'sigma', 'unbothered', 'entry'],
  swag: ['swag', 'flex', 'boss', 'entry', 'attitude', 'drip', 'gangster'],
  boss: ['boss', 'entry', 'swag', 'gangster', 'flex', 'king'],
  entry: ['entry', 'boss', 'swag', 'gangster', 'epic', 'cinematic'],
  sigma: ['sigma', 'phonk', 'villain', 'dark', 'comeback', 'motivation', 'glowup', 'gym'],
  villain: ['villain', 'dark', 'sigma', 'dramatic', 'menace', 'phonk'],
  comeback: ['comeback', 'glowup', 'motivation', 'sigma', 'phonk', 'epic'],
  motivation: ['motivation', 'comeback', 'glowup', 'epic', 'sigma', 'gym'],
  gym: ['gym', 'aggressive', 'phonk', 'sigma', 'heavy', 'hype'],
  party: ['party', 'dance', 'bhangra', 'hype', 'dhol', 'rave', 'mashup', 'groove'],
  dance: ['dance', 'bhangra', 'party', 'groove', 'mashup', 'hype'],
  naach: ['dance', 'bhangra', 'party', 'dhol'],
  bhangra: ['bhangra', 'dhol', 'punjabi', 'party', 'dance'],
  chaos: ['chaos', 'crazy', 'brainrot', 'wild', 'psycho', 'rave', 'extreme'],
  brainrot: ['brainrot', 'chaos', 'crazy', 'phonk', 'extreme'],
  crazy: ['crazy', 'chaos', 'brainrot', 'wild', 'psycho'],
  chill: ['chill', 'vibe', 'aesthetic', 'groove', 'afrobeat', 'saxophone'],
  vibe: ['vibe', 'chill', 'groove', 'aesthetic', 'cool'],
  car: ['car', 'gaddi', 'fortuner', 'challenger', 'road', 'drive'],
  gaddi: ['gaddi', 'car', 'fortuner', 'challenger', 'gaadi'],
  devotional: ['devotional', 'shiva', 'rage', 'goosebumps', 'epic'],
  bhagwan: ['devotional', 'shiva', 'goosebumps', 'epic'],
  mahadev: ['shiva', 'devotional', 'goosebumps', 'rage'],
  epic: ['epic', 'cinematic', 'dramatic', 'endgame', 'goosebumps', 'villain'],
  roast: ['roast', 'savage', 'diss', 'threat', 'dhappa', 'attitude'],
  savage: ['savage', 'roast', 'diss', 'threat', 'menace', 'attitude'],
  maa: ['mother', 'mama', 'sorry', 'tragic', 'emotional'],
  mummy: ['mother', 'mama', 'lassi', 'comedy', 'family'],
  mother: ['mother', 'mama', 'sorry', 'tragic', 'emotional'],
  bgm: ['bgm', 'instrumental', 'violin', 'phonk', 'cinematic'],
  instrumental: ['instrumental', 'violin', 'acoustic', 'bgm'],
  news: ['news', 'skit', 'cctv', 'dialogue'],
  police: ['jail', 'khakee', 'skit', 'cctv', 'trouble'],
  jail: ['jail', 'khatola', 'gangster', 'badass']
};

export function tokenizeText(text = '') {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function expandQueryTokens(tokens) {
  const expanded = new Set();
  for (const t of tokens) {
    const syns = TOKEN_SYNONYMS[t];
    if (!syns) continue;
    for (const s of syns) expanded.add(s);
  }
  return [...expanded];
}

export function scoreAssetQuery(item, rawQuery, { category = '' } = {}) {
  const q = (rawQuery || '').trim().toLowerCase();
  const nameLower = item.name.toLowerCase();
  const folderLower = item.folder.toLowerCase();

  let penalty = 0;
  if (category === 'songs') {
    if (nameLower.includes('_dupe_v2')) penalty -= 50;
    if (nameLower.includes('_48k_v2')) penalty -= 15;
  } else if (category === 'stickers') {
    if (/^background_/.test(nameLower)) penalty -= 60;
  }

  if (!q) return { score: 1 + penalty, directHits: [], synonymHits: [] };

  const tokens = tokenizeText(q);
  if (tokens.length === 0) return { score: 0, directHits: [], synonymHits: [] };

  const slugQ = tokens.join('_');
  const nameNoExt = nameLower.replace(/\.[a-z0-9]+$/, '');
  const nameTokens = tokenizeText(nameNoExt);
  const nameTokenSet = new Set(nameTokens);
  const folderTokens = new Set(tokenizeText(folderLower));

  let score = 0;
  const directHits = [];
  const synonymHits = [];
  const scoredNameTokens = new Set();

  if (nameNoExt.includes(q) || (slugQ.length >= 3 && nameNoExt.includes(slugQ))) {
    score += 60;
  }

  for (const qt of tokens) {
    if (nameTokenSet.has(qt)) {
      score += 20;
      directHits.push(qt);
      scoredNameTokens.add(qt);
    } else if (qt.length >= 3) {
      const partial = nameTokens.find(nt => nt.includes(qt));
      if (partial) {
        score += 12;
        directHits.push(qt);
        scoredNameTokens.add(partial);
      } else if (folderTokens.has(qt)) {
        score += 4;
        directHits.push(qt);
      }
    } else if (folderTokens.has(qt)) {
      score += 3;
      directHits.push(qt);
    }
  }

  if (directHits.length > 0) {
    score += Math.round((directHits.length / tokens.length) * 25);
    if (directHits.length === tokens.length) {
      score += 25;
    }
  }

  const expanded = expandQueryTokens(tokens);
  for (const syn of expanded) {
    if (nameTokenSet.has(syn) && !scoredNameTokens.has(syn)) {
      score += 6;
      synonymHits.push(syn);
      scoredNameTokens.add(syn);
    } else if (syn.length >= 4) {
      const partial = nameTokens.find(nt => nt.includes(syn) && !scoredNameTokens.has(nt));
      if (partial) {
        score += 4;
        synonymHits.push(syn);
        scoredNameTokens.add(partial);
      }
    }
  }

  if (score <= 0) return { score: 0, directHits: [], synonymHits: [] };
  return { score: score + penalty, directHits, synonymHits };
}

/**
 * Recursively scan user's local device folders (/sdcard/A1 Memes, /sdcard/Insta Music, /sdcard/Editing/*, Downloads, Fonts).
 */
export function scanLocalAssets({
  category = 'all',
  query = '',
  limit = 100,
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
      items = items
        .map(it => {
          const match = scoreAssetQuery(it, q, { category: cat });
          return { ...it, _score: match.score, _directHits: match.directHits, _synonymHits: match.synonymHits };
        })
        .filter(it => it._score > 0);
      items.sort((a, b) =>
        (b._score - a._score) ||
        (a.dirRank - b.dirRank) ||
        ((b.priority ? 1 : 0) - (a.priority ? 1 : 0)) ||
        (b.mtimeMs - a.mtimeMs)
      );
    } else if (sortBy === 'newest' || cat === 'downloads') {
      items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    } else {
      items.sort((a, b) =>
        (scoreAssetQuery(b, '', { category: cat }).score - scoreAssetQuery(a, '', { category: cat }).score) ||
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
        sizeKB: Math.round(it.sizeBytes / 1024),
        ...(q ? { score: it._score } : {})
      }))
    };
  }

  return output;
}

/**
 * Pick a matching or cutout-prioritized asset path from local phone folders.
 */
export function pickLocalAsset({ category, query = '' }) {
  const q = (query || '').trim();
  if (q.toLowerCase() === 'none') return null;

  const scanned = scanLocalAssets({ category, query: q, limit: 100 });
  let list = scanned[category]?.items || [];
  if (list.length === 0) return null;
  if (q) return list[0];

  if (category === 'songs') {
    const primary = list.filter(it => !/_dupe_v2|_48k_v2/i.test(it.name));
    if (primary.length > 0) list = primary;
  } else if (category === 'stickers') {
    const cutouts = list.filter(it => !/^background_/i.test(it.name));
    if (cutouts.length > 0) list = cutouts;
  }

  const idx = Math.floor(Math.random() * Math.min(list.length, 15));
  return list[idx];
}
