import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { getSyntaxTokens } from "./agentSyntaxHighlight";
import { buildDiffRows as buildRows, type DiffLine } from "./agentDiffRows";

export type ChangeHunk = {
  index: number;
  id: string;
  startLineNo: number;
  addedCount: number;
  deletedCount: number;
  firstLineKey: string;
};

type HunkItem =
  | { type: "line"; line: DiffLine; key: string; hunkIndex?: number; isHunkStart?: boolean }
  | { type: "separator"; id: string; count: number; lines: DiffLine[] };

type DiffRenderItem =
  | {
      type: "line";
      key: string;
      line: DiffLine;
      hunkIndex?: number;
      isHunkStart?: boolean;
      isExpandedContext?: boolean;
    }
  | {
      type: "separator";
      key: string;
      id: string;
      count: number;
    };

const ROW_HEIGHT = 20;
const OVERSCAN = 25;
const CONTEXT_LINES = 4;

const DiffLineRow = memo(function DiffLineRow({
  line,
  extension,
  isExpandedContext,
  isFlashing,
  isSearchMatch = false,
  isActiveSearchMatch = false,
}: {
  line: DiffLine;
  extension: string;
  isExpandedContext?: boolean;
  isFlashing?: boolean;
  isSearchMatch?: boolean;
  isActiveSearchMatch?: boolean;
}) {
  const tokens = useMemo(() => getSyntaxTokens(line.text, extension), [line.text, extension]);

  return (
    <div
      className={`agent-diff-row is-${line.kind}${isExpandedContext ? " is-expanded-context" : ""}${isFlashing ? " is-flashing-change" : ""}${isSearchMatch ? " is-search-match" : ""}${isActiveSearchMatch ? " is-active-search-match" : ""}`}
      role="row"
    >
      <div role="cell">
        <span className="agent-diff-gutter-num" aria-hidden="true">
          <em className="agent-diff-sign">
            {line.kind === "removed" ? "−" : line.kind === "added" ? "+" : " "}
          </em>
          <span className="agent-diff-num">{line.lineNo}</span>
        </span>
        <code>
          {tokens.map((token, tokenIdx) =>
            token.kind ? (
              <span className={`agent-code-token-${token.kind}`} key={tokenIdx}>
                {token.text}
              </span>
            ) : (
              token.text
            )
          )}
          {line.text.length === 0 ? " " : null}
        </code>
      </div>
    </div>
  );
});

function computeChangeHunks(allLines: DiffLine[]): {
  hunks: ChangeHunk[];
  lineHunkMap: Map<number, { index: number; isStart: boolean }>;
} {
  const hunks: ChangeHunk[] = [];
  const lineHunkMap = new Map<number, { index: number; isStart: boolean }>();

  let inHunk = false;
  let currentHunk: ChangeHunk | null = null;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const isChange = line.kind === "removed" || line.kind === "added";

    if (isChange) {
      if (!inHunk) {
        inHunk = true;
        const hunkIndex = hunks.length;
        currentHunk = {
          index: hunkIndex,
          id: `diff-change-hunk-${hunkIndex}`,
          startLineNo: line.lineNo,
          addedCount: line.kind === "added" ? 1 : 0,
          deletedCount: line.kind === "removed" ? 1 : 0,
          firstLineKey: `line-${i}`,
        };
        hunks.push(currentHunk);
        lineHunkMap.set(i, { index: hunkIndex, isStart: true });
      } else if (currentHunk) {
        if (line.kind === "added") currentHunk.addedCount++;
        if (line.kind === "removed") currentHunk.deletedCount++;
        lineHunkMap.set(i, { index: currentHunk.index, isStart: false });
      }
    } else {
      if (inHunk) {
        const nextIsChange = i + 1 < allLines.length && (allLines[i + 1].kind === "removed" || allLines[i + 1].kind === "added");
        if (!nextIsChange) {
          inHunk = false;
          currentHunk = null;
        }
      }
    }
  }

  return { hunks, lineHunkMap };
}

