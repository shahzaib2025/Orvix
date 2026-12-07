# Orvix SVG Quality Contract

Status: Approved 2026-11-19  
Phase: 0  
Date: 2026-11-19  
Scope: SVG produced or modified by Orvix Agent in icons, logos, diagrams, illustrations, hero scenes, and animated scenes.

This document defines what "good SVG" means before any benchmark fixtures, validator tools, or skill changes are built. No implementation is approved by this document.

## 1. Purpose

Orvix must stop treating "the screenshot looked plausible" as proof that an SVG is correct.

A primary SVG is complete only when its structure, references, geometry, responsive behavior, and claimed motion have been observed or explicitly reported as unverified.

## 2. Locked policy decisions

| Area | Decision |
| --- | --- |
| Accessibility | Best effort. Essential content must not be hidden by animation, and the reduced-motion state must remain usable. Full WCAG compliance, screen-reader matrices, and pause controls are advisory, not hard completion gates. |
| Performance | The current low-end machine is the stress floor. Budgets are warnings. Hard failure is reserved for unusable interaction, missing content, or a blocked page. |
| Browser | Chromium-first. Chrome/Edge are required verification targets. Firefox and Safari are best-effort smoke checks with limitations stated. |
| Aesthetic quality | Still requires visual review. Geometry validation does not prove composition, originality, or beauty. |
| Scope | The benchmark starts with five pilot fixtures. The full 13-item suite is added only after the pilot baseline. |

## 3. Definitions

### 3.1 Primary SVG

An SVG is **primary** when at least one of these is true:

- it is the focal artwork or hero media;
- it carries essential content, labels, diagram meaning, or controls;
- the task explicitly requests SVG animation;
- it exceeds roughly 200 source elements or 40 animated elements.

Primary SVG receives the hard structural and geometry gates in this contract.

### 3.2 Decorative SVG

An SVG is **decorative** when it is purely atmospheric or ornamental and no meaning or essential content depends on it. Decorative SVG still needs valid structure, resolved references, and no accidental content blocking, but its geometry checks may be lighter.

### 3.3 Visible element

An element is visible when:

- it is rendered and intersects the SVG viewport;
- its bounding box has non-zero width and height;
- no ancestor has `display: none`, `visibility: hidden`, `visibility: collapse`, or effective opacity `0`;
- it is not clipped entirely outside the viewport.

Partial visibility is not the same as full visibility, and a parent being visible does not prove a child is visible.

### 3.4 Essential content

Essential content includes:

- headings, labels, diagram text, controls, and navigation;
- the focal subject;
- the foreground or ground plane explicitly required by the brief;
- any artwork whose absence would make the scene misleading or incomplete.

### 3.5 Safe area

The **safe area** is a declared region of the SVG `viewBox` that must remain visible at required viewports. It is recorded in the brief or scene contract.

If no safe area is declared, the essential content's bounding box is used as the provisional safe area, and `preserveAspectRatio` crop behavior must be checked.

### 3.6 Transform conflict

A **transform conflict** exists when:

- an element carries a placement transform in its `transform` attribute; and
- a CSS animation or transition on that same element targets `transform`.

CSS `transform` takes priority over the SVG `transform` attribute. The animation replaces the placement transform instead of composing with it.

A parent `<g>` with a placement transform and an animated inner `<g>`/`<use>` is not a conflict. The conflict is on the same element.

### 3.7 Motion evidence

Motion is **verified** only when:

- the intended element is observed at meaningful times;
- the element visibly changes or reaches a meaningful state; and
- essential content remains readable and reachable.

An animation declaration, a library import, or a static screenshot does not verify motion.

### 3.8 Verified, warning, and unverified

| Status | Meaning |
| --- | --- |
| **Verified** | Directly observed by a deterministic check or required visual/motion evidence. |
| **Warning** | A measured risk or quality concern that does not block completion if reported. |
| **Unverified** | Not checked. It must be disclosed; it cannot be presented as a pass. |

## 4. Required viewports and browser coverage

### Chromium required

- 390 × 844 mobile.
- 1440 × 900 desktop.

