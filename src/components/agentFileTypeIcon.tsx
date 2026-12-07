import { FileCode2, Folder } from "lucide-react";

/**
 * Scene contract (svg_authoring): two small decorative shields, viewBox 0 0 24 24,
 * safe area full canvas, layers = shield path + centered numeral, palette
 * HTML #e9683d / CSS #3388c8 on dark #17191c text, no motion, no filters,
 * aria-hidden decorative, no scripts/foreignObject/ids.
 * All other logos are HTML text badges (no SVG) to stay within budget.
 */
export function FileTypeIcon({ path, directory = false }: { path: string; directory?: boolean }) {
  if (directory) return <Folder className="agent-change-file-icon is-folder" size={15} aria-hidden="true" />;
  const base = path.split(/[\\/]/).pop() ?? path;
  const extension = base.includes(".") ? (base.split(".").pop()?.toLowerCase() ?? "") : "";
  const lang = (label: string, color: string) => (
    <span
      className="agent-change-file-icon is-lang"
      aria-hidden="true"
      style={{
        flex: "none",
        width: 22,
        textAlign: "left",
        font: "700 10px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        letterSpacing: ".02em",
        color,
        userSelect: "none",
        pointerEvents: "none",
      }}
    >
      {label}
    </span>
  );
  if (["js", "jsx", "mjs", "cjs"].includes(extension)) return lang("JS", "#e8b93e");
  if (["ts", "tsx", "mts", "cts"].includes(extension)) return lang("TS", "#5aa0e8");
  if (["json", "jsonc", "json5"].includes(extension)) return lang("{}", "#e8c84a");
  if (["html", "htm"].includes(extension)) return <svg className="agent-change-file-icon is-html" viewBox="0 0 24 24" aria-hidden="true" role="presentation" style={{ userSelect: "none", pointerEvents: "none" }}><path d="M3 2h18l-1.65 18.2L12 22l-7.35-1.8L3 2Z" fill="currentColor" /><text x="12" y="17" textAnchor="middle" fill="#17191c" fontSize="13" fontWeight="800" style={{ userSelect: "none", pointerEvents: "none" }}>5</text></svg>;
  if (extension === "css") return <svg className="agent-change-file-icon is-css" viewBox="0 0 24 24" aria-hidden="true" role="presentation" style={{ userSelect: "none", pointerEvents: "none" }}><path d="M3 2h18l-1.65 18.2L12 22l-7.35-1.8L3 2Z" fill="currentColor" /><text x="12" y="17" textAnchor="middle" fill="#17191c" fontSize="13" fontWeight="800" style={{ userSelect: "none", pointerEvents: "none" }}>3</text></svg>;
  if (["md", "mdx", "markdown"].includes(extension)) return lang("MD", "#c9cdd4");
  if (["py", "pyw"].includes(extension)) return lang("Py", "#6fb3e0");
  if (["rs"].includes(extension)) return lang("Rs", "#dea584");
  if (["go"].includes(extension)) return lang("Go", "#4fd1e8");
  if (["java", "class", "jar"].includes(extension)) return lang("Jv", "#e8934a");
  if (["rb"].includes(extension)) return lang("Rb", "#e06c65");
  if (["php"].includes(extension)) return lang("Ph", "#9aa3d7");
  if (["c", "h"].includes(extension)) return lang("C", "#8b95e8");
  if (["cpp", "cc", "hpp", "cxx"].includes(extension)) return lang("C+", "#7fb0e0");
  if (["cs"].includes(extension)) return lang("C#", "#b07fc4");
  if (["swift"].includes(extension)) return lang("Sw", "#ef7d5e");
  if (["kt", "kts"].includes(extension)) return lang("Kt", "#a585ff");
  if (["yml", "yaml", "toml", "ini", "env"].includes(extension) || base.startsWith(".") || base === "pre-commit" || base === "Dockerfile") return lang("\u25E6", "#8b8f96");
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "ico", "bmp"].includes(extension)) return lang("Img", "#9aa0a8");
  if (["pdf"].includes(extension)) return lang("PDF", "#e0787d");
  if (["zip", "tar", "gz", "7z", "rar"].includes(extension)) return lang("Zip", "#9aa0a8");
  if (["sh", "bash", "ps1", "bat"].includes(extension)) return lang("$", "#7fd6a0");
  return <FileCode2 className="agent-change-file-icon is-generic" size={13} aria-hidden="true" />;
}
