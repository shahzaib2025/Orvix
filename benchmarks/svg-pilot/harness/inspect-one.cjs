#!/usr/bin/env node
// Test harness only. Uses Orvix's existing preview inspection without changing product code.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { previewWebsite } = require('../../../electron/agent/preview-website.cjs');
const { createImageStore } = require('../../../electron/agent/image-store.cjs');

const root = path.resolve(__dirname, '..');
const fixture = process.argv[2];
const requestedRun = process.argv[3];
if (!fixture) throw new Error('Usage: node inspect-one.cjs <fixture-id> [run-directory]');

let runDir;
if (requestedRun) runDir = path.resolve(requestedRun);
else {
  const runs = fs.readdirSync(path.join(root, 'results', 'runs'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith(fixture + '-'))
    .map(entry => path.join(root, 'results', 'runs', entry.name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!runs.length) throw new Error('No run found for ' + fixture);
  runDir = runs[0];
}
const project = path.join(runDir, 'project');
const icon = path.join(project, 'icon.svg');
const entry = fs.existsSync(path.join(project, 'index.html')) ? '/index.html' : fs.existsSync(icon) ? '/icon.svg' : null;
if (!entry) throw new Error('No index.html or icon.svg in ' + project);

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const relative = pathname === '/' ? entry : pathname;
    const file = path.resolve(project, '.' + relative);
    if (file !== project && !file.startsWith(project + path.sep)) throw new Error('Outside project');
    const content = fs.readFileSync(file);
    response.writeHead(200, { 'content-type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${entry}`;
  const imageStore = createImageStore({ getPath: () => path.join(runDir, 'inspection-data') });
  const taskId = `inspect-${fixture}-${Date.now()}`;
  const requestId = 'inspect';
  try {
    const result = await previewWebsite({
      url,
      taskId,
      requestId,
      signal: AbortSignal.timeout(120000),
      imageStore,
      screenshots: true,
      audit: false,
      viewports: [{ width: 390, height: 844 }, { width: 1440, height: 900 }],
    });
    const summary = {
      fixture,
      runDir,
      project,
      inspectedAt: new Date().toISOString(),
      url: result.url,
      views: result.views.map(view => ({
        label: view.label,
        width: view.width,
        height: view.height,
        image: view.image?.file ?? view.image ?? null,
        errors: view.errors,
        metrics: view.metrics,
        viewportFit: view.metrics?.viewportFit ?? null,
        readableContent: view.metrics?.readableContent ?? null,
        composition: view.metrics?.composition ?? null,
      })),
    };
    fs.writeFileSync(path.join(runDir, 'inspection.json'), JSON.stringify(summary, null, 2));
    console.log('INSPECTION ' + path.join(runDir, 'inspection.json'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