### Optional stress checks

- 320 × 568 narrow stress.
- 768 × 1024 tablet.
- Any additional size explicitly required by the task.

### Browser policy

- Chrome/Edge Chromium behavior is required.
- Firefox and Safari are best-effort smoke checks.
- A task may opt into stricter cross-browser checks when the user requires it.
- Orvix must never claim "works in all browsers" without evidence.

## 5. Hard structural gates

A primary SVG cannot complete if any of these fail:

- The SVG/XML parses.
- The SVG namespace is correct.
- IDs are unique.
- Every `href`, `xlink:href`, and `url(#id)` reference resolves.
- Referenced assets exist and load.
- `viewBox` is present, valid, and has positive dimensions.
- Path and geometry data are parseable; no `NaN`, `Infinity`, or empty essential paths.
- No unsafe script, external frame, or unexpected external reference is present in user-supplied SVG.
- No essential asset is missing.

## 6. Hard geometry gates for primary SVG

A primary SVG cannot complete if any of these fail:

- A visible element has a zero-area bounding box while it is expected to render.
- An essential element is entirely outside the visible SVG viewport.
- Essential foreground content is cropped by `preserveAspectRatio` or overflow at a required viewport.
- A declaration of a safe area is violated at 390 or 1440.
- A transform conflict exists.
- Essential text or controls are unexpectedly occluded by artwork, overlays, or other SVG layers.
- A declared ground anchor or foreground position is not preserved.

Checks must use element geometry, not only screenshots. `getBBox()` and `getBoundingClientRect()`/`getScreenCTM()` serve different purposes and must not be treated as interchangeable.

## 7. Motion gates

### Hard requirements

- Animation must not hide essential content at any sampled state.
- The reduced-motion state must not hide essential content.
- If the task explicitly asks for animation, an actual visible change must be observed before the animation is claimed as delivered.
- Essential text and controls must remain readable and reachable during and after motion.

### Best-effort requirements

- A reduced-motion preference is respected.
- Long automatic motion has a pause/stop/hide mechanism where practical.
- Each major animation has a declared purpose.
- Off-screen or hidden scenes stop unnecessary work.
- Animation is not applied to hundreds of individual leaves or blades without a budget.
- Motion timing, amplitude, and hierarchy are deliberate rather than constant noise.

### Required motion evidence

For a claimed animation:

- start state;
- meaningful middle state;
- end or release state;
- reduced-motion state;
- confirmation that content is still visible;
- confirmation that the element actually changes, not merely that an animation exists.

Scroll-driven motion additionally needs entry, progression, release, and reverse/re-entry evidence where supported.

## 8. Performance policy

### Suggested warning budgets

These are initial budgets, to be tuned after the pilot baseline:

| Signal | Initial warning threshold |
| --- | --- |
| Source SVG elements | more than 1,500 |
| Animated elements | more than 150 |
| Elements receiving `will-change` | more than 24 |
| Filters, blurs, or large shadow effects | more than 10 |
| Long tasks during a 5-second interaction sample | any task over 200 ms |
| Visible animation jank | repeated dropped frames on the current machine |

### Hard performance failures

- The page becomes unresponsive for more than roughly two seconds.
- Primary interaction is blocked.
- Essential content disappears or cannot be reached.
- The browser process crashes or becomes unusable.

Performance warnings must be reported with the measured values. "It looked smooth" is not a performance measurement.

## 9. Accessibility policy

### Hard requirements

- A meaningful SVG has an accessible name, or is paired with accessible HTML text that carries the meaning.
- Decorative SVG is hidden from assistive technology where appropriate.
- Animation does not hide essential content.
- The reduced-motion state is usable.

### Best-effort requirements

- WCAG 2.2.2 pause/stop/hide behavior for long automatic motion.
- Keyboard reachability for interactive SVG content.
- Contrast across intermediate animation states.
- Screen-reader behavior verified for diagrams and informative artwork.

Orvix must not claim WCAG conformance unless a real accessibility audit was performed.

## 10. Browser policy

