/**
 * Modular Editing Style Registry for MemesStudio.
 * Add new editing styles here as the creator defines them so AI can auto-detect
 * or match explicit style names cleanly in chat & MCP workflows.
 */

export const DEFAULT_STYLE_ID = 'classic_cutout';

export const EDITING_STYLES = {
  classic_cutout: {
    id: 'classic_cutout',
    name: 'Classic Cutout',
    aliases: ['classic cutout', 'classic_cutout', 'cutout', 'cutout_letterbox', 'capcut_cutout', 'default'],
    summary:
      'Edge-to-edge 9:16 pure #000000 black letterbox, single-line bold white Inter 24pt Black / Kabel top caption hugging directly above the video, beat-synced Insta Music (or sidechain-ducked Hindi dialogue BGM), and 1 flush corner mirrored PNG cutout.',
    renderer: 'renderCapCutStyleReel',
    defaults: {
      fitMode: 'capcut_fullwidth',
      captionBg: false,
      disableStaticSticker: false,
      stickerAlign: 'flush',
      stickerPosition: 'auto',
      stickerMirror: 'auto'
    },
    bestForMoods: [
      'emotional_sad',
      'wholesome_heartwarming',
      'couple_romantic',
      'sigma_motivation',
      'relatable_daily',
      'funny_comedy'
    ]
  },
  reaction_meme: {
    id: 'reaction_meme',
    name: 'Reaction Meme',
    aliases: [
      'reaction meme',
      'reaction_meme',
      'reaction',
      'video_reaction',
      'meme_reaction',
      'upgraded_cutout',
      'reaction_cut'
    ],
    summary:
      'Upgraded Classic Cutout: identical 9:16 pure #000000 black letterbox, single-line bold white Inter 24pt Black / Kabel top caption + Noto emoji, ZERO static PNG sticker — replaced by 2-3 timed animated reaction video memes (auto chromakey green-screen or crisp Circular PiP bubbles from /sdcard/A1 Memes) with meme dialogue audio mix, optional timed climax in-video subtitle, and optional laughing reaction ending cutaway.',
    renderer: 'renderCapCutStyleReel',
    defaults: {
      fitMode: 'capcut_fullwidth',
      captionBg: false,
      disableStaticSticker: true,
      reactionOverlayMode: 'auto',
      enableEndingCutaway: true
    },
    bestForMoods: [
      'funny_comedy',
      'savage_roast',
      'shock_twist',
      'relatable_daily'
    ]
  }
};

export function listEditingStyles() {
  return Object.values(EDITING_STYLES).map(s => ({
    id: s.id,
    name: s.name,
    aliases: s.aliases,
    summary: s.summary,
    renderer: s.renderer
  }));
}

/**
 * Resolve an explicit style name/ID (e.g. "Classic Cutout", "Reaction Meme") or
 * auto-detect the best fitting style from the registered catalog based on mood,
 * duration, and story complexity.
 */
export function resolveEditingStyle({
  style = 'auto',
  reelType = '',
  captionText = '',
  videoSummary = '',
  topic = '',
  durationSec = 0
} = {}) {
  const raw = String(style || 'auto').trim().toLowerCase();
  if (!raw || raw === 'auto') {
    const combined = `${captionText} ${videoSummary} ${topic}`.toLowerCase();
    const dur = Number(durationSec) || 0;

    // Aesthetic, emotional, wholesome, romantic, sigma, or very short (<8s) punch clips stay clean in Classic Cutout
    const classicMoods = new Set(['emotional_sad', 'wholesome_heartwarming', 'couple_romantic', 'sigma_motivation']);
    if (classicMoods.has(reelType) || (dur > 0 && dur < 8)) {
      return {
        ...EDITING_STYLES.classic_cutout,
        selectedBy: 'auto_detected_classic_cutout'
      };
    }

    // Explicit reaction/prank/twist/roast commentary cues or longer comedy/twist stories (>= 9s) favor Reaction Meme
    const reactionSignal = /\b(reaction|prank|twist|climax|fielding|roast|exposed|scam|chori|caught|pakda|shock|surprise|unexpected|pagal|kalesh|meme\s*reaction)\b/i.test(combined);
    const reactionMoods = new Set(['funny_comedy', 'savage_roast', 'shock_twist']);
    if (reactionSignal || (reactionMoods.has(reelType) && (dur === 0 || dur >= 9))) {
      return {
        ...EDITING_STYLES.reaction_meme,
        selectedBy: 'auto_detected_reaction_meme'
      };
    }

    return {
      ...EDITING_STYLES[DEFAULT_STYLE_ID],
      selectedBy: 'default_classic_cutout'
    };
  }

  const normalized = raw.replace(/[\s-]+/g, '_');
  for (const s of Object.values(EDITING_STYLES)) {
    const matchesId = s.id.toLowerCase() === normalized || s.name.toLowerCase() === raw;
    const matchesAlias = (s.aliases || []).some(a => a.toLowerCase() === raw || a.toLowerCase().replace(/[\s-]+/g, '_') === normalized);
    if (matchesId || matchesAlias) {
      return {
        ...s,
        selectedBy: 'explicit_style'
      };
    }
  }

  const available = Object.values(EDITING_STYLES).map(s => `"${s.name}" (${s.id})`).join(', ');
  throw new Error(`Unknown editing style "${style}". Available styles: ${available}`);
}
