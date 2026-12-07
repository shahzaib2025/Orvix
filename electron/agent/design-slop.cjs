// Serialized into the preview page. Never return raw page copy, full CSS rules,
// file paths, or asset URLs—only bounded structural/style diagnostics.
function inspectDesignSlop() {
  let _colorCtx = null;
  const parseRgba = value => {
    const raw = String(value || '').trim();
    if (!raw || raw === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(raw);
    if (m) {
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
    }
    const srgb = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/i.exec(raw);
    if (srgb) {
      const a = srgb[4] === undefined ? 1 : srgb[4].endsWith('%') ? parseFloat(srgb[4]) / 100 : Number(srgb[4]);
      return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a };
    }
    try {
      if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', raw)) return null;
      _colorCtx ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      if (!_colorCtx) return null;
      _colorCtx.clearRect(0, 0, 1, 1);
      _colorCtx.fillStyle = raw;
      _colorCtx.fillRect(0, 0, 1, 1);
      const d = _colorCtx.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch {
      return null;
    }
  };
  const isVisible = el => {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0.05;
  };
  const primaryFont = style => {
    const first = String(style.fontFamily || '').split(',')[0] || '';
    return first.replace(/['"]/g, '').trim().toLowerCase();
  };

  const findings = [];
  const main = document.querySelector('main,[role="main"]') || document.body;

  // 1. Font uniformity (single generic Inter/Roboto/system font across display & body)
  const genericFonts = new Set(['inter', 'roboto', 'arial', 'helvetica', 'system-ui', '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'sans-serif']);
  const fontSample = [...document.querySelectorAll('h1,h2,h3,p,li')].filter(isVisible).slice(0, 80);
  const headingFonts = new Set();
  const bodyFonts = new Set();
  for (const el of fontSample) {
    const f = primaryFont(getComputedStyle(el));
    if (!f) continue;
    if (/^H[1-3]$/.test(el.tagName)) headingFonts.add(f);
    else bodyFonts.add(f);
  }
  const allFonts = new Set([...headingFonts, ...bodyFonts]);
  if (allFonts.size === 1 && headingFonts.size > 0 && bodyFonts.size > 0 && genericFonts.has([...allFonts][0])) {
    findings.push({
      id: 'font_uniformity_slop',
      severity: 'major',
      dimension: 'originality',
      count: 1,
      observation: `All sampled display headings and body text collapse onto a single default font (${[...allFonts][0]}).`,
      suggestion: 'Create intentional typographic contrast by pairing an expressive display typeface with a complementary body or monospace voice.'
    });
  }

  // 2. Gradient box standing in for hero visual/media
  const h1 = main.querySelector('h1');
  const hero = h1?.closest('section,[data-hero],.hero') || h1?.parentElement;
  if (hero) {
    const hasHeroMedia = [...hero.querySelectorAll('img,canvas,video,svg')].some(el => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (el.tagName === 'IMG') return el.complete && el.naturalWidth > 0 && r.width >= 72 && r.height >= 72;
      if (el.tagName === 'SVG') return r.width >= 96 && r.height >= 72;
      return r.width >= 80 && r.height >= 80;
    });
    const heroEls = [hero, ...hero.querySelectorAll('*')].slice(0, 60);
    const hasGradientBox = heroEls.some(el => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width >= innerWidth * 0.22 && r.height >= 120 && /gradient\(/i.test(getComputedStyle(el).backgroundImage || '');
    });
    if (!hasHeroMedia && hasGradientBox) {
      findings.push({
        id: 'gradient_placeholder_hero',
        severity: 'major',
        dimension: 'composition',
        count: 1,
        observation: 'The hero relies on a CSS gradient container with no real photograph, <canvas>, <video>, or authored SVG artwork.',
        suggestion: 'Anchor the first viewport with a real editorial photograph, custom 2D <canvas> visual, or substantial authored SVG scene rather than gradient filler.'
      });
    }
  }

  // 3. Repeated 3+ card grids with icon tile stacked above heading
  const containers = [...main.querySelectorAll('section,div,ul')].filter(el => {
    if (!isVisible(el) || el.children.length < 3 || el.children.length > 9) return false;
    const d = getComputedStyle(el).display;
    return d === 'grid' || d === 'flex';
  }).slice(0, 45);
  let iconCardGrids = 0;
  let iconCardCount = 0;
  for (const container of containers) {
    const visibleChildren = [...container.children].filter(isVisible);
    if (visibleChildren.length < 3) continue;
    const rowBoxes = visibleChildren.map(c => c.getBoundingClientRect());
    const distinctX = new Set(rowBoxes.map(b => Math.round(b.left / 40))).size;
    if (distinctX < 3) continue;
    const containerText = (container.textContent || '').slice(0, 600);
    if (/(?:\$\d|€\d|\/mo\b|per month|pricing)/i.test(containerText)) continue;
    const matchingCards = visibleChildren.filter(card => {
      const heading = card.querySelector('h2,h3,h4,h5');
      const para = card.querySelector('p');
      if (!heading || !para) return false;
      const hRect = heading.getBoundingClientRect();
      const iconLike = [...card.querySelectorAll('svg,i,span,div')].find(node => {
        if (!isVisible(node) || node === heading || node.contains(heading)) return false;
        const r = node.getBoundingClientRect();
        return r.width >= 16 && r.width <= 68 && r.height >= 16 && r.height <= 68 && r.bottom <= hRect.top + 12;
      });
      return Boolean(iconLike);
    });
    if (matchingCards.length >= 3) {
      iconCardGrids++;
      iconCardCount += matchingCards.length;
    }
  }
  if (iconCardGrids > 0) {
    findings.push({
      id: 'icon_tile_card_grid',
      severity: 'major',
      dimension: 'composition',
      count: iconCardCount,
      observation: `Detected ${iconCardGrids} multi-column card row(s) (${iconCardCount} cards) repeating an icon-above-heading card scaffold.`,
      suggestion: 'Replace repeating equal icon-above-heading cards with asymmetric editorial splits, hairline specification bands, tabular indexes, or interactive demonstrations.'
    });
  }

  // 4. Nested rounded card boxes (>= 3 levels deep)
  const isBoxedContainer = el => {
    const s = getComputedStyle(el);
    const radius = parseFloat(s.borderTopLeftRadius) || 0;
    const bw = parseFloat(s.borderTopWidth) || 0;
    const bc = parseRgba(s.borderTopColor);
    const bg = parseRgba(s.backgroundColor);
    const hasBorder = bw >= 0.5 && s.borderTopStyle !== 'none' && (!bc || bc.a > 0.05);
    const hasSurface = bg && bg.a > 0.05;
    return radius >= 4 && (hasBorder || hasSurface) && el.getBoundingClientRect().height >= 40;
  };
  let maxCardDepth = 0;
  const boxedNodes = [...main.querySelectorAll('section,article,aside,div')].filter(isVisible).slice(0, 180);
  for (const el of boxedNodes) {
    if (!isBoxedContainer(el)) continue;
    let depth = 1;
    for (let p = el.parentElement; p && p !== document.body && depth < 6; p = p.parentElement) {
      if (isBoxedContainer(p)) depth++;
    }
    if (depth > maxCardDepth) maxCardDepth = depth;
  }
  if (maxCardDepth >= 3) {
    findings.push({
      id: 'nested_card_boxes',
      severity: 'minor',
      dimension: 'craft',
      count: maxCardDepth,
      observation: `Rounded surface/bordered boxes are nested ${maxCardDepth} levels deep.`,
      suggestion: 'Flatten nested containers so cards or panels sit cleanly on open negative space or hairline structural divisions.'
    });
  }

  // 5. Dual solid-filled CTA buttons next to each other in top viewport
  const heroButtons = [...document.querySelectorAll('header a,header button,main a,main button')].filter(el => {
    if (!isVisible(el)) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight * 1.15 && r.height >= 28 && r.width >= 60;
  }).slice(0, 24);
  let dualFilledPairs = 0;
  for (let i = 0; i < heroButtons.length - 1; i++) {
    const a = heroButtons[i], b = heroButtons[i + 1];
    if (a.parentElement !== b.parentElement) continue;
    const cA = parseRgba(getComputedStyle(a).backgroundColor);
    const cB = parseRgba(getComputedStyle(b).backgroundColor);
    if (cA && cB && cA.a >= 0.85 && cB.a >= 0.85) {
      const rA = a.getBoundingClientRect(), rB = b.getBoundingClientRect();
      if (Math.abs(rA.top - rB.top) < 16 && Math.abs(rB.left - rA.right) < 40) dualFilledPairs++;
    }
  }
  if (dualFilledPairs > 0) {
    findings.push({
      id: 'dual_filled_hero_ctas',
      severity: 'minor',
      dimension: 'craft',
      count: dualFilledPairs,
      observation: 'Adjacent buttons in the hero/header share equal opaque solid fills instead of primary vs. secondary hierarchy.',
      suggestion: 'Make only one CTA solid primary and demote adjacent actions to subtle outline or typographic link treatments.'
    });
  }

  // 6. Heading hierarchy skips (e.g., h1 -> h3)
  const headingLevels = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(isVisible).slice(0, 50).map(h => Number(h.tagName[1]));
  let skippedLevels = 0;
  for (let i = 1; i < headingLevels.length; i++) {
    if (headingLevels[i] > headingLevels[i - 1] + 1) skippedLevels++;
  }
  if (skippedLevels > 0) {
    findings.push({
      id: 'heading_hierarchy_skip',
      severity: 'minor',
      dimension: 'accessibility',
      count: skippedLevels,
      observation: `Detected ${skippedLevels} skipped heading level jump(s) (e.g. h1 directly to h3).`,
      suggestion: 'Maintain semantic sequential heading levels (h1 -> h2 -> h3) and use utility classes for visual size differences.'
    });
  }

  // 7. Border-radius sprawl across visible panels/controls
  const radii = new Set();
  for (const el of [...main.querySelectorAll('section,article,div,button,a,input')].filter(isVisible).slice(0, 120)) {
    const r = el.getBoundingClientRect();
    if (Math.abs(r.width - r.height) < 2 && parseFloat(getComputedStyle(el).borderTopLeftRadius) >= r.width * 0.45) continue; // ignore circular avatars/dots
    const px = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
    if (px > 0 && px < 100) radii.add(px);
  }
  if (radii.size >= 6) {
    findings.push({
      id: 'radius_sprawl',
      severity: 'minor',
      dimension: 'craft',
      count: radii.size,
      observation: `Found ${radii.size} distinct border-radius values across visible components.`,
      suggestion: 'Consolidate to a cohesive 1-2 step corner-radius system (or crisp 0px architectural edges).'
    });
  }

  // Helpers for section background & header continuity
  const effectiveBg = el => {
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const s = getComputedStyle(cur);
      const bg = parseRgba(s.backgroundColor);
      const hasGradient = /gradient\(/i.test(s.backgroundImage || '');
      if (bg && bg.a >= 0.25) return { ...bg, hasGradient };
      if (hasGradient) return { r: 128, g: 128, b: 128, a: 1, hasGradient: true };
    }
    return { r: 255, g: 255, b: 255, a: 1, hasGradient: false };
  };
  const relLum = ({ r, g, b }) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  // 8. Abrupt alternating checkerboard section backgrounds without transitions
  const sections = [...(main ? main.querySelectorAll(':scope > section') : document.querySelectorAll('section'))]
    .filter(el => isVisible(el) && el.getBoundingClientRect().height >= 140 && el.getBoundingClientRect().width >= innerWidth * 0.6)
    .slice(0, 20);
  let polarityFlips = 0;
  let toneFlips = 0;
  let prevBg = null;
  let hasDarkBand = false;
  let hasLightBand = false;
  for (const sec of sections) {
    const bg = effectiveBg(sec);
    const lum = relLum(bg);
    if (lum <= 0.25) hasDarkBand = true;
    if (lum >= 0.55) hasLightBand = true;
    if (prevBg && !bg.hasGradient && !prevBg.hasGradient) {
      const dist = Math.hypot(bg.r - prevBg.r, bg.g - prevBg.g, bg.b - prevBg.b);
      const lumDiff = Math.abs(lum - prevBg.lum);
      if (dist >= 14 && lumDiff >= 0.05) toneFlips++;
      if (((prevBg.lum >= 0.55 && lum <= 0.25) || (prevBg.lum <= 0.25 && lum >= 0.55)) && lumDiff >= 0.4) polarityFlips++;
    }
    prevBg = { ...bg, lum };
  }
  if ((polarityFlips >= 2 && toneFlips >= 3) || toneFlips >= 5) {
    findings.push({
      id: 'abrupt_band_palette_whiplash',
      severity: 'major',
      dimension: 'composition',
      count: Math.max(polarityFlips, toneFlips),
      observation: `Detected ${toneFlips} abrupt section background shifts (${polarityFlips} light/dark polarity flips) down the page without transition bridges.`,
      suggestion: 'Unify section grounds or transition smoothly across sections with ScrollTrigger color/surface morphs, overlapping media plates, or gradient bridges instead of flat alternating bands.'
    });
  }

  // 9. Sticky/fixed header clashing starkly with contrasting dark or light bands
  const fixedHeader = [...document.querySelectorAll('header,[role="banner"],nav')].find(el => {
    if (!isVisible(el)) return false;
    const pos = getComputedStyle(el).position;
    const r = el.getBoundingClientRect();
    return (pos === 'fixed' || pos === 'sticky') && r.height >= 28 && r.height <= 140 && r.width >= innerWidth * 0.7;
  });
  if (fixedHeader) {
    const hs = getComputedStyle(fixedHeader);
    const hBg = parseRgba(hs.backgroundColor);
    if (hBg && hBg.a >= 0.55) {
      const hLum = relLum(hBg);
      if ((hLum >= 0.6 && hasDarkBand) || (hLum <= 0.22 && hasLightBand)) {
        findings.push({
          id: 'header_contrast_clash',
          severity: 'minor',
          dimension: 'craft',
          count: 1,
          observation: 'Fixed header retains an opaque contrasting tone across light and dark sections.',
          suggestion: 'Adapt header background and ink dynamically on scroll (via ScrollTrigger contrast classes or transparent glass) so navigation blends cleanly over dark and light sections.'
        });
      }
    }
  }

  // 10. Clipped SplitText / heading wrapper slicing glyphs vertically
  const clippedHeadings = [...document.querySelectorAll('h1,h2,h3,[data-split],.split-line')].filter(el => {
    if (!isVisible(el)) return false;
    const s = getComputedStyle(el);
    const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
    const masked = s.overflowY === 'hidden' || s.overflowY === 'clip' || (p && (p.overflowY === 'hidden' || p.overflowY === 'clip'));
    return masked && el.clientHeight > 8 && el.scrollHeight > el.clientHeight + Math.max(5, el.clientHeight * 0.12);
  }).length;
  if (clippedHeadings > 0) {
    findings.push({
      id: 'clipped_heading_mask',
      severity: 'minor',
      dimension: 'craft',
      count: clippedHeadings,
      observation: `Detected ${clippedHeadings} heading/split-text wrapper(s) clipping vertical text height.`,
      suggestion: 'Increase SplitText/heading wrapper line-height or vertical padding and add scroll-margin-top above the fixed header so headlines are never sliced.'
    });
  }

  return {
    findings,
    fontsObserved: [...allFonts].slice(0, 8),
    radiiCount: radii.size,
    iconCardGrids,
    toneFlips,
    polarityFlips,
  };
}

function designSlopFindings(views = [], profile = 'normal', designPack = 'orvix') {
  if (!Array.isArray(views) || !views.length || profile === 'none' || profile === 'app') return [];
  const findings = [];
  const seen = new Set();
  for (const view of views) {
    const list = view?.metrics?.designSlop?.findings;
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item?.id) continue;
      const key = `${item.id}:${view.label || 'desktop'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Font uniformity, icon-card grids, checkerboard band flips, and header/heading defects block under MAX/Hallmark/Impeccable.
      const elevated = (profile === 'max' || designPack === 'hallmark' || designPack === 'impeccable')
        && ['icon_tile_card_grid', 'gradient_placeholder_hero', 'font_uniformity_slop', 'abrupt_band_palette_whiplash', 'header_contrast_clash', 'clipped_heading_mask'].includes(item.id);
      if (item.severity === 'major' || elevated) {
        findings.push({ ...item, view: view.label || 'desktop', severity: 'major' });
      } else {
        findings.push({ ...item, view: view.label || 'desktop' });
      }
    }
  }
  return findings;
}

module.exports = { inspectDesignSlop, designSlopFindings };
