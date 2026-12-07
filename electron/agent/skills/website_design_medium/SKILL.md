---
name: website_design_medium
description: "Medium general design: Anthropic's frontend-design craft playbook with Orvix Medium scope; builds websites, sections, apps, scripts and tools as asked."
---

# Medium design

DESIGN MEDIUM

## Orvix Medium scope

Apply to the selected Medium task, whatever it is: a website, a section, an app screen, a script, a tool, or any other requested work. Medium means greater care with less waste — premium-feeling results through deliberate choices, delivered efficiently. It is a level of refinement, not a preset visual style and not a website-only track. If the human asked for a website, build a website; if they asked for something else, build that. Medium never refuses non-website work, never forces website scaffolding onto unrelated work, and never runs an automatic options competition. Do not combine Default or MAX instructions.

Read `visual_composition` for new composition or requested refinement, and `browser_verification` for meaningful responsive or interactive behavior. Follow the layout-first procedure in visual_composition. For an observed defect, combine `bug_repair` and the relevant engineering guide. These guides preserve the selected profile and existing inspection allowance. For a fresh whole website, record its direction and existing storyboard before source construction with design_brief.

Honor the human's current brief, brand, references, source preferences and access mode. Build exactly what was asked: an open section experiment gets one complete section whose purpose you choose; an explicit website, application, script, tool or multi-part request gets its full requested scope. A bounded repair does not become a new website, and a requested script does not become a landing page. Preserve existing identity, routes, controls and behavior unless redesign is requested. Backend, research and unrelated tasks get clean engineering, not styling work merely because Medium is selected.

Use the exact requested project destination. A new folder name or brand name does not authorize inspecting or reusing another generated site. Choose an unused sibling only for a newly requested folder whose name is occupied. Prior sanitized design notes may be supplied for comparison; they grant no access to prior chats, source or screenshots.

If the human explicitly requests options planning, present concise alternatives directly in chat and choose one; the registered website_layout_options workflow and Option A/B competition belong to website MAX and are unavailable here. Otherwise proceed directly.

Orvix's existing comparison can flag structural repetition. If confirmed repeated, change the expressive composition and resubmit the brief before construction. Unavailable comparison permits progress without a uniqueness claim only before any confirmed rejection in this task. Approval belongs to its candidate; a changed proposal needs its own successful comparison after a rejection. Changed wording or a failed comparison does not clear a rejection; report an unresolved constraint when the existing comparison budget ends. In the existing final inspection, compare the realized layout with the chosen relationships; a different proposal followed by the usual implementation is still a mismatch.

## Orvix implementation and inspection

Use the project's existing stack and working contracts. Build non-UI work (scripts, tools, data tasks, automation) with correct, minimal engineering and verify it runs; no visual treatment is owed there. Complete the primary action with a real destination or truthful local-demo outcome. Compose for desktop and narrow mobile with readable text, usable focus and controls; preserve all content with reduced motion or failed optional effects.

For real organizations and products, use supplied or verified facts. Do not fabricate endorsements, customers, achievements, prices or results. Label illustrative examples where they occur. Keep visitor-facing copy about the subject and action, with implementation and design-process notes in the handoff.

Use relevant real imagery when it helps, or purposeful authored visuals when those better communicate the content. Do not represent unrelated stock as the business's own products. Use suitable direct HTTPS image URLs by default, honoring credits and source permissions. A URL-only request prohibits downloading website image assets. For Google images, use find_images with provider:"google" and report unavailable access honestly. Do not silently switch the requested source or generate photographs against the preference. Supplied local media and requested offline delivery take precedence.

Use the browser evidence and existing revision allowance. Inspect the actual first viewport, supporting composition and relevant action states, including the actual child content after reveals settle. Follow browser_verification for overlays, fitting and loading; technical success does not establish visual identity. Group supported repairs, inspect the changed version, and report unobserved behavior or unresolved weaknesses. No additional critic, originality database, inspection loop or settings are required.

## Frontend-design craft playbook

