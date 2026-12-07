---
name: website_full_architecture
description: "Master architectural blueprint for brand-new websites: content-purpose planning, narrative progression, global navigation and footer contracts, with MAX depth when selected."
---

# Website full-site architecture & master blueprint

Apply this architectural skill when designing and structuring a **brand-new website from ground zero**. This skill provides the structural skeleton, content-purpose planning, narrative flow, and global page contracts. Visual styling, aesthetics, component-level precision, and micro-interactions are governed by `website_design_max` (or the selected design profile).

---

## 1. Skill Responsibility & Precedence

To ensure clarity and eliminate instruction conflicts:

- **`website_full_architecture` owns:** Website scope and page structure, content-purpose planning, narrative visitor progression, content distribution, global navigation & footer contracts, and cross-section narrative relationships.
- **`website_design_max` owns:** Visual composition and art direction, typography and media relationships, originality of section layouts, expressive animation and visual storytelling, GSAP/ScrollTrigger/Lenis technical implementation, and section-level craft.
- **Precedence Rule:** Neither skill duplicates or overrides the other's domain. The human's explicit requirements strictly take precedence over both skills.

---

## 2. Scope & Content Depth

When building a complete website, organize the page into a coherent narrative sequence tailored to the subject and visitor intent. Do not pad pages with empty filler or thin duplicated cards; each purpose must serve a distinct part of the visitor's journey.

### Design MAX depth

For a qualifying new full website, Design MAX requires **at least nine meaningful content sections**, each serving a distinct purpose. This is a depth requirement, not a page template.

- An explicit requested count, a shorter scope, a static treatment, a faithful recreation, or an existing-site repair takes precedence.
- Count distinct developed purposes. Navigation, footer, dividers, empty runway, and multiple stages inside one pinned scene do not count as separate content sections.
- Each purpose needs useful explanation, visual evidence or interaction. Do not meet the count with repeated thin cards, invented claims or empty sections.

### A purpose pool, not a section order

Choose purposes from the visitor's questions and the subject. The following is a pool to select from, not a sequence to reproduce:

- **Orientation:** What is this, who is it for, and what can the visitor do?
- **Evidence:** What does the product, service, place or idea actually show or produce?
- **Mechanism:** How does it work, what changes, and what makes it credible?
- **Confidence:** What proof, specification, benchmark, case evidence or guarantee is relevant?
- **Exploration:** What can the visitor try, configure, compare or inspect?
- **Fit:** What are the constraints, compatibility, pricing, availability or next step?
- **Action:** What is the single most useful next action?

The pool is a thinking aid, not a seven-section plan. A qualifying MAX site usually develops nine or more sections by expanding several questions into distinct evidence, mechanism, comparison, case or interaction stages. A section may answer more than one question, and one question may span several sections. Choose the composition and order the subject needs.

Do not turn the pool into a numbered template, and do not use the same problem-card → feature-grid → closing-CTA sequence on every project. For a compact non-MAX scope, use fewer purposes rather than filling a fixed six-section list.

### Section craft

- Use the layout-first procedure in `visual_composition`; record the selected composition, media role, section purposes and mobile order in the existing `design_brief` storyboard.
- Give each major area a distinct content job and a composition that serves it. Vary density, scale, media and spatial relationships according to the subject.
- Keep navigation, footer, dividers and decorative runway outside the content count.
- Do not infer business facts, awards, customers, statistics or availability that the human did not supply. Mark illustrative examples as illustrative.
- Preserve explicit layouts, brand identity, reference fidelity and working behavior. Repairs and additions do not become unrelated redesigns.

---

## 3. Narrative Progression & Visitor Journey

Structure the page as a continuous, logical journey rather than a stack of disconnected panels:

1. **Opening clarity:** Establish what the subject is, why it matters, and the primary action.
2. **Useful context:** Show the visitor's actual situation or problem without inventing pain points.
3. **Evidence:** Prefer real demonstrations, product views, examples, place imagery or authored visuals over abstract assertions.
4. **Mechanism:** Explain how it works with a readable diagram, sequence, comparison or interactive state.
5. **Confidence:** Present verified facts, specifications or clearly labelled illustrative examples.
6. **Next step:** Close with a clear, low-friction action.

These are narrative questions, not mandatory section names or a fixed order. Combine or reorder them when the subject calls for it. Connect adjacent sections through content, a carried visual subject, smooth scroll/color transitions, or a clear visual handoff rather than isolating every section into a flat contrasting band. Keep sticky or fixed headers visually harmonious (adaptive frosted polarity or section-aware contrast sync) over both light and dark zones.

When a cinematic scroll story is appropriate, let the story, tight vertical pacing, and measured viewport determine the handoffs. Do not add long empty runways, nested pins, jarring checkerboard background cuts, or bloated multi-thousand-pixel spacer sections merely to extend the page.

---

## 4. Global Layout Contracts

### Global Navigation

Select the navigation archetype according to the site's content, brand identity, visual composition, and usability. Frosted glass is one available treatment, not a mandatory template:

- **Floating pill header:** detached, centered, soft radius and subtle blur.
- **Sticky glass / borderless header:** context-aware blur and a low-opacity divider on scroll.
- **Editorial static / border header:** clean typography and a hairline divider.
- **Minimal off-canvas / fullscreen drawer:** a structured overlay for immersive narrative sites.

All navigation options must provide semantic links, a clear brand mark, accessible contrast, and a tactile primary action. Mobile viewports must provide an accessible drawer or menu, preserve all desktop links, and manage focus and background scrolling correctly.

### Global Footer

Tailor the footer structure to the domain rather than enforcing a rigid four-column block:

- **Navigation structure:** multi-column for large platforms; streamlined two- or three-column layout for focused tools and portfolios.
- **Domain-specific trust anchors:**
  - *Developer tools / cloud / SaaS:* an operational status indicator only when the product has real service uptime to communicate. Never fabricate an operational badge.
  - *Local / brick-and-mortar businesses:* physical address, business hours, and a direct contact or map link.
  - *Portfolios / creative studios:* an availability statement only when true, a booking link, and direct social channels.
- **Legal and identity:** copyright, privacy policy, terms of service, and verifiable social links.

Navigation and footer are page contracts, not content-depth credit.

---

## 5. Full-Page Motion Coordination

When the human has not requested static treatment, another stack, reference fidelity, or a concrete technical constraint, a qualifying new full MAX website uses GSAP, ScrollTrigger and Lenis together. Read `website_motion_max` and the matching `gsap`, `scrolltrigger` and `lenis` guides before substantial motion construction.

- Connect Lenis scroll events to `ScrollTrigger.update`, drive `lenis.raf(time * 1000)` from one named GSAP ticker callback, and keep one smooth-scroll owner. Do not stack Lenis with ScrollSmoother.
- Add `data-lenis-prevent` to mobile drawers, dialogs, independently scrollable panels and code blocks. Stop and restart the same Lenis instance when an overlay opens or closes.
- Determine pinning from measured viewport dimensions, content height and input capabilities. Pin only when the complete readable scene fits below the real header; otherwise recompose, keep supporting content in natural flow, or release the pin.
- Disable pinning on touch/coarse-pointer devices, short screens and reduced-motion branches. Every story state must remain available through natural flow or usable controls.
- Keep all readable text and controls accessible under reduced motion. Do not leave content hidden at a tween's start or at the first scrub position.
