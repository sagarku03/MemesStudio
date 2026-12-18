import { existsSync } from 'node:fs';
import { scanLocalAssets, scoreAssetQuery, tokenizeText } from '../local_assets.mjs';
import { getCachedSongDrop, selectDropForTwist, computeBeatSyncAlignment } from './beat-sync.mjs';
import { classifyReelType } from './reel-classifier.mjs';

const EMOJI_MOOD_MAP = {
  joy: ['comedy', 'roast', 'skit', 'dhappa', 'party', 'bhangra'],
  clown: ['roast', 'dhappa', 'comedy', 'savage', 'skit'],
  sob: ['sad', 'heartbreak', 'emotional', 'pain', 'tragic', 'yearning'],
  brokenheart: ['heartbreak', 'betrayal', 'sad', 'dhokha', 'pain', 'emotional'],
  fire: ['swag', 'gangster', 'boss', 'entry', 'flex', 'sigma', 'hype'],
  devil: ['villain', 'gangster', 'menace', 'savage', 'dark', 'boss'],
  smirk: ['attitude', 'swag', 'flex', 'flirt', 'roast', 'sigma'],
  skull: ['chaos', 'brainrot', 'roast', 'savage', 'twist', 'crazy'],
  mindblown: ['twist', 'chaos', 'epic', 'goosebumps', 'crazy'],
  drool: ['romantic', 'crush', 'flirt', 'cute'],
  flushed: ['romantic', 'crush', 'cute', 'wholesome', 'shy'],
  money: ['flex', 'luxury', 'drip', 'car', 'rich', 'swag'],
  hundred: ['sigma', 'motivation', 'comeback', 'yaari', 'loyalty'],
  eyes: ['twist', 'skit', 'cctv', 'suspense', 'flirt']
};

const EXPLICIT_OR_VULGAR_TRACK_RE = /(sad_gaana_dhappa_twist|galat_karam|hit_em_up|mafia_bhartiya|uddaa_punjab|triple_og|chambal_ke_dakku|raat_ke_shikari|russian_bandana|daru_badnaam|balka_ki_maa)/i;
const CLEAN_AVOID_TOKENS = new Set(['roast', 'diss', 'menace', 'threat', 'psycho', 'brainrot', 'theka', 'daru', 'gangster', 'mafia', 'dakku']);
const ROMANTIC_OR_BREAKUP_TRACK_TOKENS = new Set(['heartbreak', 'breakup', 'dhokha', 'bewafa', 'jhuthi', 'crush', 'romantic', 'flirt', 'pyaar', 'ishq', 'couple']);

const CONTEXT_ARCHETYPE_RULES = [
  {
    re: /\b(baby|toddler|kid|kids|child|baccha|bacha|bachi|cute|innocent|puppy|kitten|pet)\b/i,
    tags: ['cute', 'happy', 'innocent', 'wholesome', 'smile', 'dance', 'party'],
    label: 'cute/baby-wholesome'
  },
  {
    re: /\b(dhappa|twist|prank|scam|fake|plot|bewakoof|popat|kat gaya|katega)\b/i,
    tags: ['dhappa', 'twist', 'roast', 'skit', 'comedy'],
    label: 'twist/dhappa'
  },
  {
    re: /\b(mummy|maa|mata|papa|pitaji|ghar|kitchen|sabzi|machli|lassi|doodh|rishtedar|family|chappal)\b/i,
    tags: ['comedy', 'skit', 'lassi', 'roast', 'wholesome', 'mother'],
    label: 'desi-family-comedy'
  },
  {
    re: /\b(dhokha|bewafa|betrayal|cheat|jhuthi|ex|breakup|block|ignored|ghosted|left)\b/i,
    tags: ['betrayal', 'heartbreak', 'sad', 'dhokha', 'savage', 'emotional'],
    label: 'breakup/betrayal'
  },
  {
    re: /\b(sad|dukhi|rona|cry|tears|lonely|alone|pain|dard|akela|miss|yaad|sorry|tragic)\b/i,
    tags: ['sad', 'heartbreak', 'emotional', 'pain', 'lonely', 'yearning'],
    label: 'sad/emotional'
  },
  {
    re: /\b(crush|pyaar|ishq|love|gf|bf|couple|date|cute|smile|shaadi|propose|patana|dil|mohabbat)\b/i,
    tags: ['romantic', 'crush', 'cute', 'wholesome', 'couple', 'flirt'],
    label: 'romantic/crush'
  },
  {
    re: /\b(yaari|dost|dosti|friend|friends|bhaichara|homies|squad|hostel|backbencher|mere\s+bhai|sab\s+bhai)\b/i,
    tags: ['yaari', 'brotherhood', 'friendship', 'loyalty', 'squad', 'villagers'],
    label: 'yaari/brotherhood'
  },
  {
    re: /\b(gangster|badmas|badmashi|gunda|don|mafia|police|jail|thana|fortuner|thar|gaddi|car|boss|entry|aura|king|attitude|swag|power)\b/i,
    tags: ['gangster', 'swag', 'boss', 'entry', 'flex', 'badass', 'attitude', 'fortuner'],
    label: 'gangster/swag-entry'
  },
  {
    re: /\b(gym|workout|comeback|glowup|grind|hustle|success|motivation|discipline|sigma|villain|focus)\b/i,
    tags: ['sigma', 'comeback', 'motivation', 'glowup', 'phonk', 'gym', 'villain'],
    label: 'sigma/comeback'
  },
  {
    re: /\b(party|dance|naach|bhangra|dhol|dj|club|daru|theka|celebrate|celebration|vibe|weekend)\b/i,
    tags: ['party', 'dance', 'bhangra', 'hype', 'dhol', 'groove'],
    label: 'party/bhangra'
  },
  {
    re: /\b(chaos|brainrot|crazy|pagal|kalesh|fight|lafda|mad|insane|wild|unhinged|wtf)\b/i,
    tags: ['chaos', 'crazy', 'brainrot', 'wild', 'psycho', 'extreme', 'rage'],
    label: 'chaos/kalesh'
  },
  {
    re: /\b(roast|beizzati|troll|savage|clown|chhapri|nibba|corporate|office|salary|monday|exam|viva)\b/i,
    tags: ['roast', 'savage', 'comedy', 'skit', 'attitude', 'diss'],
    label: 'roast/relatable'
  },
  {
    re: /\b(shiva|mahadev|bhagwan|mandir|temple|devotional|bhakti|ram|krishna|epic|goosebumps)\b/i,
    tags: ['devotional', 'shiva', 'goosebumps', 'epic', 'cinematic'],
    label: 'devotional/epic'
  },
  {
    re: /\b(news|reporter|breaking|cctv|anchor|viral|trending)\b/i,
    tags: ['news', 'skit', 'cctv', 'dialogue'],
    label: 'news/skit'
  }
];