| Browser | Status |
| --- | --- |
| Chrome / Edge (Chromium) | Required for primary SVG tasks |
| Firefox | Best-effort smoke |
| Safari | Best-effort smoke |
| Other browsers | Unverified unless explicitly requested |

If Firefox or Safari is not checked, the report must say so. A Chromium pass is not a universal browser pass.

## 11. Completion gate

A primary SVG task may be marked complete only when the following table is satisfied.

| Gate | Required status | Failure result |
| --- | --- | --- |
| Structure | Verified | Blocked |
| IDs and references | Verified | Blocked |
| Geometry and safe area | Verified | Blocked on major/blocker issues |
| Transform ownership | Verified | Blocked on conflict |
| Responsive 390/1440 Chromium | Verified | Blocked on essential crop/overflow |
| Reduced-motion content | Verified or warning | Blocked if essential content is hidden |
| Claimed motion | Verified or explicitly unverified | Blocked if animation is claimed but unverified |
| Performance | Measured with warnings allowed | Blocked only if unusable |
| Browser coverage | Chromium verified; others disclosed | Complete with limitations |
| Visual review | Required for design tasks | Complete with unverified visual status if no review |

### Allowed completion states

- **Complete** — all hard gates pass; no material warnings.
- **Complete with warnings** — hard gates pass; warnings and limitations are listed.
- **Blocked** — a blocker or major geometry/content issue remains.
- **Unverified** — required evidence is unavailable; this must be stated, not presented as a pass.

A completion card must not claim "SVG verified" from a screenshot alone.

## 12. Issue catalog

### 12.1 Severity model

| Severity | Meaning |
| --- | --- |
| **Blocker** | Cannot complete. A structural failure, missing essential content, security issue, or unusable page. |
| **Major** | Visible defect or material risk. Must be fixed or explicitly approved by the user before completion. |
| **Minor** | Warning or quality concern. May complete with it documented. |
| **Info / Unverified** | Not a defect. Disclosure that something was not checked. |

### 12.2 Structural issues

| Code | Severity | Condition | Repair direction |
| --- | --- | --- | --- |
| `SVG-STRUCT-001` | Blocker | SVG/XML does not parse or has an invalid root. | Fix markup and namespace. |
| `SVG-STRUCT-002` | Blocker | Duplicate IDs exist. | Rename duplicates; update references. |
| `SVG-STRUCT-003` | Major | `viewBox` is missing or invalid for a responsive scene. | Add a valid viewBox and test scaling. |
| `SVG-STRUCT-004` | Major | Path or geometry data is empty, malformed, `NaN`, or infinite. | Replace invalid geometry. |
| `SVG-REF-001` | Blocker | A fragment `href`/`xlink:href` target is missing. | Fix the ID or remove the reference. |
| `SVG-REF-002` | Major | A `url(#id)` paint, filter, mask, marker, or clip reference is missing. | Fix or remove the reference. |
| `SVG-REF-003` | Major | A referenced asset is missing or fails to load. | Restore the asset or use a truthful fallback. |

### 12.3 Geometry issues

| Code | Severity | Condition | Repair direction |
| --- | --- | --- | --- |
| `SVG-GEO-001` | Major | A visible expected element has a zero-area bounding box. | Fix placement, scale, path, or display state. |
| `SVG-GEO-002` | Blocker | Essential content is entirely outside the visible viewport. | Fix composition, safe area, or responsive crop. |
| `SVG-GEO-003` | Major | Essential foreground violates the declared safe area or is cropped at a required viewport. | Adjust safe area, animation anchor, or `preserveAspectRatio`. |
| `SVG-GEO-004` | Major / Blocker | Essential text or controls are occluded by artwork or layers. | Fix stacking, opacity, or layout. |
| `SVG-TRANSFORM-001` | Major | An element has both a placement transform and an animated CSS transform. | Separate placement and motion into nested groups. |
| `SVG-TRANSFORM-002` | Minor / Major | `transform-box` or `transform-origin` produces an unintended pivot or placement. | Use the correct reference box and origin. |

### 12.4 Motion issues