function windowDiffLines(
  allLines: DiffLine[],
  lineHunkMap: Map<number, { index: number; isStart: boolean }>
): HunkItem[] {
  const hasChanges = allLines.some(l => l.kind === "removed" || l.kind === "added");
  if (!hasChanges) return [];

  const changedIndices: number[] = [];
  allLines.forEach((l, i) => {
    if (l.kind === "removed" || l.kind === "added") changedIndices.push(i);
  });

  const visible = new Array<boolean>(allLines.length).fill(false);

  for (let c = 0; c < changedIndices.length; c++) {
    const changeIdx = changedIndices[c];
    visible[changeIdx] = true;

    const prevBoundary = c > 0 ? changedIndices[c - 1] : -1;
    const startBack = Math.max(0, changeIdx - CONTEXT_LINES);
    if (prevBoundary !== -1 && (changeIdx - prevBoundary) <= (CONTEXT_LINES * 2 + 2)) {
      for (let i = prevBoundary + 1; i <= changeIdx; i++) visible[i] = true;
    } else {
      for (let i = startBack; i <= changeIdx; i++) visible[i] = true;
    }

    const nextBoundary = c < changedIndices.length - 1 ? changedIndices[c + 1] : allLines.length;
    const endForward = Math.min(allLines.length - 1, changeIdx + CONTEXT_LINES);
    if (nextBoundary < allLines.length && (nextBoundary - changeIdx) <= (CONTEXT_LINES * 2 + 2)) {
      for (let i = changeIdx; i < nextBoundary; i++) visible[i] = true;
    } else {
      for (let i = changeIdx; i <= endForward; i++) visible[i] = true;
    }
  }

  const items: HunkItem[] = [];
  let hiddenChunk: DiffLine[] = [];
  let chunkStartIndex = 0;

  for (let i = 0; i < allLines.length; i++) {
    if (visible[i]) {
      if (hiddenChunk.length > 0) {
        if (hiddenChunk.length <= 2) {
          hiddenChunk.forEach((l, idx) => {
            const originalIdx = chunkStartIndex + idx;
            items.push({
              type: "line",
              line: l,
              key: `line-${originalIdx}`,
              hunkIndex: lineHunkMap.get(originalIdx)?.index,
              isHunkStart: lineHunkMap.get(originalIdx)?.isStart,
            });
          });
        } else {
          items.push({
            type: "separator",
            id: `hunk-${chunkStartIndex}-${i}`,
            count: hiddenChunk.length,
            lines: hiddenChunk,
          });
        }
        hiddenChunk = [];
      }
      items.push({
        type: "line",
        line: allLines[i],
        key: `line-${i}`,
        hunkIndex: lineHunkMap.get(i)?.index,
        isHunkStart: lineHunkMap.get(i)?.isStart,
      });
    } else {
      if (hiddenChunk.length === 0) chunkStartIndex = i;
      hiddenChunk.push(allLines[i]);
    }
  }

  if (hiddenChunk.length > 0) {
    if (hiddenChunk.length <= 2) {
      hiddenChunk.forEach((l, idx) => {
        const originalIdx = chunkStartIndex + idx;
        items.push({
          type: "line",
          line: l,
          key: `line-${originalIdx}`,
          hunkIndex: lineHunkMap.get(originalIdx)?.index,
          isHunkStart: lineHunkMap.get(originalIdx)?.isStart,
        });
      });
    } else {
      items.push({
        type: "separator",
        id: `hunk-${chunkStartIndex}-${allLines.length}`,
        count: hiddenChunk.length,
        lines: hiddenChunk,
      });
    }
  }

  return items;
}

