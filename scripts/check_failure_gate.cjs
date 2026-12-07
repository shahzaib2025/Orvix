const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { classifyCommandFailure, formatSelfHealingBanner } = require('../electron/agent/error-extractor.cjs');
const {
  findUnresolvedCommandFailures,
  classifyVerificationFailure,
  sourceVerificationFailures,
  correctFailedCompletionClaims,
  summarizeVerification,
  summaryText
} = require('../electron/agent/verification.cjs');
const { createDesignReview } = require('../electron/agent/design-review.cjs');
const { createDesignDiversity } = require('../electron/agent/design-diversity.cjs');
const { motionSignature, motionSimilarity } = require('../electron/agent/design-composition.cjs');
const { normalizeCmdCommand, redactSecrets, shellDialectIssue, broadScanIssue } = require('../electron/agent/tools.cjs');

test('command failures are classified by cause, not by model prose', () => {
  assert.equal(classifyCommandFailure("At line:1 char:82\n+ ... && curl ...\nParserError: The token '&&' is not a valid statement separator.", 1), 'environment');
  assert.equal(classifyCommandFailure('Terminating host runtime processes (node.exe, electron.exe, orvix.exe) is blocked because Orvix itself runs on Node/Electron.', 1), 'blocked');
  assert.equal(classifyCommandFailure('User rejected permission', 1), 'blocked');
  assert.equal(classifyCommandFailure("eslint(no-unused-vars): Variable 'stageMap' is declared but never used.", 1), 'source');
  assert.equal(classifyCommandFailure('[WEB MULTI-PAGE RUNTIME AUDIT FAILED: 3 DEFECT(S) FOUND]', 1), 'source');
  assert.equal(classifyCommandFailure('Exit 0\nall good', 0), 'none');
  assert.equal(classifyCommandFailure('Could not open input file: db.php;', 1, 'php -l db.php; php -l add.php'), 'invocation');
  assert.equal(classifyCommandFailure('PHP Parse error: syntax error, unexpected token "=" in Command line code', 1, 'php -r "$r = student_normalize([]);"'), 'invocation');
  assert.equal(classifyCommandFailure('PHP Parse error: syntax error, unexpected token "}" in db.php on line 4', 1, 'php -l db.php'), 'source');
  assert.equal(classifyCommandFailure('PDOException: could not find driver', 1, '_probe.php'), 'environment');
  assert.equal(classifyCommandFailure('Broad drive-wide "where /r" searches are disabled. Use where.exe on PATH.', 1), 'invocation');
  assert.equal(classifyCommandFailure('cmd.exe does not use ";" as a command separator.', 1), 'invocation');
  assert.equal(classifyCommandFailure("Traceback (most recent call last):\n  File \"...cp1252.py\", line 19, in encode\nUnicodeEncodeError: 'charmap' codec can't encode character", 1, 'python -c "print(snippet)"'), 'invocation');
  assert.equal(classifyCommandFailure('File "<string>", line 1\n    for i in items:\nIndentationError: unexpected indent', 1, 'python -c "for i in items:\\n print(i)"'), 'invocation');
  assert.equal(classifyCommandFailure('verify accepts one command per check. Split top-level ; chains.', 1, '$env:PYTHONIOENCODING=\'utf-8\'; python _check.py'), 'invocation');
  assert.equal(classifyCommandFailure('File "site.py", line 7\nSyntaxError: invalid syntax', 1, 'python site.py'), 'source');
});

