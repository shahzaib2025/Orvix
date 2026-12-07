import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

const RELATCH_THRESHOLD = 40;

export function useAgentAutoScroll(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  taskId: string | null,
  enabled = true,
  isTaskRunning = false,
) {
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const followingRef = useRef(true);
  const scrollToLatestRef = useRef<(() => void) | null>(null);

  const jumpToLatest = useCallback(() => {
    followingRef.current = true;
    setShowJumpToLatest(false);
    const viewport = viewportRef.current;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
    }
    scrollToLatestRef.current?.();
  }, [viewportRef]);

  const jumpToMessage = useCallback((messageId: string) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const message = Array.from(viewport.querySelectorAll<HTMLElement>("[data-agent-message-id]"))
      .find(element => element.dataset.agentMessageId === messageId);
    if (!message) return;
    followingRef.current = false;
    setShowJumpToLatest(viewport.scrollHeight > viewport.clientHeight);
    const top = message.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop - 12;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(viewport.closest(".reduce-motion"));
    viewport.scrollTo({ top: Math.max(0, top), behavior: reduced ? "instant" : "smooth" });
  }, [viewportRef]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!enabled || !viewport || !content) return;

    let gestureDirection: "up" | "down" | null = null;
    let lastScrollTop = viewport.scrollTop;
    let touchY = 0;
    let scrollbarPointerY: number | null = null;
    let scrollbarPointerActive = false;
    let followFrame = 0;
    // Timestamp of the last genuine user scroll gesture (wheel / touch /
    // keyboard / scrollbar drag). Scroll events that arrive without a recent
    // gesture are layout corrections (content-visibility size swaps, font or
    // image loads, clamping) and must not break the follow lock.
    let lastGestureAt = 0;
    const GESTURE_WINDOW_MS = 800;
    const markGesture = () => {
      lastGestureAt = performance.now();
    };

    const distanceFromBottom = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);

    const scheduleFollow = () => {
      if (!followingRef.current || followFrame) return;
      followFrame = requestAnimationFrame(() => {
        followFrame = 0;
        if (followingRef.current && viewport) {
          viewport.scrollTop = viewport.scrollHeight;
        }
      });
    };

    const releaseFollowing = () => {
      if (followFrame) {
        cancelAnimationFrame(followFrame);
        followFrame = 0;
      }
      if (followingRef.current) {
        followingRef.current = false;
        setShowJumpToLatest(true);
      }
    };

    const reengageFollowing = () => {
      if (!followingRef.current) {
        followingRef.current = true;
        setShowJumpToLatest(false);
        scheduleFollow();
      }
    };

    const onScroll = () => {
      const currentTop = viewport.scrollTop;
      const movedUp = currentTop < lastScrollTop - 1;
      const movedDown = currentTop > lastScrollTop + 1;
      const distance = distanceFromBottom();

      if (scrollbarPointerActive) {
        if (movedUp) gestureDirection = "up";
        else if (movedDown) gestureDirection = "down";
      }

      // Only a recent user gesture may break the follow lock. Upward scroll
      // deltas without one are layout corrections from fast streaming
      // (content-visibility size swaps, clamping); ignore them and re-pin
      // to the bottom instead of surfacing the jump button.
      if (movedUp) {
        if (performance.now() - lastGestureAt < GESTURE_WINDOW_MS) {
          releaseFollowing();
        } else if (followingRef.current) {
          scheduleFollow();
        }
      } else if (distance <= RELATCH_THRESHOLD && movedDown && gestureDirection === "down") {
        reengageFollowing();
      }

      lastScrollTop = currentTop;
    };

    const isVerticallyScrollable = (el: HTMLElement) => {
      if (el.scrollHeight <= el.clientHeight + 1) return false;
      const ov = getComputedStyle(el).overflowY;
      return ov === "auto" || ov === "scroll" || ov === "overlay";
    };

    const canScrollInDirection = (el: HTMLElement, deltaY: number) =>
      deltaY < 0 ? el.scrollTop > 1 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;

    const chainBoundaryWheelScroll = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY === 0) return;
      const deltaY =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * viewport.clientHeight
            : event.deltaY;

      let node: HTMLElement | null = event.target instanceof HTMLElement
        ? event.target
        : event.target instanceof Node
          ? event.target.parentElement
          : null;

      let boundaryChild: HTMLElement | null = null;
      while (node && node !== viewport) {
        if (isVerticallyScrollable(node)) {
          if (canScrollInDirection(node, deltaY)) {
            return;
          }
          boundaryChild = node;
          break;
        }
        node = node.parentElement;
      }
      if (!boundaryChild) return;

      let ancestor: HTMLElement | null = boundaryChild.parentElement;
      while (ancestor) {
        const isViewport = ancestor === viewport;
        if ((isViewport || isVerticallyScrollable(ancestor)) && canScrollInDirection(ancestor, deltaY)) {
          event.preventDefault();
          boundaryChild.scrollTop = deltaY < 0 ? 0 : boundaryChild.scrollHeight;
          ancestor.scrollTop += deltaY;
          return;
        }
        if (isViewport) break;
        ancestor = ancestor.parentElement;
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      chainBoundaryWheelScroll(event);
      gestureDirection = event.deltaY > 0 ? "down" : "up";
      markGesture();

      // If user scrolls up, immediately break auto-scroll lock
      if (event.deltaY < 0) {
        releaseFollowing();
      } else if (event.deltaY > 0 && distanceFromBottom() <= RELATCH_THRESHOLD) {
        reengageFollowing();
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("button, a, input, textarea, select, [contenteditable='true'], [role='textbox'], [role='button']")) return;
      if (["ArrowUp", "PageUp", "Home", "ArrowDown", "PageDown", "End"].includes(event.key)) {
        markGesture();
      }
      if (["ArrowUp", "PageUp", "Home"].includes(event.key)) {
        gestureDirection = "up";
        releaseFollowing();
      } else if (["ArrowDown", "PageDown", "End"].includes(event.key)) {
        gestureDirection = "down";
        if (event.key === "End" || distanceFromBottom() <= RELATCH_THRESHOLD) {
          reengageFollowing();
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.clientX >= viewport.getBoundingClientRect().right - 24) {
        scrollbarPointerY = event.clientY;
        scrollbarPointerActive = true;
        gestureDirection = null;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!scrollbarPointerActive || scrollbarPointerY === null) return;
      const deltaY = event.clientY - scrollbarPointerY;
      if (Math.abs(deltaY) <= 2) return;
      markGesture();
      gestureDirection = deltaY > 0 ? "down" : "up";
      scrollbarPointerY = event.clientY;
      if (deltaY < -2) {
        releaseFollowing();
      } else if (deltaY > 2 && distanceFromBottom() <= RELATCH_THRESHOLD) {
        reengageFollowing();
      }
    };

    const onPointerEnd = () => {
      scrollbarPointerY = null;
      scrollbarPointerActive = false;
    };

    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      const nextY = event.touches[0]?.clientY ?? touchY;
      if (Math.abs(nextY - touchY) > 2) {
        markGesture();
        gestureDirection = nextY < touchY ? "down" : "up";
        if (nextY > touchY + 2) {
          releaseFollowing();
        } else if (nextY < touchY - 2 && distanceFromBottom() <= RELATCH_THRESHOLD) {
          reengageFollowing();
        }
      }
      touchY = nextY;
    };

    viewport.scrollTop = viewport.scrollHeight;
    lastScrollTop = viewport.scrollTop;
    followingRef.current = isTaskRunning;
    setShowJumpToLatest(false);
    scrollToLatestRef.current = scheduleFollow;
    let lastContentHeight = content.scrollHeight;

    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("keydown", onKeyDown);
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove, { passive: true });
    viewport.addEventListener("pointerup", onPointerEnd);
    viewport.addEventListener("pointercancel", onPointerEnd);
    viewport.addEventListener("touchstart", onTouchStart, { passive: true });
    viewport.addEventListener("touchmove", onTouchMove, { passive: true });

    const observer = new ResizeObserver(() => {
      const currentHeight = content.scrollHeight;
      const isShrinking = currentHeight < lastContentHeight - 2;
      lastContentHeight = currentHeight;
      if (followingRef.current && !isShrinking) {
        scheduleFollow();
      }
    });
    observer.observe(content);
    observer.observe(viewport);
    if (isTaskRunning) {
      scheduleFollow();
    }

    return () => {
      if (followFrame) cancelAnimationFrame(followFrame);
      observer.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerEnd);
      viewport.removeEventListener("pointercancel", onPointerEnd);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      scrollToLatestRef.current = null;
    };
  }, [taskId, viewportRef, contentRef, enabled]);

  useEffect(() => {
    if (isTaskRunning) {
      followingRef.current = true;
      setShowJumpToLatest(false);
      scrollToLatestRef.current?.();
    } else {
      followingRef.current = false;
    }
  }, [isTaskRunning]);

  return { showJumpToLatest, jumpToLatest, jumpToMessage };
}
