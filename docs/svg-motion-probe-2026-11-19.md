# SVG Motion Probe — Phase 4

Status: Implemented for time-based ambient loops and scroll scenes  
Date: 2026-11-19

## Purpose

The existing `preview` tool can now sample SVG motion at real time points, not only at scroll positions. It records visible geometry, computed transforms, SVG bounding boxes, animation targets, and reduced-motion state.

This is evidence of sampled visible states. It does not prove continuous smoothness, frame rate, or Firefox/Safari behavior.

## Usage

Scroll story:

```json
{
  "motion": {
    "section": "#story",
    "input": "position",
    "checkpoints": [
      { "progress": 0, "label": "entry" },
      { "progress": 0.5, "label": "middle" },
      { "progress": 1, "label": "release" }
    ],
    "observe_selectors": ["#story-title", "#story-art"]
  }
}
```

Ambient loop:

```json
{
  "motion": {
    "section": "#scene",
    "input": "time",
    "duration_ms": 1200,
    "checkpoints": [
      { "progress": 0, "label": "start" },
      { "progress": 0.5, "label": "middle" },
      { "progress": 1, "label": "end" }
    ],
    "observe_selectors": [".cloud", ".blade"]
  },
  "reduced_motion": false
}
```

Run the same scene with `reduced_motion: true` and verify that the animation count stops and the scene remains visible.

## Output additions

Each frame now includes:

- section and target geometry;
- SVG `getBBox` values;
- computed transform, opacity, visibility, and paint;
- animation count and bounded animation targets;
- animation name, play state, current time, duration, iterations, and properties.

The motion result includes:

- `input`;
- `duration_ms`;
- `animationCount`;
- `changed` for time sampling;
- sampled frames and images;
- the same limitation that this is not continuous smoothness proof.

## Validation

```text
npm run check:svg-motion
```

Observed: **1/1 passed**.

```text
node --test scripts/check_visual_tools.cjs
```

Observed: **13/13 passed**.

## Limitations

- Time samples are capped at six frames and ten seconds.
- SVG `getBBox` is a geometry fact, not proof that the element is aesthetically visible.
- Reduced-motion checks verify animation count and sampled state; they do not prove every accessibility behavior.
- Continuous frame rate and rendering smoothness still require a separate performance measurement.
