import { existsSync } from 'node:fs';
import { scanLocalAssets, scoreAssetQuery, tokenizeText } from '../local_assets.mjs';

const EMOJI_REACTION_MAP = {
  joy: ['laugh', 'laughing', 'happy', 'smile', 'grin', 'smirk', 'excited', 'giggling'],
  laugh: ['laugh', 'laughing', 'happy', 'smile', 'grin', 'giggling'],
  cry: ['crying', 'tears', 'sad', 'broken', 'withered', 'depressed', 'tired'],
  sob: ['crying', 'tears', 'sad', 'broken', 'withered', 'depressed', 'hollow'],
  heart_eyes: ['hearts', 'smiling', 'blushing', 'shy', 'cute', 'hug', 'warm', 'flowers'],
  crush: ['hearts', 'blushing', 'shy', 'cute', 'flowers', 'smiling'],
  love: ['hearts', 'hug', 'blushing', 'shy', 'cute', 'warm', 'smiling'],
  fire: ['sunglasses', 'smirk', 'smug', 'gigachad', 'crown', 'tuxedo', 'confident'],
  sunglasses: ['sunglasses', 'smug', 'smirk', 'tuxedo', 'calm', 'confident', 'cool', 'gigachad'],
  skull: ['evil', 'creepy', 'grin', 'blank', 'stare', 'withered', 'cringe'],
  mindblown: ['awkward', 'stressed', 'sweating', 'blank', 'stare', 'dramatic'],
  shock: ['awkward', 'cringe', 'disappointed', 'sweating', 'stressed', 'blank'],
  sweat: ['awkward', 'cringe', 'cheese', 'sweating', 'stressed', 'tired'],
  angry: ['angry', 'annoyed', 'argument', 'police', 'serious', 'evil'],
  rage: ['angry', 'annoyed', 'argument', 'evil', 'creepy'],
  clown: ['joker', 'awkward', 'cheese', 'cringe', 'evil', 'creepy'],
  money: ['tuxedo', 'suit', 'smug', 'smirk', 'confident', 'crown'],
  broken_heart: ['broken', 'sad', 'crying', 'tears', 'smoking', 'withered', 'depressed'],
  pray: ['namaste', 'salute', 'respect', 'calm', 'peaceful'],
  hundred: ['gigachad', 'chad', 'crown', 'tuxedo', 'confident', 'salute']
};

const MOOD_REACTION_MAP = {
  comedy: ['laugh', 'laughing', 'happy', 'smile', 'grin', 'giggling', 'smirk', 'awkward'],
  funny: ['laugh', 'laughing', 'happy', 'smile', 'grin', 'giggling', 'smirk', 'awkward'],
  roast: ['smirk', 'smug', 'unimpressed', 'evil', 'creepy', 'angry', 'annoyed', 'argument'],
  savage: ['smirk', 'smug', 'sunglasses', 'tuxedo', 'calm', 'confident'],
  dhappa: ['smirk', 'smug', 'grin', 'evil', 'unimpressed', 'awkward'],
  sad: ['crying', 'tears', 'sad', 'broken', 'depressed', 'withered', 'hollow', 'tired', 'smoking'],
  heartbreak: ['broken', 'sad', 'crying', 'tears', 'smoking', 'depressed', 'withered'],
  romantic: ['hearts', 'blushing', 'shy', 'cute', 'smiling', 'hug', 'flowers', 'warm', 'soft'],
  crush: ['shy', 'blushing', 'hearts', 'cute', 'flowers', 'smiling'],
  wholesome: ['cute', 'hearts', 'warm', 'smile', 'hug', 'peaceful', 'soft'],
  sigma: ['gigachad', 'chad', 'crown', 'sunglasses', 'tuxedo', 'stoic', 'calm', 'confident', 'smug'],
  gangster: ['sunglasses', 'tuxedo', 'suit', 'smug', 'gigachad', 'crown', 'confident'],
  attitude: ['sunglasses', 'smirk', 'smug', 'unimpressed', 'calm', 'confident'],
  yaari: ['bro', 'hug', 'salute', 'respect', 'laugh', 'happy', 'thumbs'],
  chill: ['chill', 'calm', 'peaceful', 'coffee', 'sunset', 'soft', 'smoking'],
  chaos: ['evil', 'creepy', 'grin', 'angry', 'argument', 'blank', 'stare'],
  relatable: ['tired', 'office', 'coffee', 'gaming', 'awkward', 'cringe', 'unimpressed', 'blank']
};

