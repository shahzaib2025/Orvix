import { diffLines } from "diff";

export type DiffLine = { text: string; lineNo: number; kind: "context" | "removed" | "added" };

const LARGE_DIFF_SPAN_BYTES = 160_000;

export function splitDiffLines(text: string): string[] {
  if (!text) return [];
  const res = text.split(/\r?\n/);
  if (res.length > 0 && res[res.length - 1] === "") {
    res.pop();
  }
  return res;
}

/** Trims matching leading and trailing whole lines so diffLines inspects only the changed span. */
export function trimCommonLineEdges(beforeStr: string, afterStr: string) {
  if (beforeStr === afterStr) {
    return {
      prefixEnd: beforeStr.length,
      beforeSuffixStart: beforeStr.length,
      afterSuffixStart: afterStr.length,
      before: "",
      after: "",
    };
  }

  const minLen = Math.min(beforeStr.length, afterStr.length);
  let i = 0;
  let prefixEnd = 0;
  while (i < minLen && beforeStr.charCodeAt(i) === afterStr.charCodeAt(i)) {
    if (beforeStr.charCodeAt(i) === 10) prefixEnd = i + 1;
    i++;
  }

  let aEnd = beforeStr.length;
  let bEnd = afterStr.length;
  let beforeSuffixStart = aEnd;
  let afterSuffixStart = bEnd;
  while (aEnd > prefixEnd && bEnd > prefixEnd && beforeStr.charCodeAt(aEnd - 1) === afterStr.charCodeAt(bEnd - 1)) {
    aEnd--;
    bEnd--;
    const aBoundary = aEnd === prefixEnd || beforeStr.charCodeAt(aEnd - 1) === 10;
    const bBoundary = bEnd === prefixEnd || afterStr.charCodeAt(bEnd - 1) === 10;
    if (aBoundary && bBoundary) {
      beforeSuffixStart = aEnd;
      afterSuffixStart = bEnd;
    }
  }

  return {
    prefixEnd,
    beforeSuffixStart,
    afterSuffixStart,
    before: beforeStr.slice(prefixEnd, beforeSuffixStart),
    after: afterStr.slice(prefixEnd, afterSuffixStart),
  };
}

export function buildDiffRows(before: string, after: string): DiffLine[] {
  if (before === after) {
    return splitDiffLines(after).map((text, idx) => ({ text, lineNo: idx + 1, kind: "context" }));
  }

  const trimmed = trimCommonLineEdges(before, after);
  const prefixLines = splitDiffLines(before.slice(0, trimmed.prefixEnd));
  const suffixLines = splitDiffLines(after.slice(trimmed.afterSuffixStart));
  const result: DiffLine[] = [];

  for (let idx = 0; idx < prefixLines.length; idx++) {
    result.push({ text: prefixLines[idx], lineNo: idx + 1, kind: "context" });
  }

  let beforeNo = prefixLines.length + 1;
  let afterNo = prefixLines.length + 1;

  if (trimmed.before || trimmed.after) {
    if (trimmed.before.length > LARGE_DIFF_SPAN_BYTES || trimmed.after.length > LARGE_DIFF_SPAN_BYTES) {
      for (const text of splitDiffLines(trimmed.before)) result.push({ text, lineNo: beforeNo++, kind: "removed" });
      for (const text of splitDiffLines(trimmed.after)) result.push({ text, lineNo: afterNo++, kind: "added" });
    } else {
      const parts = diffLines(trimmed.before, trimmed.after);
      for (let index = 0; index < parts.length;) {
        const part = parts[index];
        if (!part.added && !part.removed) {
          const lines = splitDiffLines(part.value);
          for (const text of lines) result.push({ text, lineNo: afterNo++, kind: "context" });
          beforeNo += lines.length;
          index++;
          continue;
        }
        const removed: string[] = [];
        const added: string[] = [];
        while (index < parts.length && (parts[index].removed || parts[index].added)) {
          const chunk = splitDiffLines(parts[index].value);
          if (parts[index].removed) removed.push(...chunk);
          else added.push(...chunk);
          index++;
        }
        for (const text of removed) result.push({ text, lineNo: beforeNo++, kind: "removed" });
        for (const text of added) result.push({ text, lineNo: afterNo++, kind: "added" });
      }
    }
  }

  for (const text of suffixLines) {
    result.push({ text, lineNo: afterNo++, kind: "context" });
  }

  return result;
}
