// Reproduces a live read result moving from "running" to "completed".
// React error #310 appears here if useStickToBottom is called after an
// early return in ReadFileResult.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const root = path.resolve(__dirname, '..');
  const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-read-result-'));
  const bundle = await require('esbuild').build({
    stdin: {
      contents: `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { AgentActivityTimeline } from './src/components/AgentActivityTimeline';
        import './src/components/agent-dashboard.css';

        const path = 'C:\\\\Users\\\\HP\\\\Desktop\\\\Meadowlight Hero\\\\index.html';
        const running = {
          kind: 'tool', id: 'read-1', name: 'read',
          detail: path + ' lines 1-80 (80 lines)',
          input: JSON.stringify({ file: path }),
          output: '', status: 'running', startedAt: Date.now(),
        };
        const completed = {
          ...running, status: 'completed', durationMs: 1200,
          output: '1\\u2192<!doctype html>\\n2\\u2192<html>\\n3\\u2192<body>hi</body>\\n4\\u2192</html>',
        };
        const empty = { ...completed, output: '' };
        const failedEmpty = { ...completed, failed: true, output: '' };

        function Fixture() {
          const [tool, setTool] = useState(running);
          window.fixture = {
            complete: () => setTool(completed),
            empty: () => setTool(empty),
            failEmpty: () => setTool(failedEmpty),
            rerun: () => setTool(running),
          };
          return <AgentActivityTimeline pending={true} items={[tool]} />;
        }

        createRoot(document.getElementById('root')).render(<Fixture/>);
      `,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: path.join(bundleDir, 'fixture.js'),
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';

  const server = http.createServer((request, response) => {
    response.setHeader('content-type', request.url === '/fixture.js' ? 'text/javascript' : 'text/html');
    response.end(request.url === '/fixture.js'
      ? javascript
      : `<!doctype html><html><head><style>body{background:#181819;color:#eee;max-width:900px;margin:30px auto;font-family:Segoe UI,sans-serif}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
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
    browser = await require('playwright-core').chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => window.fixture?.complete);

    await page.locator('.agent-tool-group-heading').click();
    await page.locator('.agent-tool-row-summary').click();
    await page.getByText('Waiting for file lines').waitFor();
    assert.deepEqual(errors, [], 'running read result renders without hook errors');

    await page.evaluate(() => window.fixture.complete());
    await page.waitForFunction(() => document.querySelectorAll('.agent-tool-code-line').length === 4);
    assert.deepEqual(errors, [], 'read result completes without React #310');

    await page.evaluate(() => window.fixture.empty());
    await page.getByText('No file lines captured.').waitFor();
    assert.deepEqual(errors, [], 'empty completed read result renders without hook errors');

    await page.evaluate(() => window.fixture.failEmpty());
    await page.getByText('Failed to read file.').waitFor();
    assert.deepEqual(errors, [], 'failed empty read result renders without hook errors');

    await page.evaluate(() => window.fixture.rerun());
    await page.getByText('Waiting for file lines').waitFor();
    await page.evaluate(() => window.fixture.complete());
    await page.waitForFunction(() => document.querySelectorAll('.agent-tool-code-line').length === 4);
    assert.deepEqual(errors, [], 'repeated running to completed transitions stay stable');

    console.log('PASS: read results survive running/completed/empty/failed transitions with no React #310.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(bundleDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
