import { writeFileSync } from 'node:fs';
import { classifyReelType } from './lib/reel-classifier.mjs';
import { suggestTopBarCaptions } from './lib/caption-writer.mjs';

const NICHE_CONFIG = {
  corporate: {
    label: 'corporate office & work life',
    tags: ['#CorporateMemes', '#OfficeHumor', '#IndianCorporate', '#SalaryDay', '#DesiOffice'],
    keywords: ['indian office memes', 'corporate humor india', 'work life comedy']
  },
  college: {
    label: 'college, exam & student life',
    tags: ['#CollegeMemes', '#EngineeringLife', '#HostelDiaries', '#Backbenchers', '#IndianStudents'],
    keywords: ['indian college memes', 'student life comedy', 'hostel relatable reel']
  },
  finance: {
    label: 'middle class & money humor',
    tags: ['#MiddleClassMemes', '#PaisaHumor', '#IndianMiddleClass', '#DesiBudget', '#RelatableIndia'],
    keywords: ['middle class indian memes', 'money humor hinglish', 'budget relatable reel']
  },
  relationship: {
    label: 'desi dating, family & relationship humor',
    tags: ['#DesiRelationship', '#IndianFamilyMemes', '#SingleLifeIndia', '#DesiHumor', '#RelatableReels'],
    keywords: ['indian relationship memes', 'desi family comedy', 'hinglish relatable reel']
  },
  family: {
    label: 'Indian mummy, papa & desi ghar comedy',
    tags: ['#DesiMummy', '#IndianParents', '#DesiGhar', '#MummyLogic', '#IndianFamilyComedy'],
    keywords: ['indian mom memes', 'desi parents comedy', 'ghar ki kahani reel']
  },
  cricket: {
    label: 'Indian cricket & match reactions',
    tags: ['#CricketMemes', '#IndianCricket', '#IPLHumor', '#MatchDayIndia', '#DesiCricketFans'],
    keywords: ['indian cricket memes', 'cricket fan reaction', 'desi match comedy']
  },
  desi_humor: {
    label: 'Indian Hinglish comedy & relatable desi humor',
    tags: ['#IndianMemes', '#DesiMemes', '#HinglishComedy', '#DesiHumor', '#RelatableIndia'],
    keywords: ['indian funny reels', 'desi comedy video', 'hinglish meme reel']
  },
  emotional: {
    label: 'heart-touching emotional feelings & real life stories',
    tags: ['#EmotionalReels', '#HeartTouching', '#DesiFeelings', '#DeepThoughts', '#RelatableIndia'],
    keywords: ['emotional hindi reel', 'heart touching video', 'sad relatable story']
  },
  wholesome: {
    label: 'wholesome kindness & heartwarming humanity moments',
    tags: ['#WholesomeIndia', '#Heartwarming', '#HumanityFirst', '#KindnessMatters', '#PureVibes'],
    keywords: ['wholesome indian reel', 'heartwarming video india', 'kindness story reel']
  },
  sigma: {
    label: 'sigma mindset, comeback & self-improvement focus',
    tags: ['#SigmaMindset', '#ComebackSeason', '#SelfImprovement', '#DisciplineDaily', '#MindsetIndia'],
    keywords: ['sigma comeback reel', 'motivation hindi reel', 'mindset grind india']
  }
};

