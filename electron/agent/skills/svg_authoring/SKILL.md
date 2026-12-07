# SVG authoring and motion

Use when the task asks for inline SVG, an icon or icon set, a vector illustration, a logo, a diagram, a layered hero scene, or SVG animation. This is a construction and verification guide, not a visual template. Derive the subject, composition, palette, and motion from the human brief and the selected design profile.

Verify SVG source and rendered behavior with the existing browser preview, DOM/state assertions and visual inspection. A passing structure check does not prove beauty, motion smoothness or cross-browser behavior.

## 1. Choose the medium before drawing

- Use SVG for icons, logos, diagrams, simple layered illustrations, and scenes with a manageable number of elements.
- Use a generated raster image, vectorization, or a sourced vector asset when the goal is a complex reference illustration.
- Use canvas or WebGL when the scene needs hundreds or thousands of independently animated particles or organic elements.
- Use SVG layers over a raster/canvas scene when only the overlays need crisp scaling or DOM interaction.
- Do not hand-author a dense organic scene if the projected element or animation count exceeds the budget below. Simplifying the composition or changing medium is a valid design decision.

## 2. Record the scene contract before source construction

Before writing a substantial SVG, record or state:

- `viewBox` and aspect ratio.
- Safe area for essential content.
- Ground line or anchor for a landscape/foreground scene.
- Layer order, from background to foreground.
- Reusable symbols and their intended use.
- Palette, light direction, stroke-weight system, and shape language.
- Motion catalog: target, purpose, property, trigger, duration, loop, and reduced-motion state.
- Node/animation/filter/`will-change` budget.
- Mobile crop behavior.

Do not go from a one-line concept directly to a thousand-node inline scene.

## 3. Use a scene graph, not a pile of paths

- Build repeated motifs as `<symbol>`/`<use>` or reusable `<g>` definitions.
- Use the appropriate primitive: `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, or `path`. Do not force every shape into a path.
- Name meaningful layers/groups with IDs or classes.
- Keep path data deliberate and readable; avoid thousands of tiny decorative paths when a symbol or a simpler silhouette communicates the same idea.
- Use `currentColor` or CSS custom properties for palette variation across `<use>` instances.
- Use `<defs>` for gradients, filters, symbols, masks, clip paths, and markers.
- Do not add scripts, `foreignObject`, or unexpected external references.
- Keep IDs unique and verify every fragment reference resolves.

## 4. Separate placement from motion

This is the highest-risk SVG rule.

- The outer group owns static placement: `transform="translate(...) scale(...) rotate(...)"`.
- The inner group or `<use>` owns animation.
- Never animate a CSS `transform` on the same element that carries a placement `transform` attribute. CSS `transform` overrides the SVG attribute rather than composing with it.
- Set `transform-box: fill-box` and an explicit `transform-origin` when rotating/scaling around an element's own geometry.
- Animate the `<use>` or its wrapper, not assumed internal clones. Cloned `<use>` descendants are not a normal styled DOM subtree; use inherited properties such as `currentColor`/custom properties when varying repeated symbols.
- Give each animated property one owner. Avoid competing CSS animations, GSAP timelines, and ScrollTriggers on the same property.

Recommended shape:

```html
<g transform="translate(120 420)">
  <g class="grass-sway">
    <use href="#grass-tuft"/>
  </g>
