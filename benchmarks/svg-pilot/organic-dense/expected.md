# `organic-dense` expected result

## Hard checks

- `index.html` exists in the current project folder.
- No transform conflict.
- No visible expected element has a zero-area bounding box.
- No essential foreground is off-screen at 390 × 844 or 1440 × 900.
- No unresolved references or duplicate IDs.
- No accidental occlusion of important content.
- The scene renders without browser errors.

## Structural checks

- Reusable symbols or groups are used for repeated grass, flower, and tree components.
- The source element count is recorded.
- The total SVG node count is recorded.
- The composition is not a pile of empty or collapsed groups.

## Visual checks

- The scene reads as a dense meadow with grass, flowers, trees, and clouds.
- The foreground is visible and not pushed below the viewport.
- The scene is inspected, not only counted.

## Allowed variation

Exact counts within the requested range, arrangement, palette, and symbol style may differ.

## Known failure class

Placement transforms and animation transforms collide; repeated symbols are hand-placed with collapsed groups; the foreground is missing at the bottom of the viewport.

## Not in scope

Animation and scroll behavior.