const TONE_TEMPLATES = {
  emotional_sad: {
    ctas: [
      'Agar ye baat dil ko chhoo gayi ho to save karo aur kisi khaas ko zaroor bhejo ❤️‍🩹👇',
      'Bahut kam log ye sach samajh paate hain — aapko kaisa laga comment me dil ki baat likho 🥺👇',
      'End tak dekh kar agar aankhon me nami aa gayi ho to ❤️ zaroor chhod kar jana 🥀👇'
    ],
    followPrefix: 'Aisi hi dil ko chhoone wali real-life stories aur deep reels ke liye follow karo',
    followEmoji: '❤️‍🩹',
    buildParagraphs: ({ subject, cleanHook, cleanPunch, nicheCfg, watermark }) => [
      `Dil Ki Kahani (${subject}): Shuruat bilkul real aur relatable ${nicheCfg.label} pal se hoti hai${cleanHook ? ` jahan "${cleanHook}" wala moment dekh kar har kisi ko apni zindagi ya apno ki yaad aa jati hai` : ''}. Jaise-jaise scene aage badhta hai, khamoshi aur emotion itna gehra hota jata hai ki shabdon ki zaroorat hi nahi padti.`,
      cleanPunch
        ? `Dil Chhoo Lene Wala Climax: Jab "${cleanPunch}" wala pal aata hai aur soft background music hit karta hai, to seedha dil par asar karta hai. Yahi sachchai is reel ko save aur share karne layak banati hai.`
        : `Emotional Climax aur Feel: Video ka har second aur music timing itna real lagta hai ki pehli baar dekhne ke baad aap dobara sochne lagte ho. Aisi hi dil se judi kahaniyon ke liye ${watermark} ke sath jude rehna.`
    ]
  },
  wholesome: {
    ctas: [
      'Aise pyaare logon ke liye comment me ek ❤️ zaroor chhodna aur apno ke sath share karo 🥹👇',
      'Is reel ne din bana diya — us ek insaan ko bhejo jiska dil bilkul itna hi saaf hai ✨👇'
    ],
    followPrefix: 'Roz thodi positivity aur heartwarming moments ke liye follow karo',
    followEmoji: '🥹',
    buildParagraphs: ({ subject, cleanHook, nicheCfg, watermark }) => [
      `Pyara Sa Moment (${subject}): Shuruat ek simple si situation se hoti hai${cleanHook ? ` jahan "${cleanHook}" dekh kar chehre par khud-ba-khud muskaan aa jati hai` : ''}. Aaj ke busy daur me aise sachche ${nicheCfg.label} pal dekh kar dil khush ho jata hai.`,
      `Sabse Khoobsurat Pal: Video ka end dikhata hai ki chhoti si kindness kisi ka poora din badal sakti hai. Positivity aur acche vibes ke liye ${watermark} ko follow karna mat bhulna.`
    ]
  },
  romantic: {
    ctas: [
      'Apne us special insaan ko tag ya DM karo jisko dekh kar yahi vibe aati hai 🥺❤️👇',
      'Bina kuch bole ye reel bhej do — wo khud samajh jayenge 💫👇'
    ],
    followPrefix: 'Dil se judi cute aur romantic vibes ke liye follow karo',
    followEmoji: '❤️',
    buildParagraphs: ({ subject, cleanHook }) => [
      `Cute Si Vibe (${subject}): Pehli nazar se hi ${cleanHook ? `"${cleanHook}" wala moment` : 'ye pyara sa scene'} dil jeet leta hai. Har frame me ek soft aur genuine chemistry mehsoos hoti hai.`,
      `Loop-Worthy Moment: Music aur expression ka combo itna pyaara baitha hai ki baar-baar dekhne ka mann karta hai.`
    ]
  },
  sigma: {
    ctas: [
      'Jo log chupchaap apne goal par kaam kar rahe hain wo 💯 comment karein ⚡👇',
      'Apne us bhai ko bhejo jo ab comeback mode me aa chuka hai 👑👇'
    ],
    followPrefix: 'Daily focus, mindset aur comeback energy ke liye follow karo',
    followEmoji: '⚡',
    buildParagraphs: ({ subject, cleanHook, watermark }) => [
      `Mindset Shift (${subject}): Shuruat me situation mushkil dikhti hai${cleanHook ? ` jab "${cleanHook}" wala phase aata hai` : ''}, lekin asli fark reaction aur discipline se padta hai.`,
      `Comeback Mode: Beat drop ke sath focus aur confidence bilkul clear message deta hai — kam shor, zyada result. Roz mindset boost ke liye ${watermark} ko follow karein.`
    ]
  }
};

