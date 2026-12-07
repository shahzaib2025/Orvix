const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-nav-compact-'));
  const bundle = await require('esbuild').build({
    stdin: {
      contents: `
        import { useRef, useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import AgentMessageNavigator from './src/components/AgentMessageNavigator';

        window.__navObsCount = 0;
        const OrigIO = window.IntersectionObserver;
        window.IntersectionObserver = class extends OrigIO {
          constructor(cb, opts) {
            super(cb, opts);
            window.__navObsCount += 1;
          }
        };

        function Fixture() {
          const scrollRef = useRef(null);
          const [mode, setMode] = useState('small');
          const [streamReply, setStreamReply] = useState('Initial reply chunk.');

          window.__setMode = setMode;
          window.__setStreamReply = setStreamReply;

          const messages = mode === 'small'
            ? [
                { id: 't1', prompt: 'First turn prompt', reply: streamReply },
                { id: 't2', prompt: 'Second turn prompt', reply: 'Second reply.' },
                { id: 't3', prompt: 'Third turn prompt', reply: 'Third reply.' },
              ]
            : Array.from({ length: 80 }, (_, idx) => ({
                id: 'turn-' + idx,
                prompt: 'Turn ' + (idx + 1) + ' prompt text',
                reply: idx === 79 ? streamReply : 'Reply ' + (idx + 1),
              }));

          return (
            <div className="viewport" style={{ position: 'relative', width: '100%', height: '620px', background: '#18181b' }}>
              <div className="scroll" ref={scrollRef} style={{ height: '100%', overflow: 'auto' }}>
                <div>
                  {messages.map(msg => (
                    <article key={msg.id} data-agent-message-id={msg.id} style={{ height: '320px', padding: '20px 60px' }}>
                      <p>{msg.prompt}</p>
                      <p>{msg.reply}</p>
                    </article>
                  ))}
                </div>
              </div>
              <AgentMessageNavigator
                scrollRef={scrollRef}
                messages={messages}
                onNavigate={id => {
                  const target = scrollRef.current?.querySelector('[data-agent-message-id="' + id + '"]');
                  target?.scrollIntoView({ block: 'start' });
                }}
              />
            </div>
          );
        }

        createRoot(document.getElementById('root')).render(<Fixture />);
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
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', request.url === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
    response.end(
      request.url === '/fixture.js'
        ? javascript
        : `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#09090b;color:#eee;font:14px Segoe UI,sans-serif}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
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
    browser = await require('playwright-core').chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const nav = page.getByRole('navigation', { name: 'Messages in this conversation' });
    await nav.waitFor();

    // 1. Small 3-turn layout stays compact (30px tall) and hover/keyboard work
    const smallMetrics = await page.evaluate(() => ({
      railHeight: document.querySelector('.agent-message-nav-markers').getBoundingClientRect().height,
      obsCount: window.__navObsCount,
    }));
    assert.equal(smallMetrics.railHeight, 30);

    // Streaming reply updates must NOT rebuild IntersectionObserver
    await page.evaluate(() => {
      window.__setStreamReply('Streaming chunk 1');
    });
    await page.waitForTimeout(40);
    await page.evaluate(() => {
      window.__setStreamReply('Streaming chunk 2 with more words');
    });
    await page.waitForTimeout(40);
    assert.equal(
      await page.evaluate(() => window.__navObsCount),
      smallMetrics.obsCount,
      'reply updates must not tear down and recreate IntersectionObserver',
    );

    const markers = nav.getByRole('button');
    await markers.nth(0).hover();
    const tooltip = page.getByRole('tooltip');
    assert.match(await tooltip.innerText(), /First turn prompt/);
    assert.match(await tooltip.innerText(), /Streaming chunk 2 with more words/);

    await markers.nth(2).click();
    await page.waitForFunction(() => document.querySelector('.scroll').scrollTop > 300);

    // 2. Large 80-turn layout stays capped at <= 240px and keeps 10px ticks
    await page.evaluate(() => window.__setMode('many'));
    await page.waitForFunction(() => document.querySelectorAll('.agent-message-nav-marker').length === 80);

    const manyMetrics = await page.evaluate(() => {
      const rail = document.querySelector('.agent-message-nav-markers');
      const marker = document.querySelector('.agent-message-nav-marker');
      return {
        railHeight: rail.getBoundingClientRect().height,
        railScrollHeight: rail.scrollHeight,
        markerHeight: marker.getBoundingClientRect().height,
      };
    });
    assert.ok(manyMetrics.railHeight <= 241, `rail must stay <= 240px, got ${manyMetrics.railHeight}`);
    assert.ok(manyMetrics.railScrollHeight >= 790, `80 markers should scroll inside rail, got ${manyMetrics.railScrollHeight}`);
    assert.equal(manyMetrics.markerHeight, 10, 'each marker must remain 10px tall instead of collapsing');
    assert.equal(await page.getByRole('scrollbar').count(), 0);

    // Move cursor off the left rail so auto-tracking resumes when outer chat scrolls
    await page.mouse.move(300, 300);
    await page.evaluate(() => {
      const sc = document.querySelector('.scroll');
      sc.scrollTop = sc.scrollHeight - sc.clientHeight;
    });
    await page.waitForFunction(() => {
      const rail = document.querySelector('.agent-message-nav-markers');
      const active = document.querySelector('.agent-message-nav-marker.is-active');
      return active && rail.scrollTop > 0;
    });

    await page.setViewportSize({ width: 650, height: 700 });
    assert.equal(await nav.isVisible(), false);

    assert.deepEqual(errors, []);
    console.log('PASS: AgentMessageNavigator keeps exact tick style, caps height at 240px for long sessions, avoids observer rebuilds during streaming, auto-tracks active turn, and hides on narrow viewports.');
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