function inferContextSignal({
  mood = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = '',
  language = ''
} = {}) {
  const combined = [
    mood,
    captionText,
    topic,
    videoSummary,
    Array.isArray(keywords) ? keywords.join(' ') : keywords
  ]
    .filter(Boolean)
    .join(' ');

  const tagWeights = new Map();
  const matchedArchetypes = [];
  const archetypeTagsList = [];

  const addTag = (tag, w) => {
    const clean = String(tag || '').trim().toLowerCase();
    if (!clean) return;
    tagWeights.set(clean, Math.max(tagWeights.get(clean) || 0, w));
  };

  for (const mt of tokenizeText(mood)) {
    addTag(mt, 22);
  }
  if (language && language !== 'any') {
    for (const lt of tokenizeText(language)) addTag(lt, 24);
  }

  for (const rule of CONTEXT_ARCHETYPE_RULES) {
    if (rule.re.test(combined)) {
      matchedArchetypes.push(rule.label);
      archetypeTagsList.push(rule.tags);
      rule.tags.forEach((t, idx) => addTag(t, Math.max(8, 16 - idx * 2)));
    }
  }

  // Also capture specific meaningful keywords from caption/summary (len >= 4) so concrete nouns like "fortuner", "mummy", "ex" boost direct matches
  const directContextNouns = new Set(
    tokenizeText(combined).filter(w => w.length >= 4)
  );

  const emoKey = String(emoji || '').trim().toLowerCase();
  if (EMOJI_MOOD_MAP[emoKey]) {
    EMOJI_MOOD_MAP[emoKey].forEach((t, idx) => addTag(t, Math.max(6, 14 - idx * 2)));
  }

  // Fallback general desi meme comedy/swag baseline when no strong cues exist
  if (tagWeights.size === 0) {
    ['comedy', 'skit', 'swag', 'party'].forEach((t, idx) => addTag(t, 6 - idx));
  }

  return {
    tagWeights,
    matchedArchetypes,
    archetypeTagsList,
    directContextNouns,
    contextQuery: [...tagWeights.keys()].slice(0, 8).join(' ')
  };
}

/**
 * Recommend ranked songs from /sdcard/Insta Music based on query, mood, video context, language, and beat-drop twist timing.
 */
