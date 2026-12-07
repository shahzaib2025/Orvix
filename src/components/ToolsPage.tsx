import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Bot,
  Check,
  ChevronRight,
  Code2,
  Compass,
  Copy,
  FileText,
  Globe2,
  Mail,
  Monitor,
  Plus,
  Search,
  Sparkles,
  TerminalSquare,
  Trash2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  BUILT_IN_CATALOG,
  TOOL_CATEGORIES,
  buildCustomCatalogItem,
  type CatalogToolItem,
  type CustomToolRecord,
  type ToolCategory,
  type ToolScope,
} from "./toolsCatalog";
import "./tools-page.css";

type PageView = "tools" | "skills" | "skill-detail";
type ToolsFilterTab = "all" | "agent" | "fast" | "saved" | "custom";
type SkillProfileFilter = "all" | "MAX" | "App" | "Core";

const DEFAULT_SAVED_IDS = [
  "tool-shell",
  "tool-browser",
  "skill-website_design_max",
  "fast-browser-control",
];

function readSavedIds(): string[] {
  try {
    const raw = localStorage.getItem("orvix.savedTools");
    if (!raw) return DEFAULT_SAVED_IDS;
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function readCustomTools(): CustomToolRecord[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem("orvix.customTools") ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (tool): tool is CustomToolRecord =>
        Boolean(tool) &&
        typeof tool === "object" &&
        typeof (tool as CustomToolRecord).id === "string" &&
        typeof (tool as CustomToolRecord).name === "string" &&
        typeof (tool as CustomToolRecord).prompt === "string",
    );
  } catch {
    return [];
  }
}

function RowIcon({ category, scope }: { category: ToolCategory; scope: ToolScope }) {
  if (scope === "skill") return <Sparkles size={14} aria-hidden="true" />;
  if (category === "Code & Files") return <Code2 size={14} aria-hidden="true" />;
  if (category === "Workspace & Shell") return <TerminalSquare size={14} aria-hidden="true" />;
  if (category === "Browser & Visuals") return <Compass size={14} aria-hidden="true" />;
  if (category === "Web & Research") return <Globe2 size={14} aria-hidden="true" />;
  if (category === "Communication") return <Mail size={14} aria-hidden="true" />;
  if (category === "Subagents & Memory") return <Bot size={14} aria-hidden="true" />;
  if (category === "Desktop & System") return <Monitor size={14} aria-hidden="true" />;
  if (category === "Automation & Study") return <Zap size={14} aria-hidden="true" />;
  if (category === "Engineering & QA") return <FileText size={14} aria-hidden="true" />;
  return <Wrench size={14} aria-hidden="true" />;
}

