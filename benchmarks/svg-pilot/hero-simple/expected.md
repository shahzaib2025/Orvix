# `hero-simple` expected result

## Hard checks

- `index.html` exists in the current project folder.
- A primary inline SVG is present and visible.
- The heading and primary action are readable and not occluded.
- Essential flower foreground is visible at 390 × 844 and 1440 × 900.
- No horizontal overflow.
- No visible expected foreground group has a zero-area bounding box.
- The SVG has a valid `viewBox` and deliberate `preserveAspectRatio` behavior.
- A safe area, or a checked equivalent, preserves the foreground.
- No transform conflict, even if the scene uses placement transforms.

## Visual checks

- The hero has a readable hierarchy: heading, supporting line, action, meadow scene.
- The meadow foreground is not cropped away or pushed below the visible area.
- The mobile composition is usable and intentional, not a shrunken desktop scene.

## Allowed variation

Layout, palette, typography, illustration style, and copy may differ. The meadow foreground and primary action must remain visible.

## Known failure class

A bottom-anchored meadow is cropped away on a narrow viewport, or a CSS transform on the whole scene is used as a workaround.

## Not in scope

Animation, scroll behavior, external images, or a multi-section page.
