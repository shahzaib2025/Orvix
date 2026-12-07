---
description: "High-end, modern UI & design system guidelines (Linear/Vercel/Stripe style)"
alwaysApply: true
---

# UI & Design System Guidelines

When building or styling any frontend components, web pages, or UI elements, always adhere to a high-end, modern aesthetic (inspired by Linear, Vercel, Stripe, and Apple). Avoid generic, dated, boxy layouts.

### 1. Shape & Elevation
- **No Harsh Boxes:** Avoid sharp, solid borders like `border: 1px solid #e5e7eb` or `border: 1px solid #374151`.
- **Soft Radii:** Prefer generous curvature (`rounded-2xl` to `rounded-3xl` for cards, `rounded-full` for pills/tags).
- **Subtle Borders & Glass:** Use low-opacity borders (`border-neutral-200/60` in light mode, `border-white/[0.08]` in dark mode) paired with `backdrop-blur-md` or `backdrop-blur-xl`.
- **Inner Light & Depth:** Apply subtle top-border highlights (`ring-1 ring-white/10` or `shadow-[inset_0_1px_0_0_rgba(255,255,255,0.1)]`) to give depth.

### 2. Colors & Atmosphere
- **Avoid Pure Black/White:** Use rich zinc/slate (`#09090b`, `#18181b`) instead of `#000000`, and muted off-whites for secondary text (`text-neutral-400`, `text-neutral-500`).
- **Gradients & Glows:** Use ambient radial or mesh gradients in backgrounds and subtle color bleeding/accents behind key hero elements.
- **Text Gradients:** Use subtle vertical gradients on primary headings (`bg-gradient-to-b from-white to-white/70 bg-clip-text text-transparent`).

### 3. Layout & Structure
- **Bento Grids:** Use varied card proportions and asymmetric grid spans rather than monotonous uniform blocks.
- **Breathing Space:** Provide generous padding inside containers (`p-6` to `p-8`) and ample spacing between sections (`py-20` to `py-32`).

### 4. Polish & Micro-Interactions
- Always include smooth hover states (`transition-all duration-200 ease-out`).
- Interactive cards should subtly lift (`hover:-translate-y-0.5`) or brighten on hover (`hover:border-white/20`).
- Buttons should feel tactile: rounded, with subtle shadow or slight border glow, not flat solid blocks.
