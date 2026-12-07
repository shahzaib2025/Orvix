const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const skillRegistry = require('../electron/agent/skills/registry.json');
const { readSkill } = require('../electron/agent/skill-library.cjs');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-tools-page-'));
  const bundle = await require('esbuild').build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import './src/styles.css';
        import './src/theme.css';
        import ToolsPage from './src/components/ToolsPage';

        window.__toolsUsed = [];
        window.__copiedTexts = [];
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async text => {
              window.__copiedTexts.push(text);
            },
          },
        });
        window.orvixDesktop = {
          getBrowserStatus: async () => ({
            connected: true,
            protocolVersion: 2,
            extensionVersion: '2.1.0',
            capabilities: { missingPermissions: [], websiteAccess: true },
            message: 'Connected cleanly',
          }),
          readAgentSkill: async id => {
            return window.__hostReadSkill(id);
          },
        };

        createRoot(document.getElementById('root')).render(
          <div className="page-view" style={{ height: '100vh', overflow: 'auto', background: '#09090b' }}>
            <div className="page-content tools-page-content" style={{ margin: '0 auto' }}>
              <ToolsPage onUseTool={prompt => window.__toolsUsed.push(prompt)} />
            </div>
          </div>
        );
      `,
      resolveDir: path.join(__dirname, '..'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: path.join(root, 'fixture.js'),
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    loader: { '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = http.createServer((request, response) => {
    response.setHeader(
      'content-type',
      request.url === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    );
    response.end(
      request.url === '/fixture.js'
        ? javascript
        : `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
    );
  });

  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const executablePath = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
    ].find(file => fs.existsSync(file));
    assert.ok(executablePath, 'Chrome or Edge is required');
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    await page.exposeFunction('__hostReadSkill', id => readSkill(id));

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.tool-row').first().waitFor();

    // 1. Verify borderless single-line rows at rest + zero glow/blur/radial gradients
    const styleAudit = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.tool-row'));
      const first = rows[0];
      const st = getComputedStyle(first);
      const desc = first.querySelector('.tool-row-desc-wrap');
      const actions = first.querySelector('.tool-row-actions');
      return {
        borderStyle: st.borderStyle,
        boxShadow: st.boxShadow,
        bgImage: st.backgroundImage,
        rowHeight: Math.round(first.getBoundingClientRect().height),
        descHeightAtRest: Math.round(desc.getBoundingClientRect().height),
        actionsDisplayAtRest: getComputedStyle(actions).display,
      };
    });
    assert.equal(styleAudit.borderStyle, 'none', 'rows must be borderless');
    assert.equal(styleAudit.boxShadow, 'none', 'rows must have no glow/box-shadow');
    assert.equal(styleAudit.bgImage, 'none', 'rows must have no gradient background');
    assert.ok(styleAudit.rowHeight <= 38, `row at rest should be single-line (<= 38px), got ${styleAudit.rowHeight}`);
    assert.equal(styleAudit.descHeightAtRest, 0, 'description must be hidden at rest');
    assert.equal(styleAudit.actionsDisplayAtRest, 'none', 'buttons must stay hidden until hover');

    // 2. Hovering a row reveals description and model action buttons
    const firstRow = page.locator('.tool-row').first();
    await firstRow.hover();
    await page.waitForFunction(() => {
      const row = document.querySelector('.tool-row');
      return row.querySelector('.tool-row-desc-wrap').getBoundingClientRect().height > 10
        && getComputedStyle(row.querySelector('.tool-row-actions')).display === 'flex';
    });

    // 3. Verify all built-in Agent and Fast tools on Tools page
    const toolKeys = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tool-row-key')).map(el => el.textContent.trim()),
    );
    for (const requiredTool of ['shell', 'browser', 'web_search', 'google_maps_research', 'send_email', 'whatsapp_send_message', 'subagent', 'edit', 'verify']) {
      assert.ok(toolKeys.includes(requiredTool), `Missing built-in agent tool: ${requiredTool}`);
    }

    // 4. Search + Copy ID + Use action
    await page.getByLabel('Search tools').fill('google_maps');
    await page.waitForFunction(() => document.querySelectorAll('.tool-row').length === 1);
    await page.locator('.tool-row').first().hover();
    await page.getByRole('button', { name: 'Copy google_maps_research identifier' }).click();
    assert.equal(await page.evaluate(() => window.__copiedTexts.at(-1)), 'google_maps_research');
    await page.locator('.tool-row .tool-act-btn.is-primary').first().click();
    assert.match(await page.evaluate(() => window.__toolsUsed.at(-1)), /Google Maps/);
    await page.getByLabel('Clear tool search').click();

    // 5. Custom tool creation + deletion
    await page.getByRole('button', { name: 'New tool' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Deploy check');
    await page.getByLabel('Prompt template').fill('Verify release readiness cleanly.');
    await page.getByRole('button', { name: 'Save tool' }).click();
    await page.getByRole('tab', { name: /Custom/ }).click();
    await page.locator('.tool-row-name', { hasText: 'Deploy check' }).waitFor();
    await page.locator('.tool-row').first().hover();
    await page.getByRole('button', { name: 'Delete Deploy check' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('No matching tools.').waitFor();

    // 6. Navigate to separate Skills page & inspect real SKILL.md inside a skill
    await page.getByRole('button', { name: /Skills/ }).click();
    await page.waitForFunction(expected => document.querySelectorAll('.tool-row').length === expected, skillRegistry.length);
    const skillKeys = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.tool-row-key')).map(el => el.textContent.trim()),
    );
    for (const entry of skillRegistry) {
      assert.ok(skillKeys.includes(entry.id), `Missing skill on Skills page: ${entry.id}`);
    }

    // Click into a skill to open its Skill Detail view ("inside skills")
    await page.locator('.tool-row-left', { hasText: 'Bug repair' }).click();
    await page.locator('.skill-detail-head h1', { hasText: 'Bug repair' }).waitFor();
    await page.locator('.skill-detail-body').waitFor();
    const skillBodyLen = await page.locator('.skill-detail-body').evaluate(el => el.innerText.trim().length);
    assert.ok(skillBodyLen > 100, `Expected real SKILL.md content inside skill detail view, got ${skillBodyLen} chars`);

    // A skill whose SKILL.md uses numbered steps, bold and separators must
    // render those as styled elements, not raw markdown punctuation.
    await page.getByRole('button', { name: 'Back to Skills' }).click();
    await page.locator('.tool-row-left', { hasText: 'Design language and anti-slop direction' }).click();
    await page.locator('.skill-detail-head h1', { hasText: 'Design language' }).waitFor();
    const markdownAudit = await page.locator('.skill-detail-body').evaluate(el => ({
      orderedLists: el.querySelectorAll('ol').length,
      orderedItems: el.querySelectorAll('ol > li').length,
      bold: el.querySelectorAll('strong').length,
      rules: el.querySelectorAll('hr').length,
      rawMarkers: /\*\*/.test(el.innerText),
      boldWeight: el.querySelector('strong') ? getComputedStyle(el.querySelector('strong')).fontWeight : '',
      ruleHeight: el.querySelector('hr') ? Math.round(el.querySelector('hr').getBoundingClientRect().height) : 0,
      orderedMarker: el.querySelector('ol > li') ? getComputedStyle(el.querySelector('ol > li')).listStyleType : '',
    }));
    assert.ok(markdownAudit.orderedLists > 0 && markdownAudit.orderedItems >= 5, 'numbered steps must render as an ordered list');
    assert.equal(markdownAudit.orderedMarker, 'decimal', 'numbered steps must show numbers');
    assert.ok(markdownAudit.bold > 0, 'bold markdown must render as strong elements');
    const rawContext = await page.locator('.skill-detail-body').evaluate(el => {
      const match = el.innerText.match(/.{0,70}\*\*.{0,70}/s);
      return match ? match[0].replace(/\s+/g, ' ') : '';
    });
    assert.equal(markdownAudit.rawMarkers, false, `no literal ** markers may remain visible: ${rawContext}`);
    assert.ok(Number(markdownAudit.boldWeight) >= 600, `bold must be visually bold, got ${markdownAudit.boldWeight}`);
    assert.ok(markdownAudit.rules > 0 && markdownAudit.ruleHeight === 1, 'separators must render as 1px rules');

    // Fenced code must have a real shell and coloured tokens, not a bare <pre>.
    await page.getByRole('button', { name: 'Back to Skills' }).click();
    await page.locator('.tool-row-left', { hasText: 'GSAP SVG and layout plugins' }).click();
    await page.locator('.skill-detail-head h1', { hasText: 'GSAP SVG' }).waitFor();
    const codeAudit = await page.locator('.skill-detail-body').evaluate(el => {
      const shell = el.querySelector('.skill-code');
      const pre = shell?.querySelector('pre');
      const code = shell?.querySelector('code');
      const colors = kind => {
        const node = el.querySelector(`.skill-tok-${kind}`);
        return node ? getComputedStyle(node).color : '';
      };
      return {
        shells: el.querySelectorAll('.skill-code').length,
        label: shell?.querySelector('.skill-code-head')?.textContent?.trim() ?? '',
        border: shell ? getComputedStyle(shell).borderTopWidth : '',
        shellBackground: shell ? getComputedStyle(shell).backgroundColor : '',
        codeBackground: code ? getComputedStyle(code).backgroundColor : '',
        codePadding: code ? getComputedStyle(code).padding : '',
        preMargin: pre ? getComputedStyle(pre).marginTop : '',
        comment: colors('comment'), keyword: colors('keyword'), string: colors('string'),
        tokenCount: el.querySelectorAll('[class^="skill-tok-"]').length,
      };
    });
    assert.ok(codeAudit.shells > 0, 'fenced code must render inside a code shell');
    assert.equal(codeAudit.label, 'javascript', 'the fence language must be shown in the code rail');
    assert.equal(codeAudit.border, '1px', 'the code shell must have a visible border');
    assert.notEqual(codeAudit.shellBackground, 'rgba(0, 0, 0, 0)', 'the code shell must have its own surface');
    assert.equal(codeAudit.codeBackground, 'rgba(0, 0, 0, 0)', 'the inline-code pill must not leak into code blocks');
    assert.equal(codeAudit.codePadding, '0px', 'code blocks must not inherit inline-code padding');
    assert.equal(codeAudit.preMargin, '0px', 'the pre must sit flush inside the shell');
    assert.ok(codeAudit.tokenCount > 5, 'code must be tokenized, not rendered as one flat string');
    const distinct = new Set([codeAudit.comment, codeAudit.keyword, codeAudit.string]);
    assert.equal(distinct.size, 3, `comment, keyword and string must have distinct colours: ${[...distinct].join(' / ')}`);

    await page.getByRole('button', { name: 'Back to Skills' }).click();
    await page.locator('.tool-row-left', { hasText: 'Bug repair' }).click();
    await page.locator('.skill-detail-head h1', { hasText: 'Bug repair' }).waitFor();
    await page.getByRole('button', { name: 'Use skill' }).click();
    assert.match(await page.evaluate(() => window.__toolsUsed.at(-1)), /bug_repair/);

    // Return back to Skills, then back to Tools
    await page.getByRole('button', { name: 'Back to Skills' }).click();
    await page.locator('.tool-row-key', { hasText: 'bug_repair' }).waitFor();
    await page.getByRole('button', { name: 'Tools' }).click();
    await page.getByRole('tab', { name: /All/ }).click();
    await page.locator('.tool-row-key', { hasText: 'shell' }).waitFor();

    assert.deepEqual(errors, [], `unexpected browser errors: ${errors.join('; ')}`);
    console.log(`PASS: Borderless single-line Tools (${toolKeys.length} tools) + hover descriptions/buttons + separate Skills (${skillKeys.length} skills) + inside-skill SKILL.md reader verified with zero glow.`);
  } finally {
    await browser?.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
