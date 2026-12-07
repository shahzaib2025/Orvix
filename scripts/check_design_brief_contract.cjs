const test = require('node:test');
const assert = require('node:assert/strict');
const { createDesignReview } = require('../electron/agent/design-review.cjs');

const storyboard = [
  'Option A:',
  'design name: Skyline Beds',
  'design description: centered authored artwork above the headline and action, with a calm reading column.',
  'Hero: centered artwork above headline and action; mobile stacks artwork, copy, action.',
  '2nd section: ordered reading column that keeps the reservation action visible.',
  '3rd section: supporting product story with calm evidence.',
  '',
  'Option B (not for construction):',
  'design name: Margin Rail',
  'design description: A narrow text rail beside a full-height photograph.',
  'Hero: text rail left, full-height photograph right; mobile stacks photograph, copy, action.',
  '2nd section: captions docked to each chapter.',
  '3rd section: fixed index running down the margin.',
  '',
  'Selected: Option A',
  'Selection reason: A gives the product a stronger reading hierarchy, while B sacrifices headline clarity to the rail.',
  'Selected layout blueprint: first viewport, ordered sections and mobile order.'
].join('\n');

const base = {
  audience: 'Visitors',
  primary_action: 'Explore',
  direction: 'Centered authored artwork',
  signature: 'Product first',
  responsive: 'Stacked on mobile',
  motion: 'A restrained product reveal with one authored artwork layer and settled text.',
  storyboard
};

function fixture() {
  const events = [];
  const design = createDesignReview({
    enabled: true,
    brief: 'Create a new website',
    profile: 'max',
    mode: 'off',
    evidence: { record: () => ({ id: `evidence-${events.length}` }) },
    emit: event => events.push(event),
    signal: new AbortController().signal
  });
  return { design, events };
}

// Mirrors the engine path: an explicit read_agent_skill tool call transits
// design.assertConstruction, which is where the brief loop records it.
function readSkill(design, id = 'website_layout_options') {
  design.assertConstruction('read_agent_skill', { id });
}

// Test-only helper: upgrade legacy prose options to the required structured
// labels while preserving each fixture's selection and reason text.
function withStructuredOptions(text) {
  const normalized = String(text)
    .replace(/(Selected:\s*)?\s+(Option\s*[AB]\b)(?=\s*(?:\([^)]*\)\s*)?[:\u2013\u2014-])/gi, (match, selected, option) => selected ? selected + option : '\n' + option)
    .replace(/\s+((?:Selection reason|Selected|Selection)\b)/gi, '\n$1');
  const blocks = normalized.split(/(?=^Option\s*[AB]\b)/gim);
  return blocks.map(block => {
    if (!/^Option\s*[AB]\b/im.test(block) || /design\s*name\s*:/i.test(block)) return block;
    const lines = block.split('\n');
    const index = lines.findIndex(line => /^\s*Option\s*[AB]\b/i.test(line));
    const match = lines[index]?.match(/Option\s*([AB])/i);
    if (!match) return block;
    const label = match[1].toUpperCase();
    lines.splice(index + 1, 0,
      'design name: Option ' + label,
      'design description: A developed ' + label + ' direction for this brief.',
      'Hero: First-viewport composition for Option ' + label + '.',
      '2nd section: Supporting content for Option ' + label + '.',
      '3rd section: Closing story for Option ' + label + '.');
    return lines.join('\n');
  }).join('');
}

test('shorthand Selection reason survives onto the recorded card', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const storyboard = withStructuredOptions('Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the reservation action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selected: Option A. Selection: A fits the airy subject better. Selected blueprint: hero split; sections beds, visits; mobile stacked.');
  const result = await design.setBrief({ ...base, storyboard });
  assert.equal(result.status, 'recorded');
  const complete = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.ok(complete);
  assert.match(complete.text, /Selection reason: A fits the airy subject better/);
  assert.match(complete.text, /Selected layout blueprint: hero split/);
});

test('a selected blueprint heading alone does not count as the option selection', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A — Skyline beds. Option B — Market stalls. Selection reason: A fits better. Selected layout blueprint: hero split.' }),
    /explicitly select Option A or Option B/
  );
});

