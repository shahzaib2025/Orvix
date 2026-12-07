import { memo, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { createIncrementalStreamingCache, streamingBlocksIncremental } from "./agentStreamingMarkdown";
import type { StreamingBlock } from "./agentStreamingMarkdown";

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;

function inlineNodes(text: string, cursor: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  INLINE_PATTERN.lastIndex = 0;
  while ((match = INLINE_PATTERN.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      nodes.push(<strong className="agent-stream-strong" key={match.index}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      nodes.push(<code className="agent-stream-inline-code" key={match.index}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      nodes.push(<em className="agent-stream-em" key={match.index}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  if (cursor) nodes.push(<span className="agent-stream-cursor" aria-hidden="true" key="cursor" />);
  return nodes;
}

type StreamingBlockViewProps = {
  kind: StreamingBlock["kind"];
  text: string;
  level: number;
  ordered: boolean;
  index: number;
  cursor: boolean;
};

// Only primitives are compared, so completed blocks bail out while the newest
// paragraph/list item grows. No report reveal animation or syntax highlighting
// is used here; those stay in the finished-report path.
const StreamingBlockView = memo(function StreamingBlockView({
  kind,
  text,
  level,
  ordered,
  index,
  cursor,
}: StreamingBlockViewProps) {
  if (kind === "rule") {
    return <><hr className="agent-stream-rule" />{cursor && <span className="agent-stream-cursor" aria-hidden="true" />}</>;
  }
  if (kind === "code") {
    return <pre className="agent-stream-code"><code>{text}{cursor && <span className="agent-stream-cursor" aria-hidden="true" />}</code></pre>;
  }
  if (kind === "heading") {
    return <div className={`agent-stream-heading level-${level}`}>{inlineNodes(text, cursor)}</div>;
  }
  if (kind === "list-item") {
    return <div className="agent-stream-list-item">
      <span className="agent-stream-list-marker" aria-hidden="true">{ordered ? `${index}.` : "•"}</span>
      <span className="agent-stream-list-text">{inlineNodes(text, cursor)}</span>
    </div>;
  }
  if (kind === "quote") {
    return <div className="agent-stream-quote">{inlineNodes(text, cursor)}</div>;
  }
  return <p className="agent-stream-paragraph">{inlineNodes(text, cursor)}</p>;
});

/**
 * Live model output with cheap markdown typography. The finished report still
 * owns headings semantics, code highlighting, tables and reveal animations.
 */
export const AgentStreamingText = memo(function AgentStreamingText({ text }: { text: string }) {
  const cacheRef = useRef(createIncrementalStreamingCache());
  const blocks = useMemo(() => streamingBlocksIncremental(cacheRef.current, text), [text]);
  return <div className="agent-streaming-row" aria-label="Streaming model output">
    <div className="agent-streaming-rich">
      {blocks.map((block, blockIndex) => (
        <StreamingBlockView
          key={block.key}
          kind={block.kind}
          text={block.text}
          level={block.kind === "heading" ? block.level : 0}
          ordered={block.kind === "list-item" ? block.ordered : false}
          index={block.kind === "list-item" ? block.index : 0}
          cursor={blockIndex === blocks.length - 1}
        />
      ))}
      {!blocks.length && <span className="agent-stream-cursor" aria-hidden="true" />}
    </div>
  </div>;
});
