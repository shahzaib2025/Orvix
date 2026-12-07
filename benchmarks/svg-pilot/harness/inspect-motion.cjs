#!/usr/bin/env node
// Test harness only. Samples real browser animation state at multiple times.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const fixture = process.argv[2] || 'ambient-motion';
const runs = fs.readdirSync(path.join(root, 'results', 'runs'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name.startsWith(fixture + '-'))
  .map(entry => path.join(root, 'results', 'runs', entry.name))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
if (!runs.length) throw new Error('No run found for ' + fixture);
const runDir = runs[0];
const project = path.join(runDir, 'project');
const entry = fs.existsSync(path.join(project, 'index.html')) ? '/index.html' : null;
if (!entry) throw new Error('No index.html in ' + project);

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(project, '.' + (pathname === '/' ? entry : pathname));
    if (file !== project && !file.startsWith(project + path.sep)) throw new Error('Outside project');
    const content = fs.readFileSync(file);
    response.writeHead(200, { 'content-type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
});

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const executablePath = chromeCandidates.find(file => fs.existsSync(file));
if (!executablePath) throw new Error('No Chrome/Edge executable found.');

const sample = page => page.evaluate(() => {
  const name = element => element.getAttribute('class') || element.id || element.tagName;
  const read = element => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      target: name(element),
      transform: style.transform,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      rect: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
    };
  };
  return {
    animations: document.getAnimations().map(animation => ({
      animationName: animation.animationName ?? null,
      playState: animation.playState,
      currentTime: animation.currentTime,
      target: animation.effect?.target ? name(animation.effect.target) : null,
    })),
    cloud: [...document.querySelectorAll('.cloud')].map(read),
    blades: [...document.querySelectorAll('.blade')].slice(0, 5).map(read),
    card: document.querySelector('.scene-card') ? read(document.querySelector('.scene-card')) : null,
    title: document.title,
  };
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${entry}`;
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    const start = await sample(page);
    await page.screenshot({ path: path.join(runDir, 'motion-start.png'), animations: 'allow' });
    await page.waitForTimeout(1600);
    const later = await sample(page);
    await page.screenshot({ path: path.join(runDir, 'motion-later.png'), animations: 'allow' });
    await context.close();

    const reducedContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(url, { waitUntil: 'load' });
    await reducedPage.waitForTimeout(400);
    const reduced = await sample(reducedPage);
    await reducedPage.screenshot({ path: path.join(runDir, 'motion-reduced.png'), animations: 'allow' });
    await reducedContext.close();

    const changed = (left, right) => {
      const a = left.map(item => item.transform).join('|');
      const b = right.map(item => item.transform).join('|');
      return a !== b;
    };
    const summary = {
      fixture,
      runDir,
      url,
      sampledAt: new Date().toISOString(),
      start,
      later,
      reduced,
      checks: {
        cloudCount: start.cloud.length,
        bladeCount: start.blades.length,
        animationCount: start.animations.length,
        cloudChanged: changed(start.cloud, later.cloud),
        grassChanged: changed(start.blades, later.blades),
        reducedAnimationCount: reduced.animations.length,
        reducedContentPresent: Boolean(reduced.card),
      },
      limitation: 'This samples visible computed transforms at two times. It does not prove continuous frame rate or smoothness.',
    };
    fs.writeFileSync(path.join(runDir, 'motion.json'), JSON.stringify(summary, null, 2));
    console.log('MOTION ' + path.join(runDir, 'motion.json'));
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