test('Windows interpreter crashes are environment blockers, not source defects', () => {
  assert.equal(classifyCommandFailure('', 3221225477, 'python --version'), 'environment');
  assert.equal(classifyCommandFailure('', -1073741819, 'py -3 --version'), 'environment');
  assert.equal(classifyCommandFailure('Faulting module: VCRUNTIME140.dll\nException code: 0xc0000005', 1, 'python --version'), 'environment');
  assert.equal(classifyCommandFailure('The system cannot find the path specified.', 1, '"C:\\Missing\\python.exe" --version'), 'environment');
  assert.equal(classifyVerificationFailure({ phase: 'environment', label: 'Python runtime', output: '', exitCode: 3221225477, command: 'python --version' }), 'environment');
  assert.equal(classifyVerificationFailure({ phase: 'focused', label: 'Python compile', output: '', exitCode: 3221225477, command: 'python -m py_compile main.py' }), 'environment');

  const banner = formatSelfHealingBanner(3221225477, '', false, 'python --version');
  assert.match(banner, /HOST RUNTIME CRASH/);
  assert.match(banner, /access violation/i);
  assert.match(banner, /Do NOT edit project source files/i);
  assert.doesNotMatch(banner, /affected source files using edit/i);

  const timedOut = formatSelfHealingBanner(1, '', true, 'Get-ChildItem C:\\ -Recurse');
  assert.match(timedOut, /command timed out/i);
  assert.match(timedOut, /narrow the target or scope/i);
  assert.doesNotMatch(timedOut, /affected source files using edit/i);
});

test('source redaction preserves environment-variable identifiers', () => {
  assert.equal(redactSecrets('client = OpenAI(api_key=OPENAI_API_KEY)'), 'client = OpenAI(api_key=OPENAI_API_KEY)');
  assert.equal(redactSecrets('API_KEY=os.environ["API_KEY"]'), 'API_KEY=os.environ["API_KEY"]');
  assert.equal(redactSecrets('API_KEY=os.getenv("API_KEY")'), 'API_KEY=os.getenv("API_KEY")');
  assert.match(redactSecrets('DB_PASS=hunter2'), /DB_PASS=\[redacted\]/);
  assert.match(redactSecrets('password = "hunter2"'), /password = "\[redacted\]"/);
  assert.match(redactSecrets('API_KEY=sk-live-abc123456789'), /API_KEY=\[redacted\]/);
});

test('shell and broad-scan guards reject avoidable dead ends', () => {
  assert.match(shellDialectIssue('where python; where py', { isWindows: true }), /does not use ";"|command separator/i);
  assert.match(shellDialectIssue('where python 2>/dev/null', { isWindows: true }), /\/dev\/null|cmd\.exe/i);
  assert.match(shellDialectIssue('Get-ChildItem . | head -5', { isWindows: true }), /cmd\.exe|PowerShell/i);
  assert.match(shellDialectIssue('"C:\\Python311\\python.exe" -I -S -c "print(1)"', { isWindows: true, usePowerShell: true }), /call operator/i);
  assert.equal(shellDialectIssue('Get-ChildItem .; echo done', { isWindows: true, usePowerShell: true }), null);
  assert.match(broadScanIssue('Get-ChildItem -Path "C:\\" -Recurse', { isWindows: true }), /disabled/i);
  assert.match(broadScanIssue('dir /s /b C:\\*.exe', { isWindows: true }), /disabled/i);
  assert.match(broadScanIssue('Get-ChildItem -Path "$env:LOCALAPPDATA" -Filter "*7-Zip*" -Recurse', { isWindows: true }), /disabled/i);
  assert.equal(broadScanIssue('Get-ChildItem -Path C:\\Users\\HP\\Desktop\\project -Recurse', { isWindows: true }), null);
});

test('invocation failures tell the model to fix the command, not the project source', () => {
  const banner = formatSelfHealingBanner(1, 'Could not open input file: db.php;', false, 'php -l db.php; php -l add.php');
  assert.match(banner, /command invocation failed/i);
  assert.match(banner, /Do NOT edit project source files/i);
  assert.match(banner, /one command per check|temporary script/i);
  assert.doesNotMatch(banner, /affected source files using edit/i);
});

