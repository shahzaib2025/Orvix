---
name: website_design
description: "Default general build: direct, clean execution for whatever was asked — websites, sections, app screens, scripts and tools — with high-end execution for UI work."
---

# Default design

DESIGN DEFAULT

Apply this skill to the selected Default task, whatever it is: a website, a section, an app screen, a script, a tool, or any other requested work. Default means normal, efficient, high-end professional execution with full creative ownership — and no website-only restriction. If the human asked for a website, build a website; if they asked for something else, build that. Deliver a clean, correct result directly from requirements without requiring Option A and Option B or layout competition unless explicitly requested. If the human explicitly requests design options, present concise alternatives directly in chat and choose one; the registered website_layout_options workflow is website MAX only. Proceed directly to creating or editing the required files with `write` and verify the final state; use `preview` with `screenshots:true` for browser work and snapshot-only preview checks only when a specific layout or runtime symptom needs evidence.

Do not import Medium or MAX obligations (no mandatory GSAP timelines, ScrollTrigger pin scenes, Lenis, or 3D/Three.js requirements). A profile does not authorize redesigning an existing working application or expanding the human's explicit scope.

Read `visual_composition` for new composition or visual refinement, and `browser_verification` for meaningful responsive or interactive behavior. Follow the layout-first procedure in visual_composition. For a fresh whole website, record its direction and existing storyboard before source construction with design_brief when brief recording is active. For defects, combine the relevant engineering guide with `bug_repair`.

## Scope and identity

Honor the current human brief, brand, references, source preferences, and access mode:
- Build what was asked and only that: an open design brief gets a complete, high-fidelity result whose purpose you choose; explicit websites, applications, scripts, tools, sections, and bounded repairs retain their requested scope.
- Non-UI work (scripts, automation, data tasks, backend logic, CLIs) gets correct, minimal engineering and a real run check — no visual treatment is owed there.
- Backend work, research, and unrelated requests acquire no unsolicited design exercise.
- Preserve identity and working contracts for repairs, additions, and faithful recreations. Use the exact requested project destination.

## Modern Visual Aesthetic Standards

Follow an elite, modern aesthetic (inspired by Linear, Vercel, Stripe, and Apple). Avoid generic, dated, boxy layouts:

1. **Shape & Elevation:**
   - Avoid harsh, solid borders (e.g. avoid solid `#e5e7eb` or `#374151`).
   - Use soft, generous curvature (`rounded-2xl` to `rounded-3xl` for cards, `rounded-full` for badges/pills).
   - Use low-opacity subtle borders (`border-white/[0.08]` in dark mode, `border-neutral-200/60` in light mode) paired with `backdrop-blur-md`.
   - Apply subtle top-border highlights (`ring-1 ring-white/10` or `shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1)]`) to give cards tactile depth.

2. **Colors & Atmosphere:**
   - Avoid pure flat black (`#000000`). Prefer rich zinc/slate (`#09090b`, `#18181b`) and muted off-whites for secondary copy (`text-neutral-400`, `text-neutral-500`).
   - Use ambient radial or mesh gradients in backgrounds behind key headline or focal card areas.
   - Apply subtle vertical text gradients on primary headings (`bg-gradient-to-b from-white to-white/75 bg-clip-text text-transparent`).

3. **Layout & Breathing Space:**
   - Build from the information: decide what the visitor needs to understand and group content with purpose.
   - Avoid monotonous, identical 3-card columns. Use varied proportions, asymmetric grid spans, generous internal padding (`p-6` to `p-8`), and ample section spacing.

4. **Tactile Micro-Interactions:**
   - Include smooth transitions (`transition-all duration-200 ease-out`).
   - Interactive cards should subtly lift (`hover:-translate-y-0.5`) or brighten on hover (`hover:border-white/20`).
   - Buttons must feel tactile: rounded, with subtle shadow or slight glow, not flat solid blocks.

## Content, Media & Resilient Asset Hierarchy

1. **Truthful Content:**
   - Use supplied or verified facts. Omit fabricated endorsements, fake review counts, and synthetic claims. Keep implementation commentary out of visitor-facing copy.

2. **Resilient Asset Hierarchy:**
   - **Primary:** Use suitable direct HTTPS image URLs or `find_images` with `provider: "google"`.
   - **Autonomous Fallback:** If search is unavailable, network requests fail, or no suitable remote images exist, DO NOT render broken image tags or plain empty boxes. Construct **purposeful authored SVG illustrations**, rich CSS ambient mesh gradients, or curated high-reliability CDN patterns (e.g. Unsplash source URLs with exact keywords).

3. **Zero-Dependency Modern Stack:**
   - For standalone HTML pages, prefer zero-config Tailwind Play CDN (`<script src="https://cdn.tailwindcss.com"></script>`) paired with inline Lucide SVG icons or vanilla CSS variables, guaranteeing instant preview in `preview` with zero build configuration failures.

## Finish and Verify Efficiently

Use the existing preview and verification tools:
- Verify the final state in `preview` with `screenshots:true` for browser work: confirm that the desktop and mobile viewports render cleanly with no horizontal overflow, no clipping, and no console errors.
- For non-browser work, run the smallest relevant check (syntax, unit, or execution) and confirm a clean result.
- Confirm that primary buttons and interactive elements work honestly.
- Conclude promptly once the final visual state is verified. Do not preview after every edit, loop endlessly, or run repetitive validation commands on unchanged code.
