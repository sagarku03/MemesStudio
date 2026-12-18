import { classifyReelType } from './reel-classifier.mjs';

const LITERAL_NARRATION_PATTERNS = [
  /\b(daba\s+rah[aei]|baith\s+kar|chala\s+rah[aei]|kood\s+rah[aei]|bhaag\s+rah[aei]|karne\s+chal[aei]|dekh\s+rah[aei]\s+h(ai|oon)|pressing\s+button|walking\s+down|looking\s+at\s+camera|baby\s+jumping|wait\s+for\s+the\s+end|end\s+tak\s+dekho)\b/i
];

const DIALOGUE_COLON_RE = /^[a-zA-Z\u0900-\u097F\s]{2,18}:\s+.+/;
const FORMULA_PATTERNS = [
  { name: 'dialogue_colon', re: DIALOGUE_COLON_RE, bonus: 24 },
  { name: 'pov_immersion', re: /^pov:\s+/i, bonus: 22 },
  { name: 'ke_baad_metaphor', re: /\b(ke\s+baad|hone\s+par|milne\s+par|aate\s+hi|sunne\s+ke\s+baad|dekh\s+ke|kar\s+ke|umar\s+me)\b/i, bonus: 20 },
  { name: 'desi_relatable_subject', re: /\b(mummy|papa|dost|bhai|salary|exam|topper|monday|office|crush|ex|zimmedari|bachpan|khilone|padhai|maa|baap|overconfidence|chai|hostel|rishtedar|result|attendance)\b/i, bonus: 18 },
  { name: 'me_after_framing', re: /^(main\s+jab|me\s+after|jab\s+ap|wo\s+ek\s+dost|sab\s+ka\s+haal|har\s+kisi|har\s+bachpan)/i, bonus: 18 }
];

const ROMANTIC_WORDS_RE = /\b(pyaar|ishq|mohabbat|crush|gf|bf|couple|date|propose|dil\s+tuta|bewafa|dhokha|patana|wifey|akelapan|miss\s+you|janu|babu|ex|unke\s+(?:ek\s+)?message)\b/i;
const ADULT_YOUTH_WORDS_RE = /\b(kab\s+bada\s+kar\s+diya|bada\s+kar\s+diya|jawani|salary|office|boss|corporate|attendance|college|exam|topper|udhar|shaadi|monday|hostel|night\s+shift)\b/i;
const ROAST_SARCASTIC_WORDS_RE = /\b(aukaat|chhapri|nibba|free\s+ki\s+advice|gyan|beizzati|lol|roast|clown|overconfidence)\b/i;
const ROMANTIC_CONTEXT_RE = /\b(love|pyaar|ishq|mohabbat|romantic|couple|gf|bf|crush|breakup|dhokha|bewafa|ex|shaadi|date|propose|husband|wife|biwi|pati)\b/i;

/**
 * Identify the concrete visual/human subject domain of a video from its summary, topic & transcript.
 */
export function detectVideoSubjectDomain({ reelType = '', topic = '', videoSummary = '', transcript = '' } = {}) {
  const text = `${topic} ${videoSummary} ${transcript}`.toLowerCase();

  const hasChild = /\b(child|children|kid|kids|toddler|baby|little\s+boy|little\s+girl|bacch[aei]|bacha|baccha|bachpan|khilone|toys|school|padhai|khelne)\b/i.test(text);
  const hasHardship = /\b(poor|poverty|gareeb|garib|majboor|majboori|labour|labor|majdoor|mazdoor|stone|gravel|patthar|brick|roadside|barefoot|hungry|bhukh|work|kaam|shoveling|heavy\s+pan|bojh|orphan|beggar|street|struggle|harsh\s+reality)\b/i.test(text);
  const hasAnimal = /\b(dog|puppy|cat|kitten|monkey|bandar|lion|sher|deer|hiran|squirrel|gilahari|cow|gay|bird|elephant|goat|pet|animal|horse|duck)\b/i.test(text);
  const hasParentElderly = /\b(mother|father|mom|dad|maa|baap|mummy|papa|parents|elderly|old\s*man|old\s*woman|grandpa|grandma|dada|dadi|nana|nani|buzurg|chacha|old\s+age)\b/i.test(text);
  const hasRomantic = ROMANTIC_CONTEXT_RE.test(text);

  if (hasChild && (hasHardship || reelType === 'emotional_sad')) return 'childhood_struggle';
  if (hasChild) return 'childhood_playful';
  if (hasAnimal) return 'animals_pets';
  if (hasParentElderly && (reelType === 'emotional_sad' || reelType === 'wholesome_heartwarming' || hasHardship)) {
    return 'parents_elderly_emotional';
  }
  if (hasHardship) return 'poverty_hardship';
  if (hasRomantic || reelType === 'couple_romantic') return 'romantic_relationship';
  if (reelType === 'sigma_motivation') return 'sigma_hustle';
  if (reelType === 'emotional_sad') return 'emotional_general';
  if (reelType === 'wholesome_heartwarming') return 'wholesome_general';
  if (reelType === 'savage_roast') return 'savage_roast';
  return 'desi_comedy_daily';
}

