const test = require('node:test');
const assert = require('node:assert/strict');
const { hasUnresolvedPlaceholders } = require('../electron/agent/outreach-safety.cjs');

test('tools safety guard inspects all fields individually', () => {
  // Scenario: Clean body, placeholder in subject
  const emailInput = {
    body: 'Hello John, we loved your restaurant and want to propose a redesign.',
    subject: 'Proposal from [Your Company]',
    to: 'john@restaurant.com'
  };

  const oldShortCircuitCheck = hasUnresolvedPlaceholders(emailInput.body || emailInput.subject || emailInput.to);
  assert.equal(oldShortCircuitCheck, false, 'Old check incorrectly evaluated to false because body was truthy and clean');

  const newIndependentCheck = hasUnresolvedPlaceholders(emailInput.body) ||
                              hasUnresolvedPlaceholders(emailInput.subject) ||
                              hasUnresolvedPlaceholders(emailInput.to);
  assert.equal(newIndependentCheck, true, 'New check properly catches the placeholder in subject');

  // Scenario: Clean message, placeholder in WhatsApp recipient
  const waInput = {
    message: 'Hello, saw your menu and loved it!',
    to: '[Client Phone]'
  };

  const oldWaCheck = hasUnresolvedPlaceholders(waInput.message || waInput.to);
  assert.equal(oldWaCheck, false, 'Old check failed to inspect recipient phone');

  const newWaCheck = hasUnresolvedPlaceholders(waInput.message) || hasUnresolvedPlaceholders(waInput.to);
  assert.equal(newWaCheck, true, 'New check properly catches recipient placeholder');
});