test('unresolved command failures carry their cause', () => {
  const environment = findUnresolvedCommandFailures([
    { name: 'run_command', command: 'cd project && curl -o app.js https://example.test/app.js', status: 'failed', exitCode: 1, reason: "ParserError: The token '&&' is not a valid statement separator." }
  ]);
  assert.equal(environment.length, 1);
  assert.equal(environment[0].kind, 'environment');

  const blocked = findUnresolvedCommandFailures([
    { name: 'run_command', command: 'Get-Process node | Stop-Process -Force', status: 'failed', exitCode: 1, reason: 'Terminating host runtime processes is blocked because Orvix itself runs on Node/Electron.' }
  ]);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].kind, 'blocked');

  const source = findUnresolvedCommandFailures([
    { name: 'run_command', command: 'node node_modules/oxlint/bin/oxlint js/main.js', status: 'failed', exitCode: 1, reason: "eslint(no-unused-vars): Variable 'stageMap' is declared but never used." }
  ]);
  assert.equal(source.length, 1);
  assert.equal(source[0].kind, 'source');

  assert.equal(classifyCommandFailure('No installed package found matching input criteria.', 2316632084, 'winget list --name "7-Zip"'), 'not_found');
  assert.equal(classifyCommandFailure('COMMAND TIMED OUT AFTER 180 SECONDS', 1, 'Get-ChildItem "$env:USERPROFILE" -Recurse'), 'timeout');
  assert.equal(classifyCommandFailure('', 1, 'Get-ChildItem "C:\\Program Files\\7-Zip" -ErrorAction SilentlyContinue'), 'invocation');
  assert.equal(classifyCommandFailure('Uninstall failed with exit code: 1603', 2316632112, 'winget uninstall --id 7zip.7zip'), 'environment');
  assert.equal(classifyCommandFailure('', 1603, 'msiexec /x {23170F69-40C1-2702-2606-000001000000} /qn /norestart'), 'environment');
  assert.equal(classifyCommandFailure('Error 1730. You must be an Administrator to remove this application.', 1603, 'msiexec /x {23170F69-40C1-2702-2606-000001000000} /qn'), 'blocked');
  assert.equal(classifyCommandFailure('Error opening installation log file. Verify that the specified log file location exists and is writable.', 1622, 'msiexec /x {23170F69-40C1-2702-2606-000001000000} /qn /l*v "C:\\temp\\7zip_uninstall.log"'), 'invocation');
  assert.equal(classifyCommandFailure("Get-Content : Cannot find path 'C:\\temp\\7zip_uninstall.log' because it does not exist.", 1, 'Get-Content C:\\temp\\7zip_uninstall.log -Tail 30'), 'invocation');
  assert.equal(classifyCommandFailure('', 1, 'Get-Command 7z -ErrorAction SilentlyContinue'), 'invocation');
  assert.equal(classifyCommandFailure('', 1, 'winget list --id 7zip.7zip --exact'), 'invocation');
  const probeBanner = formatSelfHealingBanner(1, '', false, 'Get-ChildItem "C:\\Program Files\\7-Zip" -ErrorAction SilentlyContinue');
  assert.match(probeBanner, /command invocation failed/i);
  assert.doesNotMatch(probeBanner, /affected source files using edit/i);
  const notFoundBanner = formatSelfHealingBanner(2316632084, 'No installed package found matching input criteria.', false, 'winget list --name "7-Zip"');
  assert.match(notFoundBanner, /no matching item/i);
  assert.match(notFoundBanner, /empty query result/i);
  assert.doesNotMatch(notFoundBanner, /affected source files using edit/i);
  const hostProbes = findUnresolvedCommandFailures([
    { name: 'shell', command: 'Get-ChildItem "C:\\Program Files\\7-Zip" -ErrorAction SilentlyContinue', status: 'failed', exitCode: 1, reason: 'Exit 1' },
    { name: 'shell', command: 'Get-Command 7z -ErrorAction SilentlyContinue', status: 'failed', exitCode: 1, reason: 'Exit 1' },
    { name: 'shell', command: 'winget list --id 7zip.7zip --exact', status: 'failed', exitCode: 1, reason: 'Exit 1' },
    { name: 'shell', command: 'winget uninstall --id 7zip.7zip', status: 'failed', exitCode: 1, reason: 'No installed package found matching input criteria.' }
  ]);
  assert.deepEqual(hostProbes, []);
});

