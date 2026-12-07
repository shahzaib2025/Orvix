const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { listSessions, querySession } = require('../electron/agent/cross-session.cjs');

test('Cross-session tools return valid output and do not require directory parameter', () => {
  // 1. listSessions
  const sessions = listSessions();
  assert.ok(Array.isArray(sessions), 'listSessions returns an array');

  // 2. querySession with nonexistent or empty
  const digest = querySession('nonexistent_session_123', '');
  assert.ok(typeof digest === 'string', 'querySession returns a string');
  assert.match(digest, /not found/i, 'Handles not found session gracefully');

  // 3. Ensure no absolute path error is thrown
  assert.doesNotThrow(() => {
    querySession('test', 'pricing plan');
  });
});