function renderInlineCode(text: string): ReactNode[] {
  // Code spans are replaced by placeholders before markdown parsing. Splitting
  // them out instead would break `**`code` owns:**`, where the two bold markers
  // sit on opposite sides of a code span and neither half matches on its own.
  const code: ReactNode[] = [];
  const protectedText = text.replace(/`[^`]+`/g, match => {
    const index = code.length;
    code.push(<code key={`code-${index}`}>{match.slice(1, -1)}</code>);
    return `\u0000${index}\u0000`;
  });
  const expand = (chunk: string): ReactNode[] => chunk.split(/(\u0000\d+\u0000)/g).flatMap(piece => {
    const placeholder = /^\u0000(\d+)\u0000$/.exec(piece);
    return placeholder ? [code[Number(placeholder[1])]] : piece ? [piece] : [];
  });

  const out: ReactNode[] = [];
  const inline = /(\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0, match: RegExpExecArray | null, tokenIndex = 0;
  while ((match = inline.exec(protectedText))) {
    out.push(...expand(protectedText.slice(last, match.index)));
    const token = match[0], key = `inline-${tokenIndex++}`;
    if (token.startsWith("**")) {
      out.push(<strong key={key}>{expand(token.slice(2, -2))}</strong>);
    } else if (token.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = link?.[2] ?? "";
      out.push(/^https?:\/\//i.test(href)
        ? <a key={key} href={href} target="_blank" rel="noreferrer noopener">{expand(link![1])}</a>
        : token);
    } else {
      out.push(<em key={key}>{expand(token.slice(1, -1))}</em>);
    }
    last = match.index + token.length;
  }
  out.push(...expand(protectedText.slice(last)));
  return out;
}

const CODE_KEYWORDS = new Set([
  // JavaScript / TypeScript
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "class", "new",
  "import", "from", "export", "default", "async", "await", "try", "catch", "throw", "typeof",
  "null", "true", "false", "undefined", "this", "of", "in", "extends", "switch", "case",
  "break", "continue", "static", "get", "set", "interface", "type", "as",
  // CSS
  "root", "media", "import", "inherit", "none", "solid", "auto", "flex", "grid", "absolute", "relative",
  // HTML / Mermaid
  "div", "span", "section", "header", "footer", "nav", "main", "button", "script", "style",
  "graph", "flowchart", "sequenceDiagram", "participant", "actor", "subgraph", "end", "classDiagram",
]);

// A small, dependency-free tokenizer. It only colours the handful of languages
// the bundled skills actually use; unknown languages render as plain text.
function highlightCode(source: string, lang: string): ReactNode[] {
  if (lang === "text" || !source.trim()) return [source];
  const token = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|%%[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$-]*|[^\sA-Za-z0-9_$]+)/g;
  const out: ReactNode[] = [];
  let last = 0, match: RegExpExecArray | null, index = 0;
  while ((match = token.exec(source))) {
    if (match.index > last) out.push(source.slice(last, match.index));
    const value = match[0];
    let kind = "";
    if (/^(?:\/\/|\/\*|<!--|%%)/.test(value)) kind = "comment";
    else if (/^["'`]/.test(value)) kind = "string";
    else if (/^#/.test(value)) kind = "color";
    else if (/^\d/.test(value)) kind = "number";
    else if (/^[A-Za-z_$]/.test(value)) {
      const after = source.slice(match.index + value.length);
      const before = source.slice(0, match.index);
      if (CODE_KEYWORDS.has(value)) kind = "keyword";
      else if (/^\s*:/.test(after) && lang === "css") kind = "prop";
      else if (/<\/?$/.test(before) && (lang === "html" || lang === "xml")) kind = "tag";
      else if (/^\s*=/.test(after) && lang === "html") kind = "attr";
    } else kind = "punct";
    out.push(kind
      ? <span className={`skill-tok-${kind}`} key={`tok-${index++}`}>{value}</span>
      : value);
    last = match.index + value.length;
  }
  if (last < source.length) out.push(source.slice(last));
  return out;
}