function inferReactionTags({ emoji = '', mood = '', captionText = '', videoSummary = '', topic = '', keywords = [] } = {}) {
  const weights = new Map();
  const addTag = (tag, w) => weights.set(tag, (weights.get(tag) || 0) + w);

  const emojiTags = EMOJI_REACTION_MAP[String(emoji || '').toLowerCase()] || [];
  for (const t of emojiTags) addTag(t, 8);

  const moodTags = MOOD_REACTION_MAP[String(mood || '').toLowerCase()] || [];
  for (const t of moodTags) addTag(t, 9);

  const fullText = [
    captionText,
    videoSummary,
    topic,
    ...(Array.isArray(keywords) ? keywords : [])
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(sad|cry|rona|dukhi|dhokha|breakup|heartbreak|pain|alone|lonely|depress|tired|thak|fail|gaya|lost)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.sad) addTag(t, 10);
  }
  if (/\b(love|pyaar|crush|bf|gf|couple|hug|cute|wife|husband|shadi|shaadi|blush|dil)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.romantic) addTag(t, 10);
  }
  if (/\b(sigma|attitude|boss|swag|chad|king|gangster|badmas|comeback|gym|grind|aura)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.sigma) addTag(t, 10);
  }
  if (/\b(roast|savage|insult|beizzati|aukat|chup|dhappa|twist|plot)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.roast) addTag(t, 10);
  }
  if (/\b(awkward|cringe|caught|pakda|mummy|papa|teacher|boss|interview|office|exam|panic|stress)\b/.test(fullText)) {
    for (const t of ['awkward', 'cringe', 'cheese', 'stressed', 'sweating', 'unimpressed', 'tired', 'office']) {
      addTag(t, 9);
    }
  }
  if (/\b(angry|gussa|kalesh|fight|lafda|police|thana)\b/.test(fullText)) {
    for (const t of ['angry', 'annoyed', 'argument', 'police', 'serious', 'evil']) addTag(t, 10);
  }
  if (/\b(friend|dost|bhai|yaar|squad|bro|bhaichara)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.yaari) addTag(t, 10);
  }
  if (/\b(funny|comedy|hasna|laugh|joke|meme|mazaak|lol|haha)\b/.test(fullText)) {
    for (const t of MOOD_REACTION_MAP.comedy) addTag(t, 8);
  }

  // Also include concrete English tokens directly in case filename mentions character/props (e.g. "gaming", "coffee", "spiderman", "phone")
  const tokens = tokenizeText(fullText);
  for (const tk of tokens) {
    if (tk.length >= 4 && !/^(meme|video|wait|what|with|that|this|from|have|your|when|then|into)$/.test(tk)) {
      addTag(tk, 5);
    }
  }

  return weights;
}

/**
 * Recommend & pick varied background-removed reaction PNGs from /sdcard/A1 Memes/Memes Images,
 * matching video mood/context while strictly rotating past recently used cutouts.
 */
