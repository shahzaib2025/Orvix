const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('the Overview card paints above the toolbar fade', async t => {
  const executablePath = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find(file => fs.existsSync(file));
  if (!executablePath) {
    t.skip('Chrome or Edge is required');
    return;
  }
  const dashboardCss = fs.readFileSync(path.join(__dirname, '../src/components/agent-dashboard.css'), 'utf8');
  const overviewCss = fs.readFileSync(path.join(__dirname, '../src/components/agent-overview-card.css'), 'utf8');
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.setContent(`<!doctype html><style>
      html,body{margin:0;width:100%;height:100%;background:#171717}
      ${dashboardCss}
      ${overviewCss}
    </style>
    <div class="agent-dashboard" style="height:800px">
      <div class="agent-toolbar"></div>
      <div class="agent-toolbar-fade" aria-hidden="true"></div>
      <div class="agent-overview-layer">
        <aside class="agent-overview-card" aria-label="Agent Overview">
          <div class="agent-overview-header"><span class="agent-overview-title">Overview</span></div>
          <div class="agent-overview-list" style="min-height:170px"></div>
        </aside>
      </div>
    </div>`);
    await page.waitForTimeout(250);
    const result = await page.evaluate(() => {
      const card = document.querySelector('.agent-overview-card');
      const fade = document.querySelector('.agent-toolbar-fade');
      const rect = card.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 20);
      return {
        cardTop: rect.top,
        fadeTop: fade.getBoundingClientRect().top,
        cardHit: Boolean(hit && card.contains(hit)),
        hitClass: hit?.className ?? null,
      };
    });
    assert.ok(result.cardTop > 45, 'card stays below the toolbar');
    assert.ok(result.fadeTop < result.cardTop, 'fade overlaps the card area');
    assert.equal(result.cardHit, true, `Overview card must paint above the fade (hit ${result.hitClass})`);
  } finally {
    await browser.close();
  }
});
