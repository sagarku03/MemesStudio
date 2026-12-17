import { existsSync } from 'node:fs';
import { scanLocalAssets, scoreAssetQuery, tokenizeText } from '../local_assets.mjs';
import { classifyReelType } from './reel-classifier.mjs';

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

export function recommendStickersForVideo({
  stickerQuery = '',
  reelType = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = 'joy',
  songMood = '',
  excludeStickers = [],
  limit = 5
} = {}) {
  const q = String(stickerQuery || '').trim();
  const scanned = scanLocalAssets({ category: 'stickers', limit: 250 });
  let items = (scanned.stickers?.items || []).filter(it => !/^(background|logo)_/i.test(it.name));
  if (items.length === 0) return { totalStickers: 0, reelType: 'funny_comedy', recommendations: [] };

  const excludedSet = new Set(
    (Array.isArray(excludeStickers) ? excludeStickers : []).map(s => String(s || '').toLowerCase())
  );
  let freshItems = excludedSet.size > 0
    ? items.filter(it => !excludedSet.has(it.name.toLowerCase()) && !excludedSet.has(it.path.toLowerCase()))
    : items;
  if (freshItems.length === 0) freshItems = items;

  const profile = classifyReelType({ reelType, mood: songMood, captionText, videoSummary, topic, keywords, emoji });
  const boostSet = new Set(profile.stickerBoostTags || []);
  const penaltySet = new Set(profile.stickerPenaltyTags || []);
  const tagWeights = inferReactionTags({ emoji, mood: songMood, captionText, videoSummary, topic, keywords });
  for (const bt of boostSet) tagWeights.set(bt, (tagWeights.get(bt) || 0) + 12);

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
    if (contextHits.length > 0) reasons.push(`reaction:${contextHits.slice(0, 4).join('+')}`);

    let conflictPenalty = 0;
    for (const pt of penaltySet) {
      if (tokens.has(pt)) conflictPenalty += 55;
    }
    if (profile.familySafe || profile.id === 'wholesome_heartwarming' || profile.id === 'couple_romantic') {
      if (tokens.has('wojak') || tokens.has('evil') || tokens.has('creepy') || tokens.has('smoking') || tokens.has('beer')) {
        conflictPenalty += 90;
      }
      if (tokens.has('hearts') || tokens.has('smiling') || tokens.has('smile') || tokens.has('warm') || tokens.has('cute')) {
        contextScore += 14;
      }
    }
    if (conflictPenalty > 0) reasons.push(`tone_mismatch:-${conflictPenalty}`);

    const totalScore = (q ? (queryScore * 2) + Math.round(contextScore * 0.5) : contextScore) - conflictPenalty;

    return {
      ...it,
      totalScore,
      queryScore,
      directHits,
      contextScore,
      reasons
    };
  });

  scored.sort((a, b) => (b.totalScore - a.totalScore) || (Math.random() - 0.5));
  return {
    totalStickers: items.length,
    excludedRecentCount: items.length - freshItems.length,
    reelType: profile.id,
    recommendations: scored.slice(0, Math.max(1, Math.min(25, Number(limit) || 5)))
  };
}

/**
 * Recommend & pick varied background-removed reaction PNGs from /sdcard/A1 Memes/Memes Images,
 * matching video mood/context while strictly rotating past recently used cutouts.
 */
export function resolveStickerForReel({
  stickerPath = null,
  stickerQuery = '',
  reelType = '',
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

  const rec = recommendStickersForVideo({
    stickerQuery: q,
    reelType,
    captionText,
    videoSummary,
    topic,
    keywords,
    emoji,
    songMood,
    excludeStickers,
    limit: 25
  });

  let poolCandidates = rec.recommendations;
  if (poolCandidates.length === 0) {
    return { stickerPath: null, method: 'no_stickers_found', matchedReasons: [], excludedRecentCount: 0, alternatives: [] };
  }

  // If explicit unique character query was filtered by recent history, still allow explicit query hit
  if (q && poolCandidates[0].queryScore === 0) {
    const fallbackRec = recommendStickersForVideo({
      stickerQuery: q,
      reelType,
      captionText,
      videoSummary,
      topic,
      keywords,
      emoji,
      songMood,
      excludeStickers: [],
      limit: 5
    });
    const exactHits = fallbackRec.recommendations.filter(x => x.queryScore > 0);
    if (exactHits.length === 1) {
      const exact = exactHits[0];
      return {
        stickerPath: exact.path,
        method: 'explicit_unique_character_query',
        matchedReasons: exact.reasons,
        excludedRecentCount: rec.excludedRecentCount,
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
    // Pure fair uniform random sample across ALL fresh cutouts in Memes Images (avoid negative mood-conflict ones if non-conflicting exist)
    const nonNegative = poolCandidates.filter(c => c.totalScore >= 0);
    selectionPool = nonNegative.length > 0 ? nonNegative : poolCandidates;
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
    excludedRecentCount: rec.excludedRecentCount,
    alternatives
  };
}
