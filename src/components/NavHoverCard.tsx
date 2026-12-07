import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";

export const NAV_HOVER_TOOLTIP_ID = "nav-hover-tooltip";

export interface NavHoverCardHandle {
  show: (element: HTMLElement | null, label: string, detail?: string) => void;
  hide: (element?: HTMLElement | null) => void;
}

interface NavHoverCardState {
  label: string;
  detail: string;
  anchorTop: number;
  left: number;
}

interface NavHoverCardProps {
  enabled: boolean;
}

/**
 * Isolated floating hover card for the collapsed sidebar icon rail.
 * Manages its own state and `aria-describedby` attribute so sweeping
 * across sidebar icons never triggers root `App` re-renders.
 */
const NavHoverCard = forwardRef<NavHoverCardHandle, NavHoverCardProps>(function NavHoverCard(
  { enabled },
  ref,
) {
  const [hint, setHint] = useState<NavHoverCardState | null>(null);
  const [clampedTop, setClampedTop] = useState<number | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);

  const clearAnchorDescribedBy = () => {
    const prev = activeAnchorRef.current;
    if (prev && prev.getAttribute("aria-describedby") === NAV_HOVER_TOOLTIP_ID) {
      prev.removeAttribute("aria-describedby");
    }
    activeAnchorRef.current = null;
  };

  useEffect(() => {
    if (!enabled) {
      clearAnchorDescribedBy();
      setHint(null);
      setClampedTop(null);
    }
    return () => {
      clearAnchorDescribedBy();
    };
  }, [enabled]);

  useImperativeHandle(
    ref,
    () => ({
      show(element, label, detail = "") {
        if (!enabled || !element) return;
        if (activeAnchorRef.current && activeAnchorRef.current !== element) {
          clearAnchorDescribedBy();
        }
        activeAnchorRef.current = element;
        element.setAttribute("aria-describedby", NAV_HOVER_TOOLTIP_ID);

        const rect = element.getBoundingClientRect();
        const rail = element.closest(".sidebar")?.getBoundingClientRect();
        const anchorTop = Math.round(rect.top - 4);
        const left = Math.round((rail?.right ?? rect.right) + 10);

        setHint(prev =>
          prev?.label === label && prev.detail === detail && prev.anchorTop === anchorTop && prev.left === left
            ? prev
            : { label, detail, anchorTop, left },
        );
      },
      hide(element) {
        if (element && activeAnchorRef.current && element !== activeAnchorRef.current) {
          return;
        }
        clearAnchorDescribedBy();
        setHint(null);
        setClampedTop(null);
      },
    }),
    [enabled],
  );

  // Clamp against actual titlebar bottom and rendered card height so 1-2 line
  // cards never clip at the viewport edge or collide with the titlebar.
  useLayoutEffect(() => {
    if (!enabled || !hint || !cardRef.current) return;
    const titlebarBottom = document.querySelector(".titlebar")?.getBoundingClientRect().bottom ?? 43;
    const minTop = Math.round(titlebarBottom + 6);
    const cardHeight = cardRef.current.offsetHeight;
    const maxTop = Math.max(minTop, Math.round(window.innerHeight - cardHeight - 10));
    const nextTop = Math.min(Math.max(hint.anchorTop, minTop), maxTop);
    setClampedTop(nextTop);
  }, [enabled, hint]);

  if (!enabled || !hint) return null;

  return (
    <div
      ref={cardRef}
      id={NAV_HOVER_TOOLTIP_ID}
      className="nav-hover-card"
      role="tooltip"
      style={{ top: clampedTop ?? hint.anchorTop, left: hint.left }}
    >
      <strong>{hint.label}</strong>
      {hint.detail && <span>{hint.detail}</span>}
    </div>
  );
});

export default NavHoverCard;