test('the recorded card keeps the blueprint and keeps the selection out of option bodies', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const storyboard = withStructuredOptions('Option A: Terraced beds panorama — wide rooftop field with skyline backdrop, horizontal bed rows that visitors stroll beside on the way to the harvest action. Option B: Potting-bench vertical tower — stacked seed-to-plate steps beside a sticky calendar, climbed floor by floor (not for construction). Selected: Option A. Selection reason: A fits the airy subject better. Selected blueprint: 1 hero panorama+CTA, 2 bed map, 3 seasons; mobile stacks.');
  const result = await design.setBrief({ ...base, storyboard });
  assert.equal(result.status, 'recorded');
  const complete = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.ok(complete);
  assert.match(complete.text, /Selected layout blueprint: 1 hero panorama\+CTA/);
  const bodies = complete.text.split('Selected option:')[0];
  assert.doesNotMatch(bodies, /Selected: Option A/);
});

test('a rejected brief keeps its draft for two resumes, then allows a fresh start', async () => {
  const { design, events } = fixture();
  readSkill(design);
  design.optionsStream.text('draft', 'Option A: Meadow beds under open sky, skyline behind, harvest rows.');
  assert.ok(events.some(event => event.progressId === 'website-design-options'), 'draft publishes first');
  const attempt = () => design.setBrief({ ...base, direction: 'Meadow beds Option A versus potting tower Option B, skyline backdrop.', storyboard: 'Option A: Meadow beds under open sky. Selection reason: A fits better. Selected layout blueprint: hero split.' });
  const first = await attempt().then(() => assert.fail('should reject'), error => error);
  assert.match(first.message, /both exact headings Option A and Option B/);
  assert.match(first.message, /move the full Option A and Option B blocks into storyboard/);
  assert.match(first.message, /attempt 1 of 3/);
  await assert.rejects(attempt(), /attempt 2 of 3/);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'remove').length, 0, 'draft is kept for resume, not withdrawn');
  assert.ok(events.some(event => event.progressId === 'website-design-options' && /Needs fixing/.test(event.text)), 'card shows the fix instruction');
  await assert.rejects(attempt(), /Three failed attempts/);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'remove').length, 1, 'third failure withdraws the draft for a fresh start');
});

test('the brief loop starts with an explicit skill read, not a blind submission', async () => {
  const { design, events } = fixture();
  await assert.rejects(
    design.setBrief(base),
    /Read the website_layout_options skill first/
  );
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 0);
  readSkill(design);
  const result = await design.setBrief(base);
  assert.equal(result.status, 'recorded');
  assert.equal(result.revision, 1);
});

test('a misspelled website request still engages the brief loop and emits the card', async () => {
  const events = [];
  const design = createDesignReview({
    enabled: true,
    brief: 'in a new folder in desktop make a new wesite for charts of exel type and make it super polished and accurate',
    profile: 'max',
    mode: 'off',
    evidence: { record: () => ({ id: `evidence-${events.length}` }) },
    emit: event => events.push(event),
    signal: new AbortController().signal
  });
  await assert.rejects(design.setBrief(base), /Read the website_layout_options skill first/);
  readSkill(design);
  const storyboard = withStructuredOptions('Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selected: Option A. Selection reason: A fits the airy subject better. Selected layout blueprint: hero split; sections beds, visits; mobile stacked.');
  const result = await design.setBrief({ ...base, storyboard });
  assert.equal(result.status, 'recorded');
  const card = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.ok(card, 'the recorded brief publishes the design card');
  assert.match(card.text, /Option A/);
  assert.match(card.text, /Option B/);
});