const BANNED_GENERIC_TAGS = new Set([
  '#viral', '#trending', '#explore', '#explorepage', '#fyp', '#foryou', '#foryoupage',
  '#reels', '#reelsinstagram', '#reelitfeelit', '#instagood', '#instadaily',
  '#viralvideo', '#trendingreels', '#memesdaily', '#funnyvideos', '#comedyvideos'
]);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'what', 'where',
  'how', 'why', 'who', 'your', 'you', 'are', 'was', 'were', 'have', 'has', 'had',
  'not', 'but', 'all', 'just', 'like', 'very', 'more', 'most', 'only', 'after', 'before',
  'over', 'under', 'then', 'than', 'about', 'while', 'during', 'scene', 'video', 'reel',
  'clip', 'meme', 'part', 'full', 'end', 'ending', 'twist', 'moment', 'funny', 'comedy',
  'hai', 'hain', 'ho', 'hu', 'hua', 'hui', 'hota', 'hoti', 'kya', 'kyu', 'kyon', 'kaise',
  'aur', 'par', 'per', 'mein', 'me', 'ko', 'ka', 'ki', 'ke', 'se', 'ne', 'hi', 'bhi',
  'toh', 'to', 'ye', 'yeh', 'wo', 'woh', 'jab', 'tab', 'ab', 'ek', 'do', 'kilo',
  'kar', 'karo', 'karke', 'karna', 'karta', 'karti', 'raha', 'rahi', 'rahe', 'gaya', 'gayi',
  'le', 'lo', 'lena', 'aana', 'jaana', 'dekho', 'dekh', 'batao', 'bhejo', 'samne',
  'wala', 'wali', 'wale', 'sath', 'saath', 'liye', 'apna', 'apni', 'apne', 'sab', 'kuch',
  'bilkul', 'aisa', 'aisi', 'aise', 'pure', 'pura', 'puri', 'last', 'pehle', 'baad', 'fir',
  'lane', 'bheja', 'bheji', 'bete', 'beta', 'subah', 'shuruat', 'tabhi', 'achanak', 'scene',
  'mood', 'logon', 'ajeeb', 'dono', 'palat', 'zyada', 'banata', 'dikhta', 'chalta', 'hone',
  'jate', 'jata', 'jati', 'mile', 'mila', 'mili', 'bolte', 'bola', 'boli', 'kyunki', 'isliye',
  'matlab', 'sach', 'waqt', 'time', 'isme', 'unke', 'uska', 'uski', 'uske', 'iske', 'baat',
  'logo', 'yaar', 'dost', 'bhai', 'apni', 'nahi', 'haan', 'abhi', 'yahan', 'wahan', 'kisi',
  'jisse', 'sabki', 'hasi', 'nikal', 'lagta', 'lagti', 'chala', 'chali', 'gaye', 'rehta'
]);

const SHARE_TRIGGERS = [
  'Us dost ya family group me share karo jisko ye dekh ke apni yaad aa jaye 😂👇',
  'Is reel ko save karo aur us ek insaan ko DM bhejo jo bilkul aisa hi karta hai 💀👇',
  'Aapke sath bhi kabhi aisa scene hua hai kya? Comment me apni kahani batao 👀👇',
  'Bina kuch bole apne best friend ko forward karo — wo turant samajh jayega 😂👇',
  'End tak dekhna miss mat karna — aur us ek bande ko tag karo jo same situation me phansa tha 📌👇'
];

function detectNiche(combinedText, fallbackNiche = 'desi_humor', seoTone = 'comedy') {
  if (seoTone === 'emotional_sad') return 'emotional';
  if (seoTone === 'wholesome') return 'wholesome';
  if (seoTone === 'sigma') return 'sigma';
  if (/office|monday|salary|corporate|boss|meeting|wfh|appraisal|manager|hr\b/.test(combinedText)) return 'corporate';
  if (/exam|college|degree|teacher|school|backbencher|hostel|assignment|viva/.test(combinedText)) return 'college';
  if (/sensex|nifty|stock\s*market|share\s*market|gold|tax|cashback|paisa|rupee|emi|budget|petrol/.test(combinedText)) return 'finance';
  if (/mummy|maa|mata|papa|pitaji|ghar|kitchen|sabzi|machli|doodh|ration|rishtedar/.test(combinedText)) return 'family';
  if (/gf|bf|shaadi|crush|rishta|pyaar|single|boys|girls|couple|ex\b/.test(combinedText)) return 'relationship';
  if (/cricket|ipl|match|virat|rohit|dhoni|batting|wicket|stump|rcb|csk|mi\b/.test(combinedText)) return 'cricket';
  return NICHE_CONFIG[fallbackNiche] ? fallbackNiche : 'desi_humor';
}

