import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

const PIN_THRESHOLD = 48;
const GESTURE_WINDOW_MS = 800;

/**
 * Keeps an independently scrollable element (tool output <pre>, read-result
 * line list) pinned to its bottom edge while streaming content grows.
 *
 * A recent user gesture (wheel / touch / keyboard / scrollbar drag) unpins;
 * scrolling back to the bottom re-pins. Scroll position shifts that arrive
 * without a gesture (layout corrections, clamping) never unpin.
 */
export function useStickToBottom<T extends HTMLElement>(content: unknown): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const pinnedRef = useRef(true);
  const lastGestureAt = useRef(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const distance = () => Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
    const markGesture = () => {
      lastGestureAt.current = performance.now();
    };
    const hasRecentGesture = () => performance.now() - lastGestureAt.current < GESTURE_WINDOW_MS;

    const onScroll = () => {
      if (hasRecentGesture()) {
        pinnedRef.current = distance() <= PIN_THRESHOLD;
      } else if (pinnedRef.current) {
        // Layout shift without a gesture: stay pinned instead of drifting.
        el.scrollTop = el.scrollHeight;
      } else {
        pinnedRef.current = distance() <= PIN_THRESHOLD;
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaX !== 0 || event.deltaY !== 0) markGesture();
    };
    const onTouchMove = () => markGesture();
    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons !== 0) markGesture();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
        markGesture();
      }
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("pointermove", onPointerMove, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [content]);

  return ref;
}