test('an explicit human layout choice skips the skill-first gate', async () => {
  const events = [];
  const design = createDesignReview({
    enabled: true,
    brief: 'Use Design MAX. Build Option A: a split hero with the headline left and the planter photo right.',
    profile: 'max',
    mode: 'off',
    evidence: { record: () => ({ id: `evidence-${events.length}` }) },
    emit: event => events.push(event),
    signal: new AbortController().signal
  });
  const result = await design.setBrief({ ...base, storyboard: 'Option A: split hero with the headline left and the planter photo right against a skyline backdrop, harvest action anchored beside stepped beds that progress toward the skyline in a lateral scroll. Option B: centered poster over a vertical tower of stacked seed packets, chapters climbed one by one with the sticky calendar pinned alongside the tower. Selected: Option A. Selection: A fits the growing subject with lateral skyline proof. Selected blueprint: hero split; mobile stacked.' });
  assert.equal(result.status, 'recorded');
});

test('a one-line opposing option is rejected as too thin', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A:\ndesign name: Skyline beds\ndesign description: Horizontal rooftop field with skyline backdrop and seasonal ledger.\nHero: Skyline beds with harvest action.\n2nd section: Seasonal ledger.\n3rd section: Visit planner.\nOption B: Tower.\nSelected: Option A. Selection: A fits better. Selected blueprint: hero split; mobile stacked.' }),
    /Option B is too thin/
  );
});

test('a recorded card survives later commentary that mentions an option label', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const result = await design.setBrief(base);
  assert.equal(result.status, 'recorded');
  const completed = events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.equal(completed.length, 1);
  const card = completed[0].text;
  design.optionsStream.text('report', 'Selected: Option A** - Call 2 identical: already_recorded, same card — no second card');
  design.optionsStream.tool({ id: 'late', name: 'set_design_brief', input: { storyboard: 'Option A selected), so zero project files is the correct end state.' } });
  design.optionsStream.finish(false);
  const finals = events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.equal(finals.length, 1);
  assert.equal(finals[0].text, card);
  assert.doesNotMatch(finals[0].text, /zero project files/);
  assert.doesNotMatch(finals[0].text, /interrupted/);
});

test('brief wording is not an implicit construction lock', () => {
  const design = createDesignReview({
    enabled: true,
    brief: 'Use Design MAX. Do not build a website. Create a brief for a fictional rooftop herb farm with Option A and Option B.',
    profile: 'max',
    mode: 'off',
    evidence: { record: () => ({ id: 'evidence' }) },
    emit: () => {},
    signal: new AbortController().signal
  });
  assert.equal(design.briefOnly, undefined);
  assert.doesNotMatch(design.constructionFeedback(), /Brief-only task/);
});

test('an unchanged brief is idempotent and does not create another card or comparison', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const first = await design.setBrief(base);
  assert.equal(first.status, 'recorded');
  assert.equal(first.revision, 1);
  assert.equal(typeof first.briefId, 'string');
  assert.ok(first.briefId.length > 0);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 1);

  const second = await design.setBrief({ ...base });
  assert.equal(second.status, 'already_recorded');
  assert.equal(second.revision, 1);
  assert.equal(second.briefId, first.briefId);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 1);
});

test('an identical retry after a rejection is a no-op and keeps the construction hold', async () => {
  let reviews = 0;
  const events = [];
  const design = createDesignReview({
    enabled: true,
    brief: 'Create a new website',
    profile: 'max',
    mode: 'off',
    priorDesigns: [{ taskId: 'old', brief: { direction: 'Split hero', storyboard: 'Text left, artwork right.' } }],
    evidence: { record: () => ({ id: `evidence-${events.length}` }) },
    emit: event => events.push(event),
    signal: new AbortController().signal,
    review: async () => {
      reviews++;
      return { text: JSON.stringify({ status: 'repeated', matchedTaskId: 'old', similarities: [{ dimension: 'hero_structure', observation: 'Same split hero' }], summary: 'Repeated expressive composition' }) };
    }
  });
  readSkill(design);
  const first = await design.setBrief(base);
  assert.equal(first.construction_allowed, false);
  const second = await design.setBrief({ ...base });
  assert.equal(second.status, 'already_recorded');
  assert.equal(second.construction_allowed, false);
  assert.equal(reviews, 1);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 1);
});

