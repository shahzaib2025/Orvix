// Consolidated Playwright verification for the collapsed sidebar hover card.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const { chromium } = require('playwright-core');

const MOCK_VOICE = `export class VoiceSession {
  hasMicrophone = false;
  constructor(_p, _d, _h, callbacks) { this.callbacks = callbacks; }
  async start() {}
  async enableMicrophone() {}
  updateIdentity() {}
  getAudioLevel() { return 0; }
  sendText() {}
  stop() {}
}`;

async function main() {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-sidebar-tip-'));
  const screenshotArg = process.argv.find(arg => arg.startsWith('--screenshot='));
  const screenshotPath = screenshotArg ? screenshotArg.slice('--screenshot='.length) : null;

  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/styles.css';
        import './src/theme.css';
        import App from './src/App';
        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: path.join(temp, 'sidebar-tip-fixture.js'),
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    loader: { '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'stub-heavy-pages',
        setup(build) {
          build.onResolve({ filter: /^\.\/liveVoice$/ }, () => ({ path: 'voice', namespace: 'voice-stub' }));
          build.onLoad({ filter: /.*/, namespace: 'voice-stub' }, () => ({ contents: MOCK_VOICE, loader: 'js' }));
          build.onResolve(
            { filter: /(?:components\/|\.\/)(PersistentAgentPage|TinyAgentsPage|ToolsPage|WhatsAppPage|ApiManagerPage|SubagentPreviewPage)$/ },
            args => ({ path: args.path, namespace: 'page-stub' }),
          );
          build.onLoad({ filter: /.*/, namespace: 'page-stub' }, () => ({
            contents: 'export default function StubPage(){ return null; }',
            loader: 'js',
          }));
        },
      },
    ],
  });

  const jsText = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const cssText = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';

  const server = http.createServer((request, response) => {
    if (request.url === '/fixture.js') {
      response.setHeader('content-type', 'text/javascript; charset=utf-8');
      response.end(jsText);
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${cssText}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
    );
  });

  const executablePath = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find(file => fs.existsSync(file));
  assert.ok(executablePath, 'Chrome or Edge is required');

  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });

    await page.addInitScript(() => {
      localStorage.setItem('orvix.homeMode', 'Fast');
      localStorage.setItem('orvix.profile', JSON.stringify({ name: 'Mahdis', email: 'mahdis@orvix.dev' }));
      window.orvixDesktop = {
        getFastSettings: async () => ({ desktopEnabled: false, workerEnabled: false, workerModel: 'gemini-3.8-flash', transcriptionHints: false, conversationRefinementEnabled: false }),
        configureFast: async input => ({ desktopEnabled: false, workerEnabled: false, workerModel: 'gemini-3.8-flash', transcriptionHints: false, conversationRefinementEnabled: false, ...input }),
        onFastWorkEvent: () => () => {},
        listTinyAgents: async () => ({ rules: [], history: [], shutdownPending: null }),
        onTinyAgentEvent: () => () => {},
        onNotificationOpen: () => () => {},
        getAgentNotifications: async () => ({ items: [], storageError: null }),
        onAgentNotifications: () => () => {},
        markAgentNotificationRead: async () => false,
        markAllAgentNotificationsRead: async () => ({ items: [], storageError: null }),
        onCompanionMemoryChanged: () => () => {},
        listCompanionMemories: async () => ({ enabled: false, revision: 0, contextFloor: 0, records: [], limit: 250, textLimit: 500, error: '' }),
        getUserProfile: async () => null,
        saveUserProfile: async () => undefined,
      };
    });

    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar');
    try {
      await sidebar.waitFor({ timeout: 5000 });
    } catch (waitErr) {
      const diag = await page.evaluate(() => ({
        rootLen: document.getElementById('root')?.innerHTML.length ?? -1,
        rootSample: document.getElementById('root')?.innerHTML.slice(0, 400) ?? '',
        sidebarExists: !!document.querySelector('.sidebar'),
        sidebarStyle: document.querySelector('.sidebar') ? getComputedStyle(document.querySelector('.sidebar')).display : null,
      }));
      throw new Error(`${waitErr.message}\nerrors=${JSON.stringify(errors)}\ndiag=${JSON.stringify(diag)}`);
    }
    const initialRailBox = await sidebar.boundingBox();
    assert.ok(initialRailBox && initialRailBox.width <= 72, `Expected collapsed rail (~68px), got ${initialRailBox?.width}`);

    const titlebarBox = await page.locator('.titlebar').boundingBox();
    assert.ok(titlebarBox, 'Titlebar must exist');
    const railRight = initialRailBox.x + initialRailBox.width;
    const titlebarBottom = titlebarBox.y + titlebarBox.height;

    // Measure first DOM mount latency with subtree MutationObserver
    const mountLatencyMs = await page.evaluate(async () => {
      const btn = document.querySelector('.sidebar .nav-item');
      let resolveMount;
      const mounted = new Promise(resolve => { resolveMount = resolve; });
      const t0 = performance.now();
      const obs = new MutationObserver(() => {
        if (document.getElementById('nav-hover-tooltip')) {
          obs.disconnect();
          resolveMount(performance.now() - t0);
        }
      });
      obs.observe(document.querySelector('.app-shell'), { childList: true, subtree: true });
      btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const elapsed = await Promise.race([mounted, new Promise(r => setTimeout(() => r(-1), 500))]);
      btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      return elapsed;
    });
    assert.ok(mountLatencyMs >= 0 && mountLatencyMs < 50, `Expected near-instant tooltip mount (<50ms), got ${mountLatencyMs}ms`);

    const tooltip = page.locator('#nav-hover-tooltip');
    await tooltip.waitFor({ state: 'detached', timeout: 1500 });

    const targets = [
      { label: 'Home', locator: page.locator('.sidebar .nav-group').nth(0).getByRole('button', { name: 'Home', exact: true }) },
      { label: 'Agent', locator: page.locator('.sidebar .nav-group').nth(0).getByRole('button', { name: 'Agent', exact: true }) },
      { label: 'Tiny Agents', locator: page.locator('.sidebar .nav-group').nth(0).getByRole('button', { name: 'Tiny Agents', exact: true }) },
      { label: 'Tools', locator: page.locator('.sidebar .nav-group').nth(0).getByRole('button', { name: 'Tools', exact: true }) },
      { label: 'WhatsApp', locator: page.locator('.sidebar .folder-parent') },
      { label: 'WhatsApp Dashboard', locator: page.locator('.sidebar .folder-children .nav-child').nth(0) },
      { label: 'WhatsApp Chat', locator: page.locator('.sidebar .folder-children .nav-child').nth(1) },
      { label: 'WhatsApp Modes', locator: page.locator('.sidebar .folder-children .nav-child').nth(2) },
      { label: 'WhatsApp Settings', locator: page.locator('.sidebar .folder-children .nav-child').nth(3) },
      { label: 'Insights', locator: page.locator('.sidebar .nav-group').nth(2).getByRole('button', { name: 'Insights', exact: true }) },
      { label: 'Utility Settings', locator: page.locator('.sidebar .nav-group').nth(2).getByRole('button', { name: 'Settings', exact: true }) },
      { label: 'API Manager', locator: page.locator('.sidebar .nav-group').nth(2).getByRole('button', { name: 'API Manager', exact: true }) },
      { label: 'Profile', locator: page.locator('.sidebar .profile-button') },
    ];

    const seenDetails = {};
    for (const item of targets) {
      await item.locator.hover({ timeout: 2500 });
      await tooltip.waitFor({ state: 'visible', timeout: 1500 });

      const info = await item.locator.evaluate(el => {
        const tip = document.getElementById('nav-hover-tooltip');
        return {
          titleAttr: el.getAttribute('title'),
          ariaLabel: el.getAttribute('aria-label'),
          ariaDescribedBy: el.getAttribute('aria-describedby'),
          tipTitle: tip?.querySelector('strong')?.textContent ?? '',
          tipDetail: tip?.querySelector('span')?.textContent ?? '',
          tipStyle: tip ? {
            borderRadius: getComputedStyle(tip).borderRadius,
            backdropFilter: getComputedStyle(tip).backdropFilter,
            pointerEvents: getComputedStyle(tip).pointerEvents,
          } : null,
        };
      });

      assert.equal(info.titleAttr, null, `${item.label} must not have native title attribute`);
      assert.ok(info.ariaLabel && info.ariaLabel.length > 0, `${item.label} must have aria-label when collapsed`);
      assert.equal(info.ariaDescribedBy, 'nav-hover-tooltip', `${item.label} must link aria-describedby while hovered`);
      assert.ok(info.tipTitle.length > 0 && info.tipDetail.length > 10, `${item.label} must show title + 1-2 line detail`);
      assert.equal(info.tipStyle.pointerEvents, 'none');

      if (item.label === 'Tools' && screenshotPath) {
        fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
        await page.waitForTimeout(140);
        await page.screenshot({ path: screenshotPath, clip: { x: 0, y: 40, width: 380, height: 340 } });
      }
      const cardBox = await tooltip.boundingBox();
      assert.ok(cardBox, `Missing boundingBox for ${item.label}`);
      assert.ok(cardBox.x >= railRight + 8, `${item.label} card x=${cardBox.x} overlaps rail right=${railRight}`);
      assert.ok(cardBox.y >= titlebarBottom + 4, `${item.label} card y=${cardBox.y} overlaps titlebar bottom=${titlebarBottom}`);
      assert.ok(cardBox.y + cardBox.height <= 960 - 8, `${item.label} card bottom=${cardBox.y + cardBox.height} exceeds viewport`);

      seenDetails[item.label] = `${info.tipTitle}: ${info.tipDetail}`;
    }

    assert.notEqual(seenDetails['WhatsApp Settings'], seenDetails['Utility Settings'], 'WhatsApp Settings and Utility Settings must show distinct details');

    // Move away -> card unmounts and aria-describedby is cleaned up
    await page.mouse.move(700, 500);
    await tooltip.waitFor({ state: 'detached', timeout: 1500 });
    const lingeringDescribedBy = await page.evaluate(() => document.querySelectorAll('[aria-describedby="nav-hover-tooltip"]').length);
    assert.equal(lingeringDescribedBy, 0, 'No lingering aria-describedby after mouseleave');

    // Keyboard focus accessibility test
    await targets[3].locator.focus();
    await tooltip.waitFor({ state: 'visible', timeout: 1500 });
    assert.equal(await targets[3].locator.getAttribute('aria-describedby'), 'nav-hover-tooltip');
    await targets[3].locator.evaluate(el => el.blur());
    await tooltip.waitFor({ state: 'detached', timeout: 1500 });

    // Expanded sidebar must NOT show hover card
    await page.getByRole('button', { name: 'Expand navigation', exact: true }).click({ timeout: 2500 });
    await page.waitForFunction(() => (document.querySelector('.sidebar')?.getBoundingClientRect().width ?? 0) >= 160, undefined, { timeout: 1500 });
    const expandedBox = await sidebar.boundingBox();
    assert.ok(expandedBox && expandedBox.width >= 160, `Expected expanded sidebar (~170px), got ${expandedBox?.width}`);
    await targets[3].locator.hover({ timeout: 2500 });
    await page.waitForTimeout(80);
    assert.equal(await tooltip.count(), 0, 'Tooltip must not render when sidebar is expanded');

    // Re-collapse sidebar, resize to mobile (<=750px), open mobile drawer -> labels are visible so no tooltip
    await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click({ timeout: 2500 });
    await page.waitForFunction(() => (document.querySelector('.sidebar')?.getBoundingClientRect().width ?? 999) <= 72, undefined, { timeout: 1500 });
    await page.setViewportSize({ width: 520, height: 900 });
    await page.getByRole('button', { name: 'Expand navigation', exact: true }).click({ timeout: 2500 });
    await page.locator('.sidebar.mobile-open').waitFor({ state: 'visible', timeout: 2000 });
    await targets[3].locator.hover({ timeout: 2500 });
    await page.waitForTimeout(80);
    assert.equal(await tooltip.count(), 0, 'Tooltip must not render inside mobile navigation drawer');

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`);
    console.log(JSON.stringify({
      ok: true,
      mountLatencyMs: Number(mountLatencyMs.toFixed(2)),
      verifiedItems: Object.keys(seenDetails).length,
      sampleDetails: {
        Home: seenDetails.Home,
        Tools: seenDetails.Tools,
        WhatsAppSettings: seenDetails['WhatsApp Settings'],
        UtilitySettings: seenDetails['Utility Settings'],
        Profile: seenDetails.Profile,
      },
    }, null, 2));
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
