const test = require('node:test');
const assert = require('node:assert/strict');
const { createSkillPolicy, humanSkillRequests, skillAllowed } = require('../electron/agent/skill-policy.cjs');
const { selectTaskSkills } = require('../electron/agent/task-skill-router.cjs');
const { parseRequestFacts, websiteIds } = require('../electron/agent/request-facts.cjs');
const skills = require('../electron/agent/skill-library.cjs');

const PROFILES = ['none', 'normal', 'medium', 'max'];
const ids = (request, designProfile = 'normal') => selectTaskSkills(request, { designProfile }).map(skill => skill.id);
const routed = (request, designProfile) => {
  const policy = createSkillPolicy(designProfile, request);
  return { policy, selected: selectTaskSkills(request, { designProfile, policy }).map(skill => skill.id) };
};

const CORPUS = [
  'Do not build a website. Just explain the CSS.',
  'never use any skills, just fix the bug',
  "don't use any skills - fix the login bug",
  'Do not use the bug_repair skill. Just check the config.',
  'Use website_design_max and website_design_medium for the hero',
  'fix the login bug',
  'chk the login bug',
  'continue',
  "Don't use three.js. Build a website.",
  'Avoid skills. Just answer.',
  'Explain how skills work.',
  'read the skills catalog',
  'Stop. Do not load any skills.',
  'disable the research skill and fix the bug',
  'Do not build a website, but plan two layout options.',
  'Do not use website skills anymore. Fix the login bug.',
  'Create a premium website.',
  'Develop two website layout options only. Do not build a website.',
  'Use the research skill.',
  'Do not use the research skill. Fix code.',
  'Create a premium website hero.',
  'Refactor the module while preserving behavior.',
  'Research the latest official documentation for the API.'
];

test('authorization and relevance read the same request facts', () => {
  for (const request of CORPUS) {
    assert.deepEqual(humanSkillRequests(request).ids, parseRequestFacts(request).ids, request);
    assert.deepEqual(humanSkillRequests(request).revokedIds, parseRequestFacts(request).revokedIds, request);
  }
});

test('router selection never escapes the authorization envelope in any profile', () => {
  for (const designProfile of PROFILES) {
    for (const request of CORPUS) {
      const policy = createSkillPolicy(designProfile, request);
      const snapshot = policy.snapshot();
      const allowed = new Set(skills.selectedSkills({ designProfile, policy }).map(skill => skill.id));
      const selected = selectTaskSkills(request, { designProfile, policy }).map(skill => skill.id);
      const revoked = new Set(snapshot.revokedIds);
      for (const id of selected) {
        assert.ok(allowed.has(id), `${designProfile}: "${id}" selected outside authorization for "${request}"`);
        assert.ok(!revoked.has(id), `${designProfile}: revoked "${id}" selected for "${request}"`);
        if (snapshot.revokeAll) assert.fail(`${designProfile}: "${id}" selected after "no skills" for "${request}"`);
        if (snapshot.revokeWebsite) assert.ok(!websiteIds.has(id), `${designProfile}: website skill "${id}" selected after website revocation for "${request}"`);
      }
    }
  }
});

test('negated actions cannot trigger inference, but the subject still counts', () => {
  const selected = ids('Do not build a website. Just explain the CSS.');
  for (const id of ['website_design', 'website_design_medium', 'website_design_max', 'website_full_architecture', 'website_layout_options', 'visual_composition']) {
    assert.ok(!selected.includes(id), id);
  }
  // A prohibited verb must not erase authorized work in the same sentence.
  const mixed = ids('Do not use three.js. Build a website.');
  assert.ok(mixed.includes('website_design'));
  assert.ok(!mixed.includes('threejs'));
});

test('a total prohibition is a hard stop for auto-loaded skills in every profile', () => {
  for (const designProfile of PROFILES) {
    for (const request of ['never use any skills, just fix the bug', "don't use any skills - fix the login bug", 'Do not use any skills. Fix code.']) {
      const { policy, selected } = routed(request, designProfile);
      assert.equal(policy.snapshot().revokeAll, true, `${designProfile}: ${request}`);
      assert.deepEqual(selected, [], `${designProfile}: ${request}`);
    }
  }
});

test('a named prohibition removes that skill but not the rest of the task', () => {
  for (const designProfile of PROFILES) {
    const { policy, selected } = routed('disable the research skill and fix the bug', designProfile);
    assert.ok(!selected.includes('research'), designProfile);
    assert.ok(selected.includes('bug_repair'), designProfile);
    assert.ok(selected.includes('change_review'), designProfile);
    assert.ok(selected.includes('project_testing'), designProfile);
    assert.deepEqual(policy.snapshot().revokedIds, ['research'], designProfile);
  }
  assert.deepEqual(ids('Do not use the bug_repair skill. Just check the config.'), []);
});

