const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  defaultProfile,
  getUserProfile,
  saveUserProfile,
  sanitizeProfile,
  profileFilePath,
} = require('../electron/agent/user-profile-store.cjs');

const {
  createTools,
  extraAgentToolDefinitions,
} = require('../electron/agent/tools.cjs');

console.log('--- Testing User Profile Store ---');

// Test 1: defaultProfile has all essential keys
const expectedKeys = [
  'name', 'displayName', 'email', 'phone', 'occupation',
  'company', 'website', 'location', 'timezone', 'language',
  'interests', 'bio'
];
for (const key of expectedKeys) {
  assert.ok(key in defaultProfile, `Expected ${key} in defaultProfile`);
}
console.log('✓ defaultProfile contains all expected fields');

// Test 2: sanitizeProfile trims and bounds lengths
const longBio = 'x'.repeat(600);
const sanitized = sanitizeProfile({ name: '  Alice  ', bio: longBio, extraUnknown: 'ignored' });
assert.strictEqual(sanitized.name, 'Alice');
assert.strictEqual(sanitized.bio.length, 500);
assert.strictEqual(sanitized.extraUnknown, undefined);
assert.strictEqual(sanitized.avatar, undefined); // avatar stripped
console.log('✓ sanitizeProfile trims, enforces bounds, and strips unwanted keys');

(async () => {
// Test 3: save and retrieve profile in isolated temp directory
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-profile-test-'));
try {
  const customProfile = {
    name: 'testuser',
    displayName: 'Test User',
    email: 'test@example.com',
    phone: '+1 234 567 8900',
    occupation: 'Lead Engineer',
    company: 'Acme Corp',
    website: 'https://acme.example.com',
    location: 'San Francisco, CA',
    timezone: 'America/Los_Angeles',
    language: 'English',
    interests: 'Rust, TypeScript, AI',
    bio: 'Building future technology.',
  };

  const saveRes = saveUserProfile(tempDir, customProfile);
  assert.strictEqual(saveRes.ok, true);
  assert.ok(fs.existsSync(profileFilePath(tempDir)));

  const retrieved = getUserProfile(tempDir);
  assert.strictEqual(retrieved.displayName, 'Test User');
  assert.strictEqual(retrieved.occupation, 'Lead Engineer');
  assert.strictEqual(retrieved.website, 'https://acme.example.com');
  console.log('✓ saveUserProfile and getUserProfile persist and read correctly');

  console.log('\n--- Testing Agent Tool Registration ---');

  // Test 4: extraAgentToolDefinitions contains get_user_profile
  const foundExtra = extraAgentToolDefinitions.find(tool => tool.name === 'get_user_profile');
  assert.ok(foundExtra, 'get_user_profile must be present in extraAgentToolDefinitions');
  assert.strictEqual(foundExtra.parameters.type, 'object');
  console.log('✓ get_user_profile is present in extraAgentToolDefinitions');

  // Test 5: createTools exposes get_user_profile in Controlled and Plan modes
  const mockWorkspaces = {
    list: () => [tempDir],
    assert: () => tempDir,
  };
  const mockTaskStore = {};
  const tools = createTools(
    [], mockWorkspaces, null, 'task-test', new AbortController().signal,
    async () => true, async () => true, () => {}, {}, async () => true,
    () => ({}), () => ({}), {}, 'Controlled', {}
  );

  const controlledDefs = tools.definitions('Controlled');
  const planDefs = tools.definitions('Plan');

  assert.ok(controlledDefs.find(t => t.name === 'get_user_profile'), 'get_user_profile must be defined in Controlled mode');
  assert.ok(planDefs.find(t => t.name === 'get_user_profile'), 'get_user_profile must be defined in Plan mode');
  console.log('✓ get_user_profile is available in both Controlled and Plan modes');

  // Test 6: Invoking get_user_profile via tools.call
  const invokeTests = async () => {
    // Override resolution to use tempDir for this test invocation
    const originalLocal = process.env.LOCALAPPDATA;
    const originalApp = process.env.APPDATA;
    try {
      process.env.LOCALAPPDATA = tempDir;
      process.env.APPDATA = tempDir;

      // 6a: field: 'all'
      const allOutput = await tools.call('get_user_profile', { field: 'all' });
      const parsedAll = JSON.parse(allOutput);
      assert.strictEqual(parsedAll.displayName, 'Test User');
      assert.strictEqual(parsedAll.email, 'test@example.com');
      assert.strictEqual(parsedAll.website, 'https://acme.example.com');
      assert.strictEqual(parsedAll.occupation, 'Lead Engineer');
      console.log('✓ tools.call("get_user_profile", { field: "all" }) returned complete profile with exact values');

      // 6b: field: 'website'
      const websiteOutput = await tools.call('get_user_profile', { field: 'website' });
      const parsedWebsite = JSON.parse(websiteOutput);
      assert.strictEqual(parsedWebsite.website, 'https://acme.example.com');
      assert.strictEqual(parsedWebsite.email, undefined);
      console.log('✓ tools.call("get_user_profile", { field: "website" }) returned only website');

      // 6c: default invocation (no field specified)
      const defaultOutput = await tools.call('get_user_profile', {});
      const parsedDefault = JSON.parse(defaultOutput);
      assert.strictEqual(parsedDefault.displayName, 'Test User');
      console.log('✓ tools.call("get_user_profile", {}) defaults to full profile');
    } finally {
      process.env.LOCALAPPDATA = originalLocal;
      process.env.APPDATA = originalApp;
    }
  };

  await invokeTests();
  console.log('\n✅ All User Profile Tool tests PASSED successfully!');
} catch (err) {
  console.error('❌ Test failed:', err);
  process.exit(1);
} finally {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
}
})();
