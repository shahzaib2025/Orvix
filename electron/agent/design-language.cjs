const crypto = require('node:crypto');

const VALID_DESIGN_PACKS = new Set(['orvix', 'hallmark', 'impeccable']);

const SURFACE_AXES = [
  { id: 'warm-editorial-stock', label: 'Warm Editorial Paper', guidance: 'Tactile warm paper ground (#f3eee4 or #ebe4d6) with subtle radial depth and hairline dividers, maintaining smooth surface continuity and adaptive header contrast rather than harsh dark/tan checkerboard slices.' },
  { id: 'obsidian-grain-field', label: 'Nocturnal Obsidian + Light Field', guidance: 'Deep volcanic charcoal ground (#0d0e11 or #141312) paired with an interactive light-reactive field or film-grain texture, luminous gradients, and seamless section-to-section tonal continuity.' },
  { id: 'tinted-ceramic-matte', label: 'Atmospheric Mineral Studio', guidance: 'Cohesive pigmented ground (slate-obsidian, deep mineral bronze, cool alabaster, or smoked sage) using smooth ScrollTrigger surface transitions and ambient depth rather than abrupt flat band cuts.' },
  { id: 'high-contrast-print', label: 'High-Contrast Editorial Broadsheet', guidance: 'Crisp off-white ground with jet ink rules, exposed Swiss grid coordinates, smooth overlapping section transitions, and zero blurred card bloat.' },
];

const TYPOGRAPHY_AXES = [
  { id: 'poster-serif-mono', label: 'Poster Serif + Technical Mono', guidance: 'Oversized display serif (clamp(3.75rem, 9vw, 9.5rem), tight line-height) colliding with crisp uppercase monospace index labels; never use default Inter-everywhere.' },
  { id: 'condensed-kinetic', label: 'Condensed Display + Humanist Sans', guidance: 'Tall condensed display lettering bleeding close to viewport edges paired with generous-measure humanist body prose.' },
  { id: 'editorial-italic-accent', label: 'Editorial High-Contrast Serif', guidance: 'Sharp optical-contrast serif headlines with italic inline emphasis inside statements and razor-clean sans-serif metadata.' },
  { id: 'brutalist-grotesque', label: 'Geometric Grotesque + Vertical Rails', guidance: 'Heavy geometric grotesque display blocks paired with rotated or margin-rail section counters and exposed typographic specs.' },
];

const PALETTE_GEOMETRY_AXES = [
  { id: 'razor-swiss-grid', label: '0px Swiss Grid + 1 Signal', guidance: '0px–2px architectural corners, full-bleed hairline row/column grid, monochrome neutrals plus one electric signal accent (vermilion, acid lime, cobalt, or saffron).' },
  { id: 'risograph-duotone', label: 'Risograph Duotone Ink', guidance: 'Two high-character print inks (e.g., rust + forest, cobalt + ochre, espresso + cream) with asymmetric framed blocks and zero generic purple gradients.' },
  { id: 'sculptural-masks', label: 'Sculptural Clip Masks & Overlaps', guidance: 'Architectural clip-path reveals, asymmetric edge overlaps, and bold negative space carving tension across alternating light and dark bands.' },
  { id: 'asymmetric-collage', label: 'Asymmetric Zine & Specimen Layers', guidance: 'Offset typographic plates, tabular specification bands, and staggered visual crops that deliberately break rigid 3-column symmetry.' },
];

const IMAGERY_MEDIA_AXES = [
  { id: 'procedural-canvas-hero', label: 'Interactive 2D Canvas / Shader Centerpiece', guidance: 'Custom 60fps pointer- and scroll-reactive 2D <canvas> artwork or kinetic SVG field driving the first viewport instead of CSS gradient filler.' },
  { id: 'documentary-photo-led', label: 'Material-First Editorial Photography', guidance: 'Real, subject-authentic photography (via find_images when helpful) cropped dramatically with zero stock-card framing or icon tiles.' },
  { id: 'kinetic-type-sculpture', label: 'Typographic Sculpture + Micro-Diagrams', guidance: 'Type and bespoke animated SVG mechanics carry the visual focus cleanly; every graphic communicates real process or state.' },
  { id: 'mixed-specimen-layers', label: 'Layered Photo + Vector Telemetry', guidance: 'Documentary imagery overlaid cleanly with sparse authored vector callouts or interactive scrubber controls—never blurred gradient blobs.' },
];

