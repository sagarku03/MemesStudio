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
      'Edge-to-edge 9:16 pure #000000 black letterbox, single-line bold white Inter 24pt Black / Kabel top caption hugging directly above the video, beat-synced Insta Music (or sidechain-ducked Hindi dialogue BGM), and flush corner mirrored PNG cutout.',
    renderer: 'renderCapCutStyleReel',
    defaults: {
      fitMode: 'capcut_fullwidth',
      captionBg: false,
      stickerAlign: 'flush',
      stickerPosition: 'auto',
      stickerMirror: 'auto'
    },
    bestForMoods: [
      'funny_comedy',
      'emotional_sad',
      'wholesome_heartwarming',
      'couple_romantic',
      'sigma_motivation',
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
 * Resolve an explicit style name/ID (e.g. "Classic Cutout") or auto-pick the best
 * fitting style from the registered style catalog based on video mood/metadata.
 */
export function resolveEditingStyle({
  style = 'auto',
  reelType = '',
  captionText = '',
  videoSummary = ''
} = {}) {
  const raw = String(style || 'auto').trim().toLowerCase();
  if (!raw || raw === 'auto') {
    // Ready for multi-style auto-selection as additional styles are registered
    const candidates = Object.values(EDITING_STYLES);
    const matched = reelType
      ? candidates.find(s => Array.isArray(s.bestForMoods) && s.bestForMoods.includes(reelType))
      : null;
    const chosen = matched || EDITING_STYLES[DEFAULT_STYLE_ID];
    return {
      ...chosen,
      selectedBy: candidates.length > 1 ? 'auto_detected_by_video' : 'default_classic_cutout'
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
