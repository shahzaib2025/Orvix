---
name: gsap_svg
description: "Technical use of Flip, DrawSVG, and MorphSVG for real layout or vector changes, including compatibility and accessible fallbacks."
---

# GSAP SVG and layout-transition plugins

Use for Flip-based layout transitions or GSAP-driven SVG drawing and morphing. This is a plugin engineering reference, not a visual recipe. Read `gsap` and, for scroll-controlled progress, `scrolltrigger` as well. Choose a technique from the subject's needs; this skill does not require any particular motif or animation.

## Confirm the plugin and geometry

Inspect the project's installed GSAP version, exports, license/access requirements, and official documentation before registering a plugin. Add only plugins the selected design actually uses, and keep versions compatible with GSAP core.

### Plugin availability and fallbacks

GSAP 3.13+ includes `DrawSVGPlugin` and `MorphSVGPlugin` in the public package and CDN, free for commercial use. Use the official plugin when a real stroke draw or path morph is required; verify the installed export and register only the plugin used. `Flubber` or a native stroke-dash fallback remains useful for an older pinned GSAP or an explicit no-dependency constraint.

Do not invent package names, claim a plugin loaded when its import failed, or leave a decorative imitation in place of a requested path/shape change. If the required plugin is unavailable, use the native pattern below and report the limitation.

**Flip** animates between measured layout states. Capture a valid initial state before applying the final layout, then animate the transition from those real states. Avoid measuring every frame or repeatedly reparenting nodes. If temporary absolute positioning is used, preserve the original layout space and restore stable geometry on resize, reverse, reduced motion, and teardown. When scroll progress controls Flip, one ScrollTrigger should own the paused transition's progress; do not create competing triggers for the same element.

**DrawSVG** develops an SVG stroke, not a filled silhouette. Confirm the target has a visible stroke and appropriate stroke width; choose meaningful draw ranges and retain the completed diagram. **MorphSVG** interpolates compatible path geometry (and supported polygon/polyline inputs). Keep paths in compatible coordinate spaces and viewBoxes; convert shapes only when the resulting geometry remains accurate and maintainable. Inspect intermediate silhouettes, simplify overly complex paths when needed, and verify the visible artwork rather than a hidden target or stationary parent.

## Preserve semantics and performance

Give each path or shape one timeline owner. Confirm every selector and expected group member exists; missing-target warnings matter even if the browser has no uncaught exception. Avoid animating hundreds of unrelated paths or continuously applying expensive SVG filters. Preserve legible labels and diagrams at small sizes. If artwork persists across sections, coordinate its ownership and handoffs so leaving one section does not hide the shared parent or strand the story.

Reduced motion retains a useful finished diagram or labelled static states. Content, labels, links, and controls remain semantic and reachable outside the animated path. Do not hide the active target along with unused morph artwork. For scroll-linked work, inspect actual intermediate and reverse geometry, section handoffs, mobile scale, and a final static/reduced-motion state. Read the current official GSAP plugin documentation for [Flip](https://gsap.com/docs/v3/Plugins/Flip/), [DrawSVG](https://gsap.com/docs/v3/Plugins/DrawSVGPlugin/), and [MorphSVG](https://gsap.com/docs/v3/Plugins/MorphSVGPlugin/).

## Canonical DrawSVG & MorphSVG Starter Patterns

Use these patterns to ensure SVG elements maintain responsive scaling, stroke crispness, and clean scroll scrub:

### 1. Universal Progressive Path Drawing (Zero-Plugin Native Standard)
This is a fallback, not the default for MAX. When the subject needs real stroke drawing or path morphing, use DrawSVG/MorphSVG/Flip and read the plugin sections above; do not silently substitute the native dash pattern for every vector scene.
This pattern works natively in every browser using standard GSAP core, without requiring `DrawSVGPlugin`:
```javascript
// Register core ScrollTrigger (Free on NPM & CDN)
gsap.registerPlugin(ScrollTrigger);

const path = document.querySelector('.journey-path');
if (path && typeof path.getTotalLength === 'function') {
  // Defensive styling: preserve crisp stroke width across responsive viewports
  path.style.vectorEffect = 'non-scaling-stroke';

  // Calculate real vector length using native browser math
  const length = path.getTotalLength();
  path.style.strokeDasharray = length;
  path.style.strokeDashoffset = length; // Hidden initially

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    path.style.strokeDashoffset = '0';
  } else {
    // Animate strokeDashoffset to 0 (Universal native DrawSVG replacement)
    gsap.to(path, {
      strokeDashoffset: 0,
      ease: 'none',
      scrollTrigger: {
        trigger: path.closest('svg') || path,
        start: 'top 75%',
        end: 'bottom 25%',
        scrub: 0.8
      }
    });
  }
}
```

### 2. Semantic shape morphing (MorphSVG, Flubber or a clean cross-fade)

```javascript
const morphTarget = document.querySelector('#start-shape');
const endShape = document.querySelector('#end-shape');

if (morphTarget && endShape) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasMorph = typeof MorphSVGPlugin !== 'undefined';
  const hasFlubber = typeof flubber !== 'undefined' && typeof flubber.interpolate === 'function';
  const trigger = morphTarget.closest('section') || morphTarget;

  if (reduceMotion) {
    // Reduced motion keeps the completed state, never a hidden or half-morphed shape.
    if (hasMorph) {
      gsap.registerPlugin(MorphSVGPlugin);
      gsap.set(morphTarget, { morphSVG: endShape });
    } else if (hasFlubber) {
      morphTarget.setAttribute('d', endShape.getAttribute('d'));
    } else {
      morphTarget.style.opacity = '0';
      endShape.style.display = '';
      endShape.style.opacity = '1';
    }
  } else if (hasMorph) {
    gsap.registerPlugin(ScrollTrigger, MorphSVGPlugin);
    gsap.to(morphTarget, {
      morphSVG: endShape,
      ease: 'power2.inOut',
      scrollTrigger: { trigger, start: 'top 60%', end: 'bottom 40%', scrub: 1 }
    });
  } else if (hasFlubber) {
    const pathA = morphTarget.getAttribute('d');
    const pathB = endShape.getAttribute('d');
    const interpolator = flubber.interpolate(pathA, pathB, { maxSegmentLength: 2 });
    const morphObj = { p: 0 };
    gsap.to(morphObj, {
      p: 1,
      ease: 'power2.inOut',
      scrollTrigger: { trigger, start: 'top 60%', end: 'bottom 40%', scrub: 1 },
      onUpdate() {
        morphTarget.setAttribute('d', interpolator(morphObj.p));
      }
    });
  } else {
    // One scrubbed timeline so reverse scrolling restores both silhouettes.
    endShape.style.display = '';
    const tl = gsap.timeline({
      scrollTrigger: { trigger, start: 'top 60%', end: 'bottom 40%', scrub: true }
    });
    tl.to(morphTarget, { opacity: 0, duration: 0.5 }, 0)
      .fromTo(endShape, { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);
  }
}
```
