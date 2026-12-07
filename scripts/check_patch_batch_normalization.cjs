const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { normalizeToolInput } = require('../electron/agent/tools.cjs');

test('apply_patch_batch parameter auto-normalization', async (t) => {
  await t.test('wraps flattened old_text and new_text into edits array', () => {
    const rawInput = {
      operations: [
        {
          file: 'styles.css',
          type: 'update',
          old_text: '/* old */',
          new_text: '/* new */'
        }
      ]
    };
    const { input } = normalizeToolInput('apply_patch_batch', rawInput, 'test-task', null);
    assert.equal(input.operations[0].file, 'styles.css');
    assert.equal(input.operations[0].type, 'update');
    assert.deepEqual(input.operations[0].edits, [
      { old_text: '/* old */', new_text: '/* new */' }
    ]);
    assert.equal(input.operations[0].old_text, undefined);
    assert.equal(input.operations[0].new_text, undefined);
  });

  await t.test('auto-converts type: update with content into type: replace', () => {
    const rawInput = {
      operations: [
        {
          file: 'styles.css',
          type: 'update',
          content: 'body { margin: 0; }'
        }
      ]
    };
    const { input } = normalizeToolInput('apply_patch_batch', rawInput, 'test-task', null);
    assert.equal(input.operations[0].file, 'styles.css');
    assert.equal(input.operations[0].type, 'replace');
    assert.equal(input.operations[0].content, 'body { margin: 0; }');
  });

  await t.test('normalizes Target and Replacement aliases', () => {
    const rawInput = {
      operations: [
        {
          path: 'app.js',
          Target: 'const x = 1;',
          Replacement: 'const x = 2;'
        }
      ]
    };
    const { input } = normalizeToolInput('apply_patch_batch', rawInput, 'test-task', null);
    assert.equal(input.operations[0].file, 'app.js');
    assert.equal(input.operations[0].type, 'update');
    assert.deepEqual(input.operations[0].edits, [
      { old_text: 'const x = 1;', new_text: 'const x = 2;' }
    ]);
  });
});