const AgentDiff = memo(function AgentDiff({ before, after, filePath = "" }: { before: string | null; after: string | null; filePath?: string | null }) {
  const extension = useMemo(() => (filePath ?? "").split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "", [filePath]);
  const allLines = useMemo(() => buildRows(before ?? "", after ?? ""), [before, after]);
  const { hunks, lineHunkMap } = useMemo(() => computeChangeHunks(allLines), [allLines]);
  const hunkItems = useMemo(() => windowDiffLines(allLines, lineHunkMap), [allLines, lineHunkMap]);
  const [expandedHunks, setExpandedHunks] = useState<Set<string>>(new Set());

  // Flatten windowed items and any expanded context hunks into a unified virtual row array
  const flattenedItems = useMemo<DiffRenderItem[]>(() => {
    const result: DiffRenderItem[] = [];
    for (const item of hunkItems) {
      if (item.type === "line") {
        result.push({
          type: "line",
          key: item.key,
          line: item.line,
          hunkIndex: item.hunkIndex,
          isHunkStart: item.isHunkStart,
        });
      } else {
        if (expandedHunks.has(item.id)) {
          item.lines.forEach((l, idx) => {
            result.push({
              type: "line",
              key: `${item.id}-${idx}`,
              line: l,
              isExpandedContext: true,
            });
          });
        } else {
          result.push({
            type: "separator",
            key: item.id,
            id: item.id,
            count: item.count,
          });
        }
      }
    }
    return result;
  }, [hunkItems, expandedHunks]);

  // Index map of hunk index -> row index in flattenedItems (enables O(1) jump calculations without DOM querying)
  const hunkRowIndices = useMemo(() => {
    const map = new Map<number, number>();
    for (let i = 0; i < flattenedItems.length; i++) {
      const item = flattenedItems[i];
      if (item.type === "line" && item.isHunkStart && item.hunkIndex !== undefined) {
        map.set(item.hunkIndex, i);
      }
    }
    return map;
  }, [flattenedItems]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const scrollTopRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);
  const viewportHeightRef = useRef<number>(600);
  const [scrollTop, setScrollTop] = useState<number>(0);
  const [viewportHeight, setViewportHeight] = useState<number>(600);
  const [activeHunkIndex, setActiveHunkIndex] = useState<number>(0);
  const [flashHunkIndex, setFlashHunkIndex] = useState<number | null>(null);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>("");
  const [activeMatchIndex, setActiveMatchIndex] = useState<number>(0);

  const matchRowIndices = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const matches: number[] = [];
    for (let i = 0; i < flattenedItems.length; i++) {
      const item = flattenedItems[i];
      if (item.type === "line" && item.line.text.toLowerCase().includes(q)) matches.push(i);
    }
    return matches;
  }, [flattenedItems, findQuery]);

  const matchRowSet = useMemo(() => new Set(matchRowIndices), [matchRowIndices]);
  const activeMatchRow = matchRowIndices.length > 0 ? matchRowIndices[activeMatchIndex % matchRowIndices.length] : -1;

  const jumpToMatch = useCallback((nextIndex: number) => {
    if (!matchRowIndices.length) return;
    const wrapped = (nextIndex + matchRowIndices.length) % matchRowIndices.length;
    setActiveMatchIndex(wrapped);
    const rowIdx = matchRowIndices[wrapped];
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTo({ top: Math.max(0, rowIdx * ROW_HEIGHT - Math.round(viewportHeightRef.current * 0.35)), behavior: "smooth" });
    }
  }, [matchRowIndices]);

  useEffect(() => {
    setActiveMatchIndex(0);
    if (matchRowIndices.length > 0 && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: Math.max(0, matchRowIndices[0] * ROW_HEIGHT - Math.round(viewportHeightRef.current * 0.35)), behavior: "auto" });
    }
  }, [findQuery, matchRowIndices]);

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

  const totalHunks = hunks.length;
  viewportHeightRef.current = viewportHeight;

  // Observe container height for exact virtualization bounds
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const newHeight = Math.round(entry.contentRect.height);
        if (newHeight > 0) setViewportHeight(prev => prev === newHeight ? prev : newHeight);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
  }, []);

  const scrollToHunk = useCallback((targetIndex: number, smooth: boolean = true) => {
    if (hunks.length === 0) return;
    const clamped = (targetIndex + hunks.length) % hunks.length;
    setActiveHunkIndex(clamped);
    if (smooth) setFlashHunkIndex(clamped);

    const container = scrollContainerRef.current;
    const rowIndex = hunkRowIndices.get(clamped);

    if (container && rowIndex !== undefined) {
      const targetScrollTop = Math.max(0, rowIndex * ROW_HEIGHT - Math.round(viewportHeightRef.current * 0.28));
      container.scrollTo({
        top: targetScrollTop,
        behavior: smooth ? "smooth" : "auto",
      });
    }
  }, [hunks.length, hunkRowIndices]);

  // Navigate to closest edit above or below the current scroll view (O(1) calculation)
  const goToClosestHunk = useCallback((direction: "up" | "down") => {
    if (hunks.length === 0) return;
    if (hunks.length === 1) {
      scrollToHunk(0, true);
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;

    const currentScroll = container.scrollTop;
    const focusRowIndex = Math.max(0, Math.floor((currentScroll + Math.round(viewportHeightRef.current * 0.28)) / ROW_HEIGHT));

    if (direction === "down") {
      let nextHunk = -1;
      let minHigherRow = Infinity;
      for (const [hunkIdx, rowIdx] of hunkRowIndices.entries()) {
        if (rowIdx > focusRowIndex + 1 && rowIdx < minHigherRow) {
          minHigherRow = rowIdx;
          nextHunk = hunkIdx;
        }
      }
      scrollToHunk(nextHunk !== -1 ? nextHunk : 0, true);
    } else {
      let prevHunk = -1;
      let maxLowerRow = -1;
      for (const [hunkIdx, rowIdx] of hunkRowIndices.entries()) {
        if (rowIdx < focusRowIndex - 1 && rowIdx > maxLowerRow) {
          maxLowerRow = rowIdx;
          prevHunk = hunkIdx;
        }
      }
      scrollToHunk(prevHunk !== -1 ? prevHunk : hunks.length - 1, true);
    }
  }, [hunks.length, hunkRowIndices, scrollToHunk]);

  // Batch scroll state updates to animation frames to keep scrolling silky smooth
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    scrollTopRef.current = e.currentTarget.scrollTop;
    const clientHeight = e.currentTarget.clientHeight || viewportHeightRef.current;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const currentScroll = scrollTopRef.current;
      setScrollTop(currentScroll);

      if (hunks.length <= 1) return;
      const focusScroll = currentScroll + Math.round(clientHeight * 0.28);
      const focusRowIndex = Math.max(0, Math.floor(focusScroll / ROW_HEIGHT));

      let closestIndex = 0;
      let minDiff = Infinity;
      for (const [hunkIdx, rowIdx] of hunkRowIndices.entries()) {
        const diff = Math.abs(rowIdx - focusRowIndex);
        if (diff < minDiff) {
          minDiff = diff;
          closestIndex = hunkIdx;
        }
      }
      setActiveHunkIndex(prev => prev === closestIndex ? prev : closestIndex);
    });
  }, [hunks.length, hunkRowIndices]);

  // Automatically scroll directly to the first change when the diff source changes
  useEffect(() => {
    if (hunks.length === 0) return;
    const timer = setTimeout(() => {
      scrollToHunk(0, false);
    }, 40);
    return () => clearTimeout(timer);
  }, [before, after, hunks.length, scrollToHunk]);

  // Clear flash highlight after 1.4s
  useEffect(() => {
    if (flashHunkIndex === null) return;
    const timer = setTimeout(() => {
      setFlashHunkIndex(null);
    }, 1400);
    return () => clearTimeout(timer);
  }, [flashHunkIndex]);

  // Keyboard navigation: F7 / Shift+F7 or Alt+Down / Alt+Up
  useEffect(() => {
    if (totalHunks <= 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F7" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        goToClosestHunk(e.shiftKey ? "up" : "down");
      } else if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        goToClosestHunk(e.key === "ArrowUp" ? "up" : "down");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [totalHunks, goToClosestHunk]);

  const toggleHunk = (id: string) => {
    setExpandedHunks(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Virtualization calculations
  const totalRows = flattenedItems.length;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(totalRows, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

  const topSpacer = startIndex * ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);
  const renderedItems = flattenedItems.slice(startIndex, endIndex);

  return (
    <div className="agent-diff-view" role="table" aria-label="Unified before and after file diff">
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
            placeholder="Find in diff"
            aria-label="Find in diff"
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
            {matchRowIndices.length > 0 ? `${(activeMatchIndex % matchRowIndices.length) + 1}/${matchRowIndices.length}` : "0/0"}
          </span>
          <button type="button" aria-label="Previous match" title="Previous match" disabled={!matchRowIndices.length} onClick={() => jumpToMatch(activeMatchIndex - 1)}><ChevronUp size={13} /></button>
          <button type="button" aria-label="Next match" title="Next match" disabled={!matchRowIndices.length} onClick={() => jumpToMatch(activeMatchIndex + 1)}><ChevronDown size={13} /></button>
          <button type="button" aria-label="Close find bar" title="Close find bar" onClick={() => { setFindOpen(false); setFindQuery(""); }}><X size={12} /></button>
        </form>
      )}
      <div className="agent-diff-scroll" ref={scrollContainerRef} onScroll={handleScroll}>
        {totalHunks === 0 ? (
          <p className="agent-changes-note">No text differences.</p>
        ) : (
          <>
            {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden="true" />}
            {renderedItems.map((item, idx) => {
              const rowIdx = startIndex + idx;
              if (item.type === "line") {
                const isFlashing = item.hunkIndex !== undefined && flashHunkIndex === item.hunkIndex;

                return (
                  <DiffLineRow
                    key={item.key}
                    line={item.line}
                    extension={extension}
                    isExpandedContext={item.isExpandedContext}
                    isFlashing={isFlashing}
                    isSearchMatch={matchRowSet.has(rowIdx)}
                    isActiveSearchMatch={rowIdx === activeMatchRow}
                  />
                );
              }

              return (
                <button
                  type="button"
                  className="agent-diff-hunk-separator"
                  key={item.key}
                  onClick={() => toggleHunk(item.id)}
                  title="Click to show unchanged lines"
                >
                  <span>@@</span>
                  <code>··· {item.count} unchanged {item.count === 1 ? "line" : "lines"} ···</code>
                </button>
              );
            })}
            {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden="true" />}
          </>
        )}
      </div>

      {totalHunks > 0 && (
        <div className="agent-diff-floating-nav" role="toolbar" aria-label="Jump to closest edits">
          <button
            type="button"
            className="agent-diff-floating-btn"
            onClick={() => goToClosestHunk("up")}
            title="Jump to closest edit above (↑)"
            aria-label="Previous edit above"
          >
            <ChevronUp size={15} />
          </button>
          {totalHunks > 1 && (
            <span className="agent-diff-floating-counter" title={`${totalHunks} total edits in file`}>
              {activeHunkIndex + 1}/{totalHunks}
            </span>
          )}
          <button
            type="button"
            className="agent-diff-floating-btn"
            onClick={() => goToClosestHunk("down")}
            title="Jump to closest edit below (↓)"
            aria-label="Next edit below"
          >
            <ChevronDown size={15} />
          </button>
        </div>
      )}
    </div>
  );
});

export default AgentDiff;
