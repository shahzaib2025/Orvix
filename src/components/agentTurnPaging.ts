export const INITIAL_TURN_PAGE = 20;
export const VISIBLE_TURNS_CAP = 3;
export const LOAD_EARLIER_BATCH_SIZE = 3;

/**
 * Resolves the page of turns to load when a pruned session is opened.
 *
 * Turns are indexed oldest-to-newest, and the visible window always shows the
 * newest turns, so the first load must start at `total - pageSize`. Loading
 * from offset 0 (the old behavior) transferred the entire history and put the
 * oldest turns where the newest were expected.
 *
 * A missing/zero total (legacy tasks without totalTurns) falls back to a
 * best-effort first page rather than skipping the load entirely.
 */
export function latestTurnPage(total: number, pageSize = INITIAL_TURN_PAGE): { offset: number; limit: number; total: number } {
  const safePage = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : INITIAL_TURN_PAGE;
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  if (safeTotal === 0) return { offset: 0, limit: safePage, total: 0 };
  const limit = Math.min(safeTotal, safePage);
  return { offset: safeTotal - limit, limit, total: safeTotal };
}

/** Expands the mounted turn window by one small batch without exceeding total turns. */
export function expandVisibleTurnCount(currentVisible: number, batchSize = LOAD_EARLIER_BATCH_SIZE, totalTurns = Infinity): number {
  const safeCurrent = Number.isFinite(currentVisible) && currentVisible > 0 ? Math.floor(currentVisible) : VISIBLE_TURNS_CAP;
  const safeBatch = Number.isFinite(batchSize) && batchSize > 0 ? Math.floor(batchSize) : LOAD_EARLIER_BATCH_SIZE;
  const cappedNext = safeCurrent + safeBatch;
  return Number.isFinite(totalTurns) && totalTurns >= 0 ? Math.min(Math.floor(totalTurns), cappedNext) : cappedNext;
}

/**
 * Updates the mounted turn window when new turns arrive.
 * While actively working near the latest turn, keeps at most `cap` turns mounted
 * (hiding older turns behind Load More without deleting them). When the user
 * is scrolled up inspecting earlier history, preserves their expanded view.
 */
export function nextVisibleTurnCountOnAppend(
  previousTotal: number,
  nextTotal: number,
  currentVisible: number,
  followingLatest = true,
  cap = VISIBLE_TURNS_CAP,
): number {
  const safeCap = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : VISIBLE_TURNS_CAP;
  const safeVisible = Number.isFinite(currentVisible) && currentVisible > 0 ? Math.floor(currentVisible) : safeCap;
  if (nextTotal <= previousTotal) return safeVisible;
  if (followingLatest) return safeCap;
  return safeVisible + (nextTotal - previousTotal);
}
