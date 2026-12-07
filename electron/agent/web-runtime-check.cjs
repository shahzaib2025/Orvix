#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { createStaticPreview } = require('./static-preview.cjs');
const { checkCssSyntax, checkCssContainmentHazards, checkHtmlAssetReferences } = require('./static-validator.cjs');
const { runBrowserWorkflow } = require('./browser-workflow.cjs');

function browserPath() {
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe')
      ]
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = candidates.find(file => file && fs.existsSync(file));
  return found || null;
}

function parseArgs() {
  const args = process.argv.slice(2);
  let dir = process.cwd();
  let timeout = 16000;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dir' && args[i + 1]) {
      dir = path.resolve(args[++i]);
    } else if (args[i] === '--timeout' && args[i + 1]) {
      timeout = parseInt(args[++i], 10) || 16000;
    }
  }
  return { dir, timeout };
}

function findHtmlPages(baseDir) {
  const htmlFiles = [];
  const ignoredDirs = new Set(['node_modules', '.git', 'dist', 'build', '.test', '.scratch', 'scratch', 'tools', 'tests', 'test', 'spec']);

  function scan(currentDir, depth) {
    if (depth > 2) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name) && !entry.name.startsWith('.')) {
          scan(path.join(currentDir, entry.name), depth + 1);
        }
      } else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
        const rel = path.relative(baseDir, path.join(currentDir, entry.name)).replace(/\\/g, '/');
        htmlFiles.push(rel);
        if (htmlFiles.length >= 8) return;
      }
    }
  }

  scan(baseDir, 0);
  htmlFiles.sort((a, b) => {
    if (a.toLowerCase() === 'index.html') return -1;
    if (b.toLowerCase() === 'index.html') return 1;
    return a.localeCompare(b);
  });
  return htmlFiles;
}

