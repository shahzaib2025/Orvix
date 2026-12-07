---
name: website_motion_max
description: "Shared MAX motion guardrails and a router to the relevant library-specific skills. Technical only; no page or visual recipe."
---

# Design MAX motion implementation router

Use after choosing the MAX visual direction, and only when implementing motion. This is shared engineering guidance and a router to focused library skills. It does not prescribe a visual motif, composition, page structure, effect sequence, or reusable design.

### Choose a distinct motion/text family

Before implementation, name two or three motion/text families that fit the subject and materially differ from the supplied recent designs. Do not default to the canonical starter's generic word reveal, native `strokeDashoffset` draw, counter and pin combination when the subject calls for a different language. Real families include SplitText line/word/character choreography, ScrambleText, TextPlugin, DrawSVG, MorphSVG, Flip, canvas/WebGL, image sequences, CSS masks/clip paths, variable-font or kinetic typography, cursor/velocity-driven motion, and spatial depth/parallax. Choose because the movement means something, not because it is available.

The native `strokeDashoffset` and manual word-splitter patterns are **fallbacks**, not defaults. If the design's motion idea needs DrawSVG/MorphSVG/Flip/SplitText/ScrambleText/TextPlugin, read the matching skill and use the real plugin family. If a recent design already used the same family combination, choose a different one or explain the concrete subject reason it must repeat.

## Choose the technical guidance that applies

- For a qualifying new full MAX website, the existing MAX contract uses **GSAP, ScrollTrigger, and Lenis together**, unless the human requests static treatment, another stack, reference fidelity, or a concrete scope/technical constraint prevents it. Read `gsap`, `scrolltrigger`, and `lenis` before substantial implementation of that stack.
- Read `gsap_svg` when implementing Flip-based layout transitions, SVG drawing, or SVG morphing. Read `gsap_text` when implementing SplitText, ScrambleText, or TextPlugin effects. Read both only when both technique families are actually chosen.
- Read `threejs` only when the human requests 3D or selects Orvix's existing 3D website option. Do not add Three.js because MAX is selected.
- Read `gltf_assets` in addition to `threejs` only when a requested 3D task needs external model or texture sourcing, licensing, validation, conversion, import, or optimization. Skip it for a wholly procedural scene. It is an asset-pipeline reference, not a scene template.
- For a short study, repair, static site, or existing page, read only the relevant technical skill(s). Explicit human constraints and the actual project stack take precedence. Do not load unused plugin guidance just to increase motion.

### Section Sculptor Motion Rule (Single Section Edits & Redesigns)

> [!IMPORTANT]
> **Full Website vs. Section Sculptor Rule:**
> - When creating, redesigning, or overhauling an **entire website or landing page**, the full MAX motion stack (**GSAP + ScrollTrigger + Lenis together**) is **mandatory** for qualifying full sites.
> - The **Section Sculptor Rule below applies ONLY** when the human isolates an **individual component or single section on an existing working website** (e.g. "redesign only the hero section"). Never apply Section Sculptor restrictions to new full-site builds!

When instructed to design, redesign, style, or upgrade an individual section (such as a Hero section redesign, feature grid, interactive showcase, or pricing table) on an existing website:
1. **Zero Scroller Hijacking:** Do **NOT** re-instantiate, replace, or hijack the global page scroller. Never call `new Lenis()` or attach global window smooth-scrolling wrappers if the rest of the website is already functioning with native or pre-existing scroll.
2. **Component-Scoped Timelines:** Restrict motion exclusively to component-level GSAP timelines (`gsap.timeline()`), interactive cursor glows, hover physics, local SVG drawing/morphing, and scoped ScrollTriggers anchored strictly to that section's DOM boundaries.
3. **No Global Collisions:** Do not attach uncoordinated global ticker callbacks, full-page scrub bars, or document-level scroll listeners that could conflict with existing modals, mobile drawers, or pre-existing third-party libraries. Local timelines must clean up properly.

### GSAP plugin availability and resilience

GSAP 3.13+ includes `SplitText`, `DrawSVGPlugin`, `MorphSVGPlugin`, `ScrambleTextPlugin`, `ScrollSmoother`, `InertiaPlugin` and the rest of the plugin set in the public npm package and CDN, free for commercial use. Use the installed version and the official plugin for the technique the design actually needs; register only the plugins the page uses, and confirm the installed export before instantiation.

Keep a native, SplitType or Flubber fallback for an older pinned dependency, a missing import or an explicit no-dependency constraint. Do not present a fallback as equivalent when the requested draw, morph or split fidelity needs the real plugin. `ScrollSmoother` is not part of the selected MAX stack: Lenis is the smooth-scroll owner, and two smooth-scroll owners must not run together. Use `InertiaPlugin` only when drag inertia is actually part of the interaction; free `Draggable` remains available.

Use registered skill IDs with `read_skill` in direct execution. In native OpenCode, read the exact registered files using its native read tool, without indexing or registering the managed skill directory as a project. Read complete files. Reuse successful reads in this task unless their content changed.

## Shared implementation rules

Install or import libraries in the generated website project, using its existing package manager and lockfile. A dependency in Orvix's Electron app does not animate a generated site. Preserve the site's framework. For buildless delivery, use explicitly versioned, compatible CDN imports and serve ES modules over HTTP; do not tell the human to open a module-based `index.html` through `file://` when browser security blocks it. Consult the official API for the exact installed version when details may have changed. Do not copy a demo page, library starter, visual scaffold, or preset composition.

