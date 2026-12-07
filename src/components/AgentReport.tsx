import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from "react";
import type { CSSProperties, ReactNode, UIEvent as ReactUIEvent } from "react";
import { Check, Info, KeyRound, LoaderCircle, ShieldAlert, ShieldCheck } from "lucide-react";
import "./agent-report.css";
import AgentCopyButton from "./AgentCopyButton";
import { getSyntaxTokens } from "./agentSyntaxHighlight";
import { parseAgentReport } from "./agentReportParser";
import type { ReportBlock } from "./agentReportParser";
import AgentVisual from "./AgentVisual";
import { resolveAgentFileTarget } from "./agentFileLinks";
import { designOptionsPresentation } from "./designOptionsPresentation";
import { emailDraftPresentation } from "./emailDraftPresentation";
import { hasDraftPlaceholders } from "./emailDraftPresentation";
import type { EmailDraftItem } from "./emailDraftPresentation";
import { whatsappDraftPresentation, hasWhatsAppDraftPlaceholders } from "./whatsappDraftPresentation";
import type { WhatsAppDraftItem } from "./whatsappDraftPresentation";

type AccessRow = { name: string; status: string; http: number | null };

function renderPillBadge(text: string, key: number): ReactNode | null {
  if (/^🔥\s*\d+/.test(text)) return <span key={key} className="agent-pill-badge is-platinum">{text}</span>;
  if (/^🟠\s*\d+/.test(text)) return <span key={key} className="agent-pill-badge is-gold">{text}</span>;
  if (/^🟡\s*\d+/.test(text)) return <span key={key} className="agent-pill-badge is-silver">{text}</span>;
  if (/^⚪\s*\d+/.test(text)) return <span key={key} className="agent-pill-badge is-bronze">{text}</span>;
  if (/^⭐\s*\d+(?:\.\d+)?/.test(text)) return <span key={key} className="agent-pill-badge is-rating">{text}</span>;
  if (/^🎯\s*Exact Match/i.test(text)) return <span key={key} className="agent-pill-badge is-exact">{text}</span>;
  if (/^⭐\s*Relevant Match/i.test(text)) return <span key={key} className="agent-pill-badge is-relevant">{text}</span>;
  if (/^📍\s*General Nearby/i.test(text)) return <span key={key} className="agent-pill-badge is-general">{text}</span>;
  return null;
}