| Code | Severity | Condition | Repair direction |
| --- | --- | --- | --- |
| `SVG-MOTION-001` | Major | An animation is claimed but no meaningful visible change is observed. | Fix the target, ownership, timing, or visibility. |
| `SVG-MOTION-002` | Blocker | Reduced-motion or animated state hides essential content. | Provide a complete settled state. |
| `SVG-MOTION-003` | Minor | Long automatic motion has no practical pause/stop/hide mechanism. | Add a control or make the motion shorter/less intrusive. |
| `SVG-MOTION-004` | Minor | Off-screen or hidden scenes continue unnecessary animation work. | Pause or reduce work when not visible. |
| `SVG-MOTION-005` | Minor | Reduced-motion preference is active but animations are still running. | Stop or simplify the animation and preserve the settled scene. |

### 12.5 Performance issues

| Code | Severity | Condition | Repair direction |
| --- | --- | --- | --- |
| `SVG-PERF-001` | Minor | Source SVG element budget is exceeded. | Simplify, reuse symbols, or change medium. |
| `SVG-PERF-002` | Minor | Animated element budget is exceeded. | Group animation ownership or reduce animated layers. |
| `SVG-PERF-003` | Minor | Filter, blur, shadow, or `will-change` usage is excessive. | Remove unnecessary effects or layers. |
| `SVG-PERF-004` | Major only if unusable | Long tasks or visible jank make the page hard to use. | Simplify, defer, or change medium. |

### 12.6 Accessibility and security

| Code | Severity | Condition | Repair direction |
| --- | --- | --- | --- |
| `SVG-A11Y-001` | Major | Meaningful SVG has no accessible name or equivalent HTML text. | Add title/desc, `aria-label`, or supporting text. |
| `SVG-A11Y-002` | Minor | Decorative SVG is exposed to assistive technology. | Mark it decorative or hide it appropriately. |
| `SVG-SEC-001` | Blocker | SVG contains script, unsafe external content, or an unexpected active payload. | Remove or sanitize unsafe content. |

### 12.7 Unverified evidence

| Code | Severity | Condition |
| --- | --- | --- |
| `SVG-UNVERIFIED-001` | Info | Claimed motion was not sampled. |
| `SVG-UNVERIFIED-002` | Info | Firefox/Safari or another required browser was not checked. |
| `SVG-UNVERIFIED-003` | Info | Performance was not measured. |
| `SVG-UNVERIFIED-004` | Info | Visual review was not performed. |

## 13. Evidence required in the completion card

For a primary SVG task, the completion evidence should include:

- structural validation result;
- reference and duplicate-ID result;
- zero-box/offscreen/occlusion result;
- transform-conflict result;
- safe-area result at 390 and 1440;
- reduced-motion content result;
- motion sample summary;
- performance measurement or "not measured";
- Chromium verification;
- Firefox/Safari status if attempted;
- visual review status.

The card should distinguish:

- **Verified**
- **Verified with warnings**
- **Blocked**
- **Unverified**

## 14. Phase 1 handoff

Phase 1 will produce the four-fixture pilot:

1. Basic icon.
2. Simple hero illustration.
3. Dense organic scene.
4. Ambient motion scene.

Responsive crop and reduced motion are variants of the hero/scene fixtures. Logo, diagram, scroll-driven scene, full icon set, and oversized stress tests belong to later phases.

## 15. Change control

- This contract is versioned.
- Any change to a hard gate, severity, budget, or browser requirement requires re-running the baseline.
- Warnings may be tuned after baseline evidence, but they must not be silently removed.
- A source or preview check does not override a visible user-facing defect.
- A user-facing defect does not get waived merely because an available check did not have a rule for it.

## 16. Approval

Approved 2026-11-19.

Approval confirmed:

- the hard-gate list;
- the severity model;
- the initial performance budgets;
- the Chromium-first policy;
- the best-effort accessibility policy;
- the completion-card evidence.

The capability baseline has been executed under the approved policy. The `svg_authoring` skill, construction gate, time-based product motion probe, and preview-based verification are implemented and passing their focused checks.
