// Windowed rendering for long, completed turns.
//
// Activity rows are retained without limit, so a single historical turn can
// contain hundreds of blocks. Only the most recent window is mounted; older
// blocks stay in state (and in saved history) and mount on request. This keeps
// the DOM bounded no matter how long a task ran, without touching scroll
// position for the live turn.

export const ACTIVITY_WINDOW_SECTIONS = 120;

export function windowActivitySections<T>(
  sections: T[],
  { enabled, limit = ACTIVITY_WINDOW_SECTIONS, expanded = false }: { enabled: boolean; limit?: number; expanded?: boolean },
): { visible: T[]; hidden: number } {
  if (!Array.isArray(sections) || !sections.length) return { visible: [], hidden: 0 };
  if (!enabled || expanded) return { visible: sections, hidden: 0 };
  const size = Math.max(1, Math.floor(limit));
  if (sections.length <= size) return { visible: sections, hidden: 0 };
  const hidden = sections.length - size;
  return { visible: sections.slice(hidden), hidden };
}