async function auditPage(page, pageUrl, relName) {
  const errors = [];

  page.on('pageerror', err => {
    const msg = err && err.stack ? err.stack : String(err);
    errors.push(`[${relName}] Uncaught exception: ${msg.slice(0, 400)}`);
  });

  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const loc = msg.location()?.url || '';
      if (!text.includes('favicon.ico') && !loc.includes('favicon.ico')) {
        errors.push(`[${relName}] Console error: ${text.slice(0, 350)}`);
      }
    }
  });

  page.on('requestfailed', req => {
    const failure = req.failure()?.errorText || 'failed';
    const reqUrl = req.url();
    if (!reqUrl.includes('favicon.ico')) {
      errors.push(`[${relName}] Resource 404/failed: ${req.method()} ${reqUrl} (${failure})`);
    }
  });

  page.on('response', res => {
    const status = res.status();
    const url = res.url();
    if (status >= 400 && !url.includes('favicon.ico')) {
      errors.push(`[${relName}] Resource failed to load (HTTP ${status}): ${url}`);
    }
  });

  // Handle favicon silently
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));

  // 1. Desktop load
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 18000 });
  await page.waitForLoadState('load', { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(250);

  // Check desktop horizontal overflow
  const desktopOverflow = await page.evaluate(() => {
    const docWidth = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    return scrollWidth > docWidth + 3 ? { docWidth, scrollWidth } : null;
  });
  if (desktopOverflow) {
    errors.push(`[${relName}] Desktop layout horizontal overflow at 1440px (content width ${desktopOverflow.scrollWidth}px exceeds viewport 1440px)`);
  }

  // 2. Mobile Viewport & Overflow Audit
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);

  const mobileOverflow = await page.evaluate(() => {
    const docWidth = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    if (scrollWidth > docWidth + 3) {
      const culprits = [];
      for (const el of document.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect();
        if (rect.right > docWidth + 3) {
          const id = el.id ? '#' + el.id : '';
          const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '';
          culprits.push(`${el.tagName.toLowerCase()}${id}${cls} (width: ${Math.round(rect.width)}px)`);
          if (culprits.length >= 3) break;
        }
      }
      return { docWidth, scrollWidth, culprits };
    }
    return null;
  });
  if (mobileOverflow) {
    errors.push(`[${relName}] Mobile layout horizontal overflow at 390px (content width ${mobileOverflow.scrollWidth}px exceeds 390px). Culprits: ${mobileOverflow.culprits.join(', ')}`);
  }

  // Restore desktop viewport for interactive, sticky, and animation audits
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(100);

  // 3. Local Anchor Resolution Audit
  const brokenAnchors = await page.evaluate(() => {
    const broken = [];
    for (const a of document.querySelectorAll('a[href^="#"]')) {
      const href = a.getAttribute('href');
      if (href && href.length > 1 && !href.startsWith('#!')) {
        const targetId = decodeURIComponent(href.slice(1));
        if (!document.getElementById(targetId) && !document.querySelector(`[name="${targetId}"]`)) {
          broken.push(href);
        }
      }
    }
    return Array.from(new Set(broken)).slice(0, 5);
  });
  if (brokenAnchors.length > 0) {
    errors.push(`[${relName}] Broken local anchor links (target IDs do not exist): ${brokenAnchors.join(', ')}`);
  }

  // 4. Synthetic Interaction Fuzzing
  const interactiveSelectors = await page.evaluate(() => {
    const targets = [];
    const elements = Array.from(document.querySelectorAll('button, [role="button"], a[href^="#"], input[type="submit"], input[type="button"], details summary, .tab, .accordion, .btn, .nav-toggle, .menu-toggle'));
    for (const el of elements.slice(0, 10)) {
      if (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null) {
        if (el.id) {
          targets.push('#' + el.id);
        } else if (el.className && typeof el.className === 'string') {
          const firstClass = el.className.trim().split(/\s+/)[0];
          if (firstClass) targets.push('.' + firstClass);
        }
      }
    }
    return Array.from(new Set(targets)).slice(0, 8);
  });

  for (const sel of interactiveSelectors) {
    try {
      const locator = page.locator(sel).first();
      if (await locator.count() > 0 && await locator.isVisible()) {
        await locator.click({ timeout: 500 }).catch(() => {});
        await page.waitForTimeout(60);
      }
    } catch {
      // Ignored
    }
  }

  // 5. Synthetic Hover Fuzzing (trigger mouseenter and dynamic asset preview on cards/rows)
  const dataPreviewTargets = page.locator('[data-preview]');
  const previewCount = Math.min(await dataPreviewTargets.count(), 16);
  for (let i = 0; i < previewCount; i++) {
    try {
      const loc = dataPreviewTargets.nth(i);
      if (await loc.isVisible()) {
        await loc.hover({ timeout: 500 }).catch(() => {});
        await page.waitForTimeout(40);
      }
    } catch {
      // Ignored
    }
  }

  const hoverSelectors = await page.evaluate(() => {
    const targets = [];
    const elements = Array.from(document.querySelectorAll('[data-hover], tr[data-cat], .reg-row, [data-tooltip], [role="row"], .card, .product-card'));
    for (const el of elements.slice(0, 15)) {
      if (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null) {
        if (el.id) {
          targets.push('#' + el.id);
        } else if (el.className && typeof el.className === 'string') {
          const firstClass = el.className.trim().split(/\s+/)[0];
          if (firstClass) targets.push('.' + firstClass);
        }
      }
    }
    return Array.from(new Set(targets)).slice(0, 8);
  });

  for (const sel of hoverSelectors) {
    try {
      const locator = page.locator(sel).first();
      if (await locator.count() > 0 && await locator.isVisible()) {
        await locator.hover({ timeout: 500 }).catch(() => {});
        await page.waitForTimeout(60);
      }
    } catch {
      // Ignored
    }
  }

  // 6. Broken Pointer & Invisible Cursor Audit (cursor: none without active cursor element)
  const cursorNoneIssues = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('*')).filter(el => {
      try {
        const s = window.getComputedStyle(el);
        return s.cursor === 'none';
      } catch {
        return false;
      }
    });
    if (rows.length === 0) return null;
    const customCursors = Array.from(document.querySelectorAll('[class*="cursor"], [id*="cursor"]')).filter(el => {
      try {
        const s = window.getComputedStyle(el);
        return (s.position === 'fixed' || s.position === 'absolute') && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
      } catch {
        return false;
      }
    });
    if (customCursors.length === 0) {
      const sample = rows[0];
      const tag = sample.tagName.toLowerCase();
      const cls = sample.className && typeof sample.className === 'string' ? '.' + sample.className.trim().split(/\s+/)[0] : '';
      return `${rows.length} element(s) (e.g. ${tag}${cls}) have 'cursor: none', but no active custom cursor element is rendered on screen. The mouse pointer invisibly disappears.`;
    }
    return null;
  });
  if (cursorNoneIssues) {
    errors.push(`[${relName}] Broken pointer experience: ${cursorNoneIssues}`);
  }

  // 7. Sticky Positioning & Overflow Containment Audit
  const stickyIssues = await page.evaluate(async () => {
    const defects = [];
    const allEls = Array.from(document.querySelectorAll('*'));
    const stickyEls = allEls.filter(el => {
      try {
        return window.getComputedStyle(el).position === 'sticky';
      } catch {
        return false;
      }
    });

    for (const el of stickyEls) {
      const tag = el.tagName.toLowerCase();
      const id = el.id ? '#' + el.id : '';
      const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '';
      const sel = `${tag}${id}${cls}`;

      // 1. Ancestor containment check
      let curr = el.parentElement;
      while (curr && curr !== document.documentElement) {
        const cs = window.getComputedStyle(curr);
        const ox = cs.overflowX;
        const oy = cs.overflowY;
        const ov = cs.overflow;
        const cTag = curr.tagName.toLowerCase();
        const cId = curr.id ? '#' + curr.id : '';
        const cCls = curr.className && typeof curr.className === 'string' ? '.' + curr.className.trim().split(/\s+/)[0] : '';
        const cSel = `${cTag}${cId}${cCls}`;

        if (['hidden', 'scroll', 'auto'].includes(ox) || ['hidden', 'scroll', 'auto'].includes(oy) || ['hidden', 'scroll', 'auto'].includes(ov)) {
          const culpritProp = ox === oy ? `overflow: ${ox}` : `overflow-x: ${ox}, overflow-y: ${oy}`;
          defects.push(`Sticky element <${sel}> fails: ancestor <${cSel}> has '${culpritProp}', which breaks 'position: sticky' containment. Replace with 'overflow-x: clip' or remove overflow from the ancestor.`);
          break;
        }
        curr = curr.parentElement;
      }

      // 2. Scroll displacement check
      const parent = el.parentElement;
      if (parent) {
        const initialParentRect = parent.getBoundingClientRect();
        if (initialParentRect.height > window.innerHeight) {
          const targetScroll = window.scrollY + initialParentRect.top + (initialParentRect.height / 2) - 300;
          window.scrollTo(0, Math.max(0, targetScroll));
          await new Promise(r => setTimeout(r, 60));

          const vRect = el.getBoundingClientRect();
          const pRect = parent.getBoundingClientRect();

          // If parent is actively spanning the viewport, sticky element must not have slipped off-screen
          if (pRect.top < 0 && pRect.bottom > vRect.height + 60) {
            if (vRect.top < -20) {
              defects.push(`Sticky element <${sel}> slipped off-screen (top: ${Math.round(vRect.top)}px) while parent container is in active viewport. Sticky positioning failed.`);
            }
          }
        }
      }
    }
    window.scrollTo(0, 0);
    return defects;
  });
  if (stickyIssues && stickyIssues.length > 0) {
    for (const issue of stickyIssues) {
      errors.push(`[${relName}] ${issue}`);
    }
  }

  // 8. Scroll-Triggered Animation & Visibility Settlement Audit
  const animationIssues = await page.evaluate(async () => {
    const defects = [];
    const docHeight = document.documentElement.scrollHeight;
    const vh = window.innerHeight;

    if (docHeight > vh * 1.2) {
      // Incremental scroll sweep down the page to trigger IntersectionObservers & ScrollTriggers
      const scrollStep = Math.min(650, Math.floor(vh * 0.75));
      for (let sy = 0; sy < docHeight; sy += scrollStep) {
        window.scrollTo(0, sy);
        await new Promise(r => setTimeout(r, 40));
      }
      window.scrollTo(0, docHeight);
      await new Promise(r => setTimeout(r, 150));

      // Query content elements that often receive scroll-triggered reveal animations
      const animatedCandidates = Array.from(document.querySelectorAll('.card, .after-card, [data-reveal], [data-split], [data-after], .step, .product-card'));
      for (const el of animatedCandidates.slice(0, 30)) {
        const s = window.getComputedStyle(el);
        const opacity = parseFloat(s.opacity);
        if (opacity < 0.05 || s.visibility === 'hidden') {
          const tag = el.tagName.toLowerCase();
          const id = el.id ? '#' + el.id : '';
          const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '';
          const sel = `${tag}${id}${cls}`;
          const text = (el.textContent || '').trim().slice(0, 30);
          defects.push(`Element <${sel}> ("${text}...") remained invisible (opacity: ${s.opacity}, visibility: ${s.visibility}) after scrolling through the page. Scroll animation trigger failed.`);
        }
      }
      window.scrollTo(0, 0);
    }
    return defects;
  });
  if (animationIssues && animationIssues.length > 0) {
    for (const issue of animationIssues) {
      errors.push(`[${relName}] ${issue}`);
    }
  }

  return errors;
}