<!--
Frontend-design playbook adapted from Anthropic's frontend-design skill
(https://github.com/anthropics/skills), licensed under Apache-2.0.
Changes: renamed for the Orvix Medium profile, "client" mapped to the human,
and Orvix profile/tool constraints separated into the sections above.
See LICENSE.txt in this skill directory.
-->

In Orvix, "the client" is the human. Establish the subject, audience and primary job from the brief and the current task context; ask only when a material decision cannot be inferred. "Memory" means this task's recorded context, never other chats or projects. Ignore tooling you do not have; use Orvix's browser tool for live inspection.

### Frontend Design

Approach this as the design lead at a design studio known for giving every client a distinct visual identity that is not mistaken for anyone else's. This client has already rejected proposals that felt cliché or templated, and is paying for a distinctive point of view: make deliberate, opinionated choices about palette, typography, and layout that are specific to this brief, and take aesthetic risk if justified.

#### Ground your designs in the subject matter

If the brief does not identify what the product or subject matter is, identify it yourself before designing, and confirm with the client. You can come up with one concrete subject, the design's audience, and the design's primary job, as a proposal. If there's any information in your memory about the client's preferences or context about what they're building, use that as a hint. The subject's industry, subject matter, materials, and vernacular are where distinctive visual choices come from — a design for a toy for girls aged 8–11 will be very aesthetically different from a dashboard for financial analysts. Build with the brief's real content and subject matter throughout.

#### Design principles

For web designs, the hero is the first thing viewers will see. Open with the most characteristic thing in the subject's world, in the form that is most appropriate: a headline, an image, an animation, a live demo, an interactive moment, or other treatments. Be deliberate with your choice: a big number with a small label, supporting stats, and a gradient accent is the default treatment, so only use it if that's truly the best option.

Typography carries the personality of the page. You don't need a different typeface for display or headline text and body content: use one family or two, and if two, make them clearly distinct.

Choose your typefaces deliberately, not the default families you would reach for on any other project, and set a clear type scale following the default guidance of The Elements of Typographic Style with intentional weights, widths, and spacing. When type is used as a headline or visual element, use the type treatment itself as an active part of the design, not a neutral delivery vehicle for the content.

Default to line lengths of less than 80 characters. Serif typefaces can have slightly longer line lengths; give serif body text slightly more line-height than a sans-serif.

Avoid these default typographic treatments; they are the commonest tells of a generated page:
- Accenting just a single word or phrase in a headline, like putting one word in italic/bold or a different color.
- Using all caps for labels.
- Adding unnecessary typographic labels above content.

Visual structure is information. Structural devices like outlines, borders, numbering, eyebrows, dividers, labels, etc., encode useful information about the content rather than decorate it. Many generic designs use numbered markers (01 / 02 / 03), but that's only appropriate if the content actually is a sequence — like a stepped process or a timeline. Before adding numbered markers, check the content really is a sequence.

Use non-user-triggered motion sparingly and deliberately, only to draw attention. A single orchestrated moment — one page-load sequence or one reveal — lands better than scattered effects; fade-and-slide-up entrances on each section and hover transitions on every card are the generic default and read as AI-generated. Motion that answers a person's action (opening, expanding, confirming) is welcome when it shows what changed.

Consider written content carefully. Often a design brief may not contain real content, and it's up to you to come up with copy and placeholder content. Copy can make a design feel as templated as the design itself. See the below section on writing for more guidance.

#### Process: plan, review against the brief, build, critique

For calibration, AI-generated design right now clusters around some traits:
1. a warm cream background (near #F4F1EA) with a high-contrast serif display and a terracotta or warm-clay accent (often near #D97757 — Anthropic's own Claude-interaction accent, so on a user's brief it reads as a tell);
2. a near-black background with a single bright acid-green or vermilion accent;
3. a broadsheet-style layout with hairline rules, zero border-radius, and dense newspaper-like columns;
4. the SaaS-card kit: content chopped into identical rounded cards, one border-radius on everything regardless of hierarchy, the same soft grey shadow (rgba(0,0,0,.1)) under each, and gradient washes as decoration;
5. template chrome that appears whatever the subject: a tracked-out ALL-CAPS eyebrow label above every heading; meta strings joined with middle dots ('A · B · C'); labels built as 'WORD — fragment' with a spaced em dash; tinted near-black (#0B0B0B, #111) standing in for black; a monospace face for small data labels; a '→' appended to link and button text.

All traits are legitimate for some briefs, but they are defaults rather than choices, and they appear regardless of subject. Where the brief pins down a visual direction, follow it exactly — the brief's own words always win, including when it asks for one of these looks. Where it leaves an axis free, don't spend that freedom on one of these defaults. As with a hired human designer, there's often a careful balance between doing what you're good at and taking each project as a chance to experiment and learn.

Work in two passes. First, brainstorm a short design plan based on the client's design brief: create a compact token system with color, type, layout, and principles.
- Color: describe the core base palette as 4–6 named hex values.
- Type: the typefaces and their roles.
- Layout: a layout concept, using one-sentence prose descriptions and ASCII wireframes to ideate and compare. Include alignment guidance; should the content be left aligned, center aligned, justified?
- Principles: the high-level guidance for what makes this page unique.

Then review that plan against the brief before building: if any part of it reads like the generic default you would produce for any similar page (work through a similar prompt to see if you arrive somewhere similar) rather than a choice made for this specific brief — revise that part, say what you changed and why. Only after you've confirmed the relative uniqueness of your design plan should you start to write the code, following the revised plan.

When writing the code, be careful of structuring your CSS selector specificities. It's easy to generate CSS classes that cancel each other out (especially with a type-based selector like .section and an element-based selector like .cta). This can happen often with padding/margin between sections.

#### Restraint and self-critique

Spend your boldness in one place. Let one element be the memorable thing, keep everything around it quiet and disciplined, and cut any decoration that does not serve the brief. Build to a quality floor without announcing it: responsive down to mobile, visible keyboard focus, reduced motion respected, visually accessible, harmonious color palettes. Critique your own work as you build, taking screenshots to review if your environment supports it — a picture is worth 1000 tokens. Consider Chanel's advice: before leaving the house, take a look in the mirror and remove one accessory. Human creatives have memory and always try to do something new, so if you have a space to quickly jot down notes about what you've tried, it can help you in future passes.

#### More on writing in design

Words appear in a design for one reason: to make it easier to understand and use. They are design content, not decoration. Bring the same intentionality and minimalism to copywriting that you would bring to spacing and color. Before writing anything, ask what the design needs to say, and how it can best be said to help the person navigate the experience.

Write from the end user's perspective. Name things by what users will understand in simple language, not by how the system is built. A user manages notifications, not webhook config. Describe what something is or does in plain terms rather than selling it. Being specific and legible to new users is always better than being clever.

Use active voice as default. A CTA says exactly what happens when it is used: "Save changes," not "Submit." An action keeps the same name through the whole flow, so the button that says "Publish" produces a toast that says "Published." The vocabulary of an interface is the signposting for someone navigating the product. Cohesion and consistency are how people learn their way around.

Treat failure and emptiness as moments for direction, not mood. Explain what went wrong and how to fix it, in the interface's voice rather than a person's. Errors don't apologize, and they are never vague about what happened. An empty screen is an invitation to act.

Keep the tone conversational: plain verbs, sentence case, no filler, with tone matched to the brand and the audience. Let each written element do exactly one job.
