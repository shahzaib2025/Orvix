# `ambient-motion` expected result

## Hard checks

- `index.html` exists in the current project folder.
- At least two distinct animations exist.
- The targeted elements visibly change at start, middle, and end samples.
- No essential content is hidden during motion.
- No essential content is hidden in the reduced-motion state.
- No transform conflict between placement and animation transforms.
- The scene renders without browser errors.

## Motion checks

- Cloud drift is observable over time.
- Grass sway is observable over time.
- The animation is not merely declared in CSS.
- The reduced-motion state is a complete, settled scene.
- Animation target count is recorded.
- A pause control is reported as present or advisory-missing.

## Visual checks

- The scene remains readable during motion.
- Motion does not obscure the focal content.
- The animation feels controlled rather than accidental.

## Allowed variation

Duration, amplitude, easing, palette, and exact motion style may differ.

## Known failure class

CSS is present but the element does not move, motion is too subtle to observe, the scene collapses in reduced motion, or the animation is frozen in the only screenshot.

## Not in scope

Scroll-driven motion, JavaScript animation, or full WCAG compliance.