test('selected option parsing prefers an explicit selection after a compact option B line', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const compact = withStructuredOptions('Option A — Monsoon Ledger: rain-led vertical story where storm charts drain down through planted terraces toward a harvest ledger at the base, with runoff channels guiding the scroll. Option B — Bazaar Dial: circular harvest wheel with market stalls ringed around a central dial, seasons rotating as visitors turn through seed, sprout and harvest chapters. Selected: Option A. Selection: A carries the rain-to-root story with stronger vertical momentum. Selected blueprint: hero ledger; sections rain, root, harvest; mobile stacked.');
  await design.setBrief({ ...base, storyboard: compact });
  const complete = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.ok(complete);
  assert.match(complete.text, /Selected option: A/);
  assert.doesNotMatch(complete.text, /Selected option: B/);
});

test('a parenthetical selected marker and Selection shorthand are accepted', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const shorthand = withStructuredOptions('Option A — Monsoon Ledger (selected): rain-led vertical story where storm charts drain down through planted terraces toward a harvest ledger at the base, with runoff channels guiding the scroll. Option B — Bazaar Dial: circular harvest wheel with market stalls ringed around a central dial, seasons rotating as visitors turn through chapters. Selection: A carries the rain-to-root story with stronger vertical momentum. Selected blueprint: hero ledger; mobile stacked.');
  const result = await design.setBrief({ ...base, storyboard: shorthand });
  assert.equal(result.status, 'recorded');
  const complete = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.match(complete.text, /Selected option: A/);
});

test('a changed brief is a revision under the same decision id', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const first = await design.setBrief(base);
  const changed = await design.setBrief({
    ...base,
    storyboard: storyboard.replace('centered authored artwork', 'full-bleed authored artwork')
  });
  assert.equal(changed.status, 'recorded');
  assert.equal(changed.briefId, first.briefId);
  assert.equal(changed.revision, 2);
  assert.equal(changed.revision_of, first.brief.evidenceId);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 2);
});

test('a two-option storyboard must include both options, a selection and a reason', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A: centered artwork.\nSelection reason: stronger hierarchy.' }),
    /both exact headings Option A and Option B/
  );
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A: centered artwork.\nOption B: text rail.\nSelection reason: stronger hierarchy.' }),
    /explicitly select/
  );
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A: centered artwork.\nOption B: text rail.\nSelected option: A.' }),
    /Selection reason/
  );
});

test('MAX two-option briefs require a concrete motion direction', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, motion: undefined }),
    /Design MAX requires a concrete motion direction/
  );
});

test('a MAX two-option brief without a motion field is rejected, not recorded with a gap', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const error = await design.setBrief({
    ...base,
    motion: undefined,
    storyboard: 'Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the reservation action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor with slender rails. Selected: Option A. Selection reason: A fits the airy subject better with lateral proof. Selected layout blueprint: hero split; sections beds, visits; mobile stacked.'
  }).then(() => assert.fail('should reject'), error => error);
  assert.match(error.message, /concrete motion direction/);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 0, 'no card without the required motion direction');
});

test('a fresh website brief with no options at all is rejected, not recorded', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const error = await design.setBrief({ ...base, storyboard: 'A developed subject-led page with ordered sections and a readable mobile flow.' }).then(() => assert.fail('should reject'), error => error);
  assert.match(error.message, /must include both exact headings Option A and Option B/);
  assert.equal(events.filter(event => event.progressId === 'website-design-options' && event.phase === 'complete').length, 0, 'no card without a competition');
});

test('a missing blueprint is reported as a non-blocking quality gap', async () => {
  const { design } = fixture();
  readSkill(design);
  const result = await design.setBrief({
    ...base,
    storyboard: storyboard.replace(/Selected layout blueprint:[^\n]*/i, '').trim()
  });
  assert.equal(result.status, 'recorded');
  assert.ok(result.quality_gaps.includes('selected_layout_blueprint'));
  assert.match(result.next_action, /selected layout blueprint/i);
});