function normalizeDesignPack(value) {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (VALID_DESIGN_PACKS.has(normalized)) return normalized;
  }
  return 'orvix';
}

function selectComposableAxes(seed = '', designPack = 'orvix') {
  const hash = crypto.createHash('sha256').update(`${designPack}:${String(seed || 'default')}`).digest();
  return {
    surface: SURFACE_AXES[hash[0] % SURFACE_AXES.length],
    typography: TYPOGRAPHY_AXES[hash[1] % TYPOGRAPHY_AXES.length],
    paletteGeometry: PALETTE_GEOMETRY_AXES[hash[2] % PALETTE_GEOMETRY_AXES.length],
    imageryMedia: IMAGERY_MEDIA_AXES[hash[3] % IMAGERY_MEDIA_AXES.length],
  };
}

function designLanguageGuidance({ designPack = 'orvix', designProfile = 'normal', seed = '' } = {}) {
  const pack = normalizeDesignPack(designPack);
  if (designProfile === 'none' || designProfile === 'app') return '';

  const axes = selectComposableAxes(seed, pack);
  const commonAntiSlop = 'Forbidden AI defaults: centered-hero + 3-pill-badge stacks, 3/4-column equal cards with small icon tiles above headings, nested rounded card-inside-card boxes, single-font Inter-everywhere styling, empty CSS gradient boxes standing in for media/canvas visuals, abrupt checkerboard background cuts between adjacent sections without scroll/surface transitions, fixed light headers clashing over dark sections, clipped SplitText/header headings, and 12,000px+ padded manuals.';

  if (pack === 'hallmark') {
    return [
      `ACTIVE DESIGN LANGUAGE: HALLMARK (Composable Anti-Slop Direction):`,
      `- Reject generic SaaS templates and compose bold, tactile visual character across these suggested departure axes (adapt freely to fit the subject rather than forcing mismatched clutter):`,
      `  * Surface: ${axes.surface.label} — ${axes.surface.guidance}`,
      `  * Typography: ${axes.typography.label} — ${axes.typography.guidance}`,
      `  * Geometry & Ink: ${axes.paletteGeometry.label} — ${axes.paletteGeometry.guidance}`,
      `  * Visual Lead: ${axes.imageryMedia.label} — ${axes.imageryMedia.guidance}`,
      `- Join adjacent sections seamlessly (shared palette world, smooth ScrollTrigger background/color transitions, and adaptive sticky-header contrast polarity).`,
      `- ${commonAntiSlop}`,
    ].join('\n');
  }

  if (pack === 'impeccable') {
    return [
      `ACTIVE DESIGN LANGUAGE: IMPECCABLE (Editorial Restraint & High Craft):`,
      `- High-contrast editorial precision, decisive optical typography hierarchy, generous reading measure, strict single accent signal, cohesive section-to-section tonal continuity, and crisp contrast verification across every state.`,
      `- Departure focus: ${axes.typography.label}; ${axes.surface.label}.`,
      `- ${commonAntiSlop}`,
    ].join('\n');
  }

  if (designProfile === 'max') {
    return [
      `ACTIVE DESIGN LANGUAGE: ORVIX MAX ART DIRECTION (Bold Cohesive Digital Craft):`,
      `- Commit in design_brief to an unmistakable, atmospheric visual world tailored to the product—not flat printed PDF bands or safe SaaS card templates:`,
      `  * Continuous Surface & Depth: Keep one cohesive tonal canvas or interpolate backgrounds smoothly with ScrollTrigger across sections (never alternate raw beige/dark-green/tan stripes without transition bridges), and sync fixed header polarity cleanly over every section.`,
      `  * Joined Hero -> Section 2 Choreography: Flow or morph the Hero canvas/visual directly into Section 2 rather than terminating at a static rule, and keep total vertical height disciplined rather than bloated 12,000px+ stretches.`,
      `  * Surface & Type cue: ${axes.surface.label}; ${axes.typography.label}`,
      `  * Visual Lead: ${axes.imageryMedia.label} — ${axes.imageryMedia.guidance}`,
      `- ${commonAntiSlop}`,
    ].join('\n');
  }

  return '';
}

module.exports = {
  VALID_DESIGN_PACKS,
  SURFACE_AXES,
  TYPOGRAPHY_AXES,
  PALETTE_GEOMETRY_AXES,
  IMAGERY_MEDIA_AXES,
  normalizeDesignPack,
  selectComposableAxes,
  designLanguageGuidance,
};