test('verification checks distinguish source defects from blocked actions', () => {
  assert.equal(classifyVerificationFailure({ label: 'Fast Rust correctness check: oxlint', output: "eslint(no-unused-vars): Variable 'stageMap' is declared but never used." }), 'source');
  assert.equal(classifyVerificationFailure({ label: 'Web multi-page runtime & layout audit', output: '[WEB MULTI-PAGE RUNTIME AUDIT FAILED: 3 DEFECT(S) FOUND]' }), 'source');
  assert.equal(classifyVerificationFailure({ label: 'Captured viewport layout', output: 'readableContentIssues=[{"kind":"text_mask_clipping"}]' }), 'source');
  assert.equal(classifyVerificationFailure({ label: 'Captured viewport layout', output: 'Command declined by user.' }), 'blocked');
  assert.equal(classifyVerificationFailure({ label: 'Python runtime', phase: 'environment', output: '', exitCode: 3221225477 }), 'environment');
  const blocked = summarizeVerification([
    { label: 'Python runtime', phase: 'environment', status: 'failed', command: 'python --version', output: '', exitCode: 3221225477, stateFingerprint: 'current' }
  ], '', 1, 'current');
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.blocked, true);
  const corrected = correctFailedCompletionClaims('The project source is complete and manually reviewed.', blocked.checks);
  assert.match(corrected.text, /written but unverified/i);
});

test('only source failures are eligible for the repair gate', () => {
  const checks = [
    { label: 'Fast Rust correctness check: oxlint', status: 'failed', output: "eslint(no-unused-vars): Variable 'stageMap' is declared but never used." },
    { label: 'Web multi-page runtime & layout audit', status: 'failed', output: '[WEB MULTI-PAGE RUNTIME AUDIT FAILED: 3 DEFECT(S) FOUND]' },
    { label: 'Captured viewport layout', status: 'failed', output: 'User rejected permission' },
    { label: 'Shell setup', status: 'failed', output: "ParserError: The token '&&' is not a valid statement separator." },
    { label: 'Chained lint', status: 'failed', command: 'php -l db.php; php -l add.php', output: 'Could not open input file: db.php;' },
    { label: 'Inline PHP', status: 'failed', command: 'php -r "$r = student_normalize([]);"', output: 'PHP Parse error: syntax error, unexpected token "=" in Command line code' },
    { label: 'Stale oxlint', status: 'failed', stale: true, output: "eslint(no-unused-vars)" },
    { label: 'Layout', status: 'passed' }
  ];
  assert.deepEqual(sourceVerificationFailures(checks).map(check => check.label), [
    'Fast Rust correctness check: oxlint',
    'Web multi-page runtime & layout audit'
  ]);
  assert.deepEqual(sourceVerificationFailures(checks.slice(2, 4)), []);
});

test('environment and invocation failures are reported as blocked, not source repair', () => {
  const result = summarizeVerification([
    {
      label: 'MySQL integration',
      phase: 'focused',
      status: 'failed',
      command: 'php _probe.php',
      output: 'PDOException: could not find driver',
      stateFingerprint: 'current',
    },
    {
      label: 'Chained PHP lint',
      phase: 'focused',
      status: 'failed',
      command: 'php -l db.php; php -l add.php',
      output: 'Could not open input file: db.php;',
      stateFingerprint: 'current',
    },
  ], '', 2, 'current');
  assert.equal(result.status, 'failed');
  assert.equal(result.blocked, true);
  assert.match(result.reason, /source repair is not applicable/);
  assert.match(summaryText(result), /Verification blocked/);
  assert.match(summaryText(result), /no source repair was attempted/);
});

