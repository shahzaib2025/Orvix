const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { selectTaskSkills } = require('../electron/agent/task-skill-router.cjs');
const { createSkillPolicy } = require('../electron/agent/skill-policy.cjs');
const { createDesignReview } = require('../electron/agent/design-review.cjs');

test('None profile: opencode-agent prompt never mandates design_brief or Option A/B', () => {
  const opencodeSrc = fs.readFileSync(path.join(__dirname, '../electron/agent/opencode-agent.cjs'), 'utf8');
  assert.ok(opencodeSrc.includes("designProfile === 'none' ? `WEBSITE CREATION & DESIGN PROTOCOL:"), 'opencode-agent must have conditional prompt for none profile');
  assert.ok(opencodeSrc.includes("None Design Profile: The design profile is set to None. Do NOT call design_brief"), 'opencode-agent must instruct model not to call design_brief under None');
});

test('None profile: task-skill-router never routes website_layout_options for creative requests', () => {
  const requests = [
    'Create a brand new portfolio website for a photographer.',
    'Build a landing page for our new software product.',
    'Make a fresh website hero section with navigation.'
  ];
  for (const req of requests) {
    const policy = createSkillPolicy('none', req);
    const skills = selectTaskSkills(req, { designProfile: 'none', policy });
    assert.equal(skills.some(s => s.id === 'website_layout_options'), false, `website_layout_options must not be routed for ${req} under None`);
  }
});

test('None profile: createDesignReview options stream is disabled and layout is not required', () => {
  const events = [];
  const review = createDesignReview({
    enabled: false,
    brief: 'Create a brand new portfolio website for a photographer.',
    mode: 'fast',
    profile: 'none',
    emit: event => events.push(event),
    evidence: { record: () => ({ id: 'ev-1' }) }
  });

  // assertConstruction should not throw for write_file in None profile
  assert.doesNotThrow(() => {
    review.assertConstruction('write_file', { path: 'index.html', content: '<html></html>' });
  });

  // Emitting option text must not publish website-design-options events
  assert.equal(events.some(e => e.progressId === 'website-design-options'), false);
});
