import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Bookmark } from "lucide-react";
import "./agent-message-navigator.css";

type Message = { id: string; prompt: string; reply: string; pending?: boolean };

const MessageNavMarker = memo(function MessageNavMarker({
  id,
  prompt,
  index,
  isActive,
  tabIndex,
  describedBy,
  onHover,
  onNavigate,
}: {
  id: string;
  prompt: string;
  index: number;
  isActive: boolean;
  tabIndex: number;
  describedBy?: string;
  onHover: (id: string, button: HTMLElement) => void;
  onNavigate: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-nav-message-id={id}
      className={`agent-message-nav-marker${isActive ? " is-active" : ""}`}
      aria-label={`Go to message ${index + 1}: ${prompt.slice(0, 160) || "Attachments"}`}
      aria-current={isActive ? "location" : undefined}
      tabIndex={tabIndex}
      aria-describedby={describedBy}
      onPointerEnter={event => onHover(id, event.currentTarget)}
      onFocus={event => onHover(id, event.currentTarget)}
      onClick={() => onNavigate(id)}
    >
      <span aria-hidden="true" />
    </button>
  );
});

const AgentMessageNavigator = memo(function AgentMessageNavigator({ scrollRef, messages, onNavigate }: {
  scrollRef: RefObject<HTMLDivElement | null>;
  messages: Message[];
  onNavigate: (id: string) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const markersRef = useRef<HTMLDivElement>(null);
  const isPointerInsideRef = useRef(false);
  const lastMessageIdRef = useRef<string | undefined>(undefined);
  lastMessageIdRef.current = messages.at(-1)?.id;

  const previewId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; top: number; width: number } | null>(null);
  const messageIds = useMemo(() => messages.map(message => message.id).join("\0"), [messages]);

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;

    const visibleElements = new Map<HTMLElement, number>();
    const observedNodes = new WeakSet<HTMLElement>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) {
            visibleElements.set(el, entry.boundingClientRect.top);
          } else {
            visibleElements.delete(el);
          }
        }
        if (visibleElements.size > 0) {
          let topEl: HTMLElement | null = null;
          let minTop = Infinity;
          for (const [el, top] of visibleElements.entries()) {
            if (top < minTop) {
              minTop = top;
              topEl = el;
            }
          }
          const targetId = topEl?.dataset.agentMessageId;
          if (targetId) {
            setActiveId(curr => (curr === targetId ? curr : targetId));
          }
        }
      },
      {
        root: viewport,
        rootMargin: "-24px 0px -40% 0px",
        threshold: 0,
      }
    );

    const observeNodes = () => {
      const nodes = viewport.querySelectorAll<HTMLElement>("[data-agent-message-id]");
      nodes.forEach(node => {
        if (!observedNodes.has(node)) {
          observedNodes.add(node);
          observer.observe(node);
        }
      });
    };
    observeNodes();

    let scrollFrame = 0;
    const onScroll = () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        if (viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 6) {
          const lastId = lastMessageIdRef.current;
          if (lastId) setActiveId(curr => (curr === lastId ? curr : lastId));
        }
      });
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });

    let mutationFrame = 0;
    const inner = viewport.firstElementChild;
    const mutations = new MutationObserver(() => {
      if (mutationFrame) return;
      mutationFrame = requestAnimationFrame(() => {
        mutationFrame = 0;
        observeNodes();
      });
    });
    if (inner) {
      mutations.observe(inner, { childList: true });
    }

    return () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      if (mutationFrame) cancelAnimationFrame(mutationFrame);
      viewport.removeEventListener("scroll", onScroll);
      observer.disconnect();
      mutations.disconnect();
    };
  }, [scrollRef, messageIds]);

  // Keep the active marker visible inside the capped rail without scrolling outer viewports
  useEffect(() => {
    const markersEl = markersRef.current;
    if (!markersEl || !activeId || isPointerInsideRef.current) return;
    if (markersEl.scrollHeight <= markersEl.clientHeight + 1) return;
    const activeBtn = markersEl.querySelector<HTMLElement>(`.agent-message-nav-marker.is-active`);
    if (!activeBtn) return;
    const btnTop = activeBtn.offsetTop;
    const btnBottom = btnTop + activeBtn.offsetHeight;
    if (btnTop < markersEl.scrollTop) {
      markersEl.scrollTop = btnTop;
    } else if (btnBottom > markersEl.scrollTop + markersEl.clientHeight) {
      markersEl.scrollTop = btnBottom - markersEl.clientHeight;
    }
  }, [activeId, messageIds]);

  const openPreview = useCallback((id: string, button: HTMLElement) => {
    const nav = navRef.current;
    if (!nav) return;
    const offset = button.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    setPreview({
      id,
      top: Math.max(0, Math.min(offset - 20, nav.clientHeight - 132)),
      width: Math.min(320, (scrollRef.current?.clientWidth ?? 385) - 65),
    });
  }, [scrollRef]);

  const selected = useMemo(
    () => (preview ? messages.find(message => message.id === preview.id) : undefined),
    [preview, messages],
  );
  if (!messages.length) return null;

  return <nav className="agent-message-nav" ref={navRef} aria-label="Messages in this conversation"
    onPointerEnter={() => { isPointerInsideRef.current = true; }}
    onPointerLeave={() => {
      isPointerInsideRef.current = false;
      if (!navRef.current?.contains(document.activeElement)) setPreview(null);
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPreview(null); }}
    onKeyDown={event => {
      if (event.key === "Escape") { setPreview(null); return; }
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".agent-message-nav-marker"));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index + (event.key === "ArrowUp" ? -1 : 1);
      event.preventDefault();
      buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
    }}>
    <div
      ref={markersRef}
      className="agent-message-nav-markers"
      onScroll={() => setPreview(curr => (curr ? null : curr))}
    >
      {messages.map((message, index) => (
        <MessageNavMarker
          key={message.id}
          id={message.id}
          prompt={message.prompt}
          index={index}
          isActive={activeId === message.id}
          tabIndex={activeId === message.id || (!activeId && index === 0) ? 0 : -1}
          describedBy={preview?.id === message.id ? previewId : undefined}
          onHover={openPreview}
          onNavigate={onNavigate}
        />
      ))}
    </div>
    {selected && <div id={previewId} role="tooltip" className="agent-message-nav-preview" style={{ top: preview?.top, width: preview?.width }}>
      <div className="agent-message-nav-preview-heading"><strong>{selected.prompt.slice(0, 240) || "Attachments"}</strong><Bookmark size={14} aria-hidden="true" /></div>
      {(selected.reply || selected.pending) && <p>{selected.reply ? selected.reply.slice(0, 360) : "Working on this message…"}</p>}
    </div>}
  </nav>;
});

export default AgentMessageNavigator;
