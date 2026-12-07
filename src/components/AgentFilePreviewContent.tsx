import { useEffect, useRef, useState } from "react";
import type { AgentFilePreview as Preview } from "../desktop";
import AgentReport from "./AgentReport";

async function decodeBase64Bytes(base64: string): Promise<Uint8Array> {
  try {
    const response = await fetch(`data:application/octet-stream;base64,${base64}`);
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
  } catch { /* Fall back to synchronous base64 decode when data-URL fetch is blocked. */ }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function AgentPdfPreview({ data }: { data: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [pdfDoc, setPdfDoc] = useState<{ numPages: number; getPage: (n: number) => Promise<{ getViewport: (opts: { scale: number }) => { width: number; height: number }; render: (opts: { canvas: HTMLCanvasElement; viewport: unknown }) => { promise: Promise<void> } }>; destroy: () => Promise<void> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    setError("");
    setPdfDoc(null);
    setPageNumber(1);
    setTotal(0);
    void (async () => {
      try {
        const pdf = await import("pdfjs-dist");
        const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdf.GlobalWorkerOptions.workerSrc = worker.default;
        const bytes = await decodeBase64Bytes(data);
        if (cancelled) return;
        const loading = pdf.getDocument({ data: bytes });
        cleanup = () => { void loading.destroy(); };
        const document = await loading.promise;
        if (cancelled) {
          void loading.destroy();
          return;
        }
        setTotal(document.numPages);
        setPdfDoc(document as never);
      } catch {
        if (!cancelled) setError("Could not preview this PDF. Open it in its app.");
      }
    })();
    return () => { cancelled = true; cleanup?.(); };
  }, [data]);

  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled || !canvas.current) return;
        const viewport = page.getViewport({ scale: 1.4 });
        canvas.current.width = viewport.width;
        canvas.current.height = viewport.height;
        await page.render({ canvas: canvas.current, viewport }).promise;
      } catch {
        if (!cancelled) setError("Could not preview this PDF. Open it in its app.");
      }
    })();
    return () => { cancelled = true; };
  }, [pdfDoc, pageNumber]);

  return <div className="agent-file-pdf">
    <div className="agent-file-pagination">
      <button type="button" disabled={pageNumber <= 1} onClick={() => setPageNumber(value => value - 1)}>Previous page</button>
      <span aria-live="polite">Page {pageNumber}{total ? ` of ${total}` : ""}</span>
      <button type="button" disabled={!total || pageNumber >= total} onClick={() => setPageNumber(value => value + 1)}>Next page</button>
    </div>
    {error ? <p role="status">{error}</p> : <canvas ref={canvas} role="img" aria-label={`PDF page ${pageNumber}`} />}
  </div>;
}

export default function AgentFilePreviewContent({
  preview,
  onLocalFile,
}: {
  preview: Preview;
  onLocalFile?: (file: string) => void;
}) {
  const name = preview.name ?? preview.path.split(/[\\/]/).at(-1) ?? preview.path;
  const markdown = preview.kind === "text" && /\.(?:md|markdown)$/i.test(name);
  const previewOverrides = `<style>html,body{background:#0d0e12;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;}.pre-anim [data-split],.word-i,[data-split]{opacity:1 !important;visibility:visible !important;transform:none !important;}</style>`;
  const html = preview.kind === "html"
    ? `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https: http:; img-src data: https: http: blob:; font-src data: https: http:; script-src 'unsafe-inline' 'unsafe-eval' https: http:; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1">${previewOverrides}${preview.content ?? ""}`
    : "";

  if (preview.kind === "image" && preview.data) return <div className="agent-file-panel-image"><img src={`data:${preview.mime};base64,${preview.data}`} alt={name} /></div>;
  if (preview.kind === "pdf" && preview.data) return <AgentPdfPreview key={preview.path} data={preview.data} />;
  if (preview.kind === "html") {
    return (
      <div className="agent-html-preview-wrapper">
        <iframe title={`Preview of ${name}`} sandbox="" srcDoc={html} />
      </div>
    );
  }
  if (markdown) return <div className="agent-file-panel-markdown"><AgentReport text={preview.content ?? ""} onLocalFile={onLocalFile} /></div>;
  if (preview.kind === "unavailable") return <p className="agent-file-panel-message" role="status">{preview.reason}</p>;
  return <p className="agent-file-panel-message" role="status">This file has no inline preview.</p>;
}