function inline(text: string, onLocalFile?: (file: string) => void, localFiles: string[] = []): ReactNode[] {
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\((?:<[^>\n]+>|[^)\n]+)\)|\*[^*\n]+\*|~~[^~\n]+~~|🔥\s*\d+|🟠\s*\d+|🟡\s*\d+|⚪\s*\d+|⭐\s*\d+(?:\.\d+)?|🎯\s*Exact Match|⭐\s*Relevant Match|📍\s*General Nearby)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{inline(part.slice(2, -2), onLocalFile, localFiles)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) {
      const value = part.slice(1, -1).replace(/\\\|/g, "|"), file = resolveAgentFileTarget(value, localFiles);
      return file && onLocalFile ? <button key={index} type="button" className="agent-local-file-link" title={file} onClick={() => onLocalFile(file)}><code>{value}</code></button> : <code key={index}>{value}</code>;
    }
    if (part.startsWith("~~") && part.endsWith("~~")) return <del key={index}>{part.slice(2, -2)}</del>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
    const badge = renderPillBadge(part, index);
    if (badge) return badge;
    const link = /^\[([^\]]+)\]\((<[^>]+>|[^)]+)\)$/.exec(part);
    if (link) {
      const target = link[2].replace(/^<(.+)>$/, "$1");
      if (/^https?:\/\/[^\s]+$/.test(target)) return <a key={index} href={target} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
      const file = resolveAgentFileTarget(target, localFiles);
      if (file && onLocalFile) return <button key={index} type="button" className="agent-local-file-link" title={file} onClick={() => onLocalFile(file)}>{link[1]}</button>;
    }
    return part.replace(/\\([\\|*`])/g, "$1");
  });
}

const CODE_ROW_HEIGHT = 20;
const CODE_OVERSCAN = 16;
const CODE_VIRTUALIZE_THRESHOLD = 120;

const CodeBlock = memo(function CodeBlock({ language, code }: { language: string; code: string }) {
  const lines = useMemo(() => code.split(/\r?\n/), [code]);
  const virtualize = lines.length > CODE_VIRTUALIZE_THRESHOLD;
  const preRef = useRef<HTMLPreElement | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const scrollTopRef = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(480);

  useEffect(() => {
    setScrollTop(0);
    scrollTopRef.current = 0;
  }, [code]);

  useLayoutEffect(() => {
    if (!virtualize) return;
    const pre = preRef.current;
    if (!pre) return;
    const update = () => {
      if (pre.clientHeight > 0) setViewportHeight(pre.clientHeight);
    };
    update();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(update);
    observer.observe(pre);
    return () => observer.disconnect();
  }, [virtualize]);

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLPreElement>) => {
    if (!virtualize) return;
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      setScrollTop(scrollTopRef.current);
    });
  }, [virtualize]);

  const startIndex = virtualize ? Math.max(0, Math.floor(scrollTop / CODE_ROW_HEIGHT) - CODE_OVERSCAN) : 0;
  const endIndex = virtualize ? Math.min(lines.length, Math.ceil((scrollTop + viewportHeight) / CODE_ROW_HEIGHT) + CODE_OVERSCAN) : lines.length;
  const visibleLines = virtualize ? lines.slice(startIndex, endIndex) : lines;
  const topSpacer = virtualize ? startIndex * CODE_ROW_HEIGHT : 0;
  const bottomSpacer = virtualize ? Math.max(0, (lines.length - endIndex) * CODE_ROW_HEIGHT) : 0;

  return (
    <div className="agent-code-block">
      <div className="agent-code-toolbar">
        <span>{language || "code"}</span>
        <AgentCopyButton text={code} label="Copy code" />
      </div>
      <pre
        ref={preRef}
        className={virtualize ? "is-virtualized" : undefined}
        onScroll={virtualize ? handleScroll : undefined}
      >
        <code>
          {topSpacer > 0 && <span className="agent-code-spacer" aria-hidden="true" style={{ height: topSpacer }} />}
          {visibleLines.map((line, idx) => {
            const lineIdx = startIndex + idx;
            const tokens = getSyntaxTokens(line, language);
            return (
              <span className="agent-code-line" key={lineIdx}>
                {tokens.map((token, tokenIdx) =>
                  token.kind ? (
                    <span className={`agent-code-token-${token.kind}`} key={tokenIdx}>
                      {token.text}
                    </span>
                  ) : (
                    token.text
                  )
                )}
                {!virtualize && lineIdx < lines.length - 1 ? "\n" : ""}
              </span>
            );
          })}
          {bottomSpacer > 0 && <span className="agent-code-spacer" aria-hidden="true" style={{ height: bottomSpacer }} />}
        </code>
      </pre>
    </div>
  );
});

const reportAstCache = new Map<string, ReportBlock[]>();
const MAX_REPORT_AST_ENTRIES = 120;
const MAX_REPORT_AST_BYTES = 400_000;
function getParsedReport(text: string): ReportBlock[] {
  if (text.length > MAX_REPORT_AST_BYTES) return parseAgentReport(text);
  const cached = reportAstCache.get(text);
  if (cached) {
    reportAstCache.delete(text);
    reportAstCache.set(text, cached);
    return cached;
  }
  if (reportAstCache.size >= MAX_REPORT_AST_ENTRIES) {
    const oldest = reportAstCache.keys().next().value;
    if (oldest !== undefined) reportAstCache.delete(oldest);
  }
  const parsed = parseAgentReport(text);
  reportAstCache.set(text, parsed);
  return parsed;
}

const MarkdownReport = memo(function MarkdownReport({ text, onLocalFile, localFiles = [], animateReveal = true }: { text: string; onLocalFile?: (file: string) => void; localFiles?: string[]; animateReveal?: boolean }) {
  const format = (value: string) => inline(value, onLocalFile, localFiles);
  const blocks = useMemo(() => getParsedReport(text), [text]);
  return <div className={`agent-report-prose${animateReveal ? "" : " no-reveal"}`}>{blocks.map((block, index) => {
    const key = `${block.kind}-${block.start}`;
    const blockStyle = { '--block-index': index } as CSSProperties;
    if (block.kind === "heading") {
      const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return <div key={key} className={`agent-report-heading level-${block.level} agent-report-reveal`} style={blockStyle}>
        <Tag>{format(block.title)}</Tag>
        <AgentCopyButton text={text.slice(block.start, block.sectionEnd)} label="Copy" accessibleLabel={`Copy section: ${block.title}`} />
      </div>;
    }
    if (block.kind === "code") {
      const language = block.language.toLowerCase();
      const code = text.slice(block.codeStart, block.codeEnd);
      if (language === "mermaid" || language === "orvix-visual") return <div key={key} className="agent-report-reveal" style={blockStyle}><AgentVisual language={language} code={code} closed={block.closed} /></div>;
      return <div key={key} className="agent-report-reveal" style={blockStyle}><CodeBlock language={block.language} code={code} /></div>;
    }
    if (block.kind === "rule") return <hr key={key} className="agent-report-reveal" style={blockStyle} />;
    if (block.kind === "quote") return <blockquote key={key} className="agent-report-reveal" style={blockStyle}>{format(block.body)}</blockquote>;
    if (block.kind === "list") {
      const items = block.items.map((item: { body: string; nested: boolean }, itemIdx: number) => <li key={itemIdx} className={item.nested ? "is-nested" : undefined}>{format(item.body)}</li>);
      return block.ordered ? <ol key={key} start={block.firstNumber} className="agent-report-reveal" style={blockStyle}>{items}</ol> : <ul key={key} className="agent-report-reveal" style={blockStyle}>{items}</ul>;
    }
    if (block.kind === "table") {
      const columns = Array.from({ length: block.columns }, (_, colIdx) => colIdx);
      // Plain left alignment remains the default; only explicit markers need a style.
      const alignment = (colIdx: number) => block.alignments[colIdx] && block.alignments[colIdx] !== "left" ? { textAlign: block.alignments[colIdx] } : undefined;
      return <div key={key} className="agent-report-table-block agent-report-reveal" style={blockStyle}>
        <div className="agent-report-table-toolbar"><AgentCopyButton text={text.slice(block.start, block.end)} label="Copy table" /></div>
        <div className="agent-report-table-wrap" tabIndex={0} role="region" aria-label={`Comparison table: ${block.headers.join(", ")}. Scroll horizontally for more columns.`}>
          <table><thead><tr>{columns.map(colIdx => <th key={colIdx} scope="col" style={alignment(colIdx)}>{format(block.headers[colIdx] ?? "")}</th>)}</tr></thead>
            <tbody>{block.rows.map((row: string[], rowIndex: number) => <tr key={rowIndex}>{columns.map(colIdx => <td key={colIdx} style={alignment(colIdx)}>{format(row[colIdx] ?? "")}</td>)}</tr>)}</tbody></table>
        </div>
      </div>;
    }
    return <p key={key} className="agent-report-reveal" style={blockStyle}>{format(block.body)}</p>;
  })}</div>;
});

function parseZenReport(text: string): { rows: AccessRow[]; note: string } | null {
  if (!text.startsWith("Zen free-model access through Orvix's direct API:")) return null;
  const [body, ...noteParts] = text.split(/\n\s*\n/);
  const rows = body.split("\n").slice(1).map(line => {
    const match = /^- (.+?): (.+?)(?: \(HTTP (\d+)\))?$/.exec(line.trim());
    return match ? { name: match[1], status: match[2], http: match[3] ? Number(match[3]) : null } : null;
  }).filter((row): row is AccessRow => row !== null);
  return rows.length ? { rows, note: noteParts.join("\n\n") } : null;
}

function ZenAccessReport({ rows, note }: { rows: AccessRow[]; note: string }) {
  const available = rows.filter(row => row.status === "available").length;
  const blocked = rows.filter(row => row.status === "blocked for independent clients").length;
  const saved = /\bKey (?:saved|already saved) for\b/i.test(note);
  const already = /\bKey already saved for\b/i.test(note);
  const unverified = /\bcould not verify generation\b/i.test(note);
  const saveFailed = /\bcould not (?:save it|be saved)\b/i.test(note);
  const active = saved && !saveFailed;
  const subtitle = saveFailed ? "Checked, not saved" : already ? "Already active" : saved ? (unverified ? "Saved; first request will verify" : "Saved and active") : `${rows.length} free models checked through Orvix`;
  return <section className="agent-access-report agent-report-reveal" aria-label={saved || saveFailed ? "Provider key" : "OpenCode Zen access report"}>
    <header className="agent-access-report-head"><span className="agent-access-report-icon">{active && !unverified ? <ShieldCheck size={18} /> : <KeyRound size={18} />}</span><div><span className="agent-report-eyebrow">{saved || saveFailed ? "PROVIDER KEY" : "API ACCESS REPORT"}</span><h2>OpenCode Zen</h2><p>{subtitle}</p></div>{active && <span className="agent-access-ok"><Check size={13} /> {already ? "Active" : "Saved"}</span>}</header>
    <div className="agent-access-summary"><div><strong>{available}</strong><span>Available</span></div><div><strong>{blocked}</strong><span>Client restricted</span></div><div><strong>{rows.length - available - blocked}</strong><span>Other result</span></div></div>
    <div className="agent-access-rows">{rows.map(row => {
      const kind = row.status === "available" ? "available" : row.status === "blocked for independent clients" ? "blocked" : "other";
      const Icon = kind === "available" ? ShieldCheck : kind === "blocked" ? ShieldAlert : Info;
      return <div className={`agent-access-row ${kind}`} key={row.name}><span className="agent-access-row-icon"><Icon size={16} /></span><strong>{row.name}</strong><span className="agent-access-state">{row.status}</span>{row.http && <small>HTTP {row.http}</small>}</div>;
    })}</div>
    {note && <p className="agent-access-note"><Info size={14} />{note}</p>}
  </section>;
}

function SingleAccessReport({ text }: { text: string }) {
  const firstLine = text.split("\n", 1)[0];
  const match = /^([^:\n]{2,40}): (key accepted|key rejected|access denied|rate limited|provider returned|authentication not accepted|request timed out|network request failed)(.*)$/i.exec(firstLine);
  const success = match?.[2].toLowerCase() === "key accepted";
  const saved = /\bKey (?:saved|already saved) for\b/i.test(text);
  const already = /\bKey already saved for\b/i.test(text);
  const unverified = /\bcould not verify generation\b/i.test(text);
  const saveFailed = /\bcould not (?:save it|be saved)\b/i.test(text);
  const savedProvider = /\bKey (?:saved|already saved) for (.+?) as "Pasted in chat"/i.exec(text)?.[1];
  const active = (success || saved) && !saveFailed;
  const subtitle = saveFailed ? "Checked, not saved" : already ? "Already active" : saved ? (unverified ? "Saved; first request will verify" : "Saved and active") : success ? "Authentication confirmed" : "Provider response";
  return <section className="agent-access-report agent-access-single agent-report-reveal" aria-label={saved || saveFailed ? "Provider key" : "API access report"}>
    <header className="agent-access-report-head"><span className="agent-access-report-icon">{active && !unverified ? <ShieldCheck size={18} /> : <KeyRound size={18} />}</span><div><span className="agent-report-eyebrow">{saved || saveFailed ? "PROVIDER KEY" : "API ACCESS REPORT"}</span><h2>{match?.[1] ?? savedProvider ?? "Credential check"}</h2><p>{subtitle}</p></div>{active && <span className="agent-access-ok"><Check size={13} /> {saved ? (already ? "Active" : "Saved") : "Accepted"}</span>}</header>
    <div className="agent-access-single-body"><MarkdownReport text={match ? `${match[2]}${match[3]}${text.slice(firstLine.length)}` : text} /></div>
  </section>;
}

function EmailDraftCard({
  draft,
  onLocalFile,
  localFiles = [],
  onApprove,
  isLatestTurn = true,
  isTaskRunning = false
}: {
  draft: EmailDraftItem;
  onLocalFile?: (file: string) => void;
  localFiles?: string[];
  onApprove?: (prompt?: string) => void;
  isLatestTurn?: boolean;
  isTaskRunning?: boolean;
}) {
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    if (!isTaskRunning && approving) {
      const timer = setTimeout(() => setApproving(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [isTaskRunning, approving]);

  const handleApprove = () => {
    if (approving || isTaskRunning || !isLatestTurn || !onApprove) return;
    setApproving(true);
    try {
      onApprove("approved");
    } catch {
      setApproving(false);
    }
  };

  const hasPlaceholders = hasDraftPlaceholders(draft);

  return (
    <section className="agent-email-draft-card" aria-label="Email Draft Preview">
      <header className="agent-email-draft-head">
        <div className="agent-email-draft-title-group">
          <div>
            <span className="agent-email-draft-eyebrow">EMAIL DRAFT</span>
            <h3>{draft.subject}</h3>
          </div>
        </div>
        <div className="agent-email-draft-actions">
          {hasPlaceholders ? (
            <span className="agent-email-draft-badge is-warning" title="Draft contains unresolved template placeholders">
              ⚠️ Incomplete Placeholders
            </span>
          ) : (
            <span className="agent-email-draft-badge">Awaiting Confirmation</span>
          )}
          <AgentCopyButton text={draft.body} label="Copy Email" accessibleLabel="Copy email content" className="agent-draft-copy-btn" />
        </div>
      </header>

      <div className="agent-email-draft-meta">
        <div className="agent-email-draft-row">
          <span className="agent-email-draft-label">To:</span>
          <span className="agent-email-draft-value">{draft.to}</span>
        </div>
        <div className="agent-email-draft-row">
          <span className="agent-email-draft-label">From:</span>
          <span className="agent-email-draft-value">{draft.from || "user@gmail.com"}</span>
        </div>
        <div className="agent-email-draft-row">
          <span className="agent-email-draft-label">Subject:</span>
          <strong className="agent-email-draft-value">{draft.subject}</strong>
        </div>
      </div>

      <div className="agent-email-draft-body">
        <div className="agent-email-draft-content">
          <MarkdownReport text={draft.body} onLocalFile={onLocalFile} localFiles={localFiles} />
        </div>
      </div>

      <div className="agent-draft-footer">
        {hasPlaceholders ? (
          <span className="agent-draft-placeholder-notice">
            ⚠️ <strong>Missing details</strong>: Please provide your missing details in chat before sending.
          </span>
        ) : (
          <span>Reply <strong>approved</strong> to dispatch this email, or ask to adjust it.</span>
        )}
        {onApprove && isLatestTurn && (
          <button
            type="button"
            className="agent-draft-approve-btn"
            disabled={approving || isTaskRunning || hasPlaceholders}
            onClick={handleApprove}
            aria-label="Approve and send email"
            title={hasPlaceholders ? "Draft contains unresolved placeholders (e.g. [Your Name]). Provide your details first." : undefined}
          >
            {approving || (isTaskRunning && approving) ? (
              <>
                <LoaderCircle size={13} className="agent-tool-spinner" />
                <span>Approving…</span>
              </>
            ) : (
              <>
                <Check size={13} />
                <span>Approve & Send</span>
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

function WhatsAppDraftCard({
  draft,
  onLocalFile,
  localFiles = [],
  onApprove,
  isLatestTurn = true,
  isTaskRunning = false
}: {
  draft: WhatsAppDraftItem;
  onLocalFile?: (file: string) => void;
  localFiles?: string[];
  onApprove?: (prompt?: string) => void;
  isLatestTurn?: boolean;
  isTaskRunning?: boolean;
}) {
  const [approving, setApproving] = useState(false);
  const isGenericRecipient = !draft.to || draft.to === "WhatsApp Outreach" || draft.to.toLowerCase() === "whatsapp";
  const displayTitle = isGenericRecipient ? "Direct Message Preview" : draft.to;

  useEffect(() => {
    if (!isTaskRunning && approving) {
      const timer = setTimeout(() => setApproving(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [isTaskRunning, approving]);

  const handleApprove = () => {
    if (approving || isTaskRunning || !isLatestTurn || !onApprove) return;
    setApproving(true);
    try {
      onApprove("approved");
    } catch {
      setApproving(false);
    }
  };

  const hasPlaceholders = hasWhatsAppDraftPlaceholders(draft);

  return (
    <section className="agent-email-draft-card is-whatsapp" aria-label="WhatsApp Draft Preview">
      <header className="agent-email-draft-head">
        <div className="agent-email-draft-title-group">
          <div>
            <span className="agent-email-draft-eyebrow">WHATSAPP DRAFT</span>
            <h3>{displayTitle}</h3>
          </div>
        </div>
        <div className="agent-email-draft-actions">
          {hasPlaceholders ? (
            <span className="agent-email-draft-badge is-warning" title="Draft contains unresolved template placeholders">
              ⚠️ Incomplete Placeholders
            </span>
          ) : (
            <span className="agent-email-draft-badge">Awaiting Confirmation</span>
          )}
          <AgentCopyButton text={draft.message} label="Copy Message" accessibleLabel="Copy WhatsApp draft message" className="agent-draft-copy-btn" />
        </div>
      </header>

      {!isGenericRecipient && (
        <div className="agent-email-draft-meta">
          <div className="agent-email-draft-row">
            <span className="agent-email-draft-label">To:</span>
            <span className="agent-email-draft-value">{draft.to}</span>
          </div>
        </div>
      )}

      <div className="agent-whatsapp-body">
        <div className="agent-whatsapp-bubble">
          <div className="agent-whatsapp-bubble-content">
            <MarkdownReport text={draft.message} onLocalFile={onLocalFile} localFiles={localFiles} />
          </div>
          <div className="agent-whatsapp-bubble-footer">
            <span className="agent-whatsapp-bubble-tag">WhatsApp Preview</span>
            <span className="agent-whatsapp-bubble-checks" title="Ready to send">✓✓</span>
          </div>
        </div>
      </div>

      <div className="agent-draft-footer">
        {hasPlaceholders ? (
          <span className="agent-draft-placeholder-notice">
            ⚠️ <strong>Missing details</strong>: Please provide your missing details in chat before sending.
          </span>
        ) : (
          <span>Reply <strong>approved</strong> to proceed, or edit any details above.</span>
        )}
        {onApprove && isLatestTurn && (
          <button
            type="button"
            className="agent-draft-approve-btn"
            disabled={approving || isTaskRunning || hasPlaceholders}
            onClick={handleApprove}
            aria-label="Approve and proceed"
            title={hasPlaceholders ? "Draft contains unresolved placeholders (e.g. [Your Name]). Provide your details first." : undefined}
          >
            {approving || (isTaskRunning && approving) ? (
              <>
                <LoaderCircle size={13} className="agent-tool-spinner" />
                <span>Approving…</span>
              </>
            ) : (
              <>
                <Check size={13} />
                <span>Approve & Send</span>
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

const AgentReport = memo(function AgentReport({
  text,
  keyCheck = false,
  suppressDesignOptions = false,
  onLocalFile,
  localFiles = [],
  onApprove,
  isLatestTurn = true,
  isTaskRunning = false,
  animateReveal = true
}: {
  text: string;
  keyCheck?: boolean;
  suppressDesignOptions?: boolean;
  onLocalFile?: (file: string) => void;
  localFiles?: string[];
  onApprove?: (prompt?: string) => void;
  isLatestTurn?: boolean;
  isTaskRunning?: boolean;
  animateReveal?: boolean;
}) {
  const zen = useMemo(() => (keyCheck ? parseZenReport(text) : null), [text, keyCheck]);
  const choices = useMemo(() => (!keyCheck && !suppressDesignOptions ? designOptionsPresentation(text) : null), [text, keyCheck, suppressDesignOptions]);
  const emailDrafts = useMemo(() => (!keyCheck ? emailDraftPresentation(text) : null), [text, keyCheck]);
  const whatsappDrafts = useMemo(() => (!keyCheck ? whatsappDraftPresentation(text) : null), [text, keyCheck]);
  if (zen) return <ZenAccessReport rows={zen.rows} note={zen.note} />;
  if (keyCheck) return <SingleAccessReport text={text} />;
  if (choices) {
    return <div className={`agent-report-prose${animateReveal ? "" : " no-reveal"}`}>
      {choices.prefaceText && <MarkdownReport text={choices.prefaceText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
      <section className="agent-design-options agent-report-reveal" aria-label="Design options and selection">
        <div className="agent-design-options-header">
          <p className="agent-design-options-title">Design directions</p>
          {choices.selected && <span className="agent-design-options-badge">Option {choices.selected} Selected</span>}
        </div>
        <div className="agent-design-options-grid">{choices.options.map((option, optIdx) => {
          const isSelected = option.label === choices.selected;
          return <article className={`agent-design-option agent-report-reveal${isSelected ? ' is-selected' : ''}`} key={option.label} style={{ '--block-index': optIdx + 1 } as CSSProperties} aria-label={`Option ${option.label}`}>
            <div className="agent-design-option-top">
              <h3>Option {option.label}{option.title ? `: ${option.title}` : ''}</h3>
              {isSelected && <span className="agent-design-selected-tag">Selected</span>}
            </div>
            <div className="agent-design-option-copy">{option.body}</div>
          </article>;
        })}</div>
        {choices.reason && <div className="agent-design-selection agent-report-reveal">
          <strong>Selection reason</strong>
          <p>{choices.reason}</p>
        </div>}
        {choices.status && <p className="agent-design-options-status agent-report-reveal">{choices.status}</p>}
      </section>
      {choices.afterText && <MarkdownReport text={choices.afterText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
    </div>;
  }
  if (emailDrafts && emailDrafts.drafts.length > 0) {
    return (
      <div className={`agent-report-prose${animateReveal ? "" : " no-reveal"}`}>
        {emailDrafts.prefaceText && <MarkdownReport text={emailDrafts.prefaceText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
        {emailDrafts.drafts.map((draft, idx) => (
          <EmailDraftCard
            key={idx}
            draft={draft}
            onLocalFile={onLocalFile}
            localFiles={localFiles}
            onApprove={onApprove}
            isLatestTurn={isLatestTurn}
            isTaskRunning={isTaskRunning}
          />
        ))}
        {emailDrafts.afterText && <MarkdownReport text={emailDrafts.afterText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
      </div>
    );
  }
  if (whatsappDrafts && whatsappDrafts.drafts.length > 0) {
    return (
      <div className={`agent-report-prose${animateReveal ? "" : " no-reveal"}`}>
        {whatsappDrafts.prefaceText && <MarkdownReport text={whatsappDrafts.prefaceText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
        {whatsappDrafts.drafts.map((draft, idx) => (
          <WhatsAppDraftCard
            key={idx}
            draft={draft}
            onLocalFile={onLocalFile}
            localFiles={localFiles}
            onApprove={onApprove}
            isLatestTurn={isLatestTurn}
            isTaskRunning={isTaskRunning}
          />
        ))}
        {whatsappDrafts.afterText && <MarkdownReport text={whatsappDrafts.afterText} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />}
      </div>
    );
  }
  return <MarkdownReport text={text} onLocalFile={onLocalFile} localFiles={localFiles} animateReveal={animateReveal} />;
});

export default AgentReport;