test('possessive option mentions in the reason do not replace the real Option B', async () => {
  const { design, events } = fixture();
  readSkill(design);
  const storyboard = withStructuredOptions('Option A (SELECTED): Soilless Particle Stage. Hero with kinetic headline and canvas particle field of soilless granules drifting into a seedling silhouette across ten planned sections. Option B (not for construction): Agricultural Dashboard. Hero with dense data-forward layout, stats and interactive product cards with Flip transitions across seven sections. Selection reason: Option A\'s particle-field motion represents the soilless medium itself. Option B\'s dashboard approach is more generic. Selected blueprint: hero split; sections field, products, contact; mobile stacked.');
  const result = await design.setBrief({ ...base, storyboard });
  assert.equal(result.status, 'recorded');
  const complete = events.find(event => event.progressId === 'website-design-options' && event.phase === 'complete');
  assert.ok(complete);
  assert.match(complete.text, /Option B \(not for construction\): Agricultural Dashboard/);
  assert.match(complete.text, /Option B's dashboard approach is more generic/);
});

test('first rejection shows the canonical skeleton; the second stays short', async () => {
  const { design } = fixture();
  readSkill(design);
  const bad = { ...base, storyboard: 'Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selection: A fits the airy subject better. Selected blueprint: hero split; sections beds, visits; mobile stacked.' };
  const first = await design.setBrief(bad).then(() => assert.fail('should reject'), error => error);
  assert.match(first.message, /Required storyboard shape/);
  assert.match(first.message, /Option B \(not for construction\)/);
  assert.match(first.message, /attempt 1 of 3/);
  const second = await design.setBrief(bad).then(() => assert.fail('should reject'), error => error);
  assert.match(second.message, /attempt 2 of 3/);
  assert.doesNotMatch(second.message, /Required storyboard shape/);
});

test('skill-first rejection also carries the canonical skeleton', async () => {
  const { design } = fixture();
  const error = await design.setBrief(base).then(() => assert.fail('should reject'), error => error);
  assert.match(error.message, /Read the website_layout_options skill first/);
  assert.match(error.message, /Required storyboard shape/);
});

test('synonym headings are rejected: Direction/Concept do not count as options', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Direction A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the action. Concept B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selected: Direction A. Selection reason: A fits the airy subject better. Selected layout blueprint: hero split; mobile stacked.' }),
    /both exact headings Option A and Option B/
  );
});

test('Chosen is rejected as the selection label; Selected is required', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Chosen: Option A. Selection reason: A fits the airy subject better. Selected layout blueprint: hero split; mobile stacked.' }),
    /explicitly select/
  );
});

test('a bare Reason line does not count without the Selection prefix', async () => {
  const { design } = fixture();
  readSkill(design);
  await assert.rejects(
    design.setBrief({ ...base, storyboard: 'Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selected: Option A. Reason: A fits the airy subject better. Selected layout blueprint: hero split; mobile stacked.' }),
    /Selection reason/
  );
});

test('a Section plan label is not counted as the blueprint', async () => {
  const { design } = fixture();
  readSkill(design);
  const result = await design.setBrief({ ...base, storyboard: withStructuredOptions('Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the reservation action. Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor. Selected: Option A. Selection reason: A fits the airy subject better. Section plan: hero split; sections beds, visits; mobile stacked.') });
  assert.equal(result.status, 'recorded');
  assert.ok(result.quality_gaps.includes('selected_layout_blueprint'));
});

test('a thin runner-up is rejected even above the floor: both options share one standard', async () => {
  const { design } = fixture();
  readSkill(design);
  const storyboard = withStructuredOptions('Option A: Meadow beds under open sky with skyline views, wide planted rows running left to right and a harvest path leading to the reservation action, with a bed map orienting first-time visitors, a seasonal ledger proving year-round range and a visit planner converting browsing into bookings across twelve generous rows. ' + 'A coherent bed map, seasonal ledger and visit planner each add a developed layer of orientation and evidence. '.repeat(20) + 'Option B: Potting tower with sticky calendar beside stacked seed trays, vertical modules climbed floor by floor with slender rails. Selected: Option A. Selection reason: A fits the airy subject better with lateral proof. Selected layout blueprint: hero split; sections beds, visits; mobile stacked.');
  const error = await design.setBrief({ ...base, storyboard }).then(() => assert.fail('should reject'), error => error);
  assert.match(error.message, /Option B is much thinner than Option A/);
  assert.match(error.message, /expand the thinner option/);
});