export function resolveStickerForReel({
  stickerPath = null,
  stickerQuery = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = 'joy',
  songMood = '',
  excludeStickers = []
} = {}) {
  const q = String(stickerQuery || '').trim();
  if (
    String(stickerPath || '').trim().toLowerCase() === 'none' ||
    q.toLowerCase() === 'none'
  ) {
    return { stickerPath: null, method: 'disabled', matchedReasons: [], excludedRecentCount: 0, alternatives: [] };
  }

  if (stickerPath && existsSync(stickerPath)) {
    return {
      stickerPath,
      method: 'explicit_path',
      matchedReasons: ['explicit_path'],
      excludedRecentCount: 0,
      alternatives: []
    };
  }

  const scanned = scanLocalAssets({ category: 'stickers', limit: 250 });
  let items = (scanned.stickers?.items || []).filter(it => !/^(background|logo)_/i.test(it.name));
  if (items.length === 0) {
    return { stickerPath: null, method: 'no_stickers_found', matchedReasons: [], excludedRecentCount: 0, alternatives: [] };
  }

  const excludedSet = new Set(
    (Array.isArray(excludeStickers) ? excludeStickers : []).map(s => String(s || '').toLowerCase())
  );

  let freshItems = excludedSet.size > 0
    ? items.filter(it => !excludedSet.has(it.name.toLowerCase()) && !excludedSet.has(it.path.toLowerCase()))
    : items;

  const excludedApplied = items.length - freshItems.length;
  // Never starve the pool if all 92 were somehow exhausted; recycle oldest by falling back only when fresh is empty
  if (freshItems.length === 0) freshItems = items;

  const tagWeights = inferReactionTags({ emoji, mood: songMood, captionText, videoSummary, topic, keywords });

  const scored = freshItems.map(it => {
    const nameLower = it.name.toLowerCase().replace(/\.[a-z0-9]+$/, '');
    const tokens = new Set(tokenizeText(nameLower));
    const reasons = [];

    let queryScore = 0;
    let directHits = 0;
    if (q) {
      const m = scoreAssetQuery({ name: it.name, folder: it.folder }, q, { category: 'stickers' });
      queryScore = m.score;
      directHits = m.directHits.length;
      if (m.directHits.length > 0) reasons.push(`query:${m.directHits.join('+')}`);
      else if (m.synonymHits.length > 0) reasons.push(`synonym:${m.synonymHits.slice(0, 3).join('+')}`);
    }

    let contextScore = 0;
    const contextHits = [];
    for (const [tag, w] of tagWeights.entries()) {
      if (tokens.has(tag)) {
        contextScore += w;
        contextHits.push(tag);
      }
    }
    if (contextHits.length > 0) {
      reasons.push(`reaction:${contextHits.slice(0, 4).join('+')}`);
    }

    const totalScore = q
      ? (queryScore * 2) + Math.round(contextScore * 0.5)
      : contextScore;

    return {
      ...it,
      totalScore,
      queryScore,
      directHits,
      contextScore,
      reasons
    };
  });

  // Sort strictly by relevance score, breaking exact score ties RANDOMLY so no single actor/filename dominates!
  scored.sort((a, b) => (b.totalScore - a.totalScore) || (Math.random() - 0.5));

  // If explicit query matches only a specific character not in fresh (e.g. only 1 file exists for "modi"), allow that 1 match
  let poolCandidates = scored;
  if (q && scored[0].queryScore === 0) {
    const fullQueryHits = items
      .map(it => ({ ...it, m: scoreAssetQuery({ name: it.name, folder: it.folder }, q, { category: 'stickers' }) }))
      .filter(x => x.m.score > 0)
      .sort((a, b) => b.m.score - a.m.score);
    if (fullQueryHits.length === 1) {
      const exact = fullQueryHits[0];
      return {
        stickerPath: exact.path,
        method: 'explicit_unique_character_query',
        matchedReasons: [`query:${exact.m.directHits.join('+')}`],
        excludedRecentCount: excludedApplied,
        alternatives: []
      };
    }
  }

  const bestScore = poolCandidates[0]?.totalScore || 0;
  let selectionPool;
  let method;

  if (bestScore > 0) {
    // Take top scoring band so different actors/characters with the same reaction expression share slots evenly!
    const threshold = Math.max(1, bestScore - 10);
    const band = poolCandidates.filter(c => c.totalScore >= threshold);
    selectionPool = band.slice(0, Math.min(12, band.length));
    method = q && poolCandidates[0].queryScore > 0 ? 'query_rotated' : 'context_rotated';
  } else {
    // Pure fair uniform random sample across ALL fresh cutouts in Memes Images!
    selectionPool = poolCandidates;
    method = 'full_vault_random_rotated';
  }

  const chosen = selectionPool[Math.floor(Math.random() * selectionPool.length)];
  const alternatives = poolCandidates
    .filter(c => c.path !== chosen.path)
    .slice(0, 4)
    .map(c => ({ stickerName: c.name, score: c.totalScore, reasons: c.reasons }));

  return {
    stickerPath: chosen.path,
    method,
    matchedReasons: chosen.reasons,
    excludedRecentCount: excludedApplied,
    alternatives
  };
}
