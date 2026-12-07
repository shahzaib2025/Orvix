import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { UIEvent as ReactUIEvent } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { getSyntaxTokens } from "./agentSyntaxHighlight";

export type WorkspaceSource = { path: string; content: string | null; binary: boolean; tooLarge: boolean; size: number; deleted?: boolean };

function folderName(path: string) {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

const SourceLineRow = memo(function SourceLineRow({
  line,
  lineNo,
  extension,
  isSearchMatch = false,
  isActiveSearchMatch = false,
  isReadHighlight = false,
}: {
  line: string;
  lineNo: number;
  extension: string;
  isSearchMatch?: boolean;
  isActiveSearchMatch?: boolean;
  isReadHighlight?: boolean;
}) {
  const tokens = useMemo(() => getSyntaxTokens(line, extension), [line, extension]);
  return (
    <div className={`agent-source-line${isSearchMatch ? " is-search-match" : ""}${isActiveSearchMatch ? " is-active-search-match" : ""}${isReadHighlight ? " is-read-highlight" : ""}`} role="row">
      <span className="agent-source-line-number" role="cell" aria-hidden="true">{lineNo}</span>
      <code role="cell">
        {tokens.map((token, tokenIndex) =>
          token.kind ? <span className={`agent-code-token-${token.kind}`} key={tokenIndex}>{token.text}</span> : token.text
        )}
        {line.length === 0 ? " " : null}
      </code>
    </div>
  );
});

const SOURCE_ROW_HEIGHT = 21;
const SOURCE_OVERSCAN = 12;
const INITIAL_SOURCE_WINDOW = 450;
const LOAD_MORE_STEP = 250;

function computeInitialWindow(
  totalLines: number,
  focusRange?: { startLine?: number; endLine?: number } | null,
): [number, number] {
  if (totalLines <= 0) return [1, 0];
  if (focusRange?.startLine && focusRange.startLine > 0) {
    const start = Math.min(totalLines, Math.max(1, focusRange.startLine));
    const end = Math.min(totalLines, Math.max(start, focusRange.endLine ?? start));
    const span = end - start + 1;
    const windowSize = Math.max(INITIAL_SOURCE_WINDOW, span + 200);
    const pad = Math.floor((windowSize - span) / 2);
    let winStart = Math.max(1, start - pad);
    const winEnd = Math.min(totalLines, winStart + windowSize - 1);
    if (winEnd === totalLines) {
      winStart = Math.max(1, winEnd - windowSize + 1);
    }
    return [winStart, winEnd];
  }
  return [1, Math.min(totalLines, 500)];
}

/** Virtualized read-only source file viewer with find-in-file and window paging. */
export const SourceView = memo(function SourceView({
  file,
  value,
  maxLines = 15000,
  focusRange = null,
}: {
  file: WorkspaceSource;
  value: string;
  maxLines?: number;
  focusRange?: { startLine?: number; endLine?: number; revision: number } | null;
}) {
  const extension = file.path.split(".").pop()?.toLowerCase() ?? "";
  const lines = useMemo(() => value.split(/\r\n|\n|\r/), [value]);
  const cappedLines = useMemo(() => lines.slice(0, maxLines), [lines, maxLines]);
  const [[windowStart, windowEnd], setLineWindow] = useState<[number, number]>(() =>
    computeInitialWindow(cappedLines.length, focusRange),
  );
  const focusRevision = focusRange?.revision ?? 0;
  const focusStart = focusRange?.startLine;
  const focusEnd = focusRange?.endLine;

  useEffect(() => {
    setLineWindow(computeInitialWindow(cappedLines.length, focusRange));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.path, cappedLines.length, focusRevision, focusStart, focusEnd]);

  const visibleSlice = useMemo(
    () => cappedLines.slice(Math.max(0, windowStart - 1), Math.min(cappedLines.length, windowEnd)),
    [cappedLines, windowStart, windowEnd],
  );
  const maxLineLength = useMemo(() => {
    let maximum = 80;
    for (const line of visibleSlice) if (line.length > maximum) maximum = line.length;
    return Math.min(maximum, 12000);
  }, [visibleSlice]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const scrollTopRef = useRef(0);
  const scrollFrameRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  const matchLines = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const matches: number[] = [];
    for (let i = 0; i < visibleSlice.length; i++) {
      if (visibleSlice[i].toLowerCase().includes(q)) matches.push(i);
    }
    return matches;
  }, [visibleSlice, findQuery]);

  const matchSet = useMemo(() => new Set(matchLines), [matchLines]);
  const activeMatchLine = matchLines.length > 0 ? matchLines[activeMatchIndex % matchLines.length] : -1;

  const jumpToMatch = useCallback((nextIndex: number) => {
    if (!matchLines.length) return;
    const wrapped = (nextIndex + matchLines.length) % matchLines.length;
    setActiveMatchIndex(wrapped);
    const lineIdx = matchLines[wrapped];
    const el = scrollRef.current;
    if (el) {
      el.scrollTo({ top: Math.max(0, lineIdx * SOURCE_ROW_HEIGHT - Math.round(viewportHeight * 0.35)), behavior: "smooth" });
    }
  }, [matchLines, viewportHeight]);

  useEffect(() => {
    setActiveMatchIndex(0);
    if (matchLines.length > 0 && scrollRef.current) {
      scrollRef.current.scrollTo({ top: Math.max(0, matchLines[0] * SOURCE_ROW_HEIGHT - Math.round(viewportHeight * 0.35)), behavior: "auto" });
    }
  }, [findQuery, matchLines, viewportHeight]);

  useEffect(() => {
    if (!focusStart || !scrollRef.current) return;
    const offsetLines = Math.max(0, focusStart - windowStart);
    const targetTop = Math.max(0, offsetLines * SOURCE_ROW_HEIGHT - Math.round(viewportHeight * 0.25));
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: targetTop, behavior: "auto" });
      scrollTopRef.current = targetTop;
      setScrollTop(targetTop);
    });
    return () => cancelAnimationFrame(frame);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.path, cappedLines.length, focusRevision, focusStart]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const updateViewport = () => setViewportHeight(element.clientHeight || 600);
    updateViewport();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(updateViewport);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      setScrollTop(scrollTopRef.current);
    });
  }, []);

  const loadMoreAbove = useCallback((toStart = false) => {
    if (windowStart <= 1) return;
    const nextStart = toStart ? 1 : Math.max(1, windowStart - LOAD_MORE_STEP);
    const added = windowStart - nextStart;
    setLineWindow([nextStart, windowEnd]);
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        const nextTop = scrollRef.current.scrollTop + added * SOURCE_ROW_HEIGHT;
        scrollRef.current.scrollTop = nextTop;
        scrollTopRef.current = nextTop;
        setScrollTop(nextTop);
      }
    });
  }, [windowStart, windowEnd]);

  const loadMoreBelow = useCallback(() => {
    if (windowEnd >= cappedLines.length) return;
    setLineWindow([windowStart, Math.min(cappedLines.length, windowEnd + LOAD_MORE_STEP)]);
  }, [cappedLines.length, windowStart, windowEnd]);

  const totalSliceLines = visibleSlice.length;
  const shouldVirtualize = totalSliceLines > 250;
  const firstLine = shouldVirtualize ? Math.min(totalSliceLines, Math.max(0, Math.floor(scrollTop / SOURCE_ROW_HEIGHT) - SOURCE_OVERSCAN)) : 0;
  const lastLine = shouldVirtualize ? Math.min(totalSliceLines, Math.max(firstLine, Math.ceil((scrollTop + viewportHeight) / SOURCE_ROW_HEIGHT) + SOURCE_OVERSCAN)) : totalSliceLines;
  const windowedLines = visibleSlice.slice(firstLine, lastLine);
  const topSpacer = firstLine * SOURCE_ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (totalSliceLines - lastLine) * SOURCE_ROW_HEIGHT);
  const highlightStart = focusStart ?? -1;
  const highlightEnd = focusStart ? Math.max(focusStart, focusEnd ?? focusStart) : -1;

  return (
    <div className="agent-source-view" aria-label="Read-only workspace file source">
      {file.deleted && <div className="agent-source-notice is-deleted">This file was deleted in the task. Showing its saved prior content.</div>}
      {findOpen && (
        <form
          className="agent-code-findbar"
          onSubmit={event => {
            event.preventDefault();
            jumpToMatch(activeMatchIndex + 1);
          }}
        >
          <Search size={12} aria-hidden="true" />
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            placeholder="Find in file"
            aria-label="Find in file"
            onChange={event => setFindQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setFindOpen(false);
                setFindQuery("");
              }
            }}
          />
          <span className="agent-code-findbar-count">
            {matchLines.length > 0 ? `${(activeMatchIndex % matchLines.length) + 1}/${matchLines.length}` : "0/0"}
          </span>
          <button type="button" aria-label="Previous match" title="Previous match" disabled={!matchLines.length} onClick={() => jumpToMatch(activeMatchIndex - 1)}><ChevronUp size={13} /></button>
          <button type="button" aria-label="Next match" title="Next match" disabled={!matchLines.length} onClick={() => jumpToMatch(activeMatchIndex + 1)}><ChevronDown size={13} /></button>
          <button type="button" aria-label="Close find bar" title="Close find bar" onClick={() => { setFindOpen(false); setFindQuery(""); }}><X size={12} /></button>
        </form>
      )}
      {windowStart > 1 && (
        <div className="agent-source-load-bar is-top">
          <span className="agent-source-load-meta">Showing lines {windowStart}–{windowEnd} of {cappedLines.length.toLocaleString()}</span>
          <div className="agent-source-load-actions">
            <button type="button" className="agent-source-load-btn" onClick={() => loadMoreAbove(false)}>
              <ChevronUp size={12} aria-hidden="true" />
              <span>Load {Math.min(LOAD_MORE_STEP, windowStart - 1)} lines above</span>
            </button>
            {windowStart > LOAD_MORE_STEP + 1 && (
              <button type="button" className="agent-source-load-btn" onClick={() => loadMoreAbove(true)}>
                <span>Top</span>
              </button>
            )}
          </div>
        </div>
      )}
      <div
        className="agent-source-scroll"
        ref={scrollRef}
        role="table"
        aria-label={`${folderName(file.path)} source code`}
        aria-rowcount={totalSliceLines}
        onScroll={handleScroll}
      >
        <div className="agent-source-sizer" aria-hidden="true" style={{ minWidth: `calc(${maxLineLength}ch + 90px)` }} />
        {topSpacer > 0 && <div className="agent-source-spacer" aria-hidden="true" style={{ height: topSpacer }} />}
        {windowedLines.map((line, index) => {
          const sliceIdx = firstLine + index;
          const actualLineNo = windowStart + sliceIdx;
          return (
            <SourceLineRow
              key={actualLineNo}
              line={line}
              lineNo={actualLineNo}
              extension={extension}
              isSearchMatch={matchSet.has(sliceIdx)}
              isActiveSearchMatch={sliceIdx === activeMatchLine}
              isReadHighlight={highlightStart > 0 && actualLineNo >= highlightStart && actualLineNo <= highlightEnd}
            />
          );
        })}
        {bottomSpacer > 0 && <div className="agent-source-spacer" aria-hidden="true" style={{ height: bottomSpacer }} />}
      </div>
      {windowEnd < cappedLines.length && (
        <div className="agent-source-load-bar is-bottom">
          <span className="agent-source-load-meta">{(cappedLines.length - windowEnd).toLocaleString()} lines remaining below</span>
          <div className="agent-source-load-actions">
            <button type="button" className="agent-source-load-btn" onClick={loadMoreBelow}>
              <ChevronDown size={12} aria-hidden="true" />
              <span>Load {Math.min(LOAD_MORE_STEP, cappedLines.length - windowEnd)} lines below</span>
            </button>
          </div>
        </div>
      )}
      {lines.length > cappedLines.length && (
        <div className="agent-source-notice">Showing up to {cappedLines.length.toLocaleString()} of {lines.length.toLocaleString()} lines.</div>
      )}
    </div>
  );
});