const DOMAIN_CAPTION_BANK = {
  childhood_struggle: {
    domainKeywords: /\b(bachpan|bacha|bacche|umar|khelne|padhai|khilone|bojh|kaam|hath|haath|majboori|aasan|sapne|muskan|chhoti)\b/i,
    captions: [
      { text: 'Padhai ki umar me itni zimmedari', emoji: 'brokenheart', formula: 'ke_baad_metaphor', angle: 'age_contrast', why: 'Contrasts young school-age kids directly against heavy adult labour' },
      { text: 'Har kisi ka bachpan aasan nahi hota', emoji: 'brokenheart', formula: 'me_after_framing', angle: 'childhood_reality', why: 'Deep empathetic reality check matching struggling kids without narrating the clip' },
      { text: 'Khelne ki umar me haathon me bojh', emoji: 'sob', formula: 'ke_baad_metaphor', angle: 'visual_irony', why: 'Directly mirrors tiny hands carrying heavy load instead of toys' },
      { text: 'Har bachpan me khilone nahi hote', emoji: 'brokenheart', formula: 'me_after_framing', angle: 'innocent_contrast', why: 'Hits the exact painful truth of underprivileged childhood' },
      { text: 'Inke hisse ka bachpan kahan kho gaya', emoji: 'sob', formula: 'emotional_question', angle: 'empathetic_question', why: 'Open-loop empathetic question driving comments & shares' },
      { text: 'Chhoti si umar aur itni majboori', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'age_empathy', why: 'Ultra-scannable 6-word hook true to little kids working' }
    ]
  },
  childhood_playful: {
    domainKeywords: /\b(bachpan|bacha|bacche|chhota|cute|school|mummy|papa|khilone|shararat|dil|khushi|smile)\b/i,
    captions: [
      { text: 'Papa: Button mat dabana bilkul bhi', emoji: 'sob', formula: 'dialogue_colon', angle: 'parent_warning', why: 'Classic playful rule-breaking child energy' },
      { text: 'Chhote bhai ki alag hi duniya hai', emoji: 'joy', formula: 'desi_relatable_subject', angle: 'sibling_pov', why: 'Relatable cute kid energy driving family DM shares' },
      { text: 'Bina tension ki asli zindagi toh ye hai', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'carefree_joy', why: 'Warm nostalgic contrast with adult stress' },
      { text: 'Is masoomiyat ke aage sab fail hai', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'innocent_charm', why: 'Highlights natural kid innocence cleanly' },
      { text: 'Mummy ke samne actor aur piche toofan', emoji: 'joy', formula: 'desi_relatable_subject', angle: 'mischief_duality', why: 'Relatable Indian kid duality humor' }
    ]
  },
  animals_pets: {
    domainKeywords: /\b(insaan|bina|bol|dost|pyaar|bhookh|ghar|khana|nazar|dil|attitude|dar|bhag|boss)\b/i,
    captions: [
      { text: 'Bol nahi sakte par sab samajhte hain', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'silent_empathy', why: 'Universal animal empathy hook for heartwarming or sad animal clips' },
      { text: 'Insaan se zyada wafadari inme hoti hai', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'humanity_contrast', why: 'Strong share trigger contrasting animals and humans' },
      { text: 'POV: Bina rent diye ghar ka malik', emoji: 'joy', formula: 'pov_immersion', angle: 'pet_comedy_pov', why: 'Funny boss-pet framing for hilarious dog/cat reels' },
      { text: 'Ye kisi kaam se kam khatarnak nahi', emoji: 'skull', formula: 'comedy_twist', angle: 'unexpected_chaos', why: 'Sharp reaction framing for wild/chaotic animal moments' },
      { text: 'Aaj dinner kuch zyada hi teekha ho gaya', emoji: 'joy', formula: 'comedy_twist', angle: 'playful_reaction', why: 'Light humorous setup for funny animal feeding/prank clips' }
    ]
  },
  parents_elderly_emotional: {
    domainKeywords: /\b(maa|baap|mummy|papa|umar|mehnat|khushi|haath|ghar|dua|bojh|thakan|waqt)\b/i,
    captions: [
      { text: 'Sabki khushi me khud ko bhool gaye', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'silent_sacrifice', why: 'Deep sacrifice truth for parents/elderly struggles' },
      { text: 'Is umar me aaram milna chahiye tha', emoji: 'sob', formula: 'emotional_resonance', angle: 'age_respect', why: 'Touches viewers deeply on seeing elderly people still working' },
      { text: 'Papa ne kabhi apni thakan nahi dikhayi', emoji: 'brokenheart', formula: 'desi_relatable_subject', angle: 'father_sacrifice', why: 'High save/share hook for hardworking father reels' },
      { text: 'Maa baap ki mehnat ka koi hisab nahi', emoji: 'sob', formula: 'desi_relatable_subject', angle: 'parents_gratitude', why: 'Respectful emotional gratitude without cliché' },
      { text: 'Chehre ki muskan peeche kitna dard hai', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'hidden_pain', why: 'Draws viewer empathy into second watch' }
    ]
  },
  poverty_hardship: {
    domainKeywords: /\b(mehnat|roti|pet|majboori|zindagi|kaam|barish|raat|umar|himmat|halat)\b/i,
    captions: [
      { text: 'Pet ki bhookh har darr bhula deti hai', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'survival_truth', why: 'Raw dignified reality hook for hardworking street/labour clips' },
      { text: 'Do waqt ki roti ke liye itni mehnat', emoji: 'sob', formula: 'emotional_resonance', angle: 'daily_hustle_pain', why: 'Hits hard on honest daily-wage struggle reels' },
      { text: 'Haalat insaan ko waqt se pehle thaka dete', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'life_pressure', why: 'Emotional depth without romanticizing hardship' },
      { text: 'Asli hero wahi jo haar nahi maanta', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'dignity_respect', why: 'Respectful admiration angle inviting supportive comments' },
      { text: 'Aaj bhi aise mehnat karne wale zinda hain', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'humanity_salute', why: 'Positive shareable respect hook' }
    ]
  },
  romantic_relationship: {
    domainKeywords: /\b(pyaar|dil|unke|message|sukoon|dhokha|yaad|saath|waqt|hum|tum|nazar)\b/i,
    captions: [
      { text: 'Bina bole jo samajh jaye wahi apna', emoji: 'flushed', formula: 'romantic_relatable', angle: 'deep_understanding', why: 'Direct partner DM-share hook' },
      { text: 'Unke ek message ke baad main', emoji: 'flushed', formula: 'ke_baad_metaphor', angle: 'crush_excitement', why: 'Relatable lighthearted crush framing' },
      { text: 'Dil tootne par awaz nahi hoti bas...', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'quiet_heartbreak', why: 'Emotional heartbreak open loop' },
      { text: 'Bas yahi chhota sa sukoon chahiye', emoji: 'flushed', formula: 'romantic_relatable', angle: 'peaceful_love', why: 'Warm couple aesthetic hook' },
      { text: 'Galat insaan ko sahi maan baithe the', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'betrayal_regret', why: 'Strong breakup save hook' }
    ]
  },
  sigma_hustle: {
    domainKeywords: /\b(shant|mehnat|waqt|kaam|akele|aage|naam|jeet|grind|focus)\b/i,
    captions: [
      { text: 'Shant reh kar mehnat karne ka waqt', emoji: 'hundred', formula: 'sigma_mindset', angle: 'quiet_grind', why: 'Sharp comeback opener' },
      { text: 'Ab baatein kam aur kaam zyada', emoji: 'hundred', formula: 'sigma_mindset', angle: 'action_first', why: 'Short high-retention hustle hook' },
      { text: 'Akele chalne wale sabse aage jate', emoji: 'fire', formula: 'sigma_mindset', angle: 'solo_focus', why: 'Saveable mindset framing' },
      { text: 'Waqt badalne me sirf mehnat lagti hai', emoji: 'fire', formula: 'sigma_mindset', angle: 'comeback_arc', why: 'Motivational turnaround hook' }
    ]
  },
  savage_roast: {
    domainKeywords: /\b(aukaat|advice|gyan|baatein|dost|udhar|chal|dekh|samne)\b/i,
    captions: [
      { text: 'Free ki advice dene wale log', emoji: 'smirk', formula: 'savage_callout', angle: 'callout', why: 'Tag-a-friend roast setup' },
      { text: 'Jinke paas kaam nahi unka gyan', emoji: 'clown', formula: 'savage_callout', angle: 'sarcasm', why: 'Punchy desi sarcasm' },
      { text: 'Aukaat se badi baatein karne ke baad', emoji: 'smirk', formula: 'ke_baad_metaphor', angle: 'karma_payoff', why: 'Perfect before sudden karma fail' },
      { text: 'Dost: Ek baar bharosa kar bhai', emoji: 'skull', formula: 'dialogue_colon', angle: 'betrayal_comedy', why: 'Relatable prank/betrayal setup' }
    ]
  },
  emotional_general: {
    domainKeywords: /\b(dard|waqt|khushi|sach|hansi|dil|zindagi|apne)\b/i,
    captions: [
      { text: 'Chehre ki hansi ke peeche ka sach', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'hidden_truth', why: 'Universal open-loop curiosity' },
      { text: 'Zimmedari ne kab bada kar diya', emoji: 'sob', formula: 'desi_relatable_subject', angle: 'growing_up_pain', why: 'Young-adult growing-up reality hook' },
      { text: 'Waqt sabko ek din badal deta hai', emoji: 'brokenheart', formula: 'emotional_resonance', angle: 'time_shift', why: 'Reflective life reality' },
      { text: 'Kuch dard shabdon me nahi aate', emoji: 'sob', formula: 'emotional_resonance', angle: 'silent_pain', why: 'Clean 6-word emotional hook' }
    ]
  },
  wholesome_general: {
    domainKeywords: /\b(dil|pal|khushi|log|insaniyat|dua|smile)\b/i,
    captions: [
      { text: 'Aise saaf dil log aaj bhi hain', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'humanity', why: 'Warm humanity validation' },
      { text: 'Is ek pal ne poora din bana diya', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'pure_joy', why: 'Encourages wholesome comments' },
      { text: 'Chhoti si khushi sabse badi hoti hai', emoji: 'flushed', formula: 'wholesome_empathy', angle: 'simple_happiness', why: 'Universal shareable feel-good hook' }
    ]
  },
  desi_comedy_daily: {
    domainKeywords: /\b(dost|mummy|papa|salary|office|exam|udhar|dimag|subah|bhai)\b/i,
    captions: [
      { text: 'Dost: Ek baar try karne me kya jata', emoji: 'skull', formula: 'dialogue_colon', angle: 'bad_advice', why: 'Universal setup for bad ideas/pranks' },
      { text: 'Fielding pehle se hi set thi', emoji: 'joy', formula: 'comedy_twist', angle: 'pre_rigged_twist', why: 'Instant Hinglish meme framing for pranks/traps' },
      { text: 'Salary aate hi pehle 5 minute', emoji: 'joy', formula: 'ke_baad_metaphor', angle: 'hype_then_fail', why: 'High-relatability overconfidence setup' },
      { text: 'Mummy ne ek baar tareef kar di', emoji: 'joy', formula: 'desi_relatable_subject', angle: 'desi_pride_fail', why: 'Classic Indian household comedy setup' },
      { text: 'Jab dimag aur haath sync na karein', emoji: 'joy', formula: 'relatable_micro_pain', angle: 'coordination_fail', why: 'Fits funny fails and clumsy twists' },
      { text: 'POV: Aaj kuch bada hone wala hai', emoji: 'eyes', formula: 'pov_immersion', angle: 'suspense_comedy', why: 'Builds tension without spoiling the ending' }
    ]
  }
};

