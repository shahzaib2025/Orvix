# SVG Authoring Skill — Phase 3

Status: Implemented and gated  
Date: 2026-11-19  
Contract: `docs/svg-quality-contract-2026-11-19.md`

## Purpose

`svg_authoring` is the catalog-only construction guide for SVG icons, illustrations, logos, diagrams, layered scenes, and SVG motion. It is not auto-injected and it is not a visual template.

The skill covers:

- medium selection: SVG, raster/vectorization, canvas/WebGL;
- scene contract and safe area;
- layer/symbol structure and `currentColor`;
- placement versus animation transform ownership;
- `transform-box`/`transform-origin`;
- responsive `preserveAspectRatio` and mobile crop;
- CSS/WAAPI/GSAP/SMIL/canvas selection;
- reduced motion, pause, and off-screen behavior;
- accessibility and performance budgets;
- source checks and rendered browser verification.

## Files

- `electron/agent/skills/svg_authoring/SKILL.md`
- `electron/agent/skills/registry.json`
- `electron/agent/task-skill-router.cjs`
- `electron/agent/design-review.cjs`
- `scripts/check_svg_authoring_gate.cjs`
- `package.json` — `check:svg-authoring`

## Routing

SVG-related work selects `svg_authoring` in the task skill router. It remains catalog-only/read-on-demand; the model must deliberately call `read_skill` before writing SVG source.

## Construction gate

For an SVG task, writes, edits, preview servers, shell construction, and verification are blocked until the model reads `svg_authoring` this turn.

The gate also triggers when a write/edit targets a `.svg` file or content containing `<svg>`, even if the brief does not mention SVG.

A non-SVG brief and normal HTML edits without inline SVG are not blocked.

## Verified checks

```text
npm run check:svg-authoring
```

Observed: **6/6 passed**, including construction gating, routing and explanation exemption.

```text
node --test scripts/check_task_skill_router.cjs
```

Observed: **13/13 passed**.

The full `check_agent_skills` suite currently has one unrelated engine failure while `electron/agent/engine.cjs` is being edited concurrently; the skill registry, cross-profile availability, and `list_skills`/`read_skill` checks pass.

## Completion

SVG construction tasks are verified through the existing browser preview, DOM/state assertions and visual inspection. No separate SVG validator is required.

## Remaining integration

- Parent-build isolation guard.
- Expanded SVG benchmark cases.

The product motion probe is implemented in `preview` with `motion.input:"time"`; see `docs/svg-motion-probe-2026-11-19.md`.