test('motion-only repetition blocks construction through the design-diversity gate', async () => {
  const motion = { gsap: true, lenis: true, timelines: 3, triggers: 18, pins: 2, scrubs: 4, splits: 1, draw: 3, canvas: 0, video: 0, clip: 1, dataMotion: ['text-split', 'svg-draw', 'pin'] };
  const composition = {
    version: 1,
    hero: { relationship: 'text-led', media: 'content', text: {} },
    sections: [{ purpose: 'hero', layout: 'flow', media: [] }],
    motion
  };
  const prior = [{ taskId: 'prior', brief: { direction: 'Word-mask reveal with stroke-drawn diagrams and a pinned horizontal track' }, observedComposition: { version: 1, views: [{ width: 1440, composition }] } }];
  let prompt = '';
  const guard = createDesignDiversity({
    prior,
    signal: new AbortController().signal,
    compare: async value => {
      prompt = value;
      return { text: JSON.stringify({
        status: 'repeated',
        matchedTaskId: 'prior',
        similarities: [{ dimension: 'motion_treatment', observation: 'The same word-mask reveals, stroke-drawn SVGs, counters and pinned horizontal track recur.' }],
        summary: 'The motion/text family repeats the recent design.'
      }) };
    }
  });
  const result = await guard.check({ direction: 'A subject-led opening', storyboard: 'Sections develop the subject.', motion: 'Word-mask reveal plus stroke drawings, counters and a pinned track.' });
  assert.equal(result.status, 'repeated');
  assert.equal(guard.allowed(), false);
  assert.match(prompt, /motion_treatment/);
  assert.match(prompt, /Word-mask reveal/);
});

test('Windows cmd normalization preserves double-quoted JavaScript payloads', () => {
  assert.equal(normalizeCmdCommand(`node -e "console.log('x')"`), `node -e "console.log('x')"`);
  assert.equal(normalizeCmdCommand(`echo 'hello'`), 'echo "hello"');
});

test('a design review that hangs is stopped by its total deadline', async () => {
  const design = createDesignReview({
    enabled: true,
    brief: 'Redesign this website',
    mode: 'balanced',
    profile: 'normal',
    acceptsImages: true,
    review: () => new Promise(() => {}),
    reviewTimeoutMs: 50,
    signal: new AbortController().signal,
    evidence: { record: () => ({ id: 'fixture' }) },
    emit: () => {}
  });
  design.capture({
    views: [{
      width: 1440,
      image: { file: 'fixture' },
      metrics: { composition: { version: 1, hero: { relationship: 'text-led', media: 'content', text: {} }, sections: [{ purpose: 'hero', layout: 'flow', media: [] }] } }
    }]
  }, {}, 'source');
  const started = Date.now();
  await design.evaluate('source');
  assert.equal(design.snapshot().status, 'unavailable');
  assert.ok(Date.now() - started < 3000, 'review should not hang past its deadline');
});

test('the design brief records and preserves the motion direction', async () => {
  const design = createDesignReview({
    enabled: true,
    brief: 'Redesign this website',
    mode: 'balanced',
    profile: 'normal',
    acceptsImages: true,
    review: async () => ({ text: JSON.stringify({ status: 'approved', summary: 'Looks good', preserve: [], issues: [] }) }),
    signal: new AbortController().signal,
    evidence: { record: () => ({ id: 'fixture' }) },
    emit: () => {}
  });
  const proposed = { audience: 'Visitors', primary_action: 'Explore', direction: 'A subject-led opening', signature: 'One carried subject', motion: 'Masked typography plus a drawn growth path; no counters or pinned tracks.', responsive: 'Stacked', storyboard: 'Sections develop the subject.' };
  const result = await design.setBrief(proposed);
  assert.equal(result.status, 'recorded');
  assert.equal(design.snapshot().brief.motion, proposed.motion);
  await design.setBrief({ ...proposed, motion: undefined });
  assert.equal(design.snapshot().brief.motion, proposed.motion);
});