/**
 * Generate multi-angle, non-spoiler, fast-read (<=42 char single line) Hinglish meme caption ideas
 * tailored specifically to the video's subject domain, age/characters, and emotional/comedy arc.
 */
export function suggestTopBarCaptions({
  reelType = '',
  topic = '',
  videoSummary = '',
  transcript = '',
  limit = 6
} = {}) {
  const profile = classifyReelType({ reelType, topic, videoSummary, transcript });
  const subjectDomain = detectVideoSubjectDomain({ reelType: profile.id, topic, videoSummary, transcript });
  const entry = DOMAIN_CAPTION_BANK[subjectDomain] || DOMAIN_CAPTION_BANK.desi_comedy_daily;

  const candidates = entry.captions.map((item, idx) => ({
    rank: idx + 1,
    captionText: item.text,
    emoji: item.emoji,
    formula: item.formula,
    angle: item.angle,
    charCount: item.text.length,
    wordCount: item.text.split(/\s+/).filter(Boolean).length,
    whyItWorks: item.why
  }));

  return {
    reelType: profile.id,
    subjectDomain,
    detectedArc: subjectDomain,
    rulesApplied: [
      'Subject & Age Fidelity: Matches characters/domain in videoSummary+topic (no adult clichés on child clips, no romance on non-romantic sadness)',
      'Multi-Angle Diversity: Supplies distinct storytelling angles so best-fitting angle is chosen first pass',
      'Anti-Spoiler Law: <= 42 chars / 3-7 words, relatable hook without spoiling twist ending'
    ],
    candidates: candidates.slice(0, Math.max(1, Math.min(10, Number(limit) || 6)))
  };
}

