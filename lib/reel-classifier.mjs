export const REEL_TYPE_PROFILES = {
  funny_comedy: {
    id: 'funny_comedy',
    label: 'Hinglish Comedy / Funny Meme',
    defaultEmoji: 'joy',
    songMoods: ['comedy', 'skit', 'roast', 'dhappa'],
    strictConflictTags: [],
    stickerBoostTags: ['laugh', 'laughing', 'happy', 'smile', 'grin', 'giggling', 'smirk', 'awkward'],
    stickerPenaltyTags: ['withered', 'depressed', 'injured'],
    seoTone: 'comedy'
  },
  emotional_sad: {
    id: 'emotional_sad',
    label: 'Emotional / Heartbreak / Deep Feels',
    defaultEmoji: 'sob',
    songMoods: ['sad', 'heartbreak', 'emotional', 'pain', 'yearning', 'sufi', 'violin', 'tragic'],
    strictConflictTags: ['party', 'bhangra', 'dhol', 'comedy', 'funny', 'dhappa', 'brainrot', 'rave', 'skit', 'meme', 'flirt', 'lassi'],
    stickerBoostTags: ['crying', 'tears', 'sad', 'broken', 'depressed', 'withered', 'hollow', 'tired', 'injured', 'smoking'],
    stickerPenaltyTags: ['laugh', 'laughing', 'happy', 'cheese', 'evil', 'creepy', 'giggling', 'excited', 'thumbs'],
    seoTone: 'emotional_sad'
  },
  wholesome_heartwarming: {
    id: 'wholesome_heartwarming',
    label: 'Wholesome / Kindness / Heartwarming',
    defaultEmoji: 'flushed',
    songMoods: ['wholesome', 'cute', 'emotional', 'acoustic', 'mother', 'soft', 'happy'],
    strictConflictTags: ['brainrot', 'phonk', 'menace', 'gangster', 'roast', 'diss', 'threat', 'chaos', 'evil', 'dark'],
    stickerBoostTags: ['hearts', 'warm', 'smile', 'smiling', 'hug', 'peaceful', 'soft', 'cute', 'blushing', 'namaste', 'salute'],
    stickerPenaltyTags: ['evil', 'creepy', 'cringe', 'angry', 'annoyed', 'argument'],
    seoTone: 'wholesome'
  },
  couple_romantic: {
    id: 'couple_romantic',
    label: 'Romantic / Crush / Couple Feels',
    defaultEmoji: 'flushed',
    songMoods: ['romantic', 'crush', 'love', 'couple', 'cute', 'sufi', 'pyaar'],
    strictConflictTags: ['brainrot', 'chaos', 'gangster', 'roast', 'menace', 'phonk', 'threat'],
    stickerBoostTags: ['hearts', 'blushing', 'shy', 'cute', 'flowers', 'hug', 'smiling', 'warm', 'pink', 'red'],
    stickerPenaltyTags: ['evil', 'creepy', 'angry', 'withered', 'depressed', 'police'],
    seoTone: 'romantic'
  },
  sigma_motivation: {
    id: 'sigma_motivation',
    label: 'Sigma / Comeback / Mindset & Hustle',
    defaultEmoji: 'hundred',
    songMoods: ['sigma', 'comeback', 'motivation', 'glowup', 'phonk', 'gym', 'villain', 'epic'],
    strictConflictTags: ['comedy', 'bhangra', 'flirt', 'cute', 'skit', 'lassi'],
    stickerBoostTags: ['gigachad', 'chad', 'crown', 'sunglasses', 'tuxedo', 'stoic', 'calm', 'confident', 'smug', 'proud'],
    stickerPenaltyTags: ['crying', 'awkward', 'cheese', 'shy', 'blushing', 'giggling'],
    seoTone: 'sigma'
  },
  savage_roast: {
    id: 'savage_roast',
    label: 'Savage Roast / Attitude / Comeback',
    defaultEmoji: 'smirk',
    songMoods: ['roast', 'savage', 'attitude', 'swag', 'dhappa', 'gangster'],
    strictConflictTags: ['sad', 'heartbreak', 'yearning', 'tragic', 'depressed'],
    stickerBoostTags: ['smirk', 'smug', 'unimpressed', 'sunglasses', 'evil', 'creepy', 'tuxedo', 'confident'],
    stickerPenaltyTags: ['crying', 'depressed', 'withered', 'shy', 'blushing'],
    seoTone: 'roast'
  },
  shock_twist: {
    id: 'shock_twist',
    label: 'Unexpected Twist / Plot Reveal',
    defaultEmoji: 'mindblown',
    songMoods: ['dhappa', 'twist', 'suspense', 'skit', 'epic', 'dramatic'],
    strictConflictTags: [],
    stickerBoostTags: ['awkward', 'cringe', 'stressed', 'sweating', 'blank', 'stare', 'unimpressed', 'smirk'],
    stickerPenaltyTags: [],
    seoTone: 'twist'
  },
  relatable_daily: {
    id: 'relatable_daily',
    label: 'Relatable Daily Life / Office / Hostel',
    defaultEmoji: 'joy',
    songMoods: ['comedy', 'skit', 'chill', 'yaari', 'roast'],
    strictConflictTags: [],
    stickerBoostTags: ['tired', 'office', 'coffee', 'gaming', 'awkward', 'cringe', 'unimpressed', 'laugh', 'smile'],
    stickerPenaltyTags: [],
    seoTone: 'relatable'
  }
};

