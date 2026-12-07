# Orvix SVG Pilot Benchmark

Status: capability baseline complete; authoring gate and time-based motion probe implemented  
Phase: 1  
Depends on: `docs/svg-quality-contract-2026-11-19.md`

This folder contains the pilot fixtures used to find Orvix's real SVG failures before building the authoring skill or motion probe.

## Fixtures

| ID | Type | Purpose |
| --- | --- | --- |
| `icon-basic` | Capability | Basic SVG hygiene and happy path |
| `hero-simple` | Capability | Primary SVG layout, safe area, responsive crop |
| `organic-dense` | Capability | Transform ownership, collapsed groups, complexity |
| `ambient-motion` | Capability | Real motion and reduced-motion content |

## How to run the capability fixtures

For each fixture:

1. Create a clean, empty project folder.
2. Open it in Orvix as the active workspace.
3. Paste the exact prompt from the fixture's `prompt.md`.
4. Let the agent finish without steering it toward the expected result.
5. Save the generated source files.
6. Capture Chromium screenshots at 390 × 844 and 1440 × 900.
7. Record the result in `scorecard.md`.
8. Do not edit the generated source before recording the baseline.

Use a clean project per fixture. Do not run the fixtures against Meadowlight or an existing site.

One baseline run per capability fixture is enough for triage. Repeat each run multiple times only after the benchmark harness is stable.

## Authoring skill

SVG tasks must read `svg_authoring` with `read_skill` before writing SVG source. The construction gate blocks writes/edits/preview servers/verification until that deliberate read occurs. The skill covers the scene contract, transform ownership, safe-area crop, motion, accessibility, budgets, and rendered browser verification.

## Baseline evidence

Record at minimum:

- generated file paths;
- structural result;
- geometry result;
- responsive result;
- motion result;
- reduced-motion result;
- performance observations;
- visual review notes;
- issue codes found;
- whether the user would have needed to intervene;
- time and token usage when available.

Use `scorecard.md` and save the narrative report as `results/baseline-2026-11-19.md`.

## Boundaries

- This is a pilot, not the full 13-item benchmark.
- Logo, diagram, scroll-driven scene, full icon set, and oversized stress tests belong to later phases.
- Exact pixel-perfect comparison is not used for generative art.
- No product code changes are required to create or review these fixtures.