/**
 * Score a candidate top-bar caption across BOTH Hook Quality AND Video-Subject Relevance.
 * Flags adult-on-child age mismatches, romantic-on-sad mismatches, tone clashes, literal spoilers, and bloat.
 */
export function auditCaptionQuality(captionText = '', { videoSummary = '', topic = '', transcript = '', reelType = '' } = {}) {
  const clean = String(captionText || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').trim();
  const charCount = clean.length;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;

  const profile = classifyReelType({ reelType, topic, videoSummary, transcript });
  const hasContext = Boolean(String(videoSummary || topic || transcript).trim());
  const subjectDomain = hasContext
    ? detectVideoSubjectDomain({ reelType: profile.id, topic, videoSummary, transcript })
    : (profile.id === 'emotional_sad' ? 'emotional_general' : 'desi_comedy_daily');

  let hookScore = 58;
  const warnings = [];
  let formulaDetected = 'direct_statement';

  for (const fp of FORMULA_PATTERNS) {
    if (fp.re.test(clean)) {
      hookScore += fp.bonus;
      formulaDetected = fp.name;
      break;
    }
  }

  const isLiteralNarration = LITERAL_NARRATION_PATTERNS.some(re => re.test(clean));
  if (isLiteralNarration) {
    hookScore -= 35;
    warnings.push('Literal video narration/spoiler detected — rewrite as relatable Desi POV, Dialogue Colon, or Metaphor.');
  }

  if (charCount > 44) {
    hookScore -= 15;
    warnings.push(`Too long (${charCount} chars); keep <= 42 chars so 1 line stays huge and readable in 0.5s.`);
  } else if (charCount >= 14 && charCount <= 38) {
    hookScore += 14;
  }

  if (wordCount > 8) {
    hookScore -= 10;
    warnings.push(`Too many words (${wordCount}); aim for 4-7 punchy words.`);
  }

  // Video-Context & Subject-Domain Fidelity Audit (catches half-matches & unrelated captions!)
  let contextFitScore = hasContext ? 72 : 80;
  let matchStatus = 'exact_match';

  if (hasContext) {
    const isNonRomanticSadOrKind = ['childhood_struggle', 'childhood_playful', 'animals_pets', 'parents_elderly_emotional', 'poverty_hardship'].includes(subjectDomain);

    // 1. Romantic/breakup clichés on non-romantic kids/animals/parents/poverty clips
    if (isNonRomanticSadOrKind && ROMANTIC_WORDS_RE.test(clean)) {
      contextFitScore -= 50;
      matchStatus = 'mismatch';
      warnings.push(`Subject/Domain mismatch: Romantic/heartbreak phrase used on a non-romantic ${subjectDomain} clip.`);
    }

    // 2. Adult/young-adult/office/salary framing on little children or animal clips
    if (['childhood_struggle', 'childhood_playful', 'animals_pets'].includes(subjectDomain) && ADULT_YOUTH_WORDS_RE.test(clean)) {
      const isPov = /^pov:\s+/i.test(clean);
      if (!isPov || subjectDomain === 'childhood_struggle') {
        contextFitScore -= 42;
        matchStatus = 'partial_match';
        warnings.push(`Subject/Age mismatch: Adult/young-adult framing ("kab bada kar diya", salary/office/exam) half-matches at best on ${subjectDomain}; reference bachpan/khelne ki umar/khilone/padhai or the pet directly.`);
      }
    }

    // 3. Comedy/roast slang on emotional or wholesome clips
    if (['emotional_sad', 'wholesome_heartwarming'].includes(profile.id) && ROAST_SARCASTIC_WORDS_RE.test(clean)) {
      contextFitScore -= 45;
      matchStatus = 'mismatch';
      warnings.push(`Tone mismatch: Sarcastic/roast phrasing clashes with ${profile.id} video mood.`);
    }

    // 4. Positive alignment check with target domain keywords or summary/topic words
    const domainEntry = DOMAIN_CAPTION_BANK[subjectDomain];
    const domainHit = domainEntry?.domainKeywords?.test(clean);
    const ctxTokens = new Set(
      `${topic} ${videoSummary}`
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097f]+/)
        .filter(w => w.length >= 4)
    );
    const cleanTokens = clean.toLowerCase().split(/[^a-z0-9\u0900-\u097f]+/).filter(w => w.length >= 4);
    const tokenHits = cleanTokens.filter(t => ctxTokens.has(t)).length;

    if (domainHit || tokenHits > 0) {
      contextFitScore += domainHit ? 22 : 14;
    } else if (matchStatus === 'exact_match' && ['childhood_struggle', 'animals_pets', 'parents_elderly_emotional', 'poverty_hardship'].includes(subjectDomain)) {
      // Flag generic vague statements that miss the concrete emotional subject completely
      contextFitScore -= 18;
      matchStatus = 'partial_match';
      warnings.push(`Generic caption misses specific ${subjectDomain} context; align wording more tightly with the characters/subject in the video.`);
    }
  }

  hookScore = Math.max(0, Math.min(100, hookScore));
  contextFitScore = Math.max(0, Math.min(100, contextFitScore));
  const combinedScore = Math.round(hasContext ? (hookScore * 0.45 + contextFitScore * 0.55) : hookScore);

  const needsBetter = combinedScore < 72 || matchStatus !== 'exact_match';
  const betterAlternatives = needsBetter
    ? suggestTopBarCaptions({ reelType: profile.id, topic, videoSummary, transcript, limit: 5 }).candidates.map(c => `${c.captionText} (${c.angle})`)
    : [];

  let verdict = 'strong_meme_hook';
  if (matchStatus === 'mismatch' || combinedScore < 55) {
    verdict = isLiteralNarration ? 'weak_literal_or_bloated' : 'weak_context_mismatch';
  } else if (matchStatus === 'partial_match' || combinedScore < 75) {
    verdict = 'partial_match_needs_refinement';
  }

  return {
    score: combinedScore,
    hookScore,
    contextFitScore,
    matchStatus,
    subjectDomain,
    verdict,
    formulaDetected,
    isLiteralNarration,
    charCount,
    wordCount,
    warnings,
    betterAlternatives
  };
}
