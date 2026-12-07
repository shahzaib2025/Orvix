const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

test('public design options survive completed-turn condensation and JSON storage', () => {
  const bundled = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '../src/components/agentActivityBounds.ts')],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' },
  });
  const context = { module: { exports: {} }, exports: {}, require, console };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const choices = {kind:'progress',id:'website-design-options',category:'agent_update',status:'completed',text:'Option A: '+ 'a'.repeat(6400)+'\nOption B: '+ 'b'.repeat(6400)+'\nSelection reason: stronger hierarchy.'};
  const activity = [choices, ...Array.from({length:50}, (_,i)=>`Tool note ${i}`)];
  const saved = JSON.parse(JSON.stringify(context.module.exports.boundActivity(activity, 600)));
  assert.equal(saved.length, activity.length, 'saved activity rows are retained while per-item text is condensed');
  assert.equal(saved.find(item=>item.id===choices.id)?.text,choices.text);
  assert.equal(context.module.exports.boundActivity(undefined),undefined);
});

test('chat renders both options outside collapsed work and thinking groups', () => {
  const {buildSync} = require('esbuild');
  const React = require('react');
  const {renderToStaticMarkup} = require('react-dom/server');
  const bundled = buildSync({entryPoints:[path.join(__dirname,'../src/components/AgentActivityTimeline.tsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'}});
  const context={module:{exports:{}},exports:{},require,console,process,Buffer,setTimeout,clearTimeout};
  context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const text='Design options and selection\n\nSELECTED — Option A, "Blast Column".\n\nFirst viewport: full-bleed black field with a large subject illustration and compact chapter rail.\n\nSection plan: the selected page develops the subject across eleven sections before the alternatives are summarized.\n\nOption A — Blast Column: one continuous vertical composition carries the subject through the page, with scroll progression tied to its changing state.\nOption B — Dossier Archive: a typographic archive presents the subject as a sequence of framed evidence plates, with in-page transitions and no pinned scenes.\nSelection reason: Option A gives the subject a continuous presence while Option B favors archival reading.\n\nSelected direction can proceed. Originality comparison was unavailable; uniqueness is not verified.';
  const html=renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline,{pending:false,items:[
    {kind:'tool',id:'brief-tool',name:'set_design_brief',detail:'Record options',status:'completed',startedAt:1},
    {kind:'progress',id:'website-design-options',category:'agent_update',text,status:'completed',startedAt:2,providerId:'provider',providerLabel:'Provider',modelId:''},
    {kind:'tool',id:'write-tool',name:'write',detail:'index.html',status:'completed',startedAt:3},
  ]}));
  assert.match(html,/Expanded option record/);
  assert.match(html,/eleven sections before the alternatives are summarized/);
  assert.match(html,/aria-label="Design options and selection"/);
  assert.match(html,/aria-label="Preview Option A/);
  assert.match(html,/aria-label="Preview Option B/);
  assert.match(html,/Selection reason/);
  assert.match(html,/agent-design-options-grid/);
  assert.doesNotMatch(html,/aria-label="Thinking from Provider"/);
  const output=path.join(__dirname,'../scratch/design-options-cards.html');
  const css=fs.readFileSync(path.join(__dirname,'../src/components/agent-workspace.css'),'utf8');
  fs.writeFileSync(output,`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#181919;font-family:Arial,sans-serif;margin:24px}main{max-width:820px;margin:auto}${css}</style><main>${html}</main>`);
});

test('ordinary agent updates cannot become a second design card', () => {
  const {buildSync} = require('esbuild');
  const React = require('react');
  const {renderToStaticMarkup} = require('react-dom/server');
  const bundled = buildSync({entryPoints:[path.join(__dirname,'../src/components/AgentActivityTimeline.tsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'}});
  const context={module:{exports:{}},exports:{},require,console,process,Buffer,setTimeout,clearTimeout};
  context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const general = 'Preliminary notes: Option A: centered authored artwork.\nOption B: narrow text rail.\nSelection reason: stronger product hierarchy.';
  const recorded = 'Selected option: A\nOption A: centered authored artwork.\nOption B: narrow text rail.\nSelection reason: stronger product hierarchy.';
  const html=renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline,{pending:false,items:[
    {kind:'tool',id:'brief-tool',name:'set_design_brief',detail:'Record options',status:'completed',startedAt:0},
    {kind:'progress',id:'step-0-commentary',category:'agent_update',text:general,status:'completed',startedAt:1,providerId:'provider',providerLabel:'Provider',modelId:''},
    {kind:'progress',id:'website-design-options',category:'agent_update',text:recorded,status:'completed',startedAt:2,providerId:'provider',providerLabel:'Provider',modelId:''}
  ]}));
  assert.equal((html.match(/aria-label="Design options and selection"/g)||[]).length,1);
});

