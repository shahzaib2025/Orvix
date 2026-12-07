---
name: app_design_max
description: "MAX app/system UI design: dense functional dashboards, spreadsheets, data grids, charts, admin and CRUD tools with premium craft and truthful interaction."
---

# App/system design — MAX

Use only for the selected MAX functional app/system task: a dense working tool such as an Excel-style spreadsheet, data grid, charts dashboard, admin panel, inventory, booking, analytics or other CRUD system. This is not a marketing website. Do not apply `website_design_max`, `website_full_architecture` or `website_motion_max` here. Never use the `website_layout_options` option tool, Option A/B competition, or a `design_brief` options storyboard for this track — build the requested tool directly. If the human explicitly asks this track to build a website, build it directly with the same functional craft and no marketing narrative. No nine-section narrative, no pinned scroll story, no marketing hero.

## Scope and precedence

Build the requested working system directly. The human's explicit requirements, data model and functional scope take precedence over every guideline below. Backend, research or unrelated requests acquire no design exercise unless the human asks for UI.

A functional tool is judged by whether it works: real editable state, real filtering/sorting, real chart rendering from live data and truthful empty/loading/error states. Decorative marketing sections, storytelling pins and scroll-driven scenes are out of scope. One premium functional shell beats ten marketing sections.

## App shell and information density

Choose the shell the tool needs and keep it consistent:

- **Shell:** sidebar + topbar for multi-view tools (spreadsheet, dashboard, admin); topbar-only for single-view tools; command palette or keyboard shortcuts only when they serve power users. Mobile collapses to topbar + drawer with `overscroll-behavior: contain` scroll containment where applicable; no horizontal page trapping.
- **Density:** compact readable tables with sticky headers, zebra or hover affordances, resizable or sortable columns where requested, pagination or virtualization for large sets, persistent toolbar (search, filter, add, export). Charts render from the same live dataset as the grid; changing a filter updates both.
- **No fake product:** use supplied or clearly labelled illustrative data. Never invent customers, revenue, users or business proof. Mark sample rows as sample where they appear.

## Excel-style grid and charts (when requested)

- **Grid:** real editable cells (contenteditable or inputs), keyboard navigation (arrows, Tab, Enter, Esc), row/column selection, add/delete rows and columns, sort and filter per column, basic formulas or computed columns only when requested. Render active inputs on focus/double-click (or paginate/virtualize) for grids over ~100 rows so DOM size stays fast. Keep state in one owner; persist to localStorage when the brief asks for it.
- **Charts:** at least one live chart (canvas or SVG) bound to the grid data — bar/line/pie as the subject needs. Re-render on data edit, filter or selection. Show values on hover, handle empty data with a truthful empty state, never a broken canvas.
- **Feedback:** inline validation, undo where cheap, confirm destructive actions, toast or status line for saves and exports. Every primary action (add row, apply filter, export CSV, save) has a real destination or truthful local-demo outcome.

## Craft without marketing motion

MAX craft here means clarity under density: consistent spacing scale, legible type at 12-14px for data with larger display type for KPIs, accessible contrast, visible focus, keyboard operability and reduced-motion support. Motion is functional only: row insert/delete transitions, filter fades, chart tween on data change, drawer/dialog transitions. No GSAP/ScrollTrigger/Lenis marketing stack, no scroll-jacking, no pinned chapters. Respect `prefers-reduced-motion` with instant settled states.

## Implementation and verification

Use the project's existing stack and working contracts. Prefer zero-build HTML/CSS/vanilla JS or the project's framework when one exists; prefer inline SVG charts as the default since they need zero external dependencies and never fail offline or behind strict CSPs, adding a CDN or packaged chart renderer only when needed and keeping the page usable if it fails. Keep all readable content present before scripts run.

When managed browser tools are available, verify with them: desktop and narrow mobile render with no overflow, grid edits persist to the chart, filters change both grid and chart, CSV export or save works where requested, empty and error states are readable, keyboard reaches all controls and reduced motion shows complete settled content. Report what was observed and what was not verified; a passing build alone never proves the tool works.