const MOOD_ALIAS_TO_REEL_TYPE = {
  emotional: 'emotional_sad',
  sad: 'emotional_sad',
  heartbreak: 'emotional_sad',
  pain: 'emotional_sad',
  tragic: 'emotional_sad',
  depressed: 'emotional_sad',
  emotional_sad: 'emotional_sad',
  wholesome: 'wholesome_heartwarming',
  heartwarming: 'wholesome_heartwarming',
  wholesome_heartwarming: 'wholesome_heartwarming',
  kindness: 'wholesome_heartwarming',
  romantic: 'couple_romantic',
  love: 'couple_romantic',
  crush: 'couple_romantic',
  couple_romantic: 'couple_romantic',
  sigma: 'sigma_motivation',
  motivation: 'sigma_motivation',
  comeback: 'sigma_motivation',
  gym: 'sigma_motivation',
  sigma_motivation: 'sigma_motivation',
  roast: 'savage_roast',
  savage: 'savage_roast',
  attitude: 'savage_roast',
  gangster: 'savage_roast',
  savage_roast: 'savage_roast',
  twist: 'shock_twist',
  dhappa: 'shock_twist',
  shock: 'shock_twist',
  shock_twist: 'shock_twist',
  relatable: 'relatable_daily',
  relatable_daily: 'relatable_daily',
  yaari: 'relatable_daily',
  comedy: 'funny_comedy',
  funny: 'funny_comedy',
  funny_comedy: 'funny_comedy'
};

const FAMILY_SAFE_RE = /\b(baby|toddler|kid|kids|child|children|baccha|bacha|bachi|bachpan|cute|innocent|wholesome|puppy|kitten|pet|dog|cat|parent|mother|father|maa|papa|mummy|dadi|dada|nani|nana|school|kindness)\b/i;
const LIFE_REALITY_SAD_RE = /\b(poor|poverty|gareeb|garib|majboor|majboori|labour|labor|majdoor|mazdoor|bachpan|child|children|kid|kids|school|khilone|toys|stone|patthar|roadside|barefoot|parent|mother|father|maa|baap|elderly|buzurg|hunger|bhukh|struggle|orphan)\b/i;
const ROMANTIC_OR_BREAKUP_RE = /\b(ex|breakup|bf|gf|crush|pyaar|ishq|mohabbat|bewafa|dhokha|couple|propose|date|husband|wife|biwi|pati|shaadi)\b/i;

