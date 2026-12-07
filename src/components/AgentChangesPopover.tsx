import { useMemo, useRef, useLayoutEffect, useState } from "react";
import type { CSSProperties } from "react";
import type { Change } from "./AgentChanges";
import { FileTypeIcon } from "./agentFileTypeIcon";
import { ArrowRight, FileCode2 } from "lucide-react";
import "./agent-changes-popover.css";

function fileName(path: string) {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

function dirName(path: string) {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  parts.pop();
  return parts.slice(-2).join("/") || "";
}

export default function AgentChangesPopover({
  changes,
  onOpenFile,
  onOpenAll,
  taskLineCountsLimited,
}: {
  changes: Change[];
  onOpenFile: (file: string) => void;
  onOpenAll: () => void;
  taskLineCountsLimited?: boolean;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [shiftX, setShiftX] = useState(0);

  const fileChanges = useMemo(() => {
    return changes.filter(c => !c.directory);
  }, [changes]);

  const sortedFiles = useMemo(() => {
    return [...fileChanges].sort((a, b) => (b.added + b.deleted) - (a.added + a.deleted));
  }, [fileChanges]);

  const totalAdded = useMemo(() => fileChanges.reduce((sum, f) => sum + (f.added || 0), 0), [fileChanges]);
  const totalDeleted = useMemo(() => fileChanges.reduce((sum, f) => sum + (f.deleted || 0), 0), [fileChanges]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const updatePosition = () => {
      el.style.setProperty("--popover-shift-x", "0px");
      const rect = el.getBoundingClientRect();
      const margin = 14;
      const windowWidth = window.innerWidth;
      let offset = 0;
      if (rect.left < margin) {
        offset = margin - rect.left;
      } else if (rect.right > windowWidth - margin) {
        offset = (windowWidth - margin) - rect.right;
      }
      el.style.setProperty("--popover-shift-x", `${offset}px`);
      setShiftX(offset);
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [changes]);

  return (
    <div
      ref={popoverRef}
      className="agent-changes-popover"
      style={{ "--popover-shift-x": `${shiftX}px` } as CSSProperties}
      role="dialog"
      aria-label="Changed files and line edits"
      onClick={e => e.stopPropagation()}
    >
      <div className="agent-changes-popover-header">
        <div className="agent-changes-popover-header-title">
          <FileCode2 size={15} />
          <strong>Edited Files</strong>
          <span className="agent-changes-popover-badge">
            {fileChanges.length} {fileChanges.length === 1 ? "file" : "files"}
          </span>
        </div>
        <div className="agent-changes-popover-stats">
          {taskLineCountsLimited ? (
            <span className="agent-changes-pill-limited">Counts limited</span>
          ) : (
            <>
              {totalAdded > 0 && <strong className="agent-changes-diff-add">+{totalAdded}</strong>}
              {totalDeleted > 0 && <em className="agent-changes-diff-del">−{totalDeleted}</em>}
            </>
          )}
        </div>
      </div>

      <div className="agent-changes-popover-list" role="list">
        {sortedFiles.map(file => {
          const name = fileName(file.path);
          const dir = dirName(file.path);
          const totalLines = file.added + file.deleted;
          const addRatio = totalLines > 0 ? (file.added / totalLines) * 100 : 0;
          const delRatio = totalLines > 0 ? (file.deleted / totalLines) * 100 : 0;

          return (
            <button
              type="button"
              key={file.path}
              className="agent-changes-popover-item"
              onClick={e => {
                e.stopPropagation();
                onOpenFile(file.path);
              }}
              title={`${file.path} — Click to open right side panel`}
            >
              <div className="agent-changes-popover-file-main">
                <span className="agent-changes-popover-file-icon">
                  <FileTypeIcon path={file.path} />
                </span>
                <div className="agent-changes-popover-file-names">
                  <strong className="agent-changes-popover-file-base">{name}</strong>
                  {dir && <span className="agent-changes-popover-file-dir">{dir}</span>}
                </div>
              </div>

              <div className="agent-changes-popover-file-meta">
                <div className="agent-changes-popover-lines-col">
                  {file.binary ? (
                    <span className="agent-changes-tag-badge">binary</span>
                  ) : (
                    <>
                      <div className="agent-changes-lines-numbers">
                        {file.added > 0 && <strong className="agent-changes-diff-add">+{file.added}</strong>}
                        {file.deleted > 0 && <em className="agent-changes-diff-del">−{file.deleted}</em>}
                        {file.added === 0 && file.deleted === 0 && (
                          <span className="agent-changes-diff-none">0 lines</span>
                        )}
                      </div>
                      {totalLines > 0 && (
                        <div className="agent-changes-mini-spark-bar" title={`+${file.added} / -${file.deleted} lines`}>
                          <span className="agent-changes-spark-add" style={{ width: `${addRatio}%` }} />
                          <span className="agent-changes-spark-del" style={{ width: `${delRatio}%` }} />
                        </div>
                      )}
                    </>
                  )}
                </div>
                <span className="agent-changes-item-arrow-action" title="Open in side panel">
                  <ArrowRight size={13} />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="agent-changes-popover-footer">
        <button
          type="button"
          className="agent-changes-popover-footer-btn"
          onClick={e => {
            e.stopPropagation();
            onOpenAll();
          }}
          title="Open all changes in the right side panel"
        >
          <span>Open all in side panel</span>
          <ArrowRight size={12} className="agent-changes-btn-arrow" />
        </button>
      </div>
    </div>
  );
}