function SkillMarkdownView({ markdown }: { markdown: string }) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    type MdItem = { text: string; children: MdItem[] };
    type MdBlock =
      | { kind: "h2" | "h3" | "h4" | "p" | "pre" | "hr"; text?: string; lang?: string }
      | { kind: "list"; ordered: boolean; items: MdItem[] };
    const out: MdBlock[] = [];
    let i = 0;

    // Strip optional YAML frontmatter
    if (lines[0]?.trim() === "---") {
      i = 1;
      while (i < lines.length && lines[i].trim() !== "---") i++;
      if (i < lines.length) i++;
    }

    type MdListState = { ordered: boolean; roots: MdItem[]; stack: MdItem[]; indents: number[] };
    let list: MdListState | null = null;
    // A function call keeps control-flow analysis from narrowing `list` to
    // `never` after flushList assigns null inside a closure.
    const currentList = (): MdListState | null => list;
    const flushList = () => {
      if (list?.roots.length) out.push({ kind: "list", ordered: list.ordered, items: list.roots });
      list = null;
    };
    const startList = (ordered: boolean) => {
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, roots: [], stack: [], indents: [] };
      return list;
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        flushList();
        i++;
        continue;
      }
      if (trimmed.startsWith("```")) {
        flushList();
        const lang = trimmed.slice(3).trim().toLowerCase() || "text";
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push({ kind: "pre", text: codeLines.join("\n"), lang });
        continue;
      }
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushList();
        out.push({ kind: "hr" });
        i++;
        continue;
      }
      if (trimmed.startsWith("### ")) {
        flushList();
        out.push({ kind: "h4", text: trimmed.slice(4) });
        i++;
        continue;
      }
      if (trimmed.startsWith("## ")) {
        flushList();
        out.push({ kind: "h3", text: trimmed.slice(3) });
        i++;
        continue;
      }
      if (trimmed.startsWith("# ")) {
        flushList();
        out.push({ kind: "h2", text: trimmed.slice(2) });
        i++;
        continue;
      }
      const bullet = /^(\s*)([-*]|\d+[.)])\s+(.*)$/.exec(line);
      if (bullet) {
        const ordered = /\d/.test(bullet[2]);
        const active = startList(ordered);
        const indent = bullet[1].length;
        const node: MdItem = { text: bullet[3], children: [] };
        while (active.indents.length > 1 && indent < active.indents[active.indents.length - 1]) {
          active.indents.pop(); active.stack.pop();
        }
        const top = active.indents[active.indents.length - 1];
        if (top === undefined || indent < top) {
          active.roots.push(node); active.stack = [node]; active.indents = [indent];
        } else if (indent > top) {
          active.stack[active.stack.length - 1].children.push(node);
          active.stack.push(node); active.indents.push(indent);
        } else {
          if (active.stack.length === 1) active.roots.push(node);
          else active.stack[active.stack.length - 2].children.push(node);
          active.stack[active.stack.length - 1] = node;
        }
        i++;
        continue;
      }
      // An indented line following a list item continues that item, not a new
      // paragraph — skill files use these for explanations under numbered steps.
      const activeList = currentList();
      if (activeList && /^\s+\S/.test(line) && activeList.stack.length) {
        activeList.stack[activeList.stack.length - 1].text += " " + trimmed;
        i++;
        continue;
      }
      flushList();
      out.push({ kind: "p", text: trimmed });
      i++;
    }
    flushList();
    return out;
  }, [markdown]);

  const renderList = (items: Array<{ text: string; children: unknown[] }>, ordered: boolean, key: string): ReactNode => {
    const Tag = ordered ? "ol" : "ul";
    return (
      <Tag key={key}>
        {items.map((item, idx) => (
          <li key={`${key}-${idx}`}>
            {renderInlineCode(item.text)}
            {item.children.length
              ? renderList(item.children as Array<{ text: string; children: unknown[] }>, ordered, `${key}-${idx}`)
              : null}
          </li>
        ))}
      </Tag>
    );
  };

  return (
    <div className="skill-detail-body">
      {blocks.map((block, idx) => {
        if (block.kind === "h2") return <h2 key={idx}>{block.text}</h2>;
        if (block.kind === "h3") return <h3 key={idx}>{block.text}</h3>;
        if (block.kind === "h4") return <h4 key={idx}>{block.text}</h4>;
        if (block.kind === "pre") {
          const lang = block.lang || "text";
          return (
            <div className="skill-code" key={idx}>
              <div className="skill-code-head">
                <span className="skill-code-dot" aria-hidden="true" />
                <span>{lang}</span>
              </div>
              <pre><code>{highlightCode(block.text ?? "", lang)}</code></pre>
            </div>
          );
        }
        if (block.kind === "hr") return <hr key={idx} />;
        if (block.kind === "list") return renderList(block.items, block.ordered, `list-${idx}`);
        return <p key={idx}>{renderInlineCode(block.text ?? "")}</p>;
      })}
    </div>
  );
}

