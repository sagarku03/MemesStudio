import { classifyReelType } from './reel-classifier.mjs';

const LITERAL_NARRATION_PATTERNS = [
  /\b(daba\s+rah[aei]|baith\s+kar|chala\s+rah[aei]|kood\s+rah[aei]|bhaag\s+rah[aei]|karne\s+chal[aei]|dekh\s+rah[aei]\s+h(ai|oon)|pressing\s+button|walking\s+down|looking\s+at\s+camera|baby\s+jumping|wait\s+for\s+the\s+end|end\s+tak\s+dekho)\b/i
];

const DIALOGUE_COLON_RE = /^[a-zA-Z\u0900-\u097F\s]{2,18}:\s+.+/;
const FORMULA_PATTERNS = [
  { name: 'dialogue_colon', re: DIALOGUE_COLON_RE, bonus: 28 },
  { name: 'pov_immersion', re: /^pov:\s+/i, bonus: 24 },
  { name: 'ke_baad_metaphor', re: /\b(ke\s+baad|hone\s+par|milne\s+par|aate\s+hi|sunne\s+ke\s+baad|dekh\s+ke|kar\s+ke)\b/i, bonus: 22 },
  { name: 'desi_relatable_subject', re: /\b(mummy|papa|dost|bhai|salary|exam|topper|monday|office|crush|ex|zimmedari|overconfidence|chai|hostel|rishtedar|result|attendance)\b/i, bonus: 20 },
  { name: 'me_after_framing', re: /^(main\s+jab|me\s+after|jab\s+ap|wo\s+ek\s+dost|sab\s+ka\s+haal)/i, bonus: 20 }
];

