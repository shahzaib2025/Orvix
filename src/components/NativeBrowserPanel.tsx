import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Compass, Crosshair, ExternalLink, Globe, Home, LoaderCircle, Monitor, Plus, RotateCcw, Search, Smartphone, Square, Tablet, X } from "lucide-react";
import type { DesktopBrowserPickedElement, DesktopBrowserState, DesktopBrowserTab } from "../desktop";
import "./native-browser.css";

const BOOKMARKS_KEY = "orvix.browserBookmarks.v1";
const HISTORY_KEY = "orvix.browserHistory.v1";

type BrowserBookmark = { label: string; url: string };
type BrowserHistoryEntry = { url: string; title: string; visitedAt: number };

const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  { label: "Google", url: "https://www.google.com" },
  { label: "GitHub", url: "https://github.com" },
  { label: "YouTube", url: "https://www.youtube.com" },
  { label: "localhost:5173", url: "http://localhost:5173" },
  { label: "localhost:3000", url: "http://localhost:3000" },
];

function readBookmarks(): BrowserBookmark[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || "null");
    if (!Array.isArray(raw)) return DEFAULT_BOOKMARKS;
    return raw.filter((b): b is BrowserBookmark => b && typeof b.label === "string" && typeof b.url === "string").slice(0, 16);
  } catch { return DEFAULT_BOOKMARKS; }
}

function readHistory(): BrowserHistoryEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "null");
    if (!Array.isArray(raw)) return [];
    return raw.filter((h): h is BrowserHistoryEntry => h && typeof h.url === "string").slice(0, 30);
  } catch { return []; }
}

export type NativeBrowserHandle = {
  openTab: () => void;
  closeTab: (tabId: string) => void;
};

type NativeBrowserPanelProps = {
  taskId: string | null;
  active: boolean;
  initialUrl?: string;
  focusTabId?: string | null;
  overlayOpen?: boolean;
  onStateChange?: (taskId: string, tabs: DesktopBrowserTab[], focusedTabId: string | null) => void;
  onFocusApplied?: () => void;
  onSendElementToAgent?: (element: DesktopBrowserPickedElement, instruction: string) => void;
  onAttachElementToChat?: (element: DesktopBrowserPickedElement, instruction?: string) => void;
};