test('scoped website revocation does not revoke unrelated technical skills', () => {
  for (const designProfile of PROFILES) {
    const { policy, selected } = routed('Do not use website skills anymore. Fix the login bug.', designProfile);
    assert.equal(policy.snapshot().revokeWebsite, true, designProfile);
    assert.ok(selected.includes('bug_repair'), designProfile);
    for (const id of selected) assert.ok(!websiteIds.has(id), `${designProfile}: ${id}`);
  }
});

test('explicit grants still work and a later grant clears its own revocation', () => {
  for (const designProfile of PROFILES) {
    assert.ok(ids('Use the research skill.', designProfile).includes('research'), designProfile);
  }
  const policy = createSkillPolicy('normal', 'Do not use the research skill.');
  assert.equal(policy.allows({ id: 'research', description: 'x', file: 'x' }), false);
  policy.update('Now use the research skill.');
  assert.equal(policy.allows({ id: 'research', description: 'x', file: 'x' }), true);
});

test('chk routes the same as fix', () => {
  for (const designProfile of PROFILES) {
    assert.deepEqual(ids('chk the login bug', designProfile), ids('fix the login bug', designProfile), designProfile);
    assert.ok(ids('chk the login bug', designProfile).includes('bug_repair'), designProfile);
  }
});

test('conflicting creative profiles are reported and never auto-loaded', () => {
  for (const designProfile of PROFILES) {
    const { policy, selected } = routed('Use website_design_max and website_design_medium for the hero', designProfile);
    assert.equal(policy.snapshot().conflict, true, designProfile);
    assert.deepEqual(selected, [], designProfile);
    assert.deepEqual(policy.snapshot().explicitIds, [], designProfile);
  }
});

test('meta, catalog and terminal instructions never load topic skills', () => {
  for (const designProfile of PROFILES) {
    for (const request of ['Explain how skills work.', 'read the skills catalog', 'Stop now.', 'Explain this quoted example: "Fix the broken website then write tests"']) {
      assert.deepEqual(ids(request, designProfile), [], `${designProfile}: ${request}`);
    }
  }
});

test('routing is deterministic', () => {
  for (const request of CORPUS) {
    const first = ids(request, 'max');
    const second = ids(request, 'max');
    const third = ids(request, 'max');
    assert.deepEqual(first, second, request);
    assert.deepEqual(second, third, request);
  }
});

test('skillAllowed honours revocation directly', () => {
  const research = { id: 'research', description: 'x', file: 'x' };
  const design = { id: 'website_design', description: 'x', file: 'x', designProfile: 'normal' };
  assert.equal(skillAllowed(research, 'normal'), true);
  assert.equal(skillAllowed(research, 'normal', [], ['research']), false);
  assert.equal(skillAllowed(research, 'normal', [], ['*']), false);
  assert.equal(skillAllowed(design, 'normal', [], ['research']), true);
});

test('direct catalog and tool lists apply the same prohibitions from a snapshot', () => {
  const revoked = createSkillPolicy('normal', 'Do not use any skills. Fix code.').snapshot();
  for (const native of [false, true]) {
    const catalog = skills.skillCatalogPrompt({ native, designProfile: 'normal', skillPermissions: revoked });
    assert.doesNotMatch(catalog, /^- (?:bug_repair|research|website_design)\b/m, String(native));
  }
  assert.deepEqual(skills.selectedSkills({ designProfile: 'normal', skillPermissions: revoked }), []);
  for (const id of ['bug_repair', 'research', 'website_design']) {
    assert.ok(!skills.selectedSkills({ designProfile: 'normal', skillPermissions: revoked }).some(entry => entry.id === id), id);
  }
  const scoped = createSkillPolicy('normal', 'Do not use website skills anymore.').snapshot();
  const catalog = skills.skillCatalogPrompt({ native: false, designProfile: 'normal', skillPermissions: scoped });
  assert.doesNotMatch(catalog, /^- website_design(?:_max|_medium)?\b/m);
  assert.match(catalog, /^- bug_repair\b/m);
  const granted = createSkillPolicy('normal', 'Use the research skill.').snapshot();
  assert.ok(skills.selectedSkills({ designProfile: 'normal', skillPermissions: granted }).some(entry => entry.id === 'research'));
});

test('task memory persists revocation across checkpoint restore', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createTaskMemoryStore } = require('../electron/agent/task-memory-store.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-policy-snapshot-'));
  try {
    const store = createTaskMemoryStore({ getPath: () => root });
    const policy = createSkillPolicy('normal', 'Disable the research skill. Do not use any skills. Fix code.');
    store.write('policy-task', { skillPermissions: policy.snapshot() });
    const saved = store.read('policy-task').skillPermissions;
    assert.equal(saved.revokeAll, true);
    assert.deepEqual(saved.revokedIds, ['research']);
    const restored = createSkillPolicy('normal', 'continue', saved, { resume: true });
    assert.equal(restored.allows({ id: 'bug_repair', description: 'x', file: 'x' }), false);
    assert.equal(restored.allows({ id: 'research', description: 'x', file: 'x' }), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