The libraries must cause the intended behavior to appear in the actual site. An import, dependency declaration, code comment, or decorative-only motion is not evidence of successful integration. Keep ordinary content present and readable before initialization; if a script or asset fails, the useful page and controls must remain. Classify actual failures from their diagnostics instead of guessing that every exception means WebGL is unavailable.

Give the required MAX stack distinct, subject-led responsibilities: GSAP coordinates related animation states, ScrollTrigger connects chosen states to real scroll positions and pins only a fitting scene, and Lenis smooths the page's actual scroll through the same clock as ScrollTrigger. This is a tool-role guide, not a visual recipe; never add generic motion just to demonstrate a library. Before claiming integration, confirm the generated page loaded the intended version, registered the required plugin, created the intended instance, and visibly changed the actual scene elements. If one library or remote import is unavailable, keep a complete non-motion page and report the limitation truthfully.

### Canonical MAX motion starter pattern

Follow this unified integration architecture for GSAP + ScrollTrigger + Lenis. Include the installed Lenis stylesheet (`lenis/dist/lenis.css` for the package build, or the documented CDN stylesheet for a buildless page); the documented classes and `data-lenis-prevent` rules rely on it.

```javascript
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lenis = null;
let tick = null;

function startSmoothScroll() {
  if (!window.gsap || !window.ScrollTrigger || reduceMotion.matches || lenis) return;
  gsap.registerPlugin(ScrollTrigger);
  lenis = new Lenis({
    duration: 1.2,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t))
  });
  window.lenis = lenis; // one instance for page controls and drawers
  lenis.on('scroll', ScrollTrigger.update);
  tick = (time) => lenis.raf(time * 1000);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);
}

function stopSmoothScroll() {
  if (!lenis) return;
  if (tick) gsap.ticker.remove(tick);
  lenis.destroy();
  window.lenis = null;
  lenis = null;
  tick = null;
}

if (window.gsap && window.ScrollTrigger) {
  startSmoothScroll();

  const mm = gsap.matchMedia();
  mm.add("(min-width: 1024px) and (min-height: 700px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)", () => {
    // Pinned storytelling scenes and horizontal scrub tracks (desktop mouse/trackpad only).
    // Return a cleanup function that reverts the timelines and triggers created here.
    return () => {};
  });
  mm.add("(max-width: 1023px), (max-height: 699px), (hover: none), (pointer: coarse), (prefers-reduced-motion: reduce)", () => {
    // Natural vertical flow for mobile, short views and reduced motion. No pins.
  });

  window.addEventListener('load', () => ScrollTrigger.refresh());
  if (document.fonts?.ready) document.fonts.ready.then(() => ScrollTrigger.refresh());
}

reduceMotion.addEventListener('change', () => {
  stopSmoothScroll();
  startSmoothScroll();
  if (window.ScrollTrigger) ScrollTrigger.refresh();
});
```

In a module or framework project, import GSAP, ScrollTrigger and Lenis and apply the same checks and lifecycle with the imported bindings instead of `window` globals. Keep the drawer/modal controls pointed at the same instance through a shared module reference.

Give each animated property one coordinated owner. A single timeline or explicit sequence should own related states; avoid unrelated timers or competing triggers that animate the same property. Use explicit end states where an earlier animation's captured state could make a later animation finish hidden. Keep reading content visible on forward scroll, reverse scroll, re-entry, and refresh. Stop unnecessary ambient work when its scene is off-screen or the document is hidden, and clean up only resources this page owns; never stop a shared global ticker to pause one scene.

Respect reduced motion on initial load and when the preference changes at runtime. A reduced-motion state still contains the full subject, text, story stages and controls in a stable, reachable composition. Disable or simplify JavaScript motion and CSS transitions without leaving scrubbed content hidden or pinned to one inaccessible stage. Keep keyboard access, visible focus, legible contrast throughout intermediate states, and usable mobile behavior. Supply a meaningful fallback when optional libraries, network imports, or WebGL fail.

## Use existing evidence efficiently

Use the existing bounded browser evidence; do not add another review stage, background server, automatic polishing loop, or repeated inspection pass. Browser captures support only observed states. For motion, use actual selectors from the changed source, sample meaningful forward and reverse states, inspect after entrances settle, and check mobile and reduced motion within the existing allowance. If the current browser tool exposes motion checkpoints, use at most six frames, two viewports and settle_ms up to 500; if it does not, report the motion as unverified. Preserve time-separated samples when checking sustained movement. After the final source edit, reserve one fresh browser capture and the primary-action assertion when relevant. Report what was observed and what was not verified; syntax or build success alone does not establish motion quality.

For a major animated scene, the existing storyboard must connect its input (time, scroll or interaction), the real subject element, and the understandable visual change. During the existing review, inspect that element before, during and after the intended state change, including reverse/re-entry when the scene supports it. A one-shot entrance on a decorative object does not prove that a section has meaningful motion. If the visual barely changes, the motion hides information, or the scene's purpose is unclear, fix the implementation or simplify the scene and describe the remaining limitation.

Useful primary references: [GSAP docs](https://gsap.com/docs/), [ScrollTrigger](https://gsap.com/docs/v3/Plugins/ScrollTrigger/), [Lenis documentation](https://github.com/darkroomengineering/lenis), [Three.js manual](https://threejs.org/manual/), and the official GSAP API pages for the selected plugins. Check the actual version and API before relying on older snippets.