test('a report suppresses duplicate option cards when the recorded design card is present', () => {
  const {buildSync} = require('esbuild');
  const React = require('react');
  const {renderToStaticMarkup} = require('react-dom/server');
  const bundled = buildSync({entryPoints:[path.join(__dirname,'../src/components/AgentReport.tsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'}});
  const context={module:{exports:{}},exports:{},require,console,process,Buffer,setTimeout,clearTimeout};
  context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const text = 'Option A: centered authored artwork.\nOption B: narrow text rail.\nSelection reason: stronger product hierarchy.';
  const plain=renderToStaticMarkup(React.createElement(context.module.exports.default,{text,suppressDesignOptions:true}));
  assert.doesNotMatch(plain,/Design options and selection/);
});

test('option parsing supports reversed order and keeps unstructured historical briefs intact', () => {
  const {buildSync}=require('esbuild');
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/designOptionsPresentation.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const context={module:{exports:{}},exports:{}};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const parse=context.module.exports.designOptionsPresentation;
  const result=parse('SELECTED — Option B: product fills the screen.\nOption A — not for construction: editorial split.\nSelection reason: clear product focus.\n\nRevision needed before building. This proposal is not cleared for construction.');
  assert.equal(result.selected,'B');
  assert.equal(result.options[0].label,'A');assert.equal(result.options[1].label,'B');
  assert.equal(result.reason,'clear product focus.');
  assert.match(result.status,/Revision needed/);
  assert.equal(parse('Chosen composition, no separately recorded alternatives.'),null);
  assert.equal(parse('Option A: hero only, other option missing.'),null);

  const legacyComparison=parse([
    'Option A: A media-led composition foregrounds the product.',
    'Option B: A typographic composition foregrounds the product story.',
    'Structural & Conceptual Difference: A uses product evidence first; B leads with the visitor problem.',
    'Selected option: B',
    'Selection reason: B explains the product value before asking visitors to explore it.'
  ].join('\n'));
  assert.ok(legacyComparison);
  assert.doesNotMatch(legacyComparison.options[1].body,/Structural & Conceptual Difference/,'legacy comparison prose must not leak into Option B');
  assert.match(legacyComparison.reason,/Structural difference: A uses product evidence first; B leads with the visitor problem\./,'the comparison remains visible alongside the selection reason');
});

test('long selected blueprint still publishes two card-ready options from its later A/B summaries', async () => {
  const { createDesignReview } = require('../electron/agent/design-review.cjs');
  const { buildSync } = require('esbuild');
  const events=[];
  const review=createDesignReview({enabled:true,profile:'max',mode:'off',brief:'Create a new website about Godzilla.',
    evidence:{record:()=>({id:'options-evidence'})},emit:event=>events.push(event),signal:new AbortController().signal});
  const storyboard=[
    'SELECTED - Option A, "Blast Column".',
    'First viewport: full-bleed black field, the subject fills the right side and the title occupies the left.',
    'Section plan: the detailed selected blueprint contains eleven sections before the two alternatives.',
    'Option A - Blast Column:',
    'design name: Blast Column',
    'design description: One continuous vertical composition ties the subject to page progression.',
    'Hero: full-bleed black field, subject right, title left, action below.',
    '2nd section: evidence chapter with the authored figure evolving.',
    '3rd section: finale chapter with the figure settling into the archive.',
    'Option B - Dossier Archive:',
    'design name: Dossier Archive',
    'design description: A typographic archive presents the subject through framed evidence plates.',
    'Hero: indexed dossier rail beside full-height imagery.',
    '2nd section: evidence plates stacked in an inspectable index.',
    '3rd section: cross-referenced case files with a closing summary.',
    'Selection reason: Option A gives the subject a continuous presence; Option B favors archival reading.'
  ].join('\n');
  review.assertConstruction('read_agent_skill', { id: 'website_layout_options' });
  await review.setBrief({audience:'Film fans',primary_action:'Explore the exhibit',direction:'A cinematic subject-led exhibit',signature:'One evolving subject',responsive:'Stack the title and subject on mobile',motion:'The authored subject drawing evolves with scroll; the alternative uses a different text-led treatment.',storyboard});
  const update=events.find(event=>event.progressId==='website-design-options');
  assert.ok(update);
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/designOptionsPresentation.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const context={module:{exports:{}},exports:{}};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const presentation=context.module.exports.designOptionsPresentation(update.text);
  assert.ok(presentation,'published update must be parsed as comparison cards');
  assert.equal(presentation.selected,'A');
  assert.match(presentation.options[0].body,/continuous vertical composition/);
  assert.match(presentation.options[1].body,/framed evidence plates/);
});

test('options with italic trailing annotations like *(not for construction)* parse cleanly in final completed mode', () => {
  const { buildSync } = require('esbuild');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const context = { module: { exports: {} }, exports: {} }; context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  const text = [
    'Design options and selection',
    '',
    'Selected option: A',
    '',
    '**Option A — Plate & Knockout**',
    'The first viewport is one interlocking composition, not a text column beside a picture.',
    '',
    '**Option B — The Ledger** *(not for construction)*',
    'No hero image at all. The first viewport is a full-height catalogue index.',
    '',
    '**Selection reason:** A and B differ in first-viewport geometry.',
    '',
    '**Selected blueprint**',
    '',
    '| # | Section | Composition | Motion / readable state |',
    '| --- | --- | --- | --- |',
    '| 1 | Hero | 12-col paper grid | Plate develops |',
    '',
    'Selected direction can proceed. It differs from the recent designs compared.'
  ].join('\n');

  const result = parse(text, false);
  assert.ok(result, 'must parse in completed non-streaming mode');
  assert.equal(result.selected, 'A');
  assert.equal(result.options[0].title, 'Plate & Knockout');
  assert.equal(result.options[1].title, 'The Ledger');
  assert.match(result.options[0].body, /interlocking composition/);
  assert.match(result.options[1].body, /catalogue index/);
  assert.match(result.reason, /A and B differ/);
  assert.match(result.status, /Selected direction can proceed/);
  assert.ok(result.afterText, 'afterText must be preserved for trailing blueprint table');
  assert.match(result.afterText, /Selected blueprint/);
  assert.match(result.afterText, /Plate develops/);
});

test('trailing selection announcements do not erase Option A body or leave sections null', () => {
  const { buildSync } = require('esbuild');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const context = { module: { exports: {} }, exports: {} }; context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  const text = [
    '### Option A: Clean Grid',
    'Section 1: Hero with bold typography and primary action.',
    'Section 2: Interactive Bento Grid showcasing product features.',
    'Section 3: Testimonial slider with social proof.',
    '',
    '### Option B: Cinematic Story',
    'Section 1: Full-bleed video hero with ambient sound.',
    'Section 2: Narrative scroll track detailing history.',
    'Section 3: Interactive timeline of milestones.',
    '',
    '**SELECTED: Option A**',
    'Selection reason: Option A provides cleaner readability and higher conversion focus.'
  ].join('\n');

  const result = parse(text, false);
  assert.ok(result, 'must parse trailing selection announcement');
  assert.equal(result.selected, 'A');
  assert.equal(result.options[0].title, 'Clean Grid');
  assert.equal(result.options[1].title, 'Cinematic Story');
  assert.ok(result.options[0].body.length > 50, 'Option A body must not be empty');
  assert.ok(result.options[1].body.length > 50, 'Option B body must not be empty');
  assert.match(result.options[0].body, /Interactive Bento Grid/);
  assert.match(result.options[1].body, /Interactive timeline/);
  assert.match(result.reason, /cleaner readability/);
});

test('possessive option mentions in the reason do not hijack Option B', () => {
  const { buildSync } = require('esbuild');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const context = { module: { exports: {} }, exports: {} }; context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  const text = [
    'Design options and selection',
    '',
    'Selected option: A',
    '',
    'Option A (SELECTED): Soilless Particle Stage. Hero with kinetic headline and canvas particle field of soilless granules drifting into a seedling silhouette.',
    '',
    'Option B (not for construction): Agricultural Dashboard. Hero with dense data-forward layout, stats and interactive product cards with Flip transitions.',
    '',
    'Selection reason: Option A\'s particle-field motion represents the soilless medium itself. Option B\'s dashboard approach is more generic. Trade-off: more JS.',
    '',
    'Selected layout blueprint: hero split; sections field, products, contact; mobile stacked.',
    '',
    'Selected direction can proceed.'
  ].join('\n');

  const result = parse(text, false);
  assert.ok(result, 'must parse card with possessive mentions');
  assert.equal(result.selected, 'A');
  assert.match(result.options[1].body, /Agricultural Dashboard/);
  assert.doesNotMatch(result.options[1].title ?? '', /dashboard approach is more generic/);
  assert.match(result.reason, /Option B's dashboard approach is more generic/);
});

test('design heading synonyms and inline prose phrases parse without collision or truncation', () => {
  const { buildSync } = require('esbuild');
  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const context = { module: { exports: {} }, exports: {} }; context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  const text = [
    '### Design A: Technical Architecture',
    '- Uses the selected layout style for consistent card padding and inner light.',
    '- The layout blueprint balances density with white space.',
    '- Section 3: Data matrix with filtering controls.',
    '',
    '### Approach B: Visual Showcase',
    '- Full bleed photography with minimal copy.',
    '- Section 3: Lightbox gallery.',
    '',
    'Selected option: A',
    'Selection reason: Design A fits the technical audience better.'
  ].join('\n');

  const result = parse(text, false);
  assert.ok(result, 'must recognize Design A / Approach B synonyms');
  assert.equal(result.selected, 'A');
  assert.equal(result.options[0].title, 'Technical Architecture');
  assert.equal(result.options[1].title, 'Visual Showcase');
  assert.match(result.options[0].body, /Data matrix with filtering controls/);
  assert.match(result.options[1].body, /Lightbox gallery/);
  assert.match(result.reason, /technical audience/);
});

test('storyboard exceeding 12,000 characters preserves both options completely in set_design_brief', async () => {
  const { createDesignReview } = require('../electron/agent/design-review.cjs');
  const { buildSync } = require('esbuild');
  const events = [];
  const review = createDesignReview({
    enabled: true, profile: 'max', mode: 'off', brief: 'Build an extensive architectural portfolio website.',
    evidence: { record: () => ({ id: 'opt-ev' }) }, emit: event => events.push(event), signal: new AbortController().signal
  });

  const longOptionA = 'design name: Modern Monolith\ndesign description: A spatial portfolio with authored layering.\nHero: Section 1: Hero view.\n2nd section: gallery chapter with spatial depth.\n3rd section: archive chapter with authored plates.\n' + 'Detailed section specification with spatial depth and authored layering across hero, gallery and archive chapters. '.repeat(50);
  const longOptionB = 'design name: Archival Ledger\ndesign description: An archival portfolio with plate-led evidence.\nHero: Section 1: Alternative view.\n2nd section: index and ledger chapter.\n3rd section: plate chapter with archival cross-references.\n' + 'Detailed section specification with archival elegance across index, plate and ledger chapters. '.repeat(50);
  const longBlueprint = '### Selected Layout Blueprint\n' + 'Detailed blueprint implementation notes. '.repeat(60);

  const storyboard = [
    '### Option A: Modern Monolith',
    longOptionA,
    '',
    '### Option B: Archival Ledger',
    longOptionB,
    '',
    '**SELECTED: Option A**',
    'Selection reason: Option A achieves better monumental hierarchy.',
    '',
    longBlueprint
  ].join('\n');

  assert.ok(storyboard.length > 5000, 'storyboard must exceed 5000 characters for test');

  review.assertConstruction('read_agent_skill', { id: 'website_layout_options' });
  await review.setBrief({
    audience: 'Architects', primary_action: 'View projects', direction: 'Monumental minimalism',
    signature: 'Monolithic typography', responsive: 'Single column flow',
    motion: 'A measured architectural reveal with authored depth layers and a distinct text treatment.', storyboard
  });

  const update = events.find(event => event.progressId === 'website-design-options');
  assert.ok(update, 'must emit website-design-options progress');

  const bundled = buildSync({ entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const context = { module: { exports: {} }, exports: {} }; context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const presentation = context.module.exports.designOptionsPresentation(update.text);

  assert.ok(presentation, 'must parse published long option update');
  assert.equal(presentation.selected, 'A');
  assert.match(presentation.options[0].body, /Detailed section specification with spatial depth/);
  assert.match(presentation.options[1].body, /Detailed section specification with archival elegance/);
  assert.ok(presentation.options[0].body.length > 200, 'Option A must not be empty or truncated');
  assert.ok(presentation.options[1].body.length > 200, 'Option B must not be empty or truncated');
});

test('a thin opposing option still renders a two-option card instead of vanishing', () => {
  const {buildSync}=require('esbuild');
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/designOptionsPresentation.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const context={module:{exports:{}},exports:{}};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const parse=context.module.exports.designOptionsPresentation;
  const result=parse('Design options and selection\n\nSelected option: A\n\nOption A — Skyline beds with planters and a harvest ledger.\n\nOption B — Tower.\n\nSelected: Option A\n\nSelected direction can proceed.');
  assert.ok(result);
  assert.equal(result.selected,'A');
  assert.equal(result.options.length,2);
  assert.match([result.options[0].title,result.options[0].body].filter(Boolean).join(' '),/harvest ledger/);
});

test('option labels without real descriptions do not render a design card', () => {
  const {buildSync}=require('esbuild');
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/designOptionsPresentation.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const context={module:{exports:{}},exports:{}};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const parse=context.module.exports.designOptionsPresentation;
  const text='Design options and selection Option A / Option B / Selected: A / blueprint / motion via set_design_brief. A workspace with zero files is expected.';
  assert.equal(parse(text), null);
  const {buildSync:buildTimeline}=require('esbuild');
  const React=require('react');
  const {renderToStaticMarkup}=require('react-dom/server');
  const timeline=buildTimeline({entryPoints:[path.join(__dirname,'../src/components/AgentActivityTimeline.tsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'}});
  const timelineContext={module:{exports:{}},exports:{},require,console,process,Buffer,setTimeout,clearTimeout};timelineContext.exports=timelineContext.module.exports;
  vm.runInNewContext(timeline.outputFiles[0].text,timelineContext);
  const html=renderToStaticMarkup(React.createElement(timelineContext.module.exports.AgentActivityTimeline,{pending:false,items:[{kind:'progress',id:'website-design-options',category:'agent_update',text,status:'completed',startedAt:1,providerId:'p',providerLabel:'P',modelId:''}]}));
  assert.doesNotMatch(html,/aria-label="Design options and selection"/);
});

test('the live card shows the selected layout blueprint, not only the options', () => {
  const {buildSync}=require('esbuild');
  const React=require('react');
  const {renderToStaticMarkup}=require('react-dom/server');
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/AgentActivityTimeline.tsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'}});
  const context={module:{exports:{}},exports:{},require,console,process,Buffer,setTimeout,clearTimeout};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const text='Design options and selection\n\nSelected option: A\n\nOption A — Skyline beds with planters.\n\nOption B — Vertical tower of herb grids.\n\nSelection reason: A fits the flat roof.\n\nSelected layout blueprint: hero split; sections beds, calendar, visits; mobile stacked.\n\nSelected direction can proceed.';
  const html=renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline,{pending:false,items:[
    {kind:'progress',id:'website-design-options',category:'agent_update',text,status:'completed',startedAt:1,providerId:'p',providerLabel:'P',modelId:''}
  ]}));
  assert.match(html,/Selected layout blueprint/);
  assert.match(html,/hero split; sections beds, calendar, visits/);
});

test('consecutive duplicate agent_update progress items collapse into a single visible element in the timeline', () => {
  const { buildSync } = require('esbuild');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentActivityTimeline.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: { '.css': 'empty' }
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer, setTimeout, clearTimeout };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);

  const duplicatePhrase = "Let me research free models available in OpenCode now.";
  const items = [
    { kind: 'progress', id: 'step-0-commentary', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 1, providerId: 'p', providerLabel: 'P', modelId: '' },
    { kind: 'progress', id: 'step-0-agent-update', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 2, providerId: 'p', providerLabel: 'P', modelId: '' },
    { kind: 'tool', id: 'tool-1', name: 'web_search', detail: 'opencode free models', status: 'completed', startedAt: 3 }
  ];

  const html = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items
  }));

  const occurrences = (html.match(new RegExp(duplicatePhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  assert.equal(occurrences, 1, 'Duplicate phrase must only be rendered once in the activity timeline');

  // Test across intervening tool
  const toolSeparatedItems = [
    { kind: 'progress', id: 'p1', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 1, providerId: 'p', providerLabel: 'P', modelId: '' },
    { kind: 'tool', id: 't1', name: 'web_search', detail: 'opencode free models', status: 'completed', startedAt: 2 },
    { kind: 'progress', id: 'p2', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 3, providerId: 'p', providerLabel: 'P', modelId: '' }
  ];
  const toolHtml = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items: toolSeparatedItems
  }));
  const toolOccurrences = (toolHtml.match(new RegExp(duplicatePhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  assert.equal(toolOccurrences, 1, 'Duplicate phrase separated by a tool must collapse to a single render');

  // Test across intervening inactive waiting item
  const waitingSeparatedItems = [
    { kind: 'tool', id: 't1', name: 'web_search', detail: 'opencode free models', status: 'completed', startedAt: 1 },
    { kind: 'progress', id: 'p1', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 2, providerId: 'p', providerLabel: 'P', modelId: '' },
    { kind: 'progress', id: 'wait', category: 'waiting', text: '', status: 'completed', startedAt: 2.5, providerId: 'p', providerLabel: 'P', modelId: '' },
    { kind: 'progress', id: 'p2', category: 'agent_update', text: duplicatePhrase, status: 'completed', startedAt: 3, providerId: 'p', providerLabel: 'P', modelId: '' }
  ];
  const waitingHtml = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items: waitingSeparatedItems
  }));
  const waitingOccurrences = (waitingHtml.match(new RegExp(duplicatePhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
  assert.equal(waitingOccurrences, 1, 'Duplicate phrase separated by an inactive waiting item must collapse to a single render');
});

test('option B body does not leak into afterText when options terminate without blueprint', () => {
  const {buildSync}=require('esbuild');
  const bundled=buildSync({entryPoints:[path.join(__dirname,'../src/components/designOptionsPresentation.ts')],bundle:true,write:false,platform:'node',format:'cjs'});
  const context={module:{exports:{}},exports:{}};context.exports=context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text,context);
  const parse=context.module.exports.designOptionsPresentation;

  // Case 1: Plain A and B with no trailing sections
  const input1 = `### Option A: Grid Layout
A high density grid showcasing portfolio items.

### Option B: Story Stream
An editorial narrative with vertical scroll and fluid photography.`;

  const res1 = parse(input1);
  assert.equal(res1.options[0].body, 'A high density grid showcasing portfolio items.');
  assert.equal(res1.options[1].body, 'An editorial narrative with vertical scroll and fluid photography.');
  assert.equal(res1.afterText, undefined, 'Option B body must not leak into afterText');

  // Case 2: Trailing text that genuinely belongs after the options
  const input2 = `### Option A: Minimal White
Clean typography on stark white background.

### Option B: Bold Dark
High contrast dark mode with neon accents.

Next steps: We will proceed with generating wireframes.`;

  const res2 = parse(input2);
  assert.equal(res2.options[0].body, 'Clean typography on stark white background.');
  assert.equal(res2.options[1].body, 'High contrast dark mode with neon accents.');
  assert.equal(res2.afterText, 'Next steps: We will proceed with generating wireframes.', 'Legitimate afterText must be preserved');
});