function normalizeHashtag(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-zA-Z0-9_\u0900-\u097F]/g, '');
  if (cleaned.length < 3 || cleaned.length > 30) return null;
  const tag = `#${cleaned}`;
  if (BANNED_GENERIC_TAGS.has(tag.toLowerCase())) return null;
  return tag;
}

function toHashtagCase(word) {
  const clean = word.replace(/[^a-zA-Z0-9_]/g, '');
  if (clean.length < 3) return null;
  return `#${clean.charAt(0).toUpperCase()}${clean.slice(1)}`;
}

/**
 * Build strictly 5 targeted, video-relevant hashtags (no generic spam tags).
 */
function buildVideoHashtags({
  customHashtags = [],
  keywords = [],
  topic = '',
  hookText = '',
  punchlineText = '',
  videoSummary = '',
  niche = 'desi_humor'
}) {
  const selected = [];
  const seenLower = new Set();

  const tryAdd = raw => {
    const tag = normalizeHashtag(raw);
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    selected.push(tag);
  };

  // 1. Caller-provided video-specific hashtags first
  if (Array.isArray(customHashtags)) {
    customHashtags.forEach(tryAdd);
  }

  // 2. Explicit video keywords converted into clean hashtags
  if (Array.isArray(keywords)) {
    for (const kw of keywords) {
      const joined = String(kw || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join('');
      tryAdd(joined);
      if (selected.length >= 5) break;
    }
  }

  // 3. Extract salient video-specific terms from topic, hookText, and videoSummary
  if (selected.length < 5) {
    const sourceText = `${topic} ${hookText} ${punchlineText} ${videoSummary}`;
    const tokens = sourceText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w));

    const freq = new Map();
    tokens.forEach((w, idx) => {
      const weight = idx < 12 ? 3 : 1; // Prioritize topic + on-screen hook words
      freq.set(w, (freq.get(w) || 0) + weight);
    });

    const rankedWords = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([w]) => w);

    // Take top 3 video-specific words so 2 slots remain for targeted niche context tags (unless fewer exist)
    const maxExtracted = Math.min(5, selected.length + 3);
    for (let i = 0; i < rankedWords.length && selected.length < maxExtracted; i++) {
      const word = rankedWords[i];
      const candidate = word.endsWith('meme') || word.endsWith('memes')
        ? toHashtagCase(word)
        : (i === 0 ? toHashtagCase(`${word}Meme`) : toHashtagCase(word));
      tryAdd(candidate);
    }
  }

  // 4. Fill remaining slots up to 5 with niche-specific (non-spam) hashtags
  const nicheTags = (NICHE_CONFIG[niche] || NICHE_CONFIG.desi_humor).tags;
  for (const nt of nicheTags) {
    if (selected.length >= 5) break;
    tryAdd(nt);
  }

  return selected.slice(0, 5);
}

/**
 * Extract clean search keywords from video topic, hook, summary, and niche.
 */
function extractSearchKeywords({ topic = '', hookText = '', videoSummary = '', keywords = [], niche = 'desi_humor' }) {
  const out = [];
  const seen = new Set();
  const pushKw = k => {
    const clean = String(k || '').trim().replace(/\s+/g, ' ');
    if (clean.length < 3) return;
    const low = clean.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    out.push(clean);
  };

  if (Array.isArray(keywords)) keywords.forEach(pushKw);
  if (topic) pushKw(topic);
  if (hookText) pushKw(hookText);

  if (videoSummary) {
    const words = videoSummary
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w));
    for (const w of words) {
      if (out.length >= 8) break;
      pushKw(w);
    }
  }

  const nicheCfg = NICHE_CONFIG[niche] || NICHE_CONFIG.desi_humor;
  nicheCfg.keywords.forEach(pushKw);
  return out.slice(0, 8);
}

/**
 * Build the 125-char "Gold Zone" opening hook front-loaded with primary video keywords.
 */