</g>
```

The outer `<g>` places the tuft. The inner `.grass-sway` moves it.

## 5. Make SVG motion deliberate

Choose the smallest tool that supports the motion:

- CSS keyframes for simple ambient loops, small reveals, and reduced-motion-friendly decorative movement.
- Web Animations API when the page needs programmatic pause/seek or deterministic sampling.
- GSAP when the task needs coordinated timelines, ScrollTrigger, DrawSVG, MorphSVG, or complex sequencing.
- SMIL only when its declarative attribute behavior is a deliberate fit and the project can support its tooling limits.
- Canvas/WebGL for dense particle or organic systems.

For every animated scene:

- State what the motion communicates.
- Prefer `transform` and `opacity`; avoid animating `d`, `cx`, `r`, layout, or expensive filters unless necessary.
- Provide a calm/rest state; not every layer needs a perpetual loop.
- Stop unnecessary work when the scene is off-screen or the document is hidden when practical.
- Respect `prefers-reduced-motion`: stop or simplify motion and preserve the complete readable scene.
- For long automatic motion, provide a pause/stop/hide mechanism where practical.
- Do not claim motion from a declaration, import, or static screenshot. Verify actual visible change at meaningful times.

## 6. Design the responsive crop

- `preserveAspectRatio="slice"` covers the viewport and can crop the viewBox. A foreground at the bottom of the canvas can disappear on a narrow viewport.
- Define a safe area for essential content and keep essential groups inside it at each breakpoint.
- Prefer a ground anchor such as bottom alignment when the foreground must survive; test 320/390/768/1440/1920 widths.
- Do not scale/translate the entire scene as a last-minute workaround unless that is a deliberate composition decision.
- Keep primary text and controls in HTML where possible; do not make essential copy depend on SVG text fitting.

## 7. Accessibility

- Give an informative SVG `role="img"` and an accessible name via `aria-label` or `aria-labelledby` plus `<title>`/`<desc>`.
- Mark purely decorative SVG `aria-hidden="true"` or otherwise hide it appropriately.
- Keep essential labels, controls, and explanatory text available outside the artwork.
- Preserve all essential content in the reduced-motion state.
- Do not use animated text or moving artwork to carry information that is unavailable in a settled state.

## 8. Budgets and failure patterns

Initial advisory budgets:

- More than 1,500 graphical SVG elements: simplify, reuse symbols, or change medium.
- More than 150 animated elements: reduce animated ownership or switch dense motion to canvas/WebGL.
- More than 24 elements with `will-change: transform`: reduce layer promotion.
- More than 10 filters/blurs/large shadows: simplify the paint budget.

Common failures to check:

- CSS transform replacing a placement transform.
- Zero-area visible shapes or groups.
- Missing `href`/`url(#id)`/`aria-labelledby` targets.
- Duplicate IDs.
- Foreground cropped off-screen at mobile width.
- `<use>` instances styled as though their cloned internals were ordinary CSS children.
- Static screenshots used as proof of ambient motion.
- Reduced-motion CSS present but content still hidden or animations still running.
- Infinite decorative loops with no pause or rest state.

## 9. Required verification workflow

1. Plan the scene/coordinate/motion contract.
2. Build the skeleton and layer structure.
3. Check the source for duplicate IDs, unresolved references, valid `viewBox`, transform ownership and accessibility.
4. Add detail and motion.
5. Open the rendered page in the browser tool at the required window sizes.
6. Inspect the actual rendered page and DOM state; do not accept a source-only check as visual proof.
7. For motion, sample start/middle/end and reduced motion when the browser tool exposes those states; otherwise report the motion as unverified.
   - For scroll scenes, use any available browser motion checkpoints.
   - For ambient loops, use time-separated browser screenshots or another observed state check when available; name the actual changing children.
   - Recheck with reduced motion enabled and verify that motion stops while the content remains visible.
8. Report what was verified, the actual viewports/browser used, and any unverified browser/frame-rate/visual limitations.

A browser screenshot or DOM assertion only proves what it actually observed. It does not mean the illustration is beautiful, the motion is smooth, or the page works in every browser.

## 10. Keep the verification boundary honest

- Do not claim SVG completion from source inspection alone.
- Report a rendered page, DOM assertion or visual observation as the evidence you actually have.
- If a browser or motion capability is unavailable, say so and report the remaining visual risk.
- If the scene exceeds the budget, report the risk and consider a simpler medium.
- Do not add a separate critic stage; use the existing preview and design review.