const ARC_CAPTION_BANK = {
  celebrate_fail_overconfidence: [
    { text: 'Salary aate hi pehle 5 minute', emoji: 'joy', formula: 'ke_baad_metaphor', why: 'Instant Indian relatable hype-then-broke metaphor without spoiling the fall' },
    { text: 'Mummy ne ek baar tareef kar di', emoji: 'joy', formula: 'desi_relatable_subject', why: 'Relatable Indian household pride followed by chaotic overconfidence' },
    { text: 'Exam me 1 answer sahi hone par', emoji: 'joy', formula: 'ke_baad_metaphor', why: 'Instant student humor matching calm focus -> happy grin -> crash' },
    { text: 'Dost: Aaj party meri taraf se', emoji: 'skull', formula: 'dialogue_colon', why: 'Dialogue colon hook builds false hype before sudden collapse' },
    { text: 'Overconfidence jab 100% ho jaye', emoji: 'joy', formula: 'desi_relatable_subject', why: 'Short 5-word self-deprecating punchline framing the unexpected jump' },
    { text: 'Papa: Button mat dabana beta', emoji: 'sob', formula: 'dialogue_colon', why: 'Classic Indian parent warning + instant rule-breaking mischief' }
  ],
  reluctant_errand_walk: [
    { text: 'Mummy: 1 kilo machli le aana', emoji: 'sob', formula: 'dialogue_colon', why: 'Exact desi household errand comedy that transforms any walk clip' },
    { text: 'Dost ne udhar wapas maang liya', emoji: 'skull', formula: 'desi_relatable_subject', why: 'Relatable sudden avoidance/escape energy' },
    { text: 'Monday subah office jate hue main', emoji: 'sob', formula: 'desi_relatable_subject', why: 'Universal Indian corporate dread metaphor' },
    { text: 'Mummy: Guest aaye hain namkeen lao', emoji: 'sob', formula: 'dialogue_colon', why: 'High-relatability desi family interruption' }
  ],
  panic_caught_shock: [
    { text: 'Mummy ne phone check kar liya', emoji: 'skull', formula: 'desi_relatable_subject', why: 'Peak Indian teenager/youth panic hook' },
    { text: 'Attendance 74% dekhne ke baad main', emoji: 'sob', formula: 'ke_baad_metaphor', why: 'Instant engineering/college panic recognition' },
    { text: 'Papa: Result kab aa raha hai', emoji: 'sweat', formula: 'dialogue_colon', why: 'High tension household question without spoiling reaction' },
    { text: 'Bina puche dost ko gaddi dene par', emoji: 'mindblown', formula: 'ke_baad_metaphor', why: 'Immediate suspense setup' }
  ],
  emotional_sad: [
    { text: 'Sabki khushi me khud ko bhool gaye', emoji: 'brokenheart', formula: 'emotional_resonance', why: 'Deep silent-sacrifice hook for emotional/family reels' },
    { text: 'Zimmedari ne kab bada kar diya', emoji: 'sob', formula: 'emotional_resonance', why: 'Relatable bittersweet growing-up realization' },
    { text: 'Chehre ki hansi ke peeche ka sach', emoji: 'brokenheart', formula: 'emotional_resonance', why: 'Open emotional curiosity driving full completion & saves' },
    { text: 'Akelapan tab chubhta hai jab...', emoji: 'sob', formula: 'emotional_resonance', why: 'Open-loop emotional hook that boosts dwell-time loops' }
  ],
  wholesome_heartwarming: [
    { text: 'Aise saaf dil log aaj bhi hain', emoji: 'flushed', formula: 'wholesome_empathy', why: 'Warm humanity validation driving saves and family shares' },
    { text: 'Is ek pal ne poora din bana diya', emoji: 'flushed', formula: 'wholesome_empathy', why: 'Soft empathetic hook inviting comments' },
    { text: 'Chhoti si khushi sabse badi hoti hai', emoji: 'flushed', formula: 'wholesome_empathy', why: 'Universal heartwarming truth' }
  ],
  couple_romantic: [
    { text: 'Bina bole jo samajh jaye wahi apna', emoji: 'flushed', formula: 'romantic_relatable', why: 'Direct DM-to-partner share trigger' },
    { text: 'Unke ek message ke baad main', emoji: 'flushed', formula: 'ke_baad_metaphor', why: 'Relatable crush excitement without cheesiness' },
    { text: 'Bas yahi chhota sa sukoon chahiye', emoji: 'flushed', formula: 'romantic_relatable', why: 'Warm saveable couple vibe' }
  ],
  sigma_motivation: [
    { text: 'Shant reh kar mehnat karne ka waqt', emoji: 'hundred', formula: 'sigma_mindset', why: 'Sharp quiet-grind hook with zero fluff' },
    { text: 'Ab baatein kam aur kaam zyada', emoji: 'hundred', formula: 'sigma_mindset', why: 'High-retention comeback opener' },
    { text: 'Akele chalne wale sabse aage jate', emoji: 'fire', formula: 'sigma_mindset', why: 'Punchy mindset hook driving loops & saves' }
  ],
  savage_roast: [
    { text: 'Free ki advice dene wale log', emoji: 'smirk', formula: 'savage_callout', why: 'Relatable call-out that invites friend tags' },
    { text: 'Jinke paas kaam nahi hota unka gyan', emoji: 'clown', formula: 'savage_callout', why: 'Self-explanatory desi sarcasm without spoiling video' },
    { text: 'Aukaat se badi baatein karne ke baad', emoji: 'smirk', formula: 'ke_baad_metaphor', why: 'Sharp setup for roast/fail payoff' }
  ],
  general_comedy: [
    { text: 'Jab dimag aur haath sync na karein', emoji: 'joy', formula: 'relatable_micro_pain', why: 'Short 7-word universal micro-fail metaphor' },
    { text: 'Dost: Ek baar try karne me kya jata', emoji: 'skull', formula: 'dialogue_colon', why: 'Classic Indian setup for terrible decisions' },
    { text: 'Neend me subah uthne ke baad main', emoji: 'joy', formula: 'ke_baad_metaphor', why: 'Relatable morning disorientation joke' }
  ]
};