const ToolRow = memo(function ToolRow({
  item,
  saved,
  copied,
  confirmDelete,
  onOpenSkill,
  onToggleSave,
  onCopyKey,
  onUseTool,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  item: CatalogToolItem;
  saved: boolean;
  copied: boolean;
  confirmDelete: boolean;
  onOpenSkill?: (item: CatalogToolItem) => void;
  onToggleSave: (id: string) => void;
  onCopyKey: (key: string, id: string) => void;
  onUseTool: (prompt: string) => void;
  onAskDelete: (id: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (id: string) => void;
}) {
  const isSkill = item.scope === "skill" && Boolean(onOpenSkill);

  return (
    <div className={`tool-row${isSkill ? " is-clickable" : ""}`}>
      <div className="tool-row-main">
        <div
          className="tool-row-left"
          role={isSkill ? "button" : undefined}
          tabIndex={isSkill ? 0 : undefined}
          onClick={isSkill ? () => onOpenSkill?.(item) : undefined}
          onKeyDown={
            isSkill
              ? e => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenSkill?.(item);
                  }
                }
              : undefined
          }
        >
          <span className="tool-row-icon">
            <RowIcon category={item.category} scope={item.scope} />
          </span>
          <span className="tool-row-name">{item.name}</span>
          <span className="tool-row-key">{item.key}</span>
        </div>

        <div className="tool-row-right">
          <span className="tool-row-meta">{item.badge ?? item.category}</span>
          <div className="tool-row-actions">
            {isSkill && (
              <button
                type="button"
                className="tool-act-btn"
                onClick={() => onOpenSkill?.(item)}
              >
                <span>Open</span>
                <ChevronRight size={12} />
              </button>
            )}
            {item.custom ? (
              confirmDelete ? (
                <>
                  <button type="button" className="tool-act-btn" onClick={onCancelDelete}>Cancel</button>
                  <button type="button" className="tool-act-btn confirm" onClick={() => onConfirmDelete(item.id)}>Delete</button>
                </>
              ) : (
                <button
                  type="button"
                  className="tool-act-btn is-danger"
                  aria-label={`Delete ${item.name}`}
                  onClick={() => onAskDelete(item.id)}
                >
                  <Trash2 size={12} />
                </button>
              )
            ) : (
              <button
                type="button"
                className="tool-act-btn"
                aria-label={`Copy ${item.key} identifier`}
                onClick={() => onCopyKey(item.key, item.id)}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? "Copied" : "Copy ID"}</span>
              </button>
            )}
            <button
              type="button"
              className={`tool-act-btn${saved ? " is-saved" : ""}`}
              aria-pressed={saved}
              aria-label={saved ? `Remove ${item.name} from saved` : `Save ${item.name}`}
              onClick={() => onToggleSave(item.id)}
            >
              {saved ? <BookmarkCheck size={12} /> : <Bookmark size={12} />}
            </button>
            <button type="button" className="tool-act-btn is-primary" onClick={() => onUseTool(item.prompt)}>
              <span>Use</span>
              <ArrowRight size={12} />
            </button>
          </div>
        </div>
      </div>

      <div className="tool-row-desc-wrap">
        <div className="tool-row-desc">
          <p>{item.description}</p>
        </div>
      </div>
    </div>
  );
});

