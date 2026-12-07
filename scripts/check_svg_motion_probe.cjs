const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { previewWebsite } = require('../electron/agent/preview-website.cjs');
const { createImageStore } = require('../electron/agent/image-store.cjs');

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Motion probe fixture</title>
<style>
  body{margin:0;background:#eef5e9}
  #scene{position:relative;width:800px;height:600px;overflow:hidden;background:#bfe4fb}
  .cloud{position:absolute;top:80px;left:120px;width:160px;height:50px;border-radius:999px;background:#fff;animation:drift 2s ease-in-out infinite alternate}
  .blade{position:absolute;left:300px;bottom:80px;width:6px;height:120px;background:#397f3e;transform-origin:50% 100%;animation:sway 1.2s ease-in-out infinite alternate}
  @keyframes drift{from{transform:translateX(-30px)}to{transform:translateX(60px)}}
  @keyframes sway{from{transform:rotate(-5deg)}to{transform:rotate(5deg)}}
  @media (prefers-reduced-motion: reduce){.cloud,.blade{animation:none}}
</style></head>
<body><main id="scene"><div class="cloud"></div><div class="blade"></div></main></body></html>`;

test('time-based motion probe proves ambient changes and reduced-motion shutdown', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-svg-motion-'));
  const server = http.createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); });
  const options = {
    url: `http://127.0.0.1:${server.address().port}/`,
    taskId: 'svg-motion', requestId: 'capture',
    signal: AbortSignal.timeout(45000),
    imageStore: createImageStore({ getPath: () => root }),
    viewports: [{ width: 800, height: 600 }],
    screenshots: true,
    motion: {
      section: '#scene',
      input: 'time',
      duration_ms: 1200,
      checkpoints: [{ progress: 0, label: 'start' }, { progress: 0.5, label: 'middle' }, { progress: 1, label: 'end' }],
      observe_selectors: ['.cloud', '.blade'],
    },
  };
  const moving = await previewWebsite(options);
  const motion = moving.views[0].motion;
  assert.equal(motion.frames.length, 3);
  assert.ok(motion.animationCount >= 2, `expected at least two animations, got ${motion.animationCount}`);
  assert.equal(motion.changed, true, 'ambient elements must visibly change between time samples');
  assert.ok(motion.frames[0].observations.animations.some(item => item.name === 'drift'));

  const reduced = await previewWebsite({ ...options, requestId: 'reduced', reduced_motion: true });
  const stopped = reduced.views[0].motion;
  assert.equal(stopped.animationCount, 0, 'reduced motion must stop the fixture loops');
  assert.equal(stopped.changed, false, 'reduced-motion samples must settle to one state');
});
