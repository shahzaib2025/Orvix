// Local conservative routing. No provider call, workspace scan, or permission change.
// Relevance may only narrow what authorization allows, and both decisions read the
// same parse so they cannot disagree about what the human asked for.
const skills = require('./skill-library.cjs');
const { isReportOnlySteer } = require('./steer-policy.cjs');
const { taskTechnicalSkills } = require('./skill-policy.cjs');
const { parseRequestFacts, websiteIds, ACTION_VERB, IMPLEMENTATION_VERB } = require('./request-facts.cjs');
const { freshWebsite, isFunctionalSystemRequest } = require('./design-diversity.cjs');

const ACTION = new RegExp('\\b' + ACTION_VERB + '\\b', 'i');
const IMPLEMENTATION = new RegExp('\\b' + IMPLEMENTATION_VERB + '\\b', 'i');

function selectTaskSkills(request, { previousRequest = '', designProfile = 'normal', policy } = {}) {
  const raw = String(request ?? '');
  const facts = parseRequestFacts(raw);
  if (isReportOnlySteer(raw) || /^(?:stop|cancel|pause)(?:\s+(?:now|the task|work))?[.!\s]*$/i.test(raw.trim())) return [];
  // "Do not use any skills" is an authorization decision the router must honour.
  if (facts.revokeAll) return [];
  // Conflicting creative profiles need clarification, not a silent auto-load.
  if (facts.conflict) return [];
  const continuation = /^(?:please\s+)?(?:continue|resume|finish|complete|keep going|carry on|proceed)\b/i.test(facts.text.trim())
    || /^(?:please\s+)?(?:fix|improve|test|check|adjust|update)\s+(?:it|this|that)\b/i.test(facts.text.trim());
  const previousFacts = continuation ? parseRequestFacts(previousRequest) : null;
  const text = continuation ? previousFacts.text + '\n' + facts.text : facts.text;
  // Prohibited actions are masked so a negation cannot trigger inference, while
  // subject nouns in the same clause still count ("do not build a website, but
  // plan two layout options" keeps "website" as subject matter).
  const inference = continuation ? previousFacts.inferenceText + '\n' + facts.inferenceText : facts.inferenceText;
  // Planning restrictions also contain verbs such as create/test. Do not let
  // those prohibited actions activate implementation workflows. A subsequent
  // authorized build or check of an existing page still needs its own guides.
  const affirmative = text.replace(/\b(?:do not|don['’]?t|never)\s+[^.!?;\n]*?(?=\b(?:but|however|then)\b|[.!?;\n]|$)/gi, ' ');
  const followOnWork = /\b(?:then|afterwards?|next)\s+(?:please\s+)?(?:build|implement|code|create)\b/i.test(affirmative)
    || /\b(?:test|verify|preview|inspect|check)\b[^.!?;\n]{0,45}\b(?:existing|current|built|live|rendered)\b[^.!?;\n]{0,30}\b(?:website|webpage|page|hero|browser)\b/i.test(affirmative);
  const optionsOnly = !followOnWork && /\b(?:website|webpage|landing\s+page|hero)\b/i.test(text)
    && /\b(?:options|directions|concepts|blueprint)\b/i.test(text)
    && /\b(?:options|directions|concepts|blueprint)(?:\s+and\s+(?:a\s+)?plan)?\s+only\b|\bonly\s+(?:provide|give|show|return|develop|plan)\b[^.!?\n]{0,60}\b(?:options|directions|concepts|blueprint)\b|\b(?:do not|don['’]?t)\s+(?:build|implement|code)\b|\b(?:do not|don['’]?t)\s+create\s+(?:(?:a|an|the|any|new|actual|real)\s+){0,3}(?:website|webpage|landing\s+page|hero|project\s+files)\b|\b(?:no code|without coding)\b/i.test(text);
  const chosen = new Map();
  const add = (id, reason) => chosen.set(id, { id, reason });
  const action = ACTION.test(inference);
  const instructionLookup = /\b(?:read|list|explain)\b.{0,60}\b(?:skills?|instructions|catalog)\b/i.test(text) && !/\b(?:implement|repair|build|create|refine)\b/i.test(text);
  if (instructionLookup) return [];
  if (action && !instructionLookup) {
    if (/\b(?:mermaid|diagrams?|flowcharts?|sequence diagram|interactive (?:visual|simulation|explanation)|visualize)\b/i.test(inference)
      && !/\b(?:don't|do not|without|skip|no)\s+(?:a\s+|any\s+)?(?:diagrams?|flowcharts?|visualizations?)\b/i.test(inference)) {
      add('diagrams', 'The request benefits from an inline diagram or interactive visual explanation.');
    }
    const projectTarget = /\b(?:code|file|source|function|component|app|website|webpage|site|standalone\s+hero|hero\s+section|program|feature|bug|behavior|script|project|api|module|screen|layout|skills?|registry|tool|database|migration|style|interface|repository|repo)\b/i.test(text);
    // "check the config" is not a project test just because an earlier clause
    // said "bug_repair skill"; the skill noun must not become the target.
    const testingTarget = /\b(?:code|file|source|function|component|app|website|webpage|site|standalone\s+hero|hero\s+section|program|feature|bug|behavior|script|project|api|module|screen|layout|registry|tool|database|migration|style|interface|repository|repo)\b/i.test(text);
    const implementation = IMPLEMENTATION.test(inference) && projectTarget;
    const testingRequest = /\b(?:test|verify|check)\b/i.test(inference) && testingTarget;
    const changeReviewRequest = /\b(?:review|inspect|audit)\b/i.test(inference) && /\b(?:changes?|diff|patch|commit|pull request|code|source|files?)\b/i.test(inference);
    if (implementation && !optionsOnly) {
      add('change_review', 'The request changes project code and benefits from a focused review of the actual edits before handoff.');
      add('project_testing', 'The request changes project behavior and benefits from the smallest relevant project check.');
    } else if (testingRequest && !optionsOnly) add('project_testing', 'The request asks to test or verify a project outcome.');
    if (changeReviewRequest && !optionsOnly) add('change_review', 'The request asks for a review of actual project changes.');
    const frontend = /\b(?:website|webpage|web\s+page|landing\s+page|standalone\s+hero|hero\s+(?:section|layout)|frontend|front.end|user\s+interface|graphical\s+interface|ui|browser|html|css|responsive|viewport|canvas|form|button|modal|navigation)\b/i.test(text);
    const svgWork = /\b(?:inline\s+svg|svg(?:\s+(?:icon|illustration|scene|animation|art|asset|diagram|logo))?|vector\s+(?:illustration|art|graphic|scene|asset)|authored\s+svg|hand-drawn\s+svg|icon\s+set|icon\s+family|animated\s+(?:svg|illustration|scene)|svg\s+motion)\b/i.test(text);
    const publicationWork = /\b(?:publication|pdf\s+(?:report|brief|document|deck|layout)|printable\s+(?:document|report|brief|sheet|html)|multi-?page\s+(?:pdf|report|document|brief|publication)|executive\s+(?:brief|report)|a4\s+(?:page|pdf|document|layout|sheet)|white\s*paper|annual\s+report|brochure|newsletter)\b/i.test(text)
      && !/\b(?:don['’]?t|do\s+not|without|skip|no)\s+(?:a\s+|any\s+)?(?:publication|pdf|printable)\b/i.test(inference);
    const defect = /\b(?:repair|fix|debug|diagnose|bug|broken|failure|crash|regression|not working|not rendering|overflow|blocked|incorrect|error)\b/i.test(inference);
    // Functional data tools (Excel-style grid, charts dashboard) are a separate
    // MAX track from marketing websites, even when the human says "website for
    // excel use". They get the app/system skill, never the website competition.
    const appSystemBuild = !defect && isFunctionalSystemRequest(inference) && /\b(?:create|build|make|design|develop|implement)\b/i.test(inference);
    if (appSystemBuild) add('browser_verification', 'The functional tool renders in the browser and needs observable verification.');
    if (defect) add('bug_repair', 'The request asks to investigate or repair an observed failure.');
    if (/\brefactor(?:ing)?\b|\b(?:restructure|rename)\b.{0,50}\b(?:code|function|class|module|symbol)\b/i.test(inference)) add('refactor', 'The request changes code structure or symbols while preserving behavior.');
    if (frontend && !optionsOnly) add('browser_verification', 'The request involves browser presentation or an observable frontend behavior.');
    if (svgWork && !optionsOnly) add('svg_authoring', 'The request needs deliberate SVG scene construction, motion, responsive crop, or deterministic SVG validation.');
    if (publicationWork && !optionsOnly) add('publication_designer', 'The request designs or generates a paginated HTML/PDF publication, executive brief, or printable document.');
    const freshDesign = frontend && /\b(?:create|build|make|design|redesign|restyle)\b/i.test(inference) && !defect;
    const optionPlanning = frontend && (
      /\b(?:plan|develop|propose|compare|show|create|make|give|provide|draft|explore)\b/i.test(inference)
      && /\b(?:design|layout|website|webpage|hero|landing\s+page|ui|look|style)\s+(?:options|directions|concepts|alternatives|drafts)\b/i.test(inference)
      || /\b(?:draft|alternative|different)\s+(?:options|designs|layouts|directions)\b/i.test(inference)
      || /\boptions\s+(?:for|of)\s+(?:the\s+)?(?:design|layout|website|webpage|hero|section)\b/i.test(inference)
    );
    const redesignRequest = frontend && !defect && (
      /\b(?:redesign|restyle|auto\s*change)\b/i.test(inference)
      || /\b(?:change|switch|try)\s+(?:the\s+|a\s+|another\s+|different\s+)?(?:design|layout|theme|look|ui|hero)\b/i.test(inference)
      || /\bnew\s+(?:design|layout|look|hero)\b/i.test(inference)
    ) && !/\b(?:only|just)\s+(?:(?:a|the|this)\s+)?(?:button|label|copy|text|color|link|padding|margin|font|icon)\b/i.test(inference);
    if (!defect && designProfile === 'max' && !appSystemBuild && (freshWebsite(inference) || optionPlanning || redesignRequest))
      add('website_layout_options', 'Develop credible spatial alternatives and a concrete selected layout without expanding the requested scope. This competition exists only under website MAX; app/system builds never use it.');
    const fullWebsite = freshWebsite(inference) && !/\b(?:standalone\s+(?:website\s+)?hero|website\s+hero|hero\s+only|hero\s+section\s+only)\b/i.test(inference);
    if (!defect && designProfile === 'max' && fullWebsite) {
      add('website_full_architecture', 'Provide the master content-purpose planning, narrative progression, and global contracts for a brand-new website created from scratch.');
      add('website_motion_max', 'Provide the shared MAX motion contract and route to the matching GSAP, ScrollTrigger and Lenis guides before motion implementation.');
    }
    const visual = frontend && /\b(?:premium|attractive|dull|composition|typography|visual|critique|polish|redesign|restyle|design quality)\b/i.test(inference);
    const targetedRepair = defect && !/\b(?:full|complete|total|entire|whole)\s+(?:redesign|rebuild|overhaul)\b/i.test(inference);
    if (appSystemBuild && designProfile === 'max') {
      add('visual_composition', 'The functional tool needs clear information density and hierarchy.');
    }
    const appNouns = /\b(?:dashboard|admin(?:\s+panel)?|control\s+panel|crud|inventory|booking|analytics|portal|application|system|tool|interface|spreadsheet|excel|chart|table|grid|tracker|manager)\b/i.test(inference);
    const visualAppNouns = /\b(?:dashboard|admin|control\s+panel|crud|inventory|booking|portal|spreadsheet|excel|chart|table|grid|tracker|manager|interface|ui|screen|app)\b/i.test(inference);
    // Medium is general-purpose: a functional UI build still gets Medium craft
    // instead of falling through to plain engineering. CLI/backend work stays
    // engineering-only because it has no visual app noun.
    const mediumVisualApp = !defect && designProfile === 'medium' && !optionsOnly
      && /\b(?:create|build|make|design|develop|implement)\b/i.test(inference)
      && (appSystemBuild || (appNouns && visualAppNouns));
    if (mediumVisualApp) {
      add('browser_verification', 'The functional tool renders in the browser and needs observable verification.');
      add('visual_composition', 'The functional tool needs clear information density and hierarchy.');
      add('website_design_medium', 'Use the selected Medium profile craft for this functional UI build.');
    }
    const appBuild = !defect && designProfile === 'app' && !optionsOnly
      && /\b(?:create|build|make|design|develop|implement)\b/i.test(inference)
      && (appSystemBuild || frontend || appNouns);
    if (appBuild) {
      add('browser_verification', 'The functional tool renders in the browser and needs observable verification.');
      add('visual_composition', 'The functional tool needs clear information density and hierarchy.');
      add('app_design_max', 'Use the MAX app/system track for this functional build, not the marketing website track.');
    } else if (!appSystemBuild && (freshDesign || (visual && !targetedRepair) || optionPlanning || redesignRequest)) {
      add('visual_composition', 'The request creates or assesses a visual composition.');
      if (designProfile === 'max') add('design_language', 'Apply bold composable art direction and anti-slop rules for MAX visual quality.');
      if (designProfile !== 'none') add(designProfile === 'app' ? 'app_design_max' : designProfile === 'max' ? 'website_design_max' : designProfile === 'medium' ? 'website_design_medium' : 'website_design', 'Use the selected design profile for this visual request.');
    }
    if (/\b(?:research|deep\s+research|look up|search online|search the web|latest|official documentation|investigate|ecosystem|trade-?offs?)\b/i.test(inference)
      || /\bcompare\b.{0,70}\b(?:providers?|models?|libraries|frameworks?|products?|apis?|tools?|options|architectures?)\b/i.test(inference)
        && !/\b(?:screenshots?|designs?|files?|outputs?)\b/i.test(inference)) add('research', 'The request needs deep research or external technical source evidence.');
    const verbs = inference.match(/\b(?:repair|fix|build|create|implement|extend|verify|write|run|test|refactor)\b/gi) ?? [];
    if (/\b(?:dependent|deliverables|multi.step|several|multiple|ambiguous|unclear|workflow|resume)\b|\bremaining\s+(?:work|tasks|steps|deliverables|requirements)\b/i.test(inference)
      || /\b(?:then|after)\b/i.test(inference) && verbs.length > 1
      || /\b(?:full|complete|whole)\s+(?:website|application|app|system)\b/i.test(inference)) add('task_planning', 'The request has dependent deliverables, material ambiguity, or resumed work.');
    for (const id of taskTechnicalSkills(text)) add(id, 'The request explicitly requires 3D or external 3D asset engineering.');
  }
  // Explicit grants and prohibitions come from the shared parse, not a second regex pass.
  for (const id of facts.literalIds) add(id, 'The human explicitly requested this registered skill.');
  for (const id of facts.revokedIds) chosen.delete(id);
  if (facts.revokeWebsite) for (const id of [...chosen.keys()]) if (websiteIds.has(id)) chosen.delete(id);
  const available = new Set(skills.selectedSkills({ designProfile, policy }).map(s => s.id));
  return [...chosen.values()].filter(item => available.has(item.id));
}

function prepareTaskSkills({ request, previousRequest, designProfile, policy, existing = [], evidence, taskId, requestId, emit = () => {} }) {
  const full = selectTaskSkills(request, { previousRequest, designProfile, policy });
  // Autonomous JIT: the harness never pushes heuristic skill content. Only a
  // skill the human explicitly named (or one already read this task and carried
  // in `existing`) is loaded here. Everything else stays as catalog metadata so
  // the model discovers it and reads it on its own with read_skill.
  const facts = parseRequestFacts(request);
  const granted = policy && typeof policy.snapshot === 'function' ? policy.snapshot().explicitIds ?? [] : [];
  const explicit = new Set([...granted, ...facts.directIds, ...facts.literalIds]);
  const resumed = new Set(existing.map(skill => skill.id));
  const selection = full.filter(item => explicit.has(item.id) || resumed.has(item.id));
  const loaded = [], failures = [];
  for (const item of selection) {
    try {
      const skill = skills.readSkill(item.id);
      const previous = existing.find(s => s.id === item.id && s.contentHash === skill.contentHash && s.evidenceId);
      let evidenceId = previous?.evidenceId;
      if (!evidenceId) {
        const output = JSON.stringify(skill);
        evidenceId = evidence.record(taskId, requestId, { kind:'tool', name:'read_skill', input:{id:item.id}, failed:false, selectionReason:item.reason }, output).id;
      }
      loaded.push({...skill,evidenceId});
      item.status = previous ? 'reused' : 'loaded'; item.contentHash=skill.contentHash; item.evidenceId=evidenceId;
    } catch(error) {
      item.status='failed';item.error=error.message;failures.push(item);
      item.failedEvidenceId=evidence.record(taskId,requestId,{kind:'tool',name:'read_skill',input:{id:item.id},failed:true,selectionReason:item.reason},error.message).id;
      emit({type:'activity',message:error.message});
    }
  }
  if (selection.length) evidence.record(taskId, requestId, {kind:'skill_selection',name:'automatic_skill_selection'}, JSON.stringify(selection));
  const text = selection.length ? '\nAutomatic skills for the current request (locally read; earlier automatic selections are superseded):\n'
    + JSON.stringify(selection) + skills.loadedSkillContext(loaded,{designProfile}) : '';
  return { selection, loaded, failures, text };
}
module.exports={selectTaskSkills,prepareTaskSkills};