function detectComedyOrEmotionalArc({ reelType = '', topic = '', videoSummary = '', transcript = '' } = {}) {
  const combined = `${topic} ${videoSummary} ${transcript}`.toLowerCase();

  if (reelType === 'emotional_sad') return 'emotional_sad';
  if (reelType === 'wholesome_heartwarming') return 'wholesome_heartwarming';
  if (reelType === 'couple_romantic') return 'couple_romantic';
  if (reelType === 'sigma_motivation') return 'sigma_motivation';
  if (reelType === 'savage_roast') return 'savage_roast';

  if (/\b(jump|fall|gir|crash|tumble|dance|overconfiden|button|celebrat|stumble|trip|slip|balance|ud|proud|smile)\b/.test(combined)) {
    return 'celebrate_fail_overconfidence';
  }
  if (/\b(caught|pakda|shock|panic|scam|prank|dhappa|alarm|surprise|fear)\b/.test(combined)) {
    return 'panic_caught_shock';
  }
  if (/\b(walk|road|errand|bag|market|sabzi|going|leaving|office)\b/.test(combined)) {
    return 'reluctant_errand_walk';
  }
  return 'general_comedy';
}

/**
 * Generate non-spoiler, fast-read (<=42 char single line) Hinglish meme caption ideas
 * grounded in Incongruity, Benign Violation, POV Roleplay & Desi Dialogue Colon formulas.
 */
export function suggestTopBarCaptions({
  reelType = '',
  topic = '',
  videoSummary = '',
  transcript = '',
  limit = 6
} = {}) {
  const profile = classifyReelType({ reelType, topic, videoSummary, transcript });
  const arc = detectComedyOrEmotionalArc({ reelType: profile.id, topic, videoSummary, transcript });
  const bank = ARC_CAPTION_BANK[arc] || ARC_CAPTION_BANK.general_comedy;

  const candidates = bank.map((item, idx) => ({
    rank: idx + 1,
    captionText: item.text,
    emoji: item.emoji,
    formula: item.formula,
    charCount: item.text.length,
    wordCount: item.text.split(/\s+/).filter(Boolean).length,
    whyItWorks: item.why
  }));

  return {
    reelType: profile.id,
    detectedArc: arc,
    rulesApplied: [
      'Anti-Spoiler Law: Metaphor/POV setup without narrating the clip ending',
      'Ultra-Fast Scan: <= 42 chars / 3-7 words for single-line 0.5s comprehension',
      'Hinglish Code-Switching: Conversational Indian household, salary, student, or emotional framing'
    ],
    candidates: candidates.slice(0, Math.max(1, Math.min(10, Number(limit) || 6)))
  };
}

/**
 * Score a candidate top-bar caption and flag literal narration, spoilers, or excessive length.
 */
export function auditCaptionQuality(captionText = '', { videoSummary = '', topic = '', reelType = '' } = {}) {
  const clean = String(captionText || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').trim();
  const charCount = clean.length;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;

  let score = 60;
  const warnings = [];
  let formulaDetected = 'direct_statement';

  for (const fp of FORMULA_PATTERNS) {
    if (fp.re.test(clean)) {
      score += fp.bonus;
      formulaDetected = fp.name;
      break;
    }
  }

  const isLiteralNarration = LITERAL_NARRATION_PATTERNS.some(re => re.test(clean));
  if (isLiteralNarration) {
    score -= 35;
    warnings.push('Literal video narration/spoiler detected — rewrite as relatable Desi POV, Dialogue Colon, or Metaphor.');
  }

  if (charCount > 44) {
    score -= 15;
    warnings.push(`Too long (${charCount} chars); keep <= 42 chars so 1 line stays huge and readable in 0.5s.`);
  } else if (charCount >= 14 && charCount <= 38) {
    score += 15;
  }

  if (wordCount > 8) {
    score -= 10;
    warnings.push(`Too many words (${wordCount}); aim for 4-7 punchy words.`);
  }

  score = Math.max(0, Math.min(100, score));
  const suggestions = score < 70
    ? suggestTopBarCaptions({ reelType, topic, videoSummary, limit: 3 }).candidates.map(c => `${c.captionText} (${c.formula})`)
    : [];

  return {
    score,
    verdict: score >= 75 ? 'strong_meme_hook' : score >= 55 ? 'acceptable_hook' : 'weak_literal_or_bloated',
    formulaDetected,
    isLiteralNarration,
    charCount,
    wordCount,
    warnings,
    betterAlternatives: suggestions
  };
}