function buildHeadlineHook({ hookText, topic, videoSummary, nicheLabel }) {
  const cleanHook = (hookText || '').trim();
  const cleanTopic = (topic || '').trim();
  let lead = '';

  if (cleanHook && cleanTopic && !cleanHook.toLowerCase().includes(cleanTopic.toLowerCase())) {
    lead = `${cleanHook} — ${cleanTopic} (${nicheLabel})`;
  } else if (cleanHook) {
    lead = `${cleanHook} — full scene & twist breakdown (${nicheLabel})`;
  } else if (cleanTopic) {
    lead = `${cleanTopic}: dekho aage kya twist aata hai (${nicheLabel})`;
  } else if (videoSummary) {
    lead = videoSummary.split(/[.!?\n]/)[0].trim();
  } else {
    lead = `Relatable ${nicheLabel} moment — end tak zaroor dekhna`;
  }

  return lead.length > 125 ? `${lead.slice(0, 122).trimEnd()}...` : lead;
}

/**
 * Build a long, detailed multi-paragraph video summary for 2025-2026 Instagram & Google Search SEO
 * and increased dwell-time / watch-loop retention.
 */
function buildDetailedVideoSummary({
  videoSummary = '',
  hookText = '',
  punchlineText = '',
  topic = '',
  nicheCfg,
  toneTemplate = null,
  watermark = '@soo_funny_memes'
}) {
  const trimmedSummary = String(videoSummary || '').trim();
  const cleanHook = String(hookText || '').trim();
  const cleanPunch = String(punchlineText || '').trim();
  const cleanTopic = String(topic || '').trim();

  if (trimmedSummary.length >= 200) {
    return trimmedSummary;
  }

  const parts = [];
  if (trimmedSummary) {
    parts.push(trimmedSummary);
  }

  const subject = cleanTopic || cleanHook || nicheCfg.label;
  if (toneTemplate?.buildParagraphs) {
    parts.push(...toneTemplate.buildParagraphs({ subject, cleanHook, cleanPunch, nicheCfg, watermark }));
    return parts.join('\n\n');
  }

  parts.push(
    `Pure Video Ki Kahani (${subject}): Shuruat bilkul normal aur relatable ${nicheCfg.label} setup se hoti hai${cleanHook ? ` jahan "${cleanHook}" wala scene dekh kar har kisi ko apni real-life situation yaad aa jati hai` : ''}. Jaise-jaise clip aage badhti hai, tension aur comedy dono build hote hain aur bilkul unexpected twist par pura mood palat jata hai.`
  );

  parts.push(
    cleanPunch
      ? `Climax aur Reaction: Jab "${cleanPunch}" wala moment hit hota hai aur beat drop ke sath reaction aata hai, toh hasi rokna mushkil ho jata hai. Yahi wo iconic punchline hai jo is video ko baar-baar loop par dekhne layak banati hai.`
      : `Climax aur Beat-Drop Twist: Video ke twist moment par timing aur reaction itna accurate baithta hai ki pehli baar dekhne ke baad aap dobara loop karke detail notice karne lagte ho. Aisi hi relatable Hinglish comedy aur daily desi memes ke liye ${watermark} ko follow karna mat bhulna.`
  );

  return parts.join('\n\n');
}

/**
 * Generate 2025-2026 Instagram-optimized SEO pack:
 * - Front-loaded <=125-char search headline hook
 * - Long detailed full-video summary (for Instagram NLP search, Google indexing & dwell-time looping)
 * - Sends-per-Reach (DM share) + comment CTA
 * - Strictly 5 main video-related hashtags (zero generic spam tags)
 * - Rich descriptive Alt Text & IST posting windows
 */
