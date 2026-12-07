const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');

function browserPath() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = candidates.find(file => fs.existsSync(file));
  if (!found) throw new Error('Local browser testing requires Chrome or Edge installed on this computer.');
  return found;
}

test('1. Contract Integrity: Skills document current GSAP plugin availability and resilient fallbacks', () => {
  const textSkill = fs.readFileSync(path.join(__dirname, '../electron/agent/skills/gsap_text/SKILL.md'), 'utf8');
  const svgSkill = fs.readFileSync(path.join(__dirname, '../electron/agent/skills/gsap_svg/SKILL.md'), 'utf8');
  const motionSkill = fs.readFileSync(path.join(__dirname, '../electron/agent/skills/website_motion_max/SKILL.md'), 'utf8');
  const gsapSkill = fs.readFileSync(path.join(__dirname, '../electron/agent/skills/gsap/SKILL.md'), 'utf8');

  // Assert presence of required plugins and zero-cost patterns in gsap_text
  for (const plugin of ['SplitText', 'ScrambleText', 'TextPlugin']) {
    assert.ok(textSkill.includes(plugin), `gsap_text must document ${plugin}`);
  }
  assert.ok(textSkill.includes('function splitText'), 'gsap_text must include the canonical splitText pattern');
  assert.ok(textSkill.includes('function scrambleText'), 'gsap_text must include canonical scrambleText pattern');
  assert.ok(textSkill.includes('aria-label'), 'gsap_text patterns must enforce accessibility aria-label');
  assert.ok(textSkill.includes('prefers-reduced-motion'), 'gsap_text patterns must respect reduced motion');

  // Assert presence of required plugins and zero-cost patterns in gsap_svg
  for (const plugin of ['Flip', 'DrawSVG', 'MorphSVG']) {
    assert.ok(svgSkill.includes(plugin), `gsap_svg must document ${plugin}`);
  }
  assert.ok(svgSkill.includes('path.getTotalLength()'), 'gsap_svg must use native browser vector math for path drawing');
  assert.ok(svgSkill.includes('strokeDasharray'), 'gsap_svg must set strokeDasharray');
  assert.ok(svgSkill.includes('strokeDashoffset'), 'gsap_svg must animate strokeDashoffset');
  assert.ok(svgSkill.includes('Flubber'), 'gsap_svg must document Flubber as free open-source morphing fallback');

  // Assert website_motion_max current plugin availability and fallback guidance
  assert.ok(motionSkill.includes('GSAP plugin availability and resilience'), 'website_motion_max must include current plugin availability guidance');
  assert.ok(motionSkill.includes('Section Sculptor Motion Rule'), 'website_motion_max must include Section Sculptor Motion Rule');
  for (const item of ['SplitText', 'DrawSVGPlugin', 'MorphSVGPlugin', 'ScrambleTextPlugin', 'ScrollSmoother', 'InertiaPlugin']) {
    assert.ok(motionSkill.includes(item), `website_motion_max must document current handling for ${item}`);
  }
  assert.ok(motionSkill.includes('GSAP 3.13+'), 'website_motion_max must state the current free plugin baseline');

  // Assert gsap skill current plugin availability guidance
  assert.ok(gsapSkill.includes('Plugin availability and resilience'), 'gsap must include current plugin availability guidance');
  assert.ok(gsapSkill.includes('GSAP 3.13+'), 'gsap must state the current free plugin baseline');
  assert.ok(gsapSkill.includes('Draggable'), 'gsap must specify free core Draggable without inertia lock');
});

