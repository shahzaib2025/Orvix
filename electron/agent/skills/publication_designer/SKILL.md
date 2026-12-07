---
name: publication_designer
description: Expert system instructions for generating flawless HTML publications, executive PDF reports, presentations, and printable documents with 100% vertical sheet budgeting, bottom-pinned page footers, zero white-space voids, and visual rasterized QA.
---

# Publication & Document Designer Skill

Use this skill whenever designing, generating, rendering, inspecting, or debugging paginated HTML documents, executive briefs, multi-page PDFs, whitepapers, research reports, or printable presentations.

## Master Layout Architecture

### 1. The Fixed-Height Physical Sheet Container
Every page in an A4 publication must be wrapped in a `.page` container with flex distribution:
```css
@page {
  size: A4 portrait;
  margin: 11mm 13mm 11mm 13mm;
}

.page {
  box-sizing: border-box;
  width: 100%;
  height: 274mm;
  max-height: 274mm;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  page-break-after: always;
  break-after: page;
  page-break-inside: avoid;
  break-inside: avoid;
  overflow: hidden;
}

.page:last-child {
  page-break-after: avoid;
  break-after: avoid;
}

.page-content {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}
```
- Always enable `@media print` color preservation (`-webkit-print-color-adjust: exact; print-color-adjust: exact;`) so dark headers, accent pills, charts, and subtle card tints print accurately.
- For browser screen previews, center `.page` sheets with crisp drop-shadow and vertical gap (`background: #e5e7eb` or muted zinc backdrop behind the sheets) and strip screen padding/shadows inside `@media print`.

### 2. Pinned Footers & Pagination
- Footers must ALWAYS be anchored to the bottom of the `.page` container:
```css
.page-footer {
  margin-top: auto;
  padding-top: 5px;
  border-top: 1.5px solid var(--color-border);
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 8pt;
  color: var(--color-text-muted);
}

.page-footer .page-num {
  font-weight: 700;
  color: var(--color-accent-primary);
  letter-spacing: 0.06em;
}
```
- NEVER use CSS `counter(page)` in normal HTML; write explicit formatted page indicators per page: `<span class="page-num">PAGE 01</span>`, `<span class="page-num">PAGE 02</span>`, `<span class="page-num">PAGE 03</span>`.

### 3. Vertical Density Budgeting
- Balance content so each page achieves **90%–98% vertical utilization** without overflowing `274mm`.
- Never strand short sections or orphan headings on trailing pages. If space remains on a page:
  - Add Bento summary cards, KPI stat rows, highlight pill strips, or comparison/compliance matrices.
  - Expand narrative paragraphs with context-backed findings or concrete metrics.
- Never clip content silently: verify zero elements exceed the `.page` height or clip at the bottom edge.

### 4. Zero Placeholders
- Every card, table cell, and header must have a complete title, subtitle/metadata, and real content.
- Never output empty tags (`<div class="subtitle"></div>`), `Lorem ipsum`, `[TBD]`, or mock filler text.

### 5. Verification Protocol (Orvix Workflow)
1. **Render PDF from HTML** using a headless Chromium/Playwright script (`page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })`) when a PDF deliverable is requested.
2. **Rasterize every page to PNG** (e.g., via Playwright PDF-viewer/per-page `.page` element screenshots or `pdftoppm -png`) so every sheet is visually inspectable.
3. **Inspect rendered PNGs** using Orvix's file/image read tool (`read_file` on each rendered PNG) or browser preview to verify:
   - Header clearance and typography hierarchy
   - Bottom-pinned `.page-footer` alignment on every page
   - Zero clipped text, zero overflow, and zero awkward whitespace voids
   - Exact page count matches the explicit `<span class="page-num">` labels before delivering to the user.
