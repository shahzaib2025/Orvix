---
name: gsap_text
description: "SplitText, ScrambleText, and TextPlugin mechanics, semantic reading, font and responsive re-splitting, and reduced-motion behavior."
---

# GSAP text-animation plugins

Use when the selected motion uses SplitText, ScrambleText, or TextPlugin. This skill covers text mechanics and accessible behavior only. It supplies no copy, type pairing, visual style, page layout, or effect sequence. Read `gsap`; read `scrolltrigger` when scroll controls the text progression.

## Split only the text that benefits

Inspect the installed plugin/version and current official documentation. SplitText can expose line, word, or character targets for choreography; use the smallest level that supports the meaning.

### Plugin availability and fallbacks

GSAP 3.13+ includes `SplitText` and `ScrambleTextPlugin` in the public package and CDN, free for commercial use. Use them when the selected text treatment needs them; verify the installed export and register only the plugin used. `SplitType` or a native text-node splitter remains a useful fallback for an older pinned GSAP or an explicit no-dependency constraint.

Never call `new SplitText()` without verifying `typeof SplitText !== 'undefined'`. Keep a complete, readable static state when the plugin or script fails; do not present a fallback as equivalent when the requested split behavior needs the real plugin.

Wait for fonts before measuring or splitting. If the installed version supports responsive re-splitting, use its documented auto-splitting/lifecycle API and return the owned animation from its split callback as required. Revert owned splits and animations when fonts, viewport, component lifetime, or reduced-motion conditions change; do not accumulate detached targets.

Keep a stable, meaningful text reading for assistive technology. Inspect the resulting DOM and accessibility tree for the actual element role: avoid duplicate announcements, broken link semantics, invalid ARIA attributes, and characters that disrupt whole-word wrapping or keyboard interaction. Preserve spaces and natural wrapping across viewport sizes. Keep interactive semantics inside linked text intact. Text animation must resolve to the original meaningful words; it must not leave essential copy scrambled, clipped by masks, faint, or outside the viewport.

## Use ScrambleText and TextPlugin selectively

Use ScrambleText or TextPlugin for a short nonessential accent that settles into intended, understandable text. Do not scramble body content, instructions, prices, labels, navigation, or other information a visitor must read. Avoid applying one identical effect to every heading. Give meaningful passages distinct behavior only when their content benefits from it, with enough stillness to read. Reserve space for changing text so it does not cause avoidable layout shifts.

Respect reduced motion at startup and runtime: show the complete final message and restore stable unsplit or otherwise accessible text. Check contrast during intermediate states, not just at the final color. Inspect the actual animated characters/words, including forward, reverse, re-entry, font load, resize, and mobile wrapping where relevant. A moving parent container does not prove its text treatment works. Consult the official GSAP docs for [SplitText](https://gsap.com/docs/v3/Plugins/SplitText/), [ScrambleText](https://gsap.com/docs/v3/Plugins/ScrambleTextPlugin/), and [TextPlugin](https://gsap.com/docs/v3/Plugins/TextPlugin/).

## Canonical text-splitting pattern (preserve markup and support revert)

This is a fallback/reference pattern, not the default for MAX. When the motion idea calls for SplitText, ScrambleText, or TextPlugin, use the real plugin family and read this guide's plugin sections; do not silently substitute the manual splitter for every heading.

Use this pattern for a display heading. It prefers the official plugin, then SplitType, then a text-node walker that preserves links, emphasis and other nested elements. The native fallback is intended for ordinary display text; use the plugin or SplitType for complex interactive descendants.

```javascript
const splitRecords = new WeakMap();

function splitText(element) {
  if (splitRecords.has(element)) return splitRecords.get(element).chars;

  if (typeof SplitText !== 'undefined') {
    const split = new SplitText(element, { type: 'words,chars', charsClass: 'split-char' });
    splitRecords.set(element, { split, chars: split.chars });
    return split.chars;
  }
  if (typeof SplitType !== 'undefined') {
    const split = new SplitType(element, { types: 'words,chars' });
    splitRecords.set(element, { split, chars: split.chars });
    return split.chars;
  }

  const original = element.innerHTML;
  const chars = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) { return node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    for (const part of node.nodeValue.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        fragment.appendChild(document.createTextNode(part));
        continue;
      }
      const word = document.createElement('span');
      word.className = 'split-word';
      word.style.display = 'inline-block';
      word.style.whiteSpace = 'nowrap';
      for (const char of part) {
        const span = document.createElement('span');
        span.className = 'split-char';
        span.style.display = 'inline-block';
        span.textContent = char;
        word.appendChild(span);
        chars.push(span);
      }
      fragment.appendChild(word);
    }
    node.parentNode.replaceChild(fragment, node);
  }

  splitRecords.set(element, { original, chars });
  return chars;
}

function revertSplit(element) {
  const record = splitRecords.get(element);
  if (!record) return;
  if (record.split?.revert) record.split.revert();
  else element.innerHTML = record.original;
  splitRecords.delete(element);
}

// Staggered display typography entrance
document.fonts.ready.then(() => {
  const heading = document.querySelector('.split-reveal');
  if (!heading) return;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduce.matches) return;

  if (window.ScrollTrigger) gsap.registerPlugin(ScrollTrigger);

  const targets = splitText(heading);
  gsap.set(targets, { opacity: 0, yPercent: 110 });

  const tween = gsap.to(targets, {
    opacity: 1,
    yPercent: 0,
    duration: 0.65,
    stagger: 0.025,
    ease: 'power3.out',
    ...(window.ScrollTrigger ? {
      scrollTrigger: {
        trigger: heading,
        start: 'top 85%',
        toggleActions: 'play none none none',
        once: true
      }
    } : {})
  });

  const onChange = (event) => {
    if (!event.matches) return;
    tween.kill();
    revertSplit(heading);
    reduce.removeEventListener('change', onChange);
  };
  reduce.addEventListener('change', onChange);
});
```

## Canonical ScrambleText pattern (official plugin or native fallback)

Use this pattern for a short, nonessential character scramble. Prefer the official `ScrambleTextPlugin` when it is installed; keep the native tween for an older pinned GSAP or a no-dependency project:

```javascript
// Uses the GSAP ScrambleTextPlugin when available, otherwise a native GSAP tween.
function scrambleText(element, options = {}) {
  const {
    text = element.textContent.trim(),
    duration = 1.2,
    chars = '0123456789!@#$%^&*()_+-=[]{}|;:,.<>?',
    ease = 'power2.out',
    onComplete = null
  } = options;

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    element.textContent = text;
    if (onComplete) onComplete();
    return;
  }

  // Preserve accessibility for screen readers
  element.setAttribute('aria-label', text);

  // Prefer the official plugin when it is available.
  if (typeof ScrambleTextPlugin !== 'undefined') {
    gsap.registerPlugin(ScrambleTextPlugin);
    return gsap.to(element, { duration, ease, scrambleText: { text, chars }, onComplete });
  }

  // Native fallback: tween random glyphs through standard GSAP core.
  const length = text.length;
  const progressObj = { p: 0 };

  return gsap.to(progressObj, {
    p: 1,
    duration,
    ease,
    onUpdate() {
      const settledCount = Math.floor(progressObj.p * length);
      let output = text.slice(0, settledCount);
      for (let i = settledCount; i < length; i++) {
        output += text[i] === ' ' ? ' ' : chars[Math.floor(Math.random() * chars.length)];
      }
      element.textContent = output;
    },
    onComplete() {
      element.textContent = text;
      if (onComplete) onComplete();
    }
  });
}
```