export default function ToolsPage({ onUseTool }: { onUseTool: (prompt: string) => void }) {
  const [view, setView] = useState<PageView>("tools");
  const [selectedSkill, setSelectedSkill] = useState<CatalogToolItem | null>(null);
  const [skillContentCache, setSkillContentCache] = useState<Record<string, string>>({});
  const [skillLoading, setSkillLoading] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);

  const [toolsTab, setToolsTab] = useState<ToolsFilterTab>("all");
  const [skillFilter, setSkillFilter] = useState<SkillProfileFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [savedIds, setSavedIds] = useState<string[]>(readSavedIds);
  const [customTools, setCustomTools] = useState<CustomToolRecord[]>(readCustomTools);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [browserStatus, setBrowserStatus] = useState<Awaited<ReturnType<NonNullable<typeof window.orvixDesktop>["getBrowserStatus"]>> | null>(null);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const toolItems = useMemo<CatalogToolItem[]>(() => {
    const custom = customTools.map(buildCustomCatalogItem);
    const builtInTools = BUILT_IN_CATALOG.filter(item => item.scope !== "skill");
    return [...custom, ...builtInTools];
  }, [customTools]);

  const skillItems = useMemo<CatalogToolItem[]>(
    () => BUILT_IN_CATALOG.filter(item => item.scope === "skill"),
    [],
  );

  const toolCounts = useMemo(() => {
    let agent = 0;
    let fast = 0;
    let saved = 0;
    for (const item of toolItems) {
      if (item.scope === "agent") agent++;
      else if (item.scope === "fast") fast++;
      if (savedSet.has(item.id)) saved++;
    }
    return { all: toolItems.length, agent, fast, saved, custom: customTools.length };
  }, [toolItems, customTools.length, savedSet]);

  const availableCategories = useMemo(() => {
    const present = new Set<ToolCategory>();
    for (const item of toolItems) {
      if (toolsTab === "all" || (toolsTab === "saved" ? savedSet.has(item.id) : item.scope === toolsTab)) {
        present.add(item.category);
      }
    }
    return TOOL_CATEGORIES.filter(cat => present.has(cat));
  }, [toolItems, toolsTab, savedSet]);

  const visibleTools = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return toolItems.filter(item => {
      if (toolsTab === "saved") {
        if (!savedSet.has(item.id)) return false;
      } else if (toolsTab !== "all" && item.scope !== toolsTab) {
        return false;
      }
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (q && !item.searchText.includes(q)) return false;
      return true;
    });
  }, [toolItems, toolsTab, categoryFilter, deferredSearch, savedSet]);

  const visibleSkills = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return skillItems.filter(item => {
      if (skillFilter !== "all") {
        if (skillFilter === "MAX" && item.badge !== "MAX") return false;
        if (skillFilter === "App" && item.badge !== "App") return false;
        if (skillFilter === "Core" && item.badge !== "Core" && item.badge !== "Default" && item.badge !== "Medium") return false;
      }
      if (q && !item.searchText.includes(q)) return false;
      return true;
    });
  }, [skillItems, skillFilter, deferredSearch]);

  useEffect(() => {
    localStorage.setItem("orvix.savedTools", JSON.stringify(savedIds));
  }, [savedIds]);

  useEffect(() => {
    localStorage.setItem("orvix.customTools", JSON.stringify(customTools));
  }, [customTools]);

  useEffect(() => {
    if (view !== "tools" || (toolsTab !== "fast" && categoryFilter !== "Browser & Visuals")) return;
    let cancelled = false;
    const refresh = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      window.orvixDesktop?.getBrowserStatus?.().then(v => { if (!cancelled) setBrowserStatus(v); }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [view, toolsTab, categoryFilter]);

  useEffect(() => {
    if (!dialogOpen) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setDialogOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [dialogOpen]);

  const openSkillDetail = useCallback(async (item: CatalogToolItem) => {
    setSelectedSkill(item);
    setView("skill-detail");
    setSkillError(null);
    if (skillContentCache[item.key]) return;
    if (!window.orvixDesktop?.readAgentSkill) {
      setSkillError("Skill file reader is available in the desktop runtime.");
      return;
    }
    setSkillLoading(true);
    try {
      const res = await window.orvixDesktop.readAgentSkill(item.key);
      if (res?.instructions) {
        setSkillContentCache(curr => ({ ...curr, [item.key]: res.instructions }));
      } else {
        setSkillError("Could not read skill instructions.");
      }
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : "Could not read skill instructions.");
    } finally {
      setSkillLoading(false);
    }
  }, [skillContentCache]);

  const toggleSaved = useCallback((id: string) => {
    setSavedIds(curr => (curr.includes(id) ? curr.filter(item => item !== id) : [...curr, id]));
  }, []);

  const copyKey = useCallback((key: string, id: string) => {
    navigator.clipboard?.writeText(key).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(curr => (curr === id ? null : curr)), 1400);
  }, []);

  const cancelDelete = useCallback(() => setDeleteId(null), []);

  const removeCustomTool = useCallback((id: string) => {
    setCustomTools(curr => curr.filter(tool => tool.id !== id));
    setSavedIds(curr => curr.filter(saved => saved !== id));
    setDeleteId(null);
  }, []);

  const addTool = (event: FormEvent) => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanPrompt = prompt.trim();
    if (!cleanName || !cleanPrompt) return;
    const tool: CustomToolRecord = {
      id: `custom-${crypto.randomUUID()}`,
      name: cleanName,
      description: description.trim() || "Custom prompt template stored on this device.",
      prompt: cleanPrompt,
      category: "Custom",
    };
    setCustomTools(curr => [tool, ...curr]);
    setSavedIds(curr => [...curr, tool.id]);
    setToolsTab("all");
    setCategoryFilter("all");
    setSearch("");
    setDialogOpen(false);
  };

  if (view === "skill-detail" && selectedSkill) {
    const saved = savedSet.has(selectedSkill.id);
    const copied = copiedId === selectedSkill.id;
    const markdown = skillContentCache[selectedSkill.key];

    return (
      <div className="tools-page">
        <button
          type="button"
          className="skill-detail-back"
          onClick={() => {
            setView("skills");
            setSelectedSkill(null);
          }}
        >
          <ArrowLeft size={14} />
          <span>Back to Skills</span>
        </button>

        <header className="skill-detail-head">
          <div>
            <div className="skill-detail-title-row">
              <h1>{selectedSkill.name}</h1>
              <code className="skill-detail-id">{selectedSkill.key}</code>
              {selectedSkill.badge && <span className="skill-detail-tier">{selectedSkill.badge}</span>}
            </div>
            <p>{selectedSkill.description}</p>
          </div>

          <div className="skill-detail-actions">
            <button
              type="button"
              className="tools-nav-link"
              onClick={() => copyKey(selectedSkill.key, selectedSkill.id)}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "Copied" : "Copy ID"}</span>
            </button>
            <button
              type="button"
              className="tools-nav-link"
              aria-pressed={saved}
              onClick={() => toggleSaved(selectedSkill.id)}
            >
              {saved ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
              <span>{saved ? "Saved" : "Save"}</span>
            </button>
            <button
              type="button"
              className="tools-create"
              onClick={() => onUseTool(selectedSkill.prompt)}
            >
              <span>Use skill</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </header>

        {skillLoading ? (
          <div className="skill-detail-state">Loading skill instructions…</div>
        ) : skillError ? (
          <div className="skill-detail-state">{skillError}</div>
        ) : markdown ? (
          <SkillMarkdownView markdown={markdown} />
        ) : (
          <div className="skill-detail-state">No instructions found for this skill.</div>
        )}
      </div>
    );
  }

  if (view === "skills") {
    const skillTabs: Array<{ id: SkillProfileFilter; label: string }> = [
      { id: "all", label: "All" },
      { id: "MAX", label: "MAX" },
      { id: "App", label: "App" },
      { id: "Core", label: "Core & Default" },
    ];

    return (
      <div className="tools-page">
        <header className="tools-header">
          <div className="tools-header-left">
            <button
              type="button"
              className="tools-nav-link"
              onClick={() => {
                setView("tools");
                setSearch("");
              }}
            >
              <ArrowLeft size={13} />
              <span>Tools</span>
            </button>
            <h1>Skills</h1>
            <span className="tools-header-sub">Specialized guides loaded by the model</span>
          </div>
        </header>

        <div className="tools-toolbar">
          <div className="tools-tabs" role="tablist" aria-label="Skill profile filter">
            {skillTabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={skillFilter === tab.id}
                className={`tools-tab${skillFilter === tab.id ? " active" : ""}`}
                onClick={() => setSkillFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="tools-controls">
            <label className="tools-search">
              <Search size={13} aria-hidden="true" />
              <input
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Search skills..."
                aria-label="Search skills"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="Clear skill search">
                  <X size={12} />
                </button>
              )}
            </label>
          </div>
        </div>

        <div className="tools-list" role="list">
          {visibleSkills.length ? (
            visibleSkills.map(item => (
              <ToolRow
                key={item.id}
                item={item}
                saved={savedSet.has(item.id)}
                copied={copiedId === item.id}
                confirmDelete={false}
                onOpenSkill={openSkillDetail}
                onToggleSave={toggleSaved}
                onCopyKey={copyKey}
                onUseTool={onUseTool}
                onAskDelete={setDeleteId}
                onCancelDelete={cancelDelete}
                onConfirmDelete={removeCustomTool}
              />
            ))
          ) : (
            <div className="tools-empty">No matching skills.</div>
          )}
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: ToolsFilterTab; label: string; count: number }> = [
    { id: "all", label: "All", count: toolCounts.all },
    { id: "agent", label: "Agent", count: toolCounts.agent },
    { id: "fast", label: "Fast & Voice", count: toolCounts.fast },
    { id: "saved", label: "Saved", count: toolCounts.saved },
    { id: "custom", label: "Custom", count: toolCounts.custom },
  ];

  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const idx = tabs.findIndex(t => t.id === toolsTab);
    const next = tabs[(idx + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    setToolsTab(next.id);
    setCategoryFilter("all");
    requestAnimationFrame(() => document.getElementById(`tools-tab-${next.id}`)?.focus());
  };

  const showBrowserStatus = toolsTab === "fast" || categoryFilter === "Browser & Visuals";

  return (
    <div className="tools-page">
      <header className="tools-header">
        <div className="tools-header-left">
          <h1>Tools</h1>
          <span className="tools-header-sub">Runtime tools &amp; local prompts</span>
        </div>
        <div className="tools-header-actions">
          <button
            type="button"
            className="tools-nav-link"
            onClick={() => {
              setView("skills");
              setSearch("");
            }}
          >
            <Sparkles size={13} />
            <span>Skills</span>
            <span>{skillItems.length}</span>
            <ChevronRight size={13} />
          </button>
          <button
            type="button"
            className="tools-create"
            onClick={() => {
              setName("");
              setDescription("");
              setPrompt("");
              setDialogOpen(true);
            }}
          >
            <Plus size={13} />
            <span>New tool</span>
          </button>
        </div>
      </header>

      {showBrowserStatus && (
        <div className="tools-browser-bar" role="status">
          <strong>
            <span className={`tools-status-dot${browserStatus?.connected ? " is-online" : ""}`} aria-hidden="true" />
            <span>Chrome companion</span>
          </strong>
          <span>
            {!window.orvixDesktop
              ? "Desktop runtime required"
              : browserStatus?.connected
                ? `Connected (v${browserStatus.extensionVersion ?? "?"})`
                : "Disconnected · launches on demand"}
          </span>
        </div>
      )}

      <div className="tools-toolbar">
        <div className="tools-tabs" role="tablist" aria-label="Tool scope" onKeyDown={onTabsKeyDown}>
          {tabs.map(tab => (
            <button
              key={tab.id}
              id={`tools-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={toolsTab === tab.id}
              className={`tools-tab${toolsTab === tab.id ? " active" : ""}`}
              onClick={() => {
                setToolsTab(tab.id);
                setCategoryFilter("all");
                setDeleteId(null);
              }}
            >
              {tab.label}
              <span>{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="tools-controls">
          <select
            className="tools-category-select"
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={event => setCategoryFilter(event.target.value)}
          >
            <option value="all">All categories</option>
            {availableCategories.map(category => (
              <option key={category} value={category}>{category}</option>
            ))}
          </select>

          <label className="tools-search">
            <Search size={13} aria-hidden="true" />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search tools..."
              aria-label="Search tools"
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear tool search">
                <X size={12} />
              </button>
            )}
          </label>
        </div>
      </div>

      <div className="tools-list" role="list">
        {visibleTools.length ? (
          visibleTools.map(item => (
            <ToolRow
              key={item.id}
              item={item}
              saved={savedSet.has(item.id)}
              copied={copiedId === item.id}
              confirmDelete={deleteId === item.id}
              onToggleSave={toggleSaved}
              onCopyKey={copyKey}
              onUseTool={onUseTool}
              onAskDelete={setDeleteId}
              onCancelDelete={cancelDelete}
              onConfirmDelete={removeCustomTool}
            />
          ))
        ) : (
          <div className="tools-empty">No matching tools.</div>
        )}
      </div>

      {dialogOpen && (
        <div
          className="tools-dialog-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setDialogOpen(false);
          }}
        >
          <form className="tools-dialog" onSubmit={addTool} role="dialog" aria-modal="true" aria-labelledby="tools-dialog-title">
            <div className="tools-dialog-head">
              <h2 id="tools-dialog-title">New custom tool</h2>
              <button type="button" onClick={() => setDialogOpen(false)} aria-label="Close new tool dialog">
                <X size={15} />
              </button>
            </div>
            <label htmlFor="tool-name">Name</label>
            <input
              id="tool-name"
              autoFocus
              required
              maxLength={48}
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="e.g. Release checklist"
            />
            <label htmlFor="tool-description">Description</label>
            <input
              id="tool-description"
              maxLength={140}
              value={description}
              onChange={event => setDescription(event.target.value)}
              placeholder="Short summary"
            />
            <label htmlFor="tool-prompt">Prompt template</label>
            <textarea
              id="tool-prompt"
              required
              maxLength={1200}
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              placeholder="Write the instruction to prefill into chat..."
            />
            <div className="tools-dialog-actions">
              <button type="button" onClick={() => setDialogOpen(false)}>Cancel</button>
              <button type="submit" disabled={!name.trim() || !prompt.trim()}>
                <Plus size={13} />
                <span>Save tool</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