test('2. Live Browser Execution: fallbacks run seamlessly in Chromium without optional GSAP plugins', { timeout: 30000 }, async (t) => {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Club GSAP Zero-Cost Fallback Test</title>
  <!-- Load standard free GSAP Core from CDN -->
  <script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script>
</head>
<body style="margin: 0; padding: 20px; font-family: sans-serif;">
  <section id="demo">
    <h1 id="headline">Orvix Next Gen Design</h1>
    <p id="scramble-target">SECURE_CHANNEL</p>
    <svg width="200" height="200" viewBox="0 0 100 100">
      <path id="journey-path" d="M 10 10 L 90 10 L 90 90 L 10 90 Z" fill="none" stroke="#2563eb" stroke-width="4" />
      <path id="start-shape" d="M 10 10 H 90 V 90 H 10 Z" fill="none" stroke="#10b981" stroke-width="2" />
      <path id="end-shape" d="M 50 10 L 90 90 L 10 90 Z" fill="none" stroke="#f59e0b" stroke-width="2" style="opacity: 0" />
    </svg>
  </section>

  <script>
    // Verify that Club GSAP plugins are truly undefined
    window.hasClubGSAP = {
      SplitText: typeof SplitText !== 'undefined',
      ScrambleTextPlugin: typeof ScrambleTextPlugin !== 'undefined',
      DrawSVGPlugin: typeof DrawSVGPlugin !== 'undefined',
      MorphSVGPlugin: typeof MorphSVGPlugin !== 'undefined',
      ScrollSmoother: typeof ScrollSmoother !== 'undefined',
      InertiaPlugin: typeof InertiaPlugin !== 'undefined'
    };

    // 1. Canonical Universal Text Splitter
    function splitTextIntoTargets(element) {
      if (typeof SplitText !== 'undefined') {
        return new SplitText(element, { type: 'words,chars', charsClass: 'split-char' }).chars;
      }
      if (typeof SplitType !== 'undefined') {
        return new SplitType(element, { types: 'words,chars' }).chars;
      }
      const raw = element.textContent.trim();
      element.setAttribute('aria-label', raw);
      element.innerHTML = raw.split(' ').map(word => {
        const chars = word.split('').map(c => '<span class="split-char" style="display:inline-block">' + c + '</span>').join('');
        return '<span class="split-word" style="display:inline-block;white-space:nowrap;overflow:hidden">' + chars + '</span>';
      }).join(' ');
      return Array.from(element.querySelectorAll('.split-char'));
    }

    // 2. Canonical Universal Scramble Text
    function scrambleText(element, options) {
      options = options || {};
      const text = options.text || element.textContent.trim();
      const duration = options.duration || 0.4;
      const chars = options.chars || '0123456789!@#$%^&*()';
      const onComplete = options.onComplete || null;

      element.setAttribute('aria-label', text);

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        element.textContent = text;
        if (onComplete) onComplete();
        return;
      }

      if (typeof ScrambleTextPlugin !== 'undefined' && gsap.plugins && gsap.plugins.scrambleText) {
        return gsap.to(element, { duration: duration, scrambleText: { text: text, chars: chars }, onComplete: onComplete });
      }

      const length = text.length;
      const progressObj = { p: 0 };
      return gsap.to(progressObj, {
        p: 1,
        duration: duration,
        ease: 'none',
        onUpdate: function() {
          const settledCount = Math.floor(progressObj.p * length);
          let output = text.slice(0, settledCount);
          for (let i = settledCount; i < length; i++) {
            output += text[i] === ' ' ? ' ' : chars[Math.floor(Math.random() * chars.length)];
          }
          element.textContent = output;
        },
        onComplete: function() {
          element.textContent = text;
          if (onComplete) onComplete();
        }
      });
    }

    // 3. Canonical Progressive SVG Drawing
    function drawPath(path) {
      const length = path.getTotalLength();
      path.style.strokeDasharray = length;
      path.style.strokeDashoffset = length;
      return gsap.to(path, {
        strokeDashoffset: 0,
        duration: 0.3,
        ease: 'none'
      });
    }

    // 4. Canonical Shape Morphing Fallback
    function morphShapes(morphTarget, endShape) {
      if (typeof MorphSVGPlugin !== 'undefined') {
        return gsap.to(morphTarget, { morphSVG: endShape, duration: 0.3 });
      }
      return gsap.timeline()
        .to(morphTarget, { opacity: 0, duration: 0.2 })
        .to(endShape, { opacity: 1, duration: 0.2 });
    }

    window.runAllTests = async function() {
      const results = {};

      // Test 1: SplitText Native Fallback
      const heading = document.getElementById('headline');
      const targets = splitTextIntoTargets(heading);
      results.splitTargetsCount = targets.length;
      results.splitAriaLabel = heading.getAttribute('aria-label');
      results.splitWordsCount = heading.querySelectorAll('.split-word').length;

      // Animate chars with standard GSAP
      await new Promise(resolve => {
        gsap.to(targets, { opacity: 1, y: 0, duration: 0.1, onComplete: resolve });
      });
      results.splitAnimationSuccess = true;

      // Test 2: ScrambleText Native Fallback
      const scrambleEl = document.getElementById('scramble-target');
      await new Promise(resolve => {
        scrambleText(scrambleEl, {
          text: 'ACCESS_GRANTED',
          duration: 0.3,
          onComplete: resolve
        });
      });
      results.scrambledFinalText = scrambleEl.textContent;
      results.scrambledAriaLabel = scrambleEl.getAttribute('aria-label');

      // Test 3: DrawSVG Native Dash Math
      const pathEl = document.getElementById('journey-path');
      const vectorLength = pathEl.getTotalLength();
      results.vectorLength = vectorLength;
      await new Promise(resolve => {
        const tween = drawPath(pathEl);
        tween.eventCallback('onComplete', resolve);
      });
      results.finalStrokeDashoffset = parseFloat(pathEl.style.strokeDashoffset);

      // Test 4: MorphSVG Silhouette Cross-Fade Fallback
      const startShape = document.getElementById('start-shape');
      const endShape = document.getElementById('end-shape');
      await new Promise(resolve => {
        const tl = morphShapes(startShape, endShape);
        tl.eventCallback('onComplete', resolve);
      });
      results.startShapeOpacity = parseFloat(window.getComputedStyle(startShape).opacity);
      results.endShapeOpacity = parseFloat(window.getComputedStyle(endShape).opacity);

      return results;
    };
  </script>
</body>
</html>`;

  const server = http.createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  const browser = await chromium.launch({
    executablePath: browserPath(),
    headless: true,
    args: [
      '--no-first-run',
      '--disable-background-networking',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-dev-shm-usage',
      '--mute-audio',
      '--no-sandbox'
    ]
  });

  t.after(async () => {
    await browser.close();
  });

  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'domcontentloaded' });

  // 1. Verify that optional GSAP plugins are undefined in this fallback fixture
  const clubPlugins = await page.evaluate(() => window.hasClubGSAP);
  assert.equal(clubPlugins.SplitText, false, 'SplitText must NOT be defined (verifying genuine fallback mode)');
  assert.equal(clubPlugins.ScrambleTextPlugin, false, 'ScrambleTextPlugin must NOT be defined');
  assert.equal(clubPlugins.DrawSVGPlugin, false, 'DrawSVGPlugin must NOT be defined');
  assert.equal(clubPlugins.MorphSVGPlugin, false, 'MorphSVGPlugin must NOT be defined');
  assert.equal(clubPlugins.ScrollSmoother, false, 'ScrollSmoother must NOT be defined');
  assert.equal(clubPlugins.InertiaPlugin, false, 'InertiaPlugin must NOT be defined');

  // 2. Execute all fallback functions in the live browser
  const results = await page.evaluate(async () => await window.runAllTests());

  // Verify SplitText fallback
  assert.equal(results.splitAriaLabel, 'Orvix Next Gen Design', 'SplitText fallback must set accessible aria-label');
  assert.equal(results.splitWordsCount, 4, 'Must split into 4 words');
  assert.equal(results.splitTargetsCount, 18, 'Must split into 18 individual character spans');
  assert.equal(results.splitAnimationSuccess, true, 'GSAP tween on character targets must execute without error');

  // Verify ScrambleText fallback
  assert.equal(results.scrambledFinalText, 'ACCESS_GRANTED', 'ScrambleText fallback must settle cleanly on target text');
  assert.equal(results.scrambledAriaLabel, 'ACCESS_GRANTED', 'ScrambleText fallback must set aria-label');

  // Verify DrawSVG fallback
  assert.ok(results.vectorLength > 0, 'SVG path getTotalLength must return positive vector length');
  assert.equal(results.finalStrokeDashoffset, 0, 'DrawSVG fallback must animate strokeDashoffset to 0');

  // Verify MorphSVG fallback
  assert.equal(results.startShapeOpacity, 0, 'Morph fallback must transition start shape opacity to 0');
  assert.equal(results.endShapeOpacity, 1, 'Morph fallback must transition end shape opacity to 1');
});

test('3. Reduced-Motion Mode: ScrambleText settles immediately without animation when reduced-motion is requested', { timeout: 30000 }, async (t) => {
  const browser = await chromium.launch({
    executablePath: browserPath(),
    headless: true,
    args: ['--no-first-run', '--disable-background-networking', '--disable-gpu', '--disable-software-rasterizer', '--disable-dev-shm-usage', '--mute-audio', '--no-sandbox']
  });
  t.after(async () => await browser.close());

  const page = await browser.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await page.setContent(`<!doctype html>
<html>
<head><script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script></head>
<body>
  <div id="rm-scramble">INITIAL_STATE</div>
  <script>
    function scrambleText(element, options) {
      options = options || {};
      const text = options.text || element.textContent.trim();
      element.setAttribute('aria-label', text);
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        element.textContent = text;
        if (options.onComplete) options.onComplete();
        return;
      }
    }
  </script>
</body>
</html>`);

  await page.evaluate(() => {
    const el = document.getElementById('rm-scramble');
    scrambleText(el, { text: 'SETTLED_IMMEDIATELY' });
  });

  const text = await page.$eval('#rm-scramble', el => el.textContent);
  const aria = await page.$eval('#rm-scramble', el => el.getAttribute('aria-label'));
  assert.equal(text, 'SETTLED_IMMEDIATELY', 'Under reduced motion, text must settle immediately to final string');
  assert.equal(aria, 'SETTLED_IMMEDIATELY', 'Accessible aria-label must match final text');
});

