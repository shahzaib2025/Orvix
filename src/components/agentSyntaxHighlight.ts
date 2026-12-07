export type SourceToken = {
  text: string;
  kind?: string;
};

const htmlExtensions = new Set(["html", "htm", "xml", "svg", "vue", "svelte"]);
const commentHashExtensions = new Set(["py", "rb", "sh", "bash", "yml", "yaml", "toml", "ps1", "r", "pl", "dockerfile"]);

const controlKeywords = new Set([
  "return", "if", "else", "switch", "case", "default", "break", "continue",
  "for", "while", "do", "try", "catch", "finally", "throw", "yield", "await",
]);

const standardKeywords = new Set([
  "as", "async", "class", "const", "debugger", "delete", "export", "extends",
  "finally", "from", "function", "get", "implements", "import", "in",
  "instanceof", "interface", "let", "new", "of", "package", "private",
  "protected", "public", "set", "static", "super", "this", "type", "typeof",
  "var", "void", "with", "enum", "declare", "namespace", "abstract",
  "satisfies", "keyof", "infer", "readonly",
  // Python
  "def", "lambda", "pass", "raise", "except", "and", "or", "not", "is", "elif",
  "with", "as", "global", "nonlocal", "assert",
  // Rust
  "fn", "pub", "use", "mod", "crate", "impl", "trait", "struct", "where",
  "move", "ref", "mut", "dyn", "unsafe",
  // Go
  "defer", "chan", "select", "range", "func", "go", "fallthrough", "goto",
  // SQL
  "select", "insert", "update", "delete", "create", "drop", "alter", "table",
  "into", "values", "join", "left", "right", "inner", "outer", "group", "by",
  "order", "limit", "where", "having", "distinct"
]);

const typeKeywords = new Set([
  "string", "number", "boolean", "object", "symbol", "bigint", "unknown",
  "never", "any", "void", "undefined", "null", "Record", "Array", "Promise",
  "Set", "Map", "Partial", "Pick", "Omit", "Required", "Readonly",
  "bool", "int", "float", "str", "dict", "list", "tuple", "usize", "isize",
  "u8", "u16", "u32", "u64", "u128", "i8", "i16", "i32", "i64", "i128", "f32", "f64"
]);

const literalKeywords = new Set([
  "true", "false", "null", "undefined", "nil", "None", "True", "False", "NaN", "Infinity"
]);

const cssValueKeywords = new Set([
  "cover", "contain", "fill", "scale-down",
  "solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset",
  "transparent", "currentcolor", "inherit", "initial", "unset", "revert",
  "pointer", "default", "none", "auto", "hidden", "visible", "scroll",
  "block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid",
  "relative", "absolute", "fixed", "sticky", "static",
  "center", "left", "right", "top", "bottom", "start", "end",
  "row", "column", "row-reverse", "column-reverse", "wrap", "nowrap", "wrap-reverse",
  "space-between", "space-around", "space-evenly", "stretch", "baseline",
  "bold", "bolder", "lighter", "normal", "italic", "oblique",
  "border-box", "content-box", "padding-box",
  "sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui",
  "uppercase", "lowercase", "capitalize",
  "underline", "line-through", "overline",
  "ease", "ease-in", "ease-out", "ease-in-out", "linear",
  "infinite", "alternate", "forwards", "backwards", "both", "paused", "running",
  "pre", "pre-wrap", "pre-line", "break-spaces", "break-word", "break-all",
  "collapse", "separate"
]);

export function normalizeLanguage(lang: string): string {
  if (!lang) return "";
  let l = lang.trim().toLowerCase();
  if (l.includes(".")) l = l.split(".").pop() || l;
  if (l.includes("/")) l = l.split("/").pop() || l;
  if (l.includes("\\")) l = l.split("\\").pop() || l;

  if (l === "javascript" || l === "jsx" || l === "mjs" || l === "cjs") return "js";
  if (l === "typescript" || l === "tsx" || l === "mts" || l === "cts") return "ts";
  if (l === "python" || l === "py3") return "py";
  if (l === "bash" || l === "shell" || l === "zsh") return "sh";
  if (l === "yaml") return "yml";
  if (l === "markdown") return "md";
  if (l === "rust") return "rs";
  if (l === "golang") return "go";
  if (l === "jsonc") return "json";
  if (l === "scss" || l === "sass" || l === "less") return "css";
  if (l === "htm" || l === "svg" || l === "xml") return "html";
  return l;
}

