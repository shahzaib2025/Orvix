/**
 * Lightweight markdown blocks for live model output.
 *
 * The finished report uses the full AgentReport parser, reveal animations and
 * syntax highlighting. That is too much to rebuild at a 50 ms stream cadence.
 * This parser deliberately handles only the cheap, visible constructs:
 * headings, paragraphs, lists, quotes, rules, fenced code (plain) and inline
 * bold/italic/code (rendered by AgentStreamingText).
 *
 * Stability rules:
 * - Only the newest STREAM_TAIL_LIMIT characters are considered, and the tail
 *   starts on a line boundary.
 * - A heading is not styled until its line is complete, so a partial "## Tit"
 *   never changes font size mid-token.
 * - Block keys are absolute source offsets, so appending text never remounts
 *   blocks that are already on screen.
 */
export const STREAM_TAIL_LIMIT = 4000;

export type StreamingBlock =
  | { kind: "paragraph"; key: string; text: string }
  | { kind: "heading"; key: string; level: number; text: string }
  | { kind: "list-item"; key: string; text: string; ordered: boolean; index: number }
  | { kind: "quote"; key: string; text: string }
  | { kind: "code"; key: string; text: string }
  | { kind: "rule"; key: string; text: "" };

export type IncrementalStreamingCache = {
  source: string;
  start: number;
  safeOffset: number;
  safeBlockCount: number;
  blocks: StreamingBlock[];
};

export function createIncrementalStreamingCache(): IncrementalStreamingCache {
  return { source: "", start: 0, safeOffset: 0, safeBlockCount: 0, blocks: [] };
}

function resolveTailStart(source: string, limit: number): number {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : STREAM_TAIL_LIMIT;
  const rawStart = Math.max(0, source.length - safeLimit);
  let start = rawStart;
  if (rawStart > 0) {
    const lineStart = source.lastIndexOf("\n", rawStart - 1) + 1;
    if (rawStart - lineStart <= 200) start = lineStart;
  }
  return start;
}

function parseTailSegment(
  source: string,
  parseStart: number,
  initialBlocks: StreamingBlock[],
): { blocks: StreamingBlock[]; safeOffset: number; safeBlockCount: number } {
  const tail = source.slice(parseStart);
  const lines = tail.split("\n");
  const endsWithNewline = tail.endsWith("\n");
  const blocks: StreamingBlock[] = initialBlocks.slice();
  let paragraph = "";
  let paragraphStart = 0;
  let inCode = false;
  let codeText = "";
  let codeStart = 0;
  let offset = parseStart;
  let safeOffset = parseStart;
  let safeBlockCount = blocks.length;

  const flushParagraph = () => {
    if (!paragraph) return;
    blocks.push({ kind: "paragraph", key: `p:${paragraphStart}`, text: paragraph });
    paragraph = "";
  };
  const flushCode = () => {
    if (!codeText) return;
    blocks.push({ kind: "code", key: `c:${codeStart}`, text: codeText.replace(/\n$/, "") });
    codeText = "";
  };
  const markSafeIfSettled = (canSettle: boolean) => {
    if (canSettle && !inCode && !paragraph) {
      safeOffset = offset;
      safeBlockCount = blocks.length;
    }
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineStart = offset;
    offset += line.length + 1;
    const isLast = index === lines.length - 1;
    const complete = !isLast || endsWithNewline;
    const canSettle = !isLast && complete;

    if (inCode) {
      if (complete && /^\s*```/.test(line)) {
        flushCode();
        inCode = false;
        markSafeIfSettled(canSettle);
      } else {
        codeText += `${line}\n`;
      }
      continue;
    }

    if (complete && /^\s*```/.test(line)) {
      flushParagraph();
      inCode = true;
      codeStart = lineStart;
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      markSafeIfSettled(canSettle);
      continue;
    }

    if (complete) {
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        flushParagraph();
        blocks.push({ kind: "heading", key: `h:${lineStart}`, level: heading[1].length, text: heading[2] });
        markSafeIfSettled(canSettle);
        continue;
      }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
        flushParagraph();
        blocks.push({ kind: "rule", key: `r:${lineStart}`, text: "" });
        markSafeIfSettled(canSettle);
        continue;
      }
    }

    // Lists and quotes can be styled as soon as their marker arrives; their
    // text grows in place without changing the block's layout type.
    const list = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (list) {
      flushParagraph();
      blocks.push({
        kind: "list-item",
        key: `l:${lineStart}`,
        text: list[3],
        ordered: Boolean(list[2]),
        index: list[2] ? Number(list[2]) : 0,
      });
      markSafeIfSettled(canSettle);
      continue;
    }

    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      blocks.push({ kind: "quote", key: `q:${lineStart}`, text: quote[1] });
      markSafeIfSettled(canSettle);
      continue;
    }

    if (!paragraph) paragraphStart = lineStart;
    paragraph += `${paragraph ? "\n" : ""}${line}`;
  }

  flushParagraph();
  if (inCode) flushCode();
  return { blocks, safeOffset, safeBlockCount };
}

export function streamingBlocksIncremental(
  cache: IncrementalStreamingCache,
  source: string,
  limit = STREAM_TAIL_LIMIT,
): StreamingBlock[] {
  if (typeof source !== "string" || !source) {
    cache.source = "";
    cache.start = 0;
    cache.safeOffset = 0;
    cache.safeBlockCount = 0;
    cache.blocks = [];
    return cache.blocks;
  }
  if (cache.source === source) return cache.blocks;

  const start = resolveTailStart(source, limit);
  const canReusePrefix = Boolean(cache.source) && start === cache.start && source.startsWith(cache.source);
  const parseStart = canReusePrefix ? cache.safeOffset : start;
  const prefixBlocks = canReusePrefix ? cache.blocks.slice(0, cache.safeBlockCount) : [];
  const next = parseTailSegment(source, parseStart, prefixBlocks);

  cache.source = source;
  cache.start = start;
  cache.safeOffset = next.safeOffset;
  cache.safeBlockCount = next.safeBlockCount;
  cache.blocks = next.blocks;
  return next.blocks;
}

export function streamingBlocks(source: string, limit = STREAM_TAIL_LIMIT): StreamingBlock[] {
  if (typeof source !== "string" || !source) return [];
  const start = resolveTailStart(source, limit);
  return parseTailSegment(source, start, []).blocks;
}