async function runWebSmokeCheck() {
  const { dir, timeout } = parseArgs();
  const pages = findHtmlPages(dir);

  if (pages.length === 0) {
    console.log('[Web Multi-Page Smoke Check]: No HTML files found in directory. Skipping smoke test.');
    process.exit(0);
  }

  const execPath = browserPath();
  if (!execPath) {
    console.warn('[Web Multi-Page Smoke Check Notice]: Neither Chrome nor Edge executable was found for headless browser smoke test. Skipping.');
    process.exit(0);
  }

  let playwright;
  try {
    playwright = require('playwright-core');
  } catch (err) {
    console.warn('[Web Multi-Page Smoke Check Notice]: playwright-core is not accessible. Skipping smoke test.');
    process.exit(0);
  }

  // 1. Start ephemeral HTTP server
  const server = createStaticPreview(dir);
  let port;
  try {
    await new Promise((resolve, reject) => {
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
      server.on('error', reject);
    });
  } catch (err) {
    console.error(`[Web Multi-Page Smoke Check Error]: Failed to start static preview server: ${err.message}`);
    process.exit(1);
  }

  let browser = null;
  const allErrors = [];

  // 0. Static CSS Syntax & Brace Depth Audit
  const ignoredScanDirs = new Set(['node_modules', '.git', 'dist', 'build', '.test', '.scratch', 'scratch', 'tools', 'tests', 'test', 'spec']);
  function scanCssFiles(currentDir, depth = 0) {
    if (depth > 3) return;
    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && !ignoredScanDirs.has(entry.name) && !entry.name.startsWith('.')) {
          scanCssFiles(path.join(currentDir, entry.name), depth + 1);
        } else if (entry.isFile() && /\.css$/i.test(entry.name)) {
          const filePath = path.join(currentDir, entry.name);
          const content = fs.readFileSync(filePath, 'utf8');
          const cssIssues = checkCssSyntax(content, entry.name);
          for (const issue of cssIssues) {
            allErrors.push(`[${path.relative(dir, filePath).replace(/\\/g, '/')}] ${issue.message}`);
          }
          const containmentIssues = checkCssContainmentHazards(content, entry.name);
          for (const issue of containmentIssues) {
            allErrors.push(`[${path.relative(dir, filePath).replace(/\\/g, '/')}] ${issue.message}`);
          }
        }
      }
    } catch {}
  }
  scanCssFiles(dir);

  // 0b. Static HTML Asset References Audit
  function scanHtmlAssets(currentDir, depth = 0) {
    if (depth > 3) return;
    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && !ignoredScanDirs.has(entry.name) && !entry.name.startsWith('.')) {
          scanHtmlAssets(path.join(currentDir, entry.name), depth + 1);
        } else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
          const filePath = path.join(currentDir, entry.name);
          const content = fs.readFileSync(filePath, 'utf8');
          const assetIssues = checkHtmlAssetReferences(content, entry.name, path.dirname(filePath));
          for (const issue of assetIssues) {
            allErrors.push(`[${path.relative(dir, filePath).replace(/\\/g, '/')}] ${issue.message}`);
          }
        }
      }
    } catch {}
  }
  scanHtmlAssets(dir);

  try {
    browser = await playwright.chromium.launch({
      executablePath: execPath,
      headless: true,
      args: [
        '--no-first-run',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--mute-audio',
        '--no-sandbox'
      ]
    });

    const context = await browser.newContext();
    for (const pageFile of pages) {
      const page = await context.newPage();
      const pageUrl = `http://127.0.0.1:${port}/${pageFile === 'index.html' ? '' : pageFile}`;

      try {
        const pageErrors = await auditPage(page, pageUrl, pageFile);
        allErrors.push(...pageErrors);
      } catch (err) {
        allErrors.push(`[${pageFile}] Headless page execution failure: ${err.message}`);
      } finally {
        await page.close().catch(() => {});
      }
    }

    // 9. Automated Headless Assertion Suite Execution
    const assertionCandidates = [
      path.join(dir, 'assertions.json'),
      path.join(dir, 'tests', 'assertions.json'),
      path.join(dir, '.orvix', 'assertions.json'),
      path.join(dir, '.orvix-assertions.json')
    ];
    const assertionFile = assertionCandidates.find(f => fs.existsSync(f));
    if (assertionFile) {
      try {
        const rawSuite = JSON.parse(fs.readFileSync(assertionFile, 'utf8'));
        const scenarios = Array.isArray(rawSuite) ? rawSuite : Array.isArray(rawSuite.scenarios) ? rawSuite.scenarios : [];
        if (scenarios.length > 0) {
          console.log(`[Web Headless Assertion Harness]: Discovered assertion suite in ${path.relative(dir, assertionFile)} with ${scenarios.length} scenario(s). Executing...`);
          for (const scenario of scenarios) {
            const scenarioName = scenario.name || scenario.label || `Scenario ${scenarios.indexOf(scenario) + 1}`;
            const targetPage = scenario.page || scenario.url || 'index.html';
            const pageUrl = `http://127.0.0.1:${port}/${targetPage === 'index.html' ? '' : targetPage.replace(/^\//, '')}`;
            const page = await context.newPage();
            try {
              await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
              await page.waitForTimeout(100);
              const workflowResult = await runBrowserWorkflow(page, scenario.steps, {
                signal: { aborted: false },
                localUrl: u => u.startsWith('http') ? u : `http://127.0.0.1:${port}/${u.replace(/^\//, '')}`
              });
              if (workflowResult.status === 'failed') {
                const failedStep = workflowResult.steps.find(s => s.status === 'failed');
                const stepNum = failedStep ? failedStep.index + 1 : '?';
                const reason = failedStep?.reason || `Expected ${failedStep?.kind} on '${failedStep?.selector}' to match ${JSON.stringify(failedStep?.expected)}, but actual was ${JSON.stringify(failedStep?.actual)}`;
                allErrors.push(`[Headless Assertion Failure — "${scenarioName}"]: Step ${stepNum} (${failedStep?.action || 'action'}): ${reason}`);
              }
            } catch (err) {
              allErrors.push(`[Headless Assertion Error — "${scenarioName}"]: ${err.message}`);
            } finally {
              await page.close().catch(() => {});
            }
          }
        }
      } catch (err) {
        allErrors.push(`[Headless Assertion Suite]: Invalid assertion file '${path.basename(assertionFile)}': ${err.message}`);
      }
    }
    await context.close().catch(() => {});
  } catch (err) {
    allErrors.push(`Headless browser fatal failure: ${err.message}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }

  // Deduplicate errors
  const uniqueErrors = Array.from(new Set(allErrors));
  if (uniqueErrors.length > 0) {
    console.error('================================================================================');
    console.error(`[WEB MULTI-PAGE RUNTIME AUDIT FAILED: ${uniqueErrors.length} DEFECT(S) FOUND]`);
    console.error('================================================================================');
    for (const err of uniqueErrors) {
      console.error(`- ${err}`);
    }
    console.error('================================================================================');
    console.error('CRITICAL: Resolve the above runtime errors, missing resources, or layout overflow defects.');
    process.exit(1);
  }

  console.log(`[Web Multi-Page Runtime Audit PASSED]: Tested ${pages.length} page(s) across Desktop (1440px) and Mobile (390px). 0 runtime exceptions, 0 broken requests, 0 overflow defects.`);
  process.exit(0);
}

if (require.main === module) {
  runWebSmokeCheck().catch(err => {
    console.error('[Web Multi-Page Smoke Check Fatal]:', err);
    process.exit(1);
  });
}

module.exports = { browserPath, auditPage, runWebSmokeCheck };
