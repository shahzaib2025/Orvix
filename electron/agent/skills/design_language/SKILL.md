---
name: design_language
description: "Visual art direction vocabulary, composable aesthetic axes (Hallmark, Impeccable, Orvix Default), and strict anti-slop prohibitions for frontend design."
---

# Design language & anti-slop art direction

Use this skill alongside your active website profile (`website_design_max`, `website_design_medium`, or `website_design`) and `website_full_architecture` when building or redesigning a website.

### Skill Responsibility & Precedence
- **`website_full_architecture` owns:** Section count, page structure, narrative visitor progression, and navigation/footer contracts.
- **`website_design_max` (or active profile) owns:** Choreography, motion families, technical JS/GSAP integration, and layout verification.
- **`design_language` owns:** Visual world, typographic tension, surface/color posture, material-first imagery vs. procedural visuals, and anti-slop prohibitions. It never dictates section count or page sequence.
- Read only the section below matching your active `designPack` setting (`orvix`, `hallmark`, or `impeccable`) in Task settings.

---

## Active Pack Rules

### 1. `orvix` (Orvix Default / Bold MAX Art Direction)
Push past generic SaaS templates by committing to a clear aesthetic posture in `design_brief`:
- **Typography Tension:** Pair expressive display faces (editorial serif, condensed grotesque, or technical display) with contrasting body/metadata fonts at decisive scale contrast (`clamp(3.5rem, 9vw, 10rem)` hero headings vs tight tracked monospace or humanist sans). Never collapse everything onto default `Inter` or system sans.
- **No Generic Card Grids:** Refuse repeating 3-column or 4-column equal rounded cards with small icon tiles stacked above headings unless rendering a real data/pricing matrix. Replace them with alternating editorial compositions: asymmetric splits, full-bleed bands, tabular specs with hairline dividers, horizontal tracks, or layered interactive artifacts.
- **Tactile Surfaces & Restrained Color:** Anchor on one authentic ground (warm paper stock, obsidian charcoal with grain/field, mineral clay, or stark broadsheet white) plus crisp hairline dividers and a single high-contrast accent—never generic multi-stop purple/indigo hero glows.
- **Real Media or Procedural 2D Canvas:** Ground focal scenes in curated subject photography (`find_images`) or custom 60fps interactive `<canvas>` / kinetic SVG visuals—never empty CSS gradient boxes standing in for visuals.

### 2. `hallmark` (Composable 4-Axis Anti-Slop)
Compose a fresh departure point by choosing distinct values across four independent axes (never repeat the same corner twice across builds):
1. **Surface & Stock:** Warm editorial paper (`#efeae0`), raw obsidian + optical glow/grain, pigmented ceramic stone (sage/ochre/oxblood), or crisp broadsheet white with 1px ink rules.
2. **Type Stance:** Poster high-contrast serif + mono indices, condensed kinetic display bleeding near viewport edges, italic serif callouts, or geometric brutalist with vertical rail counters.
3. **Palette & Geometry:** Sharp `0px–2px` Swiss grid lines + 1 signal accent, risograph duotone inks, or sculptural clip-path masks & asymmetric overlaps (zero generic card drop shadows or rounded glass pills everywhere).
4. **Material-First Media:** Real documentary photography with clear subject framing (`find_images`), custom interactive `<canvas>` field, or pure typographic sculpture—never gradient boxes hiding missing artwork.

### 3. `impeccable` (Editorial Restraint & Precision)
Channel strict print-inspired clarity and discipline:
- **Typography & Measure:** Generous body line lengths (`55ch–68ch`), strong hierarchy without inflated decoration, crisp uppercase tracked eyebrow labels, and zero single-font slop.
- **Contrast & Surfaces:** High ink-to-paper legibility across every control and overlay state, minimal surface tiering, no nested card-inside-card boxes (`>= 3` rounded container levels), and subtle hairline borders over noisy elevation.
- **Restrained Accent:** One deliberate signal hue reserved exclusively for primary actions and critical visual markers—never competing filled CTA buttons side by side.

---

## Non-Negotiable Anti-Slop Prohibitions (All Packs)
1. **No centered-hero + 3-pill-badge stacks** followed by 3 equal icon-above-heading feature cards.
2. **No gradient filler pretending to be hero/product artwork.**
3. **No single-font `Inter`/Roboto uniformity** on expressive websites.
4. **No nested card clutter** (cards inside cards inside cards with competing borders/radii).
5. **No competing dual filled CTA buttons** side by side with equal fill weight.
6. **No jarring checkerboard background slices:** Never alternate flat unbridged section colors (e.g., cream -> dark green -> tan -> dark green) down the page. Maintain cohesive palette continuity or bridge adjacent sections cleanly via smooth ScrollTrigger background/color morphs, overlapping layered transitions, and synced adaptive sticky-header contrast polarity.
7. **No clipped SplitText / header-covered headings:** Keep `scroll-margin-top` clear of fixed headers and add slight vertical line-mask padding so display typography never slices on reveal or scroll.