test('a fresh final check overrides stale historical failures', () => {
  const result = summarizeVerification([
    { label: 'Captured viewport layout', phase: 'layout', status: 'failed', stateFingerprint: 'old' },
    { label: 'Web multi-page runtime & layout audit', phase: 'regression', status: 'passed', stateFingerprint: 'current' }
  ], '', 1, 'current');
  assert.equal(result.status, 'passed');
});

test('a design review with no review yet gets one final refresh after the source changes', async () => {
  const composition = { version: 1, hero: { relationship: 'text-led', media: 'content', text: {} }, sections: [{ purpose: 'hero', layout: 'flow', media: [] }] };
  const saved = {
    mode: 'fast', status: 'pending_capture', profile: 'max', reviews: [], revisions: 0, captureRequests: 2,
    snapshots: [{ fingerprint: 'old', url: 'http://local/', input: { directory: 'C:/project', url: 'http://local/' }, views: [{ width: 1440, label: 'desktop', image: { file: 'old.jpg' }, metrics: { composition } }] }]
  };
  let design, refreshed = false;
  const refreshCapture = async args => {
    refreshed = true;
    const result = { url: 'http://local/', views: [{ width: 1440, label: 'desktop', image: { file: 'new.jpg' }, metrics: { composition } }] };
    design.capture(result, args, 'new');
    return result;
  };
  design = createDesignReview({
    enabled: true,
    brief: 'Create a complete new website',
    mode: 'fast',
    profile: 'max',
    acceptsImages: true,
    saved,
    refreshCapture,
    review: async () => ({ text: JSON.stringify({ status: 'approved', summary: 'Fresh final review', preserve: [], issues: [] }) }),
    signal: new AbortController().signal,
    evidence: { record: () => ({ id: 'fixture' }) },
    emit: () => {}
  });
  await design.evaluate('new');
  assert.equal(refreshed, true);
  assert.equal(design.snapshot().captureRequests, 3);
  assert.equal(design.snapshot().snapshots.at(-1).fingerprint, 'new');
});

test('a repeated creative motion family overrides an approved visual review', async () => {
  const motion = { gsap: true, lenis: true, timelines: 3, triggers: 12, pins: 2, scrubs: 3, splits: 1, draw: 4, canvas: 0, video: 0, clip: 0, dataMotion: ['text-split', 'svg-draw', 'pin'] };
  const composition = { version: 1, hero: { relationship: 'text-led', media: 'content', text: {} }, sections: [{ purpose: 'hero', layout: 'flow', media: [] }], motion };
  const priorDesigns = [{
    taskId: 'recent',
    brief: { direction: 'Word masks plus drawn SVG and pinned scenes' },
    observedComposition: { version: 1, views: [{ width: 1440, composition }] }
  }];
  const design = createDesignReview({
    enabled: true,
    brief: 'Redesign this website',
    mode: 'balanced',
    profile: 'normal',
    acceptsImages: true,
    priorDesigns,
    review: async () => ({ text: JSON.stringify({ status: 'approved', summary: 'Looks good', preserve: [], issues: [] }) }),
    signal: new AbortController().signal,
    evidence: { record: () => ({ id: 'fixture' }) },
    emit: () => {}
  });
  design.capture({ views: [{ width: 1440, image: { file: 'fixture' }, metrics: { composition } }] }, {}, 'source');
  await design.evaluate('source');
  assert.equal(design.snapshot().status, 'revising');
});

test('motion signatures distinguish repeated animation/text families', () => {
  const textAndDraw = { motion: { gsap: true, lenis: true, timelines: 3, triggers: 20, pins: 2, scrubs: 5, splits: 1, draw: 4, canvas: 0, video: 0, clip: 2, dataMotion: ['text-split', 'svg-draw'] } };
  const same = { motion: { ...textAndDraw.motion } };
  assert.equal(motionSimilarity(textAndDraw, same), 1);
  assert.deepEqual(motionSignature(textAndDraw).families, ['clip', 'gsap', 'lenis', 'pin', 'scrub', 'svg-draw', 'text-split']);
  const canvas = { motion: { gsap: true, lenis: true, timelines: 6, triggers: 8, pins: 0, scrubs: 1, splits: 0, draw: 0, canvas: 2, video: 0, clip: 0, dataMotion: ['canvas'] } };
  assert.ok(motionSimilarity(textAndDraw, canvas) < 0.5);
});

