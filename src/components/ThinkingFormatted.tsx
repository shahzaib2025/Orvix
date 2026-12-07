import { memo, useMemo, useRef, type ReactNode } from "react";

// Minimal formatter for model thinking text. Line-based single pass, no
// dependencies: headings (##), bold (**x**), italic (*x*), bullet and
// numbered lists. Everything else renders as plain paragraphs.
type Block =
  | { kind: "h"; level: number; parts: ReactNode[]; key: string }
  | { kind: "ul" | "ol"; items: { parts: ReactNode[]; key: string }[]; key: string }
  | { kind: "p"; parts: ReactNode[]; key: string };

const LIST_LINE_RE = /^(?:[-*•]|\d+[.)])\s+/;

function inline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      m[1] !== undefined
        ? <strong key={`${keyPrefix}-b${i}`}>{m[1]}</strong>
        : m[2] !== undefined
          ? <em key={`${keyPrefix}-i${i}`}>{m[2]}</em>
          : <code key={`${keyPrefix}-c${i}`} className="agent-thinking-md-code">{m[3]}</code>
    );
    last = m.index + m[0].length;
    i++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length ? out : [text];
}

function parse(text: string, keyPrefix = ""): Block[] {
  if (!text) return [];
  const blocks: Block[] = [];
  let idx = 0;
  let list: { ordered: boolean; items: { parts: ReactNode[]; key: string }[] } | null = null;
  const flush = () => {
    if (list) {
      blocks.push({ kind: list.ordered ? "ol" : "ul", items: list.items, key: `${keyPrefix}l${idx++}` });
      list = null;
    }
  };
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) {
      flush();
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(t);
    if (h) {
      flush();
      blocks.push({ kind: "h", level: h[1].length, parts: inline(h[2], `${keyPrefix}h${idx}`), key: `${keyPrefix}h${idx++}` });
      continue;
    }
    const ul = /^[-*•]\s+(.*)$/.exec(t);
    const ol = /^(\d+)[.)]\s+(.*)$/.exec(t);
    if (ul || ol) {
      const ordered = !ul;
      const content = ul ? ul[1] : (ol as RegExpExecArray)[2];
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push({ parts: inline(content, `${keyPrefix}li${idx}`), key: `${keyPrefix}li${idx++}` });
      continue;
    }
    flush();
    blocks.push({ kind: "p", parts: inline(t, `${keyPrefix}p${idx}`), key: `${keyPrefix}p${idx++}` });
  }
  flush();
  return blocks;
}

// A newline whose preceding trimmed line is not a list item closes any open list
// state (`list === null`), making `text.slice(0, pos)` and `text.slice(pos + 1)`
// independent parse units so streaming updates only parse the trailing slice.
function findStableSplit(text: string): number {
  let cursor = text.length;
  while (cursor > 0) {
    const nl = text.lastIndexOf("\n", cursor - 1);
    if (nl <= 0) return -1;
    const prevNl = text.lastIndexOf("\n", nl - 1);
    const prevLine = text.slice(prevNl + 1, nl).trim();
    if (!LIST_LINE_RE.test(prevLine)) return nl;
    cursor = nl;
  }
  return -1;
}

const ThinkingFormatted = memo(function ThinkingFormatted({ text }: { text: string }) {
  const cacheRef = useRef<{ stableText: string; stableBlocks: Block[]; nextPrefixIndex: number }>({
    stableText: "",
    stableBlocks: [],
    nextPrefixIndex: 0,
  });

  const blocks = useMemo(() => {
    // Guard: pathological reasoning dumps render as plain text.
    if (text.length > 60000) return null;
    if (text.length <= 400 && !cacheRef.current.stableText) {
      return parse(text);
    }
    const splitAt = findStableSplit(text);
    if (splitAt <= 0) {
      cacheRef.current = { stableText: "", stableBlocks: [], nextPrefixIndex: 0 };
      return parse(text);
    }
    const stableText = text.slice(0, splitAt);
    const tailText = text.slice(splitAt + 1);
    const prev = cacheRef.current;
    let stableBlocks: Block[];
    let nextPrefixIndex = prev.nextPrefixIndex;
    if (prev.stableText === stableText) {
      stableBlocks = prev.stableBlocks;
    } else if (
      prev.stableText &&
      stableText.length > prev.stableText.length &&
      stableText.startsWith(prev.stableText) &&
      stableText.charCodeAt(prev.stableText.length) === 10
    ) {
      const appended = stableText.slice(prev.stableText.length + 1);
      const addedBlocks = parse(appended, `c${nextPrefixIndex}-`);
      nextPrefixIndex += addedBlocks.length;
      stableBlocks = prev.stableBlocks.concat(addedBlocks);
      cacheRef.current = { stableText, stableBlocks, nextPrefixIndex };
    } else {
      stableBlocks = parse(stableText, "s0-");
      cacheRef.current = { stableText, stableBlocks, nextPrefixIndex: stableBlocks.length };
    }
    const tailBlocks = tailText ? parse(tailText, `t${splitAt + 1}-`) : [];
    return tailBlocks.length ? stableBlocks.concat(tailBlocks) : stableBlocks;
  }, [text]);

  if (!blocks) return <>{text}</>;
  return (
    <div className="agent-thinking-md">
      {blocks.map(block =>
        block.kind === "h" ? (
          <div key={block.key} className={`agent-thinking-md-h is-h${block.level}`}>{block.parts}</div>
        ) : block.kind === "p" ? (
          <div key={block.key} className="agent-thinking-md-p">{block.parts}</div>
        ) : block.kind === "ul" ? (
          <ul key={block.key} className="agent-thinking-md-ul">
            {block.items.map(item => <li key={item.key}>{item.parts}</li>)}
          </ul>
        ) : (
          <ol key={block.key} className="agent-thinking-md-ol">
            {block.items.map(item => <li key={item.key}>{item.parts}</li>)}
          </ol>
        )
      )}
    </div>
  );
});

export default ThinkingFormatted;
