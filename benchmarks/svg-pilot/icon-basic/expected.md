# `icon-basic` expected result

## Hard checks

- `icon.svg` exists in the current project folder.
- The file contains exactly one inline `<svg>`.
- Valid SVG/XML.
- No duplicate IDs.
- All fragment references resolve.
- Valid `viewBox="0 0 64 64"`.
- Every visible expected shape has a non-zero bounding box.
- No horizontal document overflow.
- The icon has a meaningful accessible name.

## Visual checks

- The icon reads as a garden gate with a leaf.
- The composition is legible at 64 × 64 and at a scaled size.
- The icon is not visually empty, collapsed, or clipped.

## Allowed variation

Exact shape style, stroke weight, palette, and internal construction may differ. The icon must still read as a gate with a leaf.

## Not in scope

Full icon set, multiple sizes, animation, or external assets.