export function classifyReelType({
  reelType = '',
  mood = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  keywords = [],
  transcript = '',
  emoji = ''
} = {}) {
  const combined = [
    captionText,
    topic,
    videoSummary,
    transcript,
    Array.isArray(keywords) ? keywords.join(' ') : keywords
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const familySafe = FAMILY_SAFE_RE.test(combined);
  const hasLifeRealitySad = LIFE_REALITY_SAD_RE.test(combined);
  const hasRomanticBreakup = ROMANTIC_OR_BREAKUP_RE.test(combined);

  const attachSafety = (profile, source) => {
    const isNonRomanticSad = profile.id === 'emotional_sad' && (familySafe || (hasLifeRealitySad && !hasRomanticBreakup));
    const finalProfile = isNonRomanticSad
      ? {
          ...profile,
          subTone: 'sad_life_reality',
          songMoods: ['sad', 'emotional', 'pain', 'violin', 'sufi', 'mother', 'tragic'],
          strictConflictTags: [...new Set([...(profile.strictConflictTags || []), 'heartbreak', 'breakup', 'crush', 'romantic', 'flirt', 'dhokha', 'bewafa'])]
        }
      : {
          ...profile,
          subTone: profile.id === 'emotional_sad' ? 'sad_heartbreak' : profile.id
        };
    return {
      ...finalProfile,
      source,
      familySafe,
      allowExplicitTracks: source === 'explicit' && profile.id === 'savage_roast' && !familySafe
    };
  };

  const explicitKey = String(reelType || mood || '').trim().toLowerCase();
  if (explicitKey && MOOD_ALIAS_TO_REEL_TYPE[explicitKey]) {
    const id = MOOD_ALIAS_TO_REEL_TYPE[explicitKey];
    return attachSafety(REEL_TYPE_PROFILES[id], 'explicit');
  }

  const emo = String(emoji || '').toLowerCase();

  if (
    /\b(emotional|sad|dukhi|rona|cry|crying|tears|aansu|heartbreak|dhokha|bewafa|broken|akela|lonely|pain|dard|miss\s+you|lost|orphan|poor|majboor|struggle|sacrifice|maa\s+baap|papa\s+ki\s+mehnat|baba)\b/.test(combined) ||
    emo === 'sob' || emo === 'brokenheart'
  ) {
    return attachSafety(REEL_TYPE_PROFILES.emotional_sad, 'inferred');
  }

  if (/\b(wholesome|kind|kindness|help|helping|humanity|insaniyat|bless|blessing|pure\s+soul|smile\s+on\s+face|proud\s+moment|respect|salute)\b/.test(combined)) {
    return attachSafety(REEL_TYPE_PROFILES.wholesome_heartwarming, 'inferred');
  }

  if (
    /\b(crush|pyaar|ishq|mohabbat|romantic|couple|propose|date|dil\s+se|patana|wifey|husband)\b/.test(combined) ||
    emo === 'flushed' || emo === 'drool'
  ) {
    return attachSafety(REEL_TYPE_PROFILES.couple_romantic, 'inferred');
  }

  if (
    /\b(sigma|comeback|motivation|grind|hustle|discipline|gym|workout|focus|success|billionaire|aura|villain\s+arc|glowup)\b/.test(combined) ||
    emo === 'hundred'
  ) {
    return attachSafety(REEL_TYPE_PROFILES.sigma_motivation, 'inferred');
  }

  if (
    /\b(roast|savage|beizzati|aukat|insult|attitude|badmas|gangster|swag|thug|burn)\b/.test(combined) ||
    emo === 'smirk' || emo === 'clown'
  ) {
    return attachSafety(REEL_TYPE_PROFILES.savage_roast, 'inferred');
  }

  if (
    /\b(twist|dhappa|plot\s+twist|unexpected|wait\s+for\s+end|end\s+tak|scam|prank|caught)\b/.test(combined) ||
    emo === 'mindblown'
  ) {
    return attachSafety(REEL_TYPE_PROFILES.shock_twist, 'inferred');
  }

  if (/\b(office|corporate|salary|monday|college|exam|hostel|mummy|papa|ghar|middle\s+class|relatable|subah|zindagi)\b/.test(combined)) {
    return attachSafety(REEL_TYPE_PROFILES.relatable_daily, 'inferred');
  }

  return attachSafety(REEL_TYPE_PROFILES.funny_comedy, 'default');
}

const HINDI_LANG_CODES = new Set(['hi', 'hindi', 'hinglish', 'ur', 'urdu']);
const HINGLISH_MARKERS_RE = /\b(kya|hai|hain|nahi|nhi|bhai|yaar|acha|accha|arey|arre|dekho|sun|suno|karo|mat|toh|mein|hum|tum|aap|kaise|kyu|kyon|bohot|bahut|batao|samjhe|mera|tera|uska|idhar|udhar|chup|paisa|ghar|mummy|papa|zindagi|dil|pyaar)\b/i;

/**
 * Decide audio handling rule per creator workflow:
 * - Hindi/Hinglish spoken dialogue -> keep original speech (1.0) + soft ducked BGM bed ('hindi_dialogue_bgm')
 * - English / Tamil / Telugu / non-Hindi or silent -> mute original 100% + full beat-synced song ('mute_music_only')
 */
export function decideAudioMode({
  requestedAudioMode = 'auto',
  muteOriginal = undefined,
  spokenLanguage = '',
  transcript = '',
  hasAudio = true
} = {}) {
  const reqMode = String(requestedAudioMode || 'auto').trim().toLowerCase();
  if (reqMode && reqMode !== 'auto') {
    if (reqMode === 'hindi_dialogue_bgm') {
      return { audioMode: 'hindi_dialogue_bgm', muteOriginal: false, duckSong: true, songVolume: 0.28, origVolume: 1.05, reason: 'explicit_hindi_dialogue_bgm' };
    }
    if (reqMode === 'original_only') {
      return { audioMode: 'original_only', muteOriginal: false, duckSong: false, songVolume: 0, origVolume: 1.0, reason: 'explicit_original_only' };
    }
    if (reqMode === 'mute_music_only') {
      return { audioMode: 'mute_music_only', muteOriginal: true, duckSong: false, songVolume: 0.96, origVolume: 0, reason: 'explicit_mute_music_only' };
    }
  }

  if (!hasAudio) {
    return { audioMode: 'mute_music_only', muteOriginal: true, duckSong: false, songVolume: 0.96, origVolume: 0, reason: 'no_source_audio_stream' };
  }

  const lang = String(spokenLanguage || '').trim().toLowerCase();
  const hasHinglishTranscript = /[\u0900-\u097F]/.test(transcript) || HINGLISH_MARKERS_RE.test(transcript);

  if (lang) {
    const isHindi = HINDI_LANG_CODES.has(lang) || (lang === 'en' && hasHinglishTranscript);
    if (isHindi) {
      return {
        audioMode: 'hindi_dialogue_bgm',
        muteOriginal: false,
        duckSong: true,
        songVolume: 0.28,
        origVolume: 1.05,
        reason: `detected_hindi_speech(${lang})`
      };
    }
    return {
      audioMode: 'mute_music_only',
      muteOriginal: true,
      duckSong: false,
      songVolume: 0.96,
      origVolume: 0,
      reason: `muted_non_hindi_audio(${lang})`
    };
  }

  if (muteOriginal === false) {
    return {
      audioMode: 'hindi_dialogue_bgm',
      muteOriginal: false,
      duckSong: true,
      songVolume: 0.28,
      origVolume: 1.05,
      reason: 'caller_preserved_original_audio'
    };
  }

  return {
    audioMode: 'mute_music_only',
    muteOriginal: true,
    duckSong: false,
    songVolume: 0.96,
    origVolume: 0,
    reason: 'default_muted_music_only'
  };
}