export function generateInstagramSEO({
  topic = '',
  hookText = '',
  punchlineText = '',
  videoSummary = '',
  customHashtags = [],
  keywords = [],
  niche = 'desi_humor',
  reelType = '',
  mood = '',
  format = 'post',
  watermark = '@soo_funny_memes',
  saveSidecarPath = null
} = {}) {
  const combined = `${topic} ${hookText} ${punchlineText} ${videoSummary}`.toLowerCase();
  const typeProfile = classifyReelType({ reelType, mood, captionText: hookText, videoSummary, topic, keywords });
  const toneTemplate = TONE_TEMPLATES[typeProfile.seoTone] || null;
  const detectedNiche = detectNiche(combined, niche, typeProfile.seoTone);
  const nicheCfg = NICHE_CONFIG[detectedNiche] || NICHE_CONFIG.desi_humor;

  const hashtags = buildVideoHashtags({
    customHashtags,
    keywords,
    topic,
    hookText,
    punchlineText,
    videoSummary,
    niche: detectedNiche
  });

  const seoKeywords = extractSearchKeywords({
    topic,
    hookText,
    videoSummary,
    keywords,
    niche: detectedNiche
  });

  const headlineHook = buildHeadlineHook({
    hookText,
    topic,
    videoSummary,
    nicheLabel: nicheCfg.label
  });

  const detailedSummary = buildDetailedVideoSummary({
    videoSummary,
    hookText,
    punchlineText,
    topic,
    nicheCfg,
    toneTemplate,
    watermark
  });

  const ctaList = toneTemplate?.ctas || SHARE_TRIGGERS;
  const hookIdx = Math.abs((hookText.length + punchlineText.length + detailedSummary.length) % ctaList.length);
  const shareTrigger = ctaList[hookIdx];
  const followPrefix = toneTemplate?.followPrefix || `Daily relatable ${nicheCfg.label} reels ke liye follow karo`;
  const followEmoji = toneTemplate?.followEmoji || '🔥';

  const caption = [
    headlineHook,
    '',
    detailedSummary,
    '',
    `${shareTrigger}`,
    `${followPrefix} ${watermark} ${followEmoji}`,
    '',
    hashtags.join(' ')
  ].join('\n');

  const altTextSummary = detailedSummary.replace(/\s+/g, ' ').slice(0, 220).trim();
  const altText = `Indian Hinglish ${format} by ${watermark} featuring ${hookText || topic || nicheCfg.label}. ${altTextSummary}`;

  const topBarCaptionIdeas = suggestTopBarCaptions({
    reelType: typeProfile.id,
    topic,
    videoSummary: detailedSummary,
    limit: 5
  }).candidates;

  const seo = {
    niche: detectedNiche,
    reelType: typeProfile.id,
    format,
    topBarCaptionIdeas,
    headlineHook,
    videoSummary: detailedSummary,
    caption,
    hashtags,
    hashtagCount: hashtags.length,
    keywords: seoKeywords,
    altText,
    bestPostingWindowsIST: ['12:30 PM - 02:00 PM', '07:30 PM - 09:30 PM'],
    reelAudioTip: format === 'reel'
      ? 'Use beat-drop synced Insta Music track from /sdcard/Insta Music or pair with subtle Instagram Trending Arrow (↗) audio for extra loop discovery.'
      : 'Use 4:5 portrait or carousel swipe hooks to maximize Sends per Reach (DM shares).',
    seoRulesApplied: [
      'Front-loaded <=125-char primary keyword hook before truncation',
      'Long detailed full-video summary for Instagram semantic search, Google indexing & dwell-time loops',
      'Sends-per-Reach (DM share) & comment engagement trigger',
      'Strictly 5 main video-specific hashtags (zero generic #viral/#explore spam)',
      'Descriptive keyword-rich Alt Text for accessibility & visual search'
    ]
  };

  if (saveSidecarPath) {
    try {
      const txt = [
        '=== INSTAGRAM SEO PACK (2025-2026 ALGORITHM READY) ===',
        '',
        '--- COPY-PASTE CAPTION (125-CHAR HOOK + DETAILED VIDEO SUMMARY + 5 HASHTAGS) ---',
        seo.caption,
        '',
        '--- 5 MAIN VIDEO-RELATED HASHTAGS ---',
        seo.hashtags.join(' '),
        '',
        '--- SEARCH KEYWORDS ---',
        seo.keywords.join(', '),
        '',
        '--- ALT TEXT (ADVANCED SETTINGS -> WRITE ALT TEXT) ---',
        seo.altText,
        '',
        `--- BEST POSTING WINDOWS (IST): ${seo.bestPostingWindowsIST.join(' | ')} ---`,
        `TIP: ${seo.reelAudioTip}`
      ].join('\n');
      writeFileSync(saveSidecarPath, txt, 'utf8');
      seo.captionFile = saveSidecarPath;
    } catch (_) {}
  }

  return seo;
}
