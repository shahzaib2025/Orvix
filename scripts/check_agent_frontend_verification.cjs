const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const {
  checkCssSyntax,
  checkCssContainmentHazards,
  checkHtmlAssetReferences
} = require('../electron/agent/static-validator.cjs');
const { createTools } = require('../electron/agent/tools.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');

test('checkCssSyntax validates balanced braces and catches unclosed media queries', () => {
  // 1. Valid CSS with comments, strings, and media queries
  const validCss = `
    /* Header comment with { braces inside } */
    body {
      background: url("image-with-{brace}.jpg");
      color: #333;
    }
    @media (max-width: 900px) {
      .hero { display: block; }
    }
  `;
  assert.deepEqual(checkCssSyntax(validCss, 'style.css'), []);

  // 2. Unclosed media query (the exact bug from nassik-plant-pot)
  const brokenMediaQuery = `
    body { color: black; }
    @media (max-width:900px){
      .hero-stage { grid-template-columns: 1fr; }
    .product-cursor { position: fixed; }
  `;
  const mediaIssues = checkCssSyntax(brokenMediaQuery, 'style.css');
  assert.equal(mediaIssues.length, 1);
  assert.equal(mediaIssues[0].type, 'UNCLOSED_CSS_BLOCK');
  assert.equal(mediaIssues[0].line, 3);
  assert.match(mediaIssues[0].message, /@media \(max-width:900px\)/);

  // 3. Unexpected closing brace
  const extraBrace = `
    body { color: black; }}
  `;
  const extraIssues = checkCssSyntax(extraBrace, 'style.css');
  assert.equal(extraIssues.length, 1);
  assert.equal(extraIssues[0].type, 'UNEXPECTED_CLOSING_BRACE');
});

test('checkCssContainmentHazards flags overflow-x: hidden on body or html and recommends overflow-x: clip', () => {
  // 1. Clean CSS using modern overflow-x: clip
  const cleanCss = `
    html { -webkit-text-size-adjust: 100%; overflow-x: clip; }
    body { margin: 0; overflow-x: clip; }
  `;
  assert.deepEqual(checkCssContainmentHazards(cleanCss, 'style.css'), []);

  // 2. Problematic CSS setting overflow-x: hidden on body and html (breaks position: sticky)
  const problematicCss = `
    html { overflow-x: hidden; }
    body { color: #14201a; overflow-x: hidden; }
  `;
  const issues = checkCssContainmentHazards(problematicCss, 'style.css');
  assert.equal(issues.length, 2);
  assert.equal(issues[0].selector, 'html');
  assert.equal(issues[1].selector, 'body');
  assert.match(issues[0].message, /breaks 'position: sticky'/);
  assert.match(issues[0].message, /overflow-x: clip/);
});

test('checkHtmlAssetReferences verifies local assets and catches missing files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-asset-check-'));
  try {
    fs.mkdirSync(path.join(root, 'assets', 'images'), { recursive: true });
    fs.writeFileSync(path.join(root, 'assets', 'images', 'valid.jpg'), 'fake-image');

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <link rel="stylesheet" href="https://cdn.example.com/lib.css">
      </head>
      <body>
        <a href="#section">Jump</a>
        <a href="https://example.com">Remote</a>
        <img src="assets/images/valid.jpg" alt="Valid">
        <div class="row" data-preview="assets/images/valid.jpg">Card 1</div>
        <div class="row" data-preview="assets/images/missing-fruit.svg">Card 2</div>
        <img src="assets/images/does-not-exist.png" alt="Missing">
      </body>
      </html>
    `;

    const issues = checkHtmlAssetReferences(htmlContent, 'index.html', root);
    assert.equal(issues.length, 2);
    assert.ok(issues.some(i => i.asset === 'assets/images/missing-fruit.svg'));
    assert.ok(issues.some(i => i.asset === 'assets/images/does-not-exist.png'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tools write_file generates instant syntax warnings when agent writes broken CSS or missing HTML assets', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'frontend-fixture-'));
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  try {
    const app = { getPath: () => path.join(root, 'data') };
    const workspaces = createWorkspaceManager(app);
    await workspaces.open('task-1', project, async () => true);
    const { createChangeStore } = require('../electron/agent/change-store.cjs');
    const changes = createChangeStore(app);

    const tools = createTools(
      changes,
      workspaces,
      null,
      'task-1',
      new AbortController().signal,
      async () => true,
      async () => true,
      () => {},
      null, null, null, null, null,
      'Full access'
    );

    // 1. Write broken CSS - fastSyntaxCheck immediately protects file from corruption
    const brokenCss = `@media (max-width: 768px) { .nav { display: none; }`;
    await assert.rejects(
      () => tools.call('write_file', {
        file: path.join(project, 'style.css'),
        content: brokenCss
      }),
      /In-process syntax check failed for 'style.css'/
    );

    // 2. Write CSS with sticky containment hazard - passes syntax check but triggers containment warning
    const containmentCss = `html { overflow-x: hidden; }\nbody { overflow-x: hidden; }`;
    const containmentResult = await tools.call('write_file', {
      file: path.join(project, 'style.css'),
      content: containmentCss
    });
    assert.match(containmentResult, /\[CRITICAL CSS CONTAINMENT HAZARD DETECTED\]/);
    assert.match(containmentResult, /breaks 'position: sticky'/);

    // 3. Write HTML with missing asset
    const brokenHtml = `<div data-preview="assets/missing-asset.svg">Item</div>`;
    const htmlResult = await tools.call('write_file', {
      file: path.join(project, 'index.html'),
      content: brokenHtml
    });
    assert.match(htmlResult, /\[MISSING ASSET HAZARD DETECTED\]/);
    assert.match(htmlResult, /does not exist/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('web-runtime-check CLI detects broken CSS and missing assets end-to-end', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-web-runtime-test-'));
  try {
    fs.writeFileSync(path.join(root, 'index.html'), `
      <!DOCTYPE html>
      <html>
      <head>
        <link rel="stylesheet" href="style.css">
      </head>
      <body>
        <h1>Test Site</h1>
        <div data-preview="assets/missing-photo.jpg">Row</div>
        <div class="scroll-wrapper" style="overflow-x: hidden;">
          <div class="sticky-box" style="position: sticky; top: 10px;">Sticky Content</div>
        </div>
      </body>
      </html>
    `);

    fs.writeFileSync(path.join(root, 'style.css'), `
      @media (max-width: 900px) {
        .box { width: 100%; }
    `);

    const runner = path.resolve(__dirname, '../electron/agent/web-runtime-check.cjs');
    const result = spawnSync(process.execPath, [runner, '--dir', root], {
      encoding: 'utf8',
      timeout: 25000
    });

    assert.notEqual(result.status, 0);
    const combinedOutput = (result.stdout || '') + (result.stderr || '');
    assert.match(combinedOutput, /\[WEB MULTI-PAGE RUNTIME AUDIT FAILED/);
    assert.match(combinedOutput, /Unclosed CSS block/);
    assert.match(combinedOutput, /missing-photo\.jpg/);
    assert.match(combinedOutput, /breaks 'position: sticky' containment/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