export function recommendSongsForVideo({
  query = '',
  mood = '',
  reelType = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = '',
  language = 'any',
  videoTwistSec = null,
  videoDurationSec = 15,
  excludeSongs = [],
  limit = 5,
  includeDupes = false
} = {}) {
  const q = String(query || '').trim();
  const reelProfile = classifyReelType({ reelType, mood, captionText, videoSummary, topic, keywords, emoji });
  const conflictSet = new Set(reelProfile.strictConflictTags || []);
  const excludedSet = new Set(
    (Array.isArray(excludeSongs) ? excludeSongs : []).map(s => String(s || '').toLowerCase())
  );
  const scanned = scanLocalAssets({ category: 'songs', limit: 250 });
  let tracks = scanned.songs?.items || [];

  if (!includeDupes) {
    const nonDupes = tracks.filter(t => !/_dupe_v2/i.test(t.name));
    if (nonDupes.length > 0) tracks = nonDupes;
  }
  if (excludedSet.size > 0) {
    const fresh = tracks.filter(t => !excludedSet.has(t.name.toLowerCase()) && !excludedSet.has(t.path.toLowerCase()));
    if (fresh.length > 0) tracks = fresh;
  }

  const effectiveMood = [mood, ...(reelProfile.songMoods || [])].filter(Boolean).join(' ');
  const contextSignal = inferContextSignal({
    mood: effectiveMood,
    captionText,
    videoSummary,
    topic,
    keywords,
    emoji,
    language
  });

  const ranked = tracks.map(track => {
    const nameNoExt = track.name.toLowerCase().replace(/\.mp3$/i, '');
    const nameTokens = new Set(tokenizeText(nameNoExt));
    const reasons = [];

    let explicitScore = 0;
    let directHits = [];
    if (q && q.toLowerCase() !== 'auto') {
      const qMatch = scoreAssetQuery(track, q, { category: 'songs' });
      explicitScore = qMatch.score;
      directHits = qMatch.directHits;
      if (qMatch.directHits.length > 0) {
        reasons.push(`query:${qMatch.directHits.join('+')}`);
      } else if (qMatch.synonymHits.length > 0) {
        reasons.push(`synonym:${qMatch.synonymHits.slice(0, 3).join('+')}`);
      }
    }

    let contextScore = 0;
    const contextHits = [];
    // Score each matched archetype once (strongest hit + max +3 tie-breaker) so multi-synonym filenames don't drown other cues
    for (const ruleTags of contextSignal.archetypeTagsList) {
      let bestW = 0;
      let extraHits = 0;
      for (const rt of ruleTags) {
        if (nameTokens.has(rt)) {
          const w = contextSignal.tagWeights.get(rt) || 10;
          if (w > bestW) bestW = w;
          extraHits++;
          if (!contextHits.includes(rt)) contextHits.push(rt);
        }
      }
      if (bestW > 0) {
        contextScore += bestW + Math.min(3, Math.max(0, extraHits - 1) * 1.5);
      }
    }

    // Add direct mood/language/emoji weights not already covered cleanly
    for (const [tag, weight] of contextSignal.tagWeights.entries()) {
      if (nameTokens.has(tag) && !contextHits.includes(tag)) {
        contextScore += weight;
        contextHits.push(tag);
      }
    }

    // Concrete noun overlap from caption/summary (e.g. "fortuner", "dhappa", "jail")
    for (const noun of contextSignal.directContextNouns) {
      if (nameTokens.has(noun)) {
        contextScore += 14;
        if (!contextHits.includes(noun)) contextHits.push(noun);
      }
    }

    if (contextHits.length > 0) {
      reasons.push(`vibe:${contextHits.slice(0, 4).join('+')}`);
    }

    // Quality / duplicate / mood-conflict / explicit-lyrics safety penalties
    let qualityAdj = 0;
    if (/_dupe_v2/i.test(track.name)) qualityAdj -= 50;
    if (/_48k_v2/i.test(track.name)) qualityAdj -= 15;
    if (!reelProfile.allowExplicitTracks && EXPLICIT_OR_VULGAR_TRACK_RE.test(track.name)) {
      qualityAdj -= reelProfile.familySafe ? 250 : 120;
      reasons.push('clean_safety_filtered');
    }
    if (reelProfile.familySafe) {
      let adultTokHits = 0;
      for (const ct of CLEAN_AVOID_TOKENS) {
        if (nameTokens.has(ct)) adultTokHits++;
      }
      if (adultTokHits > 0) {
        qualityAdj -= 90 * adultTokHits;
        reasons.push(`family_safe_guard:-${adultTokHits}`);
      }
    }
    if (reelProfile.subTone === 'sad_life_reality') {
      let romHits = 0;
      for (const rt of ROMANTIC_OR_BREAKUP_TRACK_TOKENS) {
        if (nameTokens.has(rt)) romHits++;
      }
      if (romHits > 0) {
        qualityAdj -= 140 * romHits;
        reasons.push(`non_romantic_sad_guard:-${romHits}`);
      }
    }
    if (conflictSet.size > 0) {
      let conflictHits = 0;
      for (const ct of conflictSet) {
        if (nameTokens.has(ct)) conflictHits++;
      }
      if (conflictHits > 0) {
        qualityAdj -= 80 * conflictHits;
        reasons.push(`mood_conflict:-${conflictHits}`);
      }
    }

    // Beat-drop compatibility bonus from cached RMS drop analysis
    const cachedDrop = getCachedSongDrop(track.path);
    let bestDropSec = cachedDrop ? Number(cachedDrop.bestDropSec) : null;
    let recommendedDropSec = bestDropSec;
    let beatAlignment = null;
    let zeroSilenceFit = null;

    if (cachedDrop && videoTwistSec !== null && videoTwistSec !== undefined) {
      recommendedDropSec = selectDropForTwist(cachedDrop, Number(videoTwistSec));
      beatAlignment = computeBeatSyncAlignment({
        songDropSec: recommendedDropSec,
        videoTwistSec: Number(videoTwistSec),
        videoDurationSec: Number(videoDurationSec) || 15,
        songDurationSec: cachedDrop.durationSec || null
      });
      zeroSilenceFit = beatAlignment.delayMs === 0;
      if (zeroSilenceFit) {
        contextScore += 8;
        reasons.push(`drop@${recommendedDropSec}s`);
      }
    } else if (bestDropSec !== null) {
      reasons.push(`drop@${bestDropSec}s`);
    }

    const totalScore = q && q.toLowerCase() !== 'auto'
      ? (explicitScore * 2) + Math.round(contextScore * 0.5) + qualityAdj
      : contextScore + qualityAdj;

    return {
      songName: track.name,
      songPath: track.path,
      sizeKB: track.sizeKB,
      score: totalScore,
      explicitQueryScore: explicitScore,
      directQueryHits: directHits.length,
      contextScore,
      reasons,
      bestDropSec,
      recommendedDropSec,
      audioStartSec: beatAlignment ? beatAlignment.audioStartSec : null,
      delayMs: beatAlignment ? beatAlignment.delayMs : null,
      zeroSilenceFit
    };
  });

  ranked.sort((a, b) =>
    (b.score - a.score) ||
    (b.explicitQueryScore - a.explicitQueryScore) ||
    (b.contextScore - a.contextScore) ||
    ((b.zeroSilenceFit ? 1 : 0) - (a.zeroSilenceFit ? 1 : 0)) ||
    a.songName.localeCompare(b.songName)
  );

  const safeLimit = Math.max(1, Math.min(25, Number(limit) || 5));
  return {
    totalCatalogSongs: tracks.length,
    detectedArchetypes: contextSignal.matchedArchetypes,
    inferredMoodTags: [...contextSignal.tagWeights.keys()],
    bestSong: ranked[0] || null,
    recommendations: ranked.slice(0, safeLimit)
  };
}

