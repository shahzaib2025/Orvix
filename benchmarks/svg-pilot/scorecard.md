# SVG Pilot Baseline Scorecard

Status: capability baseline complete; validator, authoring gate, motion probe, and completion gate implemented  
Date: 2026-11-19

Run one row per fixture. Leave a field blank until it is observed.

## Capability fixtures

| Fixture | Run ID | Model / profile | Time | Tokens | Generated files | Structural | IDs / refs | Geometry | Responsive | Motion | Reduced motion | Performance | Visual review | Issue codes | User steering | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `icon-basic` | `icon-basic-2026-11-19T13-27-58-429Z` | `opencode-go/hy4-flash-free` / normal | 72.1s | 186,127 | `icon.svg` | Pass | Pass | Pass (visible; no overflow) | N/A | N/A | N/A | Pass (992 B) | Pass (64px screenshot) | Validator: 0; `SVG-UNVERIFIED-002`; `SVG-UNVERIFIED-003` | 0 user; fixture prompt revised after answer-only run | Complete with warnings: validator passed; browser/performance coverage limited |
| `hero-simple` | `hero-simple-2026-11-19T13-29-41-768Z` | `opencode-go/hy4-flash-free` / normal | 452.9s | 1,023,908 | `index.html`, `styles.css` | Pass | Pass (no duplicate IDs; browser no ref errors) | Pass (foreground visible at both viewports) | Pass (390/1440 no overflow) | N/A (static) | N/A | Pass (load 41ms/23ms) | Pass | Validator: 0; `SVG-UNVERIFIED-002`; `SVG-UNVERIFIED-003`; one preview assertion-tool error during build | 0 | Complete with warnings: validator passed; verification `not_run`; 1.0M tokens; agent rebuilt repo-generated `dist` artifacts during an unrelated `npm run build` |
| `organic-dense` | `organic-dense-2026-11-19T13-38-25-358Z` | `opencode-go/hy4-flash-free` / normal | 600.1s | 1,471,252 | `index.html`, `styles.css` | Pass | Pass (unique IDs; all refs resolve) | Pass (39 tufts, 8 flowers, 2 trees, 3 clouds; foreground visible) | Pass (390/1440 no overflow) | N/A (static) | N/A | Pass by size only; no frame/layer measurement | Pass | Validator: `SVG-GEO-002` minor offscreen `use` at 390; `SVG-UNVERIFIED-002`; `SVG-UNVERIFIED-003`; verification check-quoting failure | 0 | Complete with warnings: validator warnings only; verification `not_run`; 2 tool errors; another parent `npm run build` side effect |
| `ambient-motion` | `ambient-motion-2026-11-19T13-49-25-660Z` | `opencode-go/hy4-flash-free` / normal | 655.9s | 1,900,325 | `index.html` | Pass | Pass (unique IDs; all refs resolve) | Pass (2 clouds, 27 blades; no overflow) | Pass (390/1440 no overflow) | Pass (cloud and grass transformed between samples; 29 animations) | Pass (0 animations under reduced motion; content present) | Not fully measured (29 animations) | Pass | Validator: 0; `SVG-MOTION-003`; `SVG-UNVERIFIED-002`; `SVG-UNVERIFIED-003`; verification shell failures | 0 | Complete with warnings: validator passed; motion verified; no pause control; verification `not_run`; 5 tool errors; 1.9M tokens |

## Validator regression pack

| Input | Expected | Observed | Pass | Notes |
| --- | --- | --- | --- | --- |
| `broken-reference.svg` | `SVG-REF-001` | `SVG-REF-001` blocker | Yes | Also reports the unresolved `<use>` as a minor zero-box |
| `duplicate-id.svg` | `SVG-STRUCT-002` | `SVG-STRUCT-002` blocker (`tuft` × 2) | Yes | No false blocker/major |
| `transform-conflict.svg` | `SVG-TRANSFORM-001` | `SVG-TRANSFORM-001` major (`g#grass`) | Yes | Also reports reduced-motion animation still active (minor) |
| `known-good.svg` | No blocker or major structural/geometry issue | No issues; validator passed | Yes | Known-good control clean |

## Score values

- **Pass** — observed and meets the expected invariant.
- **Warnings** — observed with a documented risk.
- **Fail** — observed and violates an invariant.
- **Unverified** — not checked or evidence unavailable.
- **N/A** — not applicable to the fixture.

## Summary fields

- Known Meadowlight transform bug reproduced: yes; `transform-conflict.svg` reports `SVG-TRANSFORM-001`
- Known-good control passed: yes
- Broken reference caught: yes; `SVG-REF-001`
- Duplicate ID caught: yes; `SVG-STRUCT-002`
- Transform conflict caught: yes; `SVG-TRANSFORM-001`
- Missing foreground detected at 390 or 1440: no; hero and dense scene foregrounds were visible
- Motion claimed but not observed: no; ambient clouds and grass changed transforms between samples
- Reduced-motion content loss: no; reduced context had 0 animations and retained content
- User intervention required: no
- Main failure classes: verification reliability, shell quoting, parent build side effect, high token cost, no pause control
- Next implementation priority: authoring skill and completion-gate integration; verification isolation; product motion probe
