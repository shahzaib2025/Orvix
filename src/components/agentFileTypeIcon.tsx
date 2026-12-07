import { FileCode2, Folder } from "lucide-react";

/** Renders a compact file-type glyph without coupling callers to the changes drawer bundle. */
export function FileTypeIcon({ path, directory = false }: { path: string; directory?: boolean }) {
  if (directory) return <Folder className="agent-change-file-icon is-folder" size={17} aria-hidden="true" />;
  const extension = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "";
  if (["html", "htm"].includes(extension)) return <svg className="agent-change-file-icon is-html" viewBox="0 0 24 24" aria-hidden="true" role="presentation" style={{ userSelect: "none", pointerEvents: "none" }}><path d="M3 2h18l-1.65 18.2L12 22l-7.35-1.8L3 2Z" fill="currentColor"/><text x="12" y="17" textAnchor="middle" fill="#17191c" fontSize="13" fontWeight="800" style={{ userSelect: "none", pointerEvents: "none" }}>5</text></svg>;
  if (extension === "css") return <svg className="agent-change-file-icon is-css" viewBox="0 0 24 24" aria-hidden="true" role="presentation" style={{ userSelect: "none", pointerEvents: "none" }}><path d="M3 2h18l-1.65 18.2L12 22l-7.35-1.8L3 2Z" fill="currentColor"/><text x="12" y="17" textAnchor="middle" fill="#17191c" fontSize="13" fontWeight="800" style={{ userSelect: "none", pointerEvents: "none" }}>3</text></svg>;
  if (["js", "jsx", "mjs", "cjs"].includes(extension)) return <svg className="agent-change-file-icon is-js" viewBox="0 0 24 24" aria-label="JavaScript file" role="img"><path d="M3 3h18v18H3z" fill="currentColor"/><path d="M13.2 16.6c.35.58.8 1 1.7 1 .72 0 1.18-.36 1.18-.86 0-.6-.47-.82-1.27-1.17l-.44-.19c-1.27-.54-2.1-1.21-2.1-2.63 0-1.3 1-2.29 2.57-2.29 1.12 0 1.93.39 2.51 1.41l-1.37.88c-.3-.54-.62-.75-1.14-.75-.53 0-.87.34-.87.75 0 .53.34.75 1.12 1.09l.44.19c1.5.64 2.33 1.29 2.33 2.75 0 1.57-1.23 2.43-2.88 2.43-1.62 0-2.67-.77-3.18-1.78l1.4-.83Zm-5.8.15c.27.48.52.89 1.12.89.57 0 .92-.22.92-1.08v-4.1h1.73v4.13c0 1.79-1.05 2.6-2.59 2.6-1.39 0-2.2-.72-2.62-1.58l1.44-.86Z" fill="#17191c"/></svg>;
  if (["ts", "tsx", "mts", "cts"].includes(extension)) return <span className="agent-change-file-icon is-ts" aria-hidden="true" style={{ userSelect: "none", pointerEvents: "none" }}>TS</span>;
  if (["json", "jsonc"].includes(extension)) return <span className="agent-change-file-icon is-json" aria-hidden="true" style={{ userSelect: "none", pointerEvents: "none" }}>{"{}"}</span>;
  return <FileCode2 className="agent-change-file-icon is-generic" size={16} aria-hidden="true" />;
}
