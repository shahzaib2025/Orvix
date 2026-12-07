import { memo, useEffect, useRef } from "react";

const WORDS = ["vibe", "mood", "plan", "idea", "build", "dream", "groove", "project"];
const TYPE_MIN = 95;
const TYPE_SPREAD = 110;
const DELETE_MS = 45;
const HOLD_MS = 2200;
const GAP_MS = 500;

// Rotating hero word with a type/delete effect. Writes directly to the DOM so
// React never re-renders (not even this component) on any animation tick.
// A single chained timeout is alive at a time; nothing runs while the tab is
// hidden or when the hero unmounts (first message sent).
const VibeWord = memo(function VibeWord({ disabled = false }: { disabled?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = disabled || (typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduce) {
      node.textContent = WORDS[0];
      return;
    }
    let word = 0;
    let chars = WORDS[0].length;
    let deleting = true;
    let timer = 0;
    node.textContent = WORDS[0];
    const step = () => {
      if (document.hidden) {
        timer = window.setTimeout(step, 800);
        return;
      }
      const current = WORDS[word];
      if (!deleting) {
        chars += 1;
        node.textContent = current.slice(0, chars);
        if (chars >= current.length) {
          deleting = true;
          timer = window.setTimeout(step, HOLD_MS);
          return;
        }
        timer = window.setTimeout(step, TYPE_MIN + Math.random() * TYPE_SPREAD);
      } else {
        chars -= 1;
        node.textContent = current.slice(0, chars);
        if (chars <= 0) {
          word = (word + 1) % WORDS.length;
          deleting = false;
          timer = window.setTimeout(step, GAP_MS);
          return;
        }
        timer = window.setTimeout(step, DELETE_MS);
      }
    };
    timer = window.setTimeout(step, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [reduce]);
  return <span className={`vibe-word${reduce ? " is-static" : ""}`} ref={ref} aria-hidden="true">{WORDS[0]}</span>;
});

export default VibeWord;