function resolveOmniboxTarget(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (/^(?:https?:\/\/|about:blank$)/i.test(trimmed)) return trimmed;
  if (/^(?:[\\/.]|[a-zA-Z]:[\\/])/.test(trimmed)) return trimmed;
  if (/^(?:file|chrome|devtools|view-source|javascript|data):/i.test(trimmed)) return trimmed;
  const looksLikeHost =
    !/\s/.test(trimmed) &&
    (/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed) ||
      /^[^\s.]+\.[^\s]{2,}/.test(trimmed) ||
      /^[^\s:]+:\d+(?:[/?#]|$)/.test(trimmed));
  if (looksLikeHost) return trimmed;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

const NativeBrowserPanel = forwardRef<NativeBrowserHandle, NativeBrowserPanelProps>(function NativeBrowserPanel({
  taskId,
  active,
  initialUrl,
  focusTabId = null,
  overlayOpen = false,
  onStateChange,
  onFocusApplied,
  onSendElementToAgent,
  onAttachElementToChat,
}, ref) {
  const [tabs, setTabs] = useState<DesktopBrowserTab[]>([]);
  const [focusedTabId, setFocusedTabId] = useState<string | null>(null);
  const [address, setAddress] = useState(initialUrl || "");
  const [newTabQuery, setNewTabQuery] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(readBookmarks);
  const [history, setHistory] = useState<BrowserHistoryEntry[]>(readHistory);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [pickerActive, setPickerActive] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  const initialUrlRef = useRef(initialUrl);
  const wasActiveRef = useRef(false);
  const wasSuppressedRef = useRef(false);
  const lastBoundsRef = useRef("");
  const boundsFrameRef = useRef<number | null>(null);

  const focused = tabs.find(tab => tab.id === focusedTabId) ?? null;
  const isBlankPage = !focused || focused.url === "about:blank";
  const zoomPercent = Math.round((focused?.zoomFactor ?? 1) * 100);
  const suggestionsOpenRef = useRef(false);
  const activeRef = useRef(active);
  const suppressedRef = useRef(false);
  activeRef.current = active;

  useEffect(() => {
    setPickerActive(false);
    if (focusedTabId && pickerActive) {
      void window.orvixDesktop?.browserCancelPick?.({ tabId: focusedTabId });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedTabId, focused?.url, active]);

  const suggestions = useMemo(() => {
    if (!editingAddress) return [];
    const q = address.trim().toLowerCase();
    if (!q) return history.slice(0, 5);
    return history
      .filter(h => h.url.toLowerCase().includes(q) || h.title.toLowerCase().includes(q))
      .slice(0, 5);
  }, [address, editingAddress, history]);
  const suggestionsOpen = editingAddress && suggestions.length > 0;
  suggestionsOpenRef.current = suggestionsOpen;
  suppressedRef.current = Boolean(overlayOpen) || isBlankPage || suggestionsOpen;

  useEffect(() => {
    if (!initialUrl) initialUrlRef.current = undefined;
  }, [initialUrl]);

  useEffect(() => {
    // A task switch must never leave the previous task's tab list or address in
    // this panel, even if the parent reuses the component instance.
    setTabs([]);
    setFocusedTabId(null);
    setAddress(initialUrlRef.current || "");
    setEditingAddress(false);
    setError("");
    setReady(false);
    lastBoundsRef.current = "";
  }, [taskId]);

  const apply = useCallback((state: DesktopBrowserState | null | undefined) => {
    if (!taskId || !state || state.taskId !== taskId) return;
    const nextTabs = Array.isArray(state.tabs) ? state.tabs : [];
    const nextFocused = nextTabs.find(tab => tab.id === state.focusedTabId) ?? null;
    setTabs(nextTabs);
    setFocusedTabId(state.focusedTabId);
    setError(nextFocused?.error || "");
    if (nextFocused && !editingRef.current) {
      setAddress(nextFocused.url === "about:blank" ? "" : (nextFocused.url || ""));
    }
    onStateChange?.(taskId, nextTabs, state.focusedTabId);
  }, [onStateChange, taskId]);

  const computeBounds = useCallback(() => {
    if (!taskId || !activeRef.current || suppressedRef.current) return null;
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    const borderLeft = stage.clientLeft || 0;
    const borderTop = stage.clientTop || 0;
    const innerLeft = rect.left + borderLeft;
    const innerTop = rect.top + borderTop;
    const innerRight = innerLeft + stage.clientWidth;
    const innerBottom = innerTop + stage.clientHeight;
    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement?.clientHeight || window.innerHeight;
    const left = Math.max(0, innerLeft);
    const top = Math.max(0, innerTop);
    const right = Math.min(viewportWidth, innerRight);
    const bottom = Math.min(viewportHeight, innerBottom);
    const width = right - left;
    const height = bottom - top;
    if (width < 2 || height < 2) return { hidden: true as const };
    const computedRadius = parseFloat(window.getComputedStyle(stage).borderTopLeftRadius || "0") || 0;
    const borderRadius = Math.max(0, Math.round(computedRadius - Math.max(borderLeft, borderTop)));
    return {
      hidden: false as const,
      bounds: {
        x: Math.round(left),
        y: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
        borderRadius,
      },
    };
  }, [taskId]);

  const syncBoundsFast = useCallback(() => {
    const result = computeBounds();
    if (!result || !taskId) return;
    if (result.hidden) {
      lastBoundsRef.current = "";
      void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false });
      return;
    }
    const { bounds } = result;
    const key = `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}:${bounds.borderRadius}`;
    if (key === lastBoundsRef.current) return;
    lastBoundsRef.current = key;
    if (window.orvixDesktop?.browserSetBoundsFast) {
      window.orvixDesktop.browserSetBoundsFast({ taskId, ...bounds });
    } else {
      void window.orvixDesktop?.browserSetBounds?.({ taskId, ...bounds }).catch(() => {
        lastBoundsRef.current = "";
      });
    }
  }, [computeBounds, taskId]);

  const syncBounds = useCallback(async () => {
    const result = computeBounds();
    if (!result || !taskId) return false;
    if (result.hidden) {
      lastBoundsRef.current = "";
      try { await window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false }); } catch {}
      return false;
    }
    const { bounds } = result;
    const key = `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}:${bounds.borderRadius}`;
    if (key === lastBoundsRef.current) return true;
    lastBoundsRef.current = key;
    try {
      await window.orvixDesktop?.browserSetBounds?.({ taskId, ...bounds });
    } catch {
      lastBoundsRef.current = "";
      return false;
    }
    return Boolean(activeRef.current && !suppressedRef.current);
  }, [computeBounds, taskId]);

  const scheduleBoundsSync = useCallback(() => {
    if (!activeRef.current || suppressedRef.current || boundsFrameRef.current !== null) return;
    boundsFrameRef.current = requestAnimationFrame(() => {
      boundsFrameRef.current = null;
      if (activeRef.current && !suppressedRef.current) {
        syncBoundsFast();
      }
    });
  }, [syncBoundsFast]);

  useEffect(() => {
    if (!taskId || !active) {
      setReady(false);
      if (boundsFrameRef.current !== null) {
        cancelAnimationFrame(boundsFrameRef.current);
        boundsFrameRef.current = null;
      }
      lastBoundsRef.current = "";
      if (taskId) void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false });
      return;
    }
    setReady(false);
    let cancelled = false;
    const unsubscribe = window.orvixDesktop?.onBrowserState?.(state => {
      if (!cancelled) apply(state);
    });
    const open = async () => {
      try {
        const state = await window.orvixDesktop?.browserOpen?.({ taskId, url: initialUrlRef.current || "https://www.google.com" });
        if (cancelled || !activeRef.current) {
          void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false });
          return;
        }
        apply(state);
        setReady(true);
      } catch (openError) {
        if (!cancelled) {
          setError(openError instanceof Error ? openError.message : String(openError));
          setReady(true);
        }
      }
    };
    void open();
    return () => {
      cancelled = true;
      unsubscribe?.();
      if (boundsFrameRef.current !== null) {
        cancelAnimationFrame(boundsFrameRef.current);
        boundsFrameRef.current = null;
      }
      lastBoundsRef.current = "";
      if (taskId) void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false });
    };
  }, [active, apply, taskId]);

  useEffect(() => {
    if (!focused || !focused.url || focused.url === "about:blank" || focused.loading) return;
    setHistory(prev => {
      const filtered = prev.filter(item => item.url !== focused.url);
      const next = [{ url: focused.url, title: focused.title || focused.url, visitedAt: Date.now() }, ...filtered].slice(0, 30);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [focused?.url, focused?.title, focused?.loading]);

  useEffect(() => {
    const suppressed = Boolean(overlayOpen) || isBlankPage || suggestionsOpen;
    const shouldFocus = active && !suppressed && !wasActiveRef.current && !wasSuppressedRef.current;
    wasActiveRef.current = active;
    wasSuppressedRef.current = suppressed;
    if (!active || suppressed) {
      if (boundsFrameRef.current !== null) {
        cancelAnimationFrame(boundsFrameRef.current);
        boundsFrameRef.current = null;
      }
      lastBoundsRef.current = "";
      if (taskId) void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false });
      return;
    }
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void (async () => {
        if (cancelled || !activeRef.current || suppressedRef.current) return;
        const visible = await syncBounds();
        if (!cancelled && visible && taskId && activeRef.current && !suppressedRef.current) {
          await window.orvixDesktop?.browserSetVisible?.({ taskId, visible: true, focus: shouldFocus });
        }
      })();
    });
    const timers = [80, 220].map(delay => window.setTimeout(scheduleBoundsSync, delay));
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [active, isBlankPage, overlayOpen, suggestionsOpen, scheduleBoundsSync, syncBounds, taskId]);

  useLayoutEffect(() => {
    if (!active || overlayOpen) return;
    const stage = stageRef.current;
    const dashboard = stage?.closest(".agent-dashboard") ?? null;
    void syncBounds();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(syncBoundsFast) : null;
    if (stage) observer?.observe(stage);
    if (dashboard) observer?.observe(dashboard);
    const mutationObserver = typeof MutationObserver === "function"
      ? new MutationObserver(scheduleBoundsSync)
      : null;
    const mutationOptions: MutationObserverInit = { attributes: true, attributeFilter: ["class", "style", "hidden"] };
    if (dashboard) mutationObserver?.observe(dashboard, mutationOptions);
    if (stage?.parentElement) mutationObserver?.observe(stage.parentElement, mutationOptions);
    const transitionEnd = () => scheduleBoundsSync();
    dashboard?.addEventListener("transitionend", transitionEnd);
    window.addEventListener("resize", syncBoundsFast);
    window.visualViewport?.addEventListener("resize", syncBoundsFast);
    const frame = requestAnimationFrame(syncBoundsFast);
    void document.fonts?.ready?.then(scheduleBoundsSync).catch(() => {});
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      mutationObserver?.disconnect();
      dashboard?.removeEventListener("transitionend", transitionEnd);
      window.removeEventListener("resize", syncBoundsFast);
      window.visualViewport?.removeEventListener("resize", syncBoundsFast);
    };
  }, [active, overlayOpen, scheduleBoundsSync, syncBounds, syncBoundsFast, taskId, viewport]);

  useEffect(() => {
    if (!active || overlayOpen || isBlankPage || suggestionsOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const visible = await syncBounds();
        // A newly opened or switched tab should receive wheel and keyboard
        // input immediately instead of leaving focus in the host toolbar.
        if (!cancelled && visible && taskId && activeRef.current && !suppressedRef.current) {
          await window.orvixDesktop?.browserSetVisible?.({ taskId, visible: true, focus: true });
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [active, focusedTabId, isBlankPage, overlayOpen, suggestionsOpen, syncBounds, tabs.length, taskId]);

  useEffect(() => {
    if (!active || overlayOpen || !initialUrl || initialUrl === initialUrlRef.current) return;
    initialUrlRef.current = initialUrl;
    if (!taskId) return;
    const navigate = async () => {
      try {
        const state = focusedTabId
          ? await window.orvixDesktop?.browserNavigate?.({ tabId: focusedTabId, url: initialUrl })
          : await window.orvixDesktop?.browserCreateTab?.({ taskId, url: initialUrl });
        apply(state);
      } catch (navigateError) {
        setError(navigateError instanceof Error ? navigateError.message : String(navigateError));
      }
    };
    void navigate();
  }, [active, overlayOpen, apply, focusedTabId, initialUrl, taskId]);

  useEffect(() => {
    if (!active || overlayOpen || !ready || !focusTabId) return;
    if (focusTabId === focusedTabId) {
      onFocusApplied?.();
      return;
    }
    let cancelled = false;
    const focus = async () => {
      try {
        const state = await window.orvixDesktop?.browserActivateTab?.({ tabId: focusTabId });
        if (!cancelled) apply(state);
      } catch (focusError) {
        if (!cancelled) setError(focusError instanceof Error ? focusError.message : String(focusError));
      } finally {
        if (!cancelled) onFocusApplied?.();
      }
    };
    void focus();
    return () => { cancelled = true; };
  }, [active, overlayOpen, ready, apply, focusTabId, focusedTabId, onFocusApplied]);

  useEffect(() => {
    if (!focused || editingRef.current) return;
    setAddress(focused.url === "about:blank" ? "" : (focused.url || ""));
  }, [focused]);

  const run = useCallback(async (operation: () => Promise<DesktopBrowserState | undefined> | undefined) => {
    setBusy(true);
    try {
      const state = await operation();
      apply(state);
    } catch (operationError) {
      setError(operationError instanceof Error ? operationError.message : String(operationError || "The browser action failed."));
    } finally {
      setBusy(false);
    }
  }, [apply]);

  const navigate = (value: string) => {
    if (!taskId) return;
    const target = resolveOmniboxTarget(value);
    if (!target) return;
    setEditingAddress(false);
    editingRef.current = false;
    void run(() => focusedTabId
      ? window.orvixDesktop?.browserNavigate?.({ tabId: focusedTabId, url: target })
      : window.orvixDesktop?.browserCreateTab?.({ taskId, url: target }));
  };

  const openTab = useCallback(() => {
    if (!taskId || !active) return;
    void run(() => window.orvixDesktop?.browserCreateTab?.({ taskId, url: "https://www.google.com" }));
    requestAnimationFrame(() => addressInputRef.current?.focus());
  }, [active, run, taskId]);

  const closeTab = useCallback((tabId: string) => {
    void run(() => window.orvixDesktop?.browserCloseTab?.({ tabId }));
  }, [run]);

  useEffect(() => {
    if (!active || overlayOpen || isBlankPage || suggestionsOpen) return;
    scheduleBoundsSync();
  }, [active, isBlankPage, overlayOpen, scheduleBoundsSync, suggestionsOpen, viewport]);

  useEffect(() => {
    if (!active || !focused?.id || !focused?.url) return;
    if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(focused.url)) return;
    const unsubscribe = window.orvixDesktop?.onWorkspacePreviewReload?.(data => {
      if (!data?.taskId || data.taskId === taskId) {
        void window.orvixDesktop?.browserReload?.({ tabId: focused.id });
      }
    });
    return () => unsubscribe?.();
  }, [active, focused?.id, focused?.url, taskId]);

  useImperativeHandle(ref, () => ({ openTab, closeTab }), [closeTab, openTab]);

  useEffect(() => {
    if (!active || overlayOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "l") {
        event.preventDefault();
        addressInputRef.current?.focus();
        addressInputRef.current?.select();
      } else if (mod && key === "t") {
        event.preventDefault();
        openTab();
      } else if (mod && key === "w" && focusedTabId) {
        event.preventDefault();
        closeTab(focusedTabId);
      } else if (mod && key === "f" && focused && !isBlankPage) {
        event.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
      } else if (mod && (key === "=" || key === "+") && focused && !isBlankPage) {
        event.preventDefault();
        void window.orvixDesktop?.browserSetZoom?.({ tabId: focused.id, factor: (focused.zoomFactor ?? 1) + 0.1 }).then(apply);
      } else if (mod && key === "-" && focused && !isBlankPage) {
        event.preventDefault();
        void window.orvixDesktop?.browserSetZoom?.({ tabId: focused.id, factor: (focused.zoomFactor ?? 1) - 0.1 }).then(apply);
      } else if (mod && key === "0" && focused && !isBlankPage) {
        event.preventDefault();
        void window.orvixDesktop?.browserSetZoom?.({ tabId: focused.id, factor: 1 }).then(apply);
      } else if ((mod && key === "r") || event.key === "F5") {
        if (focused && !isBlankPage) {
          event.preventDefault();
          void run(() => window.orvixDesktop?.browserReload?.({ tabId: focused.id }));
        }
      } else if (event.altKey && event.key === "ArrowLeft" && focused?.canGoBack) {
        event.preventDefault();
        void run(() => window.orvixDesktop?.browserBack?.({ tabId: focused.id }));
      } else if (event.altKey && event.key === "ArrowRight" && focused?.canGoForward) {
        event.preventDefault();
        void run(() => window.orvixDesktop?.browserForward?.({ tabId: focused.id }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, closeTab, focused, focusedTabId, isBlankPage, openTab, overlayOpen, run]);

  const removeBookmark = (url: string) => {
    setBookmarks(prev => {
      const next = prev.filter(b => b.url !== url);
      try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const openExternal = () => {
    if (!focused?.url || focused.url === "about:blank") return;
    if (window.orvixDesktop?.openExternalUrl) {
      void window.orvixDesktop.openExternalUrl(focused.url);
    } else {
      window.open(focused.url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <aside className="native-browser-panel" aria-label="Orvix browser">
      <form
        className="native-browser-toolbar"
        onSubmit={event => {
          event.preventDefault();
          navigate(address);
        }}
      >
        <button
          type="button"
          className="native-browser-nav"
          aria-label="Back"
          title="Back"
          disabled={!focused?.canGoBack || busy}
          onClick={() => void run(() => focused ? window.orvixDesktop?.browserBack?.({ tabId: focused.id }) : undefined)}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="native-browser-nav"
          aria-label="Forward"
          title="Forward"
          disabled={!focused?.canGoForward || busy}
          onClick={() => void run(() => focused ? window.orvixDesktop?.browserForward?.({ tabId: focused.id }) : undefined)}
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="native-browser-nav"
          aria-label={focused?.loading ? "Stop loading" : "Reload"}
          title={focused?.loading ? "Stop loading" : "Reload"}
          disabled={!focused || isBlankPage || busy}
          onClick={() => void run(() => focused ? (focused.loading ? window.orvixDesktop?.browserStop?.({ tabId: focused.id }) : window.orvixDesktop?.browserReload?.({ tabId: focused.id })) : undefined)}
        >
          {focused?.loading ? <Square size={10} fill="currentColor" /> : <RotateCcw size={13} />}
        </button>
        <button
          type="button"
          className="native-browser-nav"
          aria-label="Home"
          title="Google Home"
          disabled={!focused || busy}
          onClick={() => navigate("https://www.google.com")}
        >
          <Home size={13} />
        </button>
        <div className={`native-browser-omnibox${editingAddress ? " is-editing" : ""}`}>
          <input
            ref={addressInputRef}
            className="native-browser-address"
            type="text"
            value={address}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="Search Google or type a URL"
            aria-label="Browser address"
            onFocus={event => {
              editingRef.current = true;
              setEditingAddress(true);
              event.currentTarget.select();
            }}
            onChange={event => setAddress(event.target.value)}
            onBlur={() => {
              editingRef.current = false;
              setEditingAddress(false);
            }}
            onKeyDown={event => {
              if (event.key === "Escape") {
                setAddress(focused?.url === "about:blank" ? "" : (focused?.url || ""));
                event.currentTarget.blur();
              }
            }}
          />
          {busy && <LoaderCircle size={13} className="native-browser-spin native-browser-busy" aria-label="Working" />}
          {!isBlankPage && zoomPercent !== 100 && (
            <button
              type="button"
              className="native-browser-zoom-pill"
              title="Reset zoom to 100%"
              onMouseDown={e => e.preventDefault()}
              onClick={() => focused && void window.orvixDesktop?.browserSetZoom?.({ tabId: focused.id, factor: 1 }).then(apply)}
            >
              {zoomPercent}%
            </button>
          )}
          {suggestionsOpen && (
            <div className="native-browser-suggestions" role="listbox" aria-label="Recent pages">
              {suggestions.map(item => (
                <button
                  key={item.url}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={e => {
                    e.preventDefault();
                    navigate(item.url);
                    addressInputRef.current?.blur();
                  }}
                >
                  <Globe size={12} aria-hidden="true" />
                  <span><strong>{item.title}</strong><small>{item.url}</small></span>
                </button>
              ))}
            </div>
          )}
        </div>
        {!isBlankPage && (
          <button
            type="button"
            className={`native-browser-nav native-browser-pick-btn${pickerActive ? " is-active" : ""}`}
            aria-label={pickerActive ? "Cancel element selection" : "Select element to edit with Agent"}
            aria-pressed={pickerActive}
            title={pickerActive ? "Cancel element selection (Esc)" : "Select element on page to edit with Agent"}
            disabled={!focused || busy}
            onClick={() => {
              if (!focused) return;
              if (pickerActive) {
                setPickerActive(false);
                void window.orvixDesktop?.browserCancelPick?.({ tabId: focused.id });
                return;
              }
              setError("");
              setPickerActive(true);
              void window.orvixDesktop?.browserPickElement?.({ tabId: focused.id })
                .then(res => {
                  setPickerActive(false);
                  if (res?.picked && res.element) {
                    if (res.action === "send" && res.instruction) {
                      onSendElementToAgent?.(res.element, res.instruction);
                    } else {
                      onAttachElementToChat?.(res.element, res.instruction || undefined);
                    }
                  }
                })
                .catch(err => {
                  setPickerActive(false);
                  setError(err instanceof Error ? err.message : "Could not select element on this page.");
                });
            }}
          >
            <Crosshair size={13} />
          </button>
        )}
        {!isBlankPage && (
          <div className="native-browser-viewports" role="group" aria-label="Viewport size">
            <button
              type="button"
              className={`native-browser-vp-btn${viewport === "desktop" ? " is-active" : ""}`}
              aria-label="Desktop viewport"
              aria-pressed={viewport === "desktop"}
              title="Desktop (100%)"
              onClick={() => setViewport("desktop")}
            >
              <Monitor size={12} />
            </button>
            <button
              type="button"
              className={`native-browser-vp-btn${viewport === "tablet" ? " is-active" : ""}`}
              aria-label="Tablet viewport"
              aria-pressed={viewport === "tablet"}
              title="Tablet (768px)"
              onClick={() => setViewport("tablet")}
            >
              <Tablet size={12} />
            </button>
            <button
              type="button"
              className={`native-browser-vp-btn${viewport === "mobile" ? " is-active" : ""}`}
              aria-label="Mobile viewport"
              aria-pressed={viewport === "mobile"}
              title="Mobile (390px)"
              onClick={() => setViewport("mobile")}
            >
              <Smartphone size={12} />
            </button>
          </div>
        )}
        {!isBlankPage && (
          <button
            type="button"
            className="native-browser-nav"
            aria-label="Open in system browser"
            title="Open in system browser"
            onClick={openExternal}
          >
            <ExternalLink size={13} />
          </button>
        )}
      </form>

      {focused?.loading && <div className="native-browser-progress" aria-hidden="true" />}

      {findOpen && !isBlankPage && focused && (
        <form
          className="native-browser-findbar"
          onSubmit={event => {
            event.preventDefault();
            if (findQuery) void window.orvixDesktop?.browserFind?.({ tabId: focused.id, text: findQuery, forward: true, findNext: true });
          }}
        >
          <Search size={12} aria-hidden="true" />
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            placeholder="Find in page"
            aria-label="Find in page"
            onChange={event => {
              const next = event.target.value;
              setFindQuery(next);
              if (next) void window.orvixDesktop?.browserFind?.({ tabId: focused.id, text: next, forward: true, findNext: false });
              else void window.orvixDesktop?.browserStopFind?.({ tabId: focused.id });
            }}
            onKeyDown={event => {
              if (event.key === "Escape") {
                setFindOpen(false);
                setFindQuery("");
                void window.orvixDesktop?.browserStopFind?.({ tabId: focused.id });
              }
            }}
          />
          <button
            type="button"
            className="native-browser-nav"
            aria-label="Previous match"
            title="Previous match"
            disabled={!findQuery}
            onClick={() => void window.orvixDesktop?.browserFind?.({ tabId: focused.id, text: findQuery, forward: false, findNext: true })}
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="native-browser-nav"
            aria-label="Next match"
            title="Next match"
            disabled={!findQuery}
            onClick={() => void window.orvixDesktop?.browserFind?.({ tabId: focused.id, text: findQuery, forward: true, findNext: true })}
          >
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            className="native-browser-nav"
            aria-label="Close find bar"
            title="Close find bar"
            onClick={() => {
              setFindOpen(false);
              setFindQuery("");
              void window.orvixDesktop?.browserStopFind?.({ tabId: focused.id });
            }}
          >
            <X size={12} />
          </button>
        </form>
      )}

      {pickerActive && !isBlankPage && focused && (
        <div className="native-browser-picker-banner" role="status">
          <Crosshair size={13} aria-hidden="true" />
          <span>Click any element on the page to open the floating editor popup · Esc to cancel</span>
          <button
            type="button"
            className="native-browser-picker-cancel"
            onClick={() => {
              setPickerActive(false);
              void window.orvixDesktop?.browserCancelPick?.({ tabId: focused.id });
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {error && (
        <div className="native-browser-error" role="alert">
          <AlertCircle size={14} />
          <span>{error}</span>
        </div>
      )}

      <div className={`native-browser-stage viewport-${viewport}`}>
        <div className="native-browser-frame-bounds" ref={stageRef}>
        {isBlankPage && (
          <div className="native-browser-start">
            <div className="native-browser-start-brand">
              <Compass size={26} aria-hidden="true" />
              <span>Orvix Browser</span>
            </div>
            <form
              className="native-browser-start-search"
              onSubmit={event => {
                event.preventDefault();
                if (!newTabQuery.trim()) return;
                navigate(newTabQuery);
                setNewTabQuery("");
              }}
            >
              <Search size={15} aria-hidden="true" />
              <input
                type="text"
                value={newTabQuery}
                placeholder="Search Google or enter a web address"
                aria-label="Search Google or enter a web address"
                onChange={event => setNewTabQuery(event.target.value)}
              />
            </form>
            <div className="native-browser-quick-links" aria-label="Quick links">
              {bookmarks.map(item => (
                <div key={item.url} className="native-browser-quick-link-wrap">
                  <button
                    type="button"
                    className="native-browser-quick-link"
                    onClick={() => navigate(item.url)}
                  >
                    <Globe size={13} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                  <button
                    type="button"
                    className="native-browser-quick-remove"
                    aria-label={`Remove ${item.label} bookmark`}
                    title="Remove bookmark"
                    onClick={() => removeBookmark(item.url)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
              {!tabs.length && (
                <button type="button" className="native-browser-quick-link is-new-tab" onClick={openTab}>
                  <Plus size={13} aria-hidden="true" />
                  <span>New tab</span>
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </aside>
  );
});

export default NativeBrowserPanel;