test('a corrected rerun with a variant label supersedes the failed invocation', () => {
  const checks = [
    { label: 'Fast Rust correctness check: oxlint', phase: 'focused', directory: 'C:/project', command: 'cmd /c oxlint js/main.js', status: 'failed', stateFingerprint: 'current' },
    { label: 'Fast Rust correctness check: oxlint (cmd form)', phase: 'focused', directory: 'C:/project', command: 'cmd /c oxlint -D correctness js/main.js', status: 'passed', stateFingerprint: 'current' }
  ];
  const result = summarizeVerification(checks, '', 2, 'current');
  assert.equal(result.status, 'passed');
  assert.equal(result.checks[0].superseded, true);
});

test('a failed source check corrects a completion claim and attaches the evidence', () => {
  const checks = [
    { label: 'Fast Rust correctness check: oxlint', status: 'failed', output: "eslint(no-unused-vars): Variable 'stageMap' is declared but never used." },
    { label: 'Web multi-page runtime & layout audit', status: 'failed', output: '[WEB MULTI-PAGE RUNTIME AUDIT FAILED: 3 DEFECT(S) FOUND]' }
  ];
  const result = correctFailedCompletionClaims('The project is complete and verified. All deliverables are ready.', checks);
  assert.equal(result.corrected, true);
  assert.match(result.text, /verification failures remain/);
  assert.match(result.text, /### Verification Notice/);
  assert.match(result.text, /stageMap/);
  assert.match(result.text, /Web multi-page runtime/);
  assert.doesNotMatch(result.text, /project is complete and verified/i);
  const falseFix = correctFailedCompletionClaims('No source files need fixing. The project is complete and verified.', checks);
  assert.doesNotMatch(falseFix.text, /No source files need fixing/i);
  assert.match(falseFix.text, /failed source checks require fixes/i);
  assert.match(falseFix.text, /The project is complete, but verification failures remain/);
  const gaps = correctFailedCompletionClaims('The Design MAX gaps are now closed and evidenced.', checks);
  assert.doesNotMatch(gaps.text, /gaps are now closed/i);
  assert.match(gaps.text, /verification failures remain unresolved/i);
  const again = correctFailedCompletionClaims(result.text, checks);
  assert.equal((again.text.match(/### Verification Notice/g) ?? []).length, 1);
  const passed = correctFailedCompletionClaims('The project is complete and verified.', [{ label: 'Layout', status: 'passed' }]);
  assert.equal(passed.corrected, false);
  assert.equal(passed.text, 'The project is complete and verified.');
});

test('the engine does not start automatic repair or self-healing turns', () => {
  const engine = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'engine.cjs'), 'utf8');
  assert.doesNotMatch(engine, /Command failure detected\. Auto-repairing code/);
  assert.doesNotMatch(engine, /Verification detected issues\. Auto-repairing code/);
  assert.doesNotMatch(engine, /sourceFailures/);
  assert.doesNotMatch(engine, /SELF-HEALING DIRECTIVE/);
  assert.match(engine, /OpenCode loop parity/);
});

test('direct prompts no longer demand a canned issue-found phrase or automatic repair prose', () => {
  const direct = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'model-client.cjs'), 'utf8');
  assert.doesNotMatch(direct, /Issue found in <file\/component>/);
  assert.doesNotMatch(direct, /acknowledge the specific failure in your own words/i);
  assert.match(direct, /Verification, preview, and project commands are optional aids/i);
  assert.match(direct, /not '&&' or '\|\|'/);
});