export function syntaxTokens(line: string, extension: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  const add = (text: string, kind?: string) => {
    if (text) tokens.push({ text, kind });
  };

  const ext = normalizeLanguage(extension);

  // HTML / XML / SVG / Template files
  if (htmlExtensions.has(ext)) {
    const pattern = /<!--[\s\S]*?-->|<\/?[A-Za-z][\w:.-]*|\/?>|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|&(?:[A-Za-z]+|#\d+);|[A-Za-z_:][\w:.-]*|=/g;
    let cursor = 0;
    let insideTag = false;

    for (const match of line.matchAll(pattern)) {
      const token = match[0];
      const index = match.index ?? 0;
      add(line.slice(cursor, index));

      let kind = "";
      if (token.startsWith("<!--")) {
        kind = "comment";
      } else if (/^<\/?[A-Za-z]/.test(token)) {
        kind = "tag";
        insideTag = true;
      } else if (token === ">" || token === "/>") {
        kind = "punctuation";
        insideTag = false;
      } else if (token === "=" || token === "</") {
        kind = "operator";
      } else if (/^["']/.test(token)) {
        kind = "string";
      } else if (token.startsWith("&")) {
        kind = "entity";
      } else if (insideTag) {
        kind = "attribute";
      }

      add(token, kind);
      cursor = index + token.length;
    }
    add(line.slice(cursor));
    return tokens;
  }

  // General code (TS, JS, CSS, Python, Go, Rust, JSON, etc.)
  const isHashComment = commentHashExtensions.has(ext);
  const isMarkdown = ["md", "markdown"].includes(ext);
  const isJson = ["json", "jsonc"].includes(ext);
  const isCss = ["css", "scss", "sass", "less"].includes(ext);

  const pattern = isHashComment
    ? /#.*$|\/\*[\s\S]*?\*\/|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|=>|===|!==|==|!=|<=|>=|&&|\|\||\?\?|\+\+|--[A-Za-z0-9_-]+|--|\+=|-=|\*=|\/=|\b(?:0x[\da-fA-F]+|0b[01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:px|rem|em|%|vh|vw|ms|s|deg|fr|ch|pt)?)\b|[@]?[A-Za-z_$][\w$-]*/gi
    : /\/\*[\s\S]*?\*\/|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|=>|===|!==|==|!=|<=|>=|&&|\|\||\?\?|\+\+|--[A-Za-z0-9_-]+|--|\+=|-=|\*=|\/=|\b(?:0x[\da-fA-F]+|0b[01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:px|rem|em|%|vh|vw|ms|s|deg|fr|ch|pt)?)\b|#[0-9a-fA-F]{3,8}\b|#[A-Za-z_$][\w$-]*|[@]?[A-Za-z_$][\w$-]*/gi;

  let cursor = 0;
  for (const match of line.matchAll(pattern)) {
    const token = match[0];
    const index = match.index ?? 0;
    if (isMarkdown && token.startsWith("//")) continue;

    add(line.slice(cursor, index));
    const before = line.slice(0, index);
    const after = line.slice(index + token.length);
    let kind = "";

    // 1. Comments
    if (token.startsWith("//") || token.startsWith("/*") || (token.startsWith("#") && isHashComment)) {
      kind = "comment";
    }
    // 2. CSS Custom Properties / Variables (--var-name)
    else if (token.startsWith("--") && token.length > 2) {
      kind = "property";
    }
    // 3. Hex colors (#fff, #ffffff, #000)
    else if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/i.test(token)) {
      kind = "number";
    }
    // 4. CSS ID selectors (#header, #app)
    else if (isCss && token.startsWith("#")) {
      kind = "type";
    }
    // 5. Strings & JSON Keys
    else if (/^["'`]/.test(token)) {
      if (isJson && /^\s*:/.test(after)) {
        kind = "key";
      } else {
        kind = "string";
      }
    }
    // 6. Numbers & Units
    else if (/^(?:0x|0b|\d)/i.test(token)) {
      kind = "number";
    }
    // 7. Operators
    else if (/^(?:=>|===|!==|==|!=|<=|>=|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=)$/.test(token)) {
      kind = "operator";
    }
    // 8. CSS / SCSS At-rules & properties & values
    else if (token.startsWith("@") && isCss) {
      kind = "keyword";
    } else if (isCss && /^\s*:/.test(after)) {
      kind = "property";
    } else if (isCss && before.trimEnd().endsWith(".")) {
      kind = "type";
    } else if (isCss && cssValueKeywords.has(token.toLowerCase())) {
      kind = "literal";
    }
    // 9. Literals (true, false, null, undefined)
    else if (literalKeywords.has(token)) {
      kind = "literal";
    }
    // 10. Control Flow Keywords (return, if, else, throw)
    else if (controlKeywords.has(token)) {
      kind = "control";
    }
    // 11. Functions (followed by opening parenthesis)
    else if (/^\s*\(/.test(after)) {
      kind = "function";
    }
    // 12. Standard Keywords (const, function, import, class)
    else if (standardKeywords.has(token)) {
      kind = "keyword";
    }
    // 13. Built-in types
    else if (typeKeywords.has(token)) {
      kind = "type";
    }
    // 14. Object properties or JSX attributes
    else if (/^\s*:/.test(after) && !/^\s*::/.test(after)) {
      kind = "property";
    } else if (/\.\s*$/.test(before)) {
      kind = /^\s*\(/.test(after) ? "function" : "property";
    }
    // 15. PascalCase types / interfaces / classes / components
    else if (/^[A-Z][a-zA-Z0-9_]*$/.test(token) && !/^[A-Z0-9_]+$/.test(token)) {
      kind = "type";
    }

    add(token, kind);
    cursor = index + token.length;
  }

  add(line.slice(cursor));
  return tokens;
}

const tokenCache = new Map<string, SourceToken[]>();
const TOKEN_CACHE_LIMIT = 8000;
const TOKEN_EVICT_BATCH = 2000;

export function getSyntaxTokens(line: string, extension: string): SourceToken[] {
  if (!line) return [];
  if (line.length > 1500) return [{ text: line }];
  const ext = normalizeLanguage(extension);
  if (line.length > 600) return syntaxTokens(line, ext);
  const key = `${ext}:${line}`;
  let tokens = tokenCache.get(key);
  if (tokens) {
    // Refresh recency for lightweight LRU behavior.
    tokenCache.delete(key);
    tokenCache.set(key, tokens);
    return tokens;
  }
  if (tokenCache.size >= TOKEN_CACHE_LIMIT) {
    let removed = 0;
    for (const oldKey of tokenCache.keys()) {
      tokenCache.delete(oldKey);
      if (++removed >= TOKEN_EVICT_BATCH) break;
    }
  }
  tokens = syntaxTokens(line, ext);
  tokenCache.set(key, tokens);
  return tokens;
}