/**
 * Resolve the exact song for renderCapCutStyleReel cleanly across explicit path, query, or automatic context match.
 */
export function resolveSongForReel({
  songPath = null,
  songQuery = '',
  songMood = '',
  reelType = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  emoji = '',
  videoTwistSec = null,
  videoDurationSec = 15,
  excludeSongs = []
} = {}) {
  if (
    String(songPath || '').trim().toLowerCase() === 'none' ||
    String(songQuery || '').trim().toLowerCase() === 'none'
  ) {
    return { songPath: null, method: 'disabled', matchScore: null, matchedReasons: [], alternatives: [] };
  }

  if (songPath && existsSync(songPath)) {
    return {
      songPath,
      method: 'explicit_path',
      matchScore: null,
      matchedReasons: ['explicit_path'],
      alternatives: []
    };
  }

  const q = String(songQuery || '').trim();
  const rec = recommendSongsForVideo({
    query: q,
    mood: songMood,
    reelType,
    captionText,
    videoSummary,
    topic,
    keywords,
    emoji,
    videoTwistSec,
    videoDurationSec,
    excludeSongs,
    limit: 5
  });

  if (!rec.bestSong) {
    return { songPath: null, method: 'no_songs_found', matchScore: 0, matchedReasons: [], alternatives: [] };
  }

  let method = 'auto_context';
  if (q && q.toLowerCase() !== 'auto') {
    method = rec.bestSong.explicitQueryScore > 0 ? 'query_match' : 'query_fallback_context';
  }

  return {
    songPath: rec.bestSong.songPath,
    method,
    matchScore: rec.bestSong.score,
    matchedReasons: rec.bestSong.reasons,
    detectedArchetypes: rec.detectedArchetypes,
    alternatives: rec.recommendations.slice(1, 4).map(r => ({
      songName: r.songName,
      score: r.score,
      reasons: r.reasons
    }))
  };
}
