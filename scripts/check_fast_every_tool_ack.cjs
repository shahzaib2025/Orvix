const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');

function load(file) {
  const m = new Module(__filename, module);
  m.paths = module.paths;
  m._compile(
    require('esbuild').buildSync({
      entryPoints: [path.join(__dirname, '../src', file)],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      external: ['@google/genai'],
      logLevel: 'silent',
    }).outputFiles[0].text,
    __filename,
  );
  return m.exports;
}

const { SimpleFastVoiceSession } = load('simpleFastVoice.ts');
const { simpleFastInstruction } = load('simpleFastFlow.ts');
const tick = () => new Promise(r => setImmediate(r));

function fixture(t) {
  const events = [], transcripts = [], progress = [], played = [];
  let playing = 0;
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive(_kind, message, details) { events.push({ message, details }); },
    },
  };
  const v = new SimpleFastVoiceSession([], {
    onStatus() {},
    onProgress: p => progress.push(p),
    onTranscript: e => transcripts.push(e),
  });
  v.stopped = false;
  v.kick = () => {};
  v.session = { sendClientContent() {}, sendToolResponse: r => events.push({ message: 'toolResponse', r }), close() {} };
  const drainHandler = v.audioEngine.onPlaybackDrained;
  v.audioEngine = {
    get hasPlayback() { return playing > 0; },
    onPlaybackDrained: drainHandler,
    playAudio(pcm) {
      played.push(pcm);
      playing++;
      setTimeout(() => {
        playing--;
        if (!playing) v.audioEngine.onPlaybackDrained?.();
      }, 15);
      return Date.now();
    },
    clearPlayback() { playing = 0; },
    close() { playing = 0; },
  };
  v.narrator = { close() {}, render: async () => ['PCM'] };
  v.dispatch = async (name, args) => { events.push({ message: 'dispatch', name, args }); return { status: 'ok' }; };
  v.ensureTask = async () => {};
  v.beginTask('Do these requested operations');
  t.after(() => v.stop());
  return { v, events, transcripts, progress, played, drain: () => new Promise(r => setTimeout(r, 30)) };
}

test('system prompt lets AI choose acknowledgments naturally to prevent silent blank areas without forcing them', () => {
  const prompt = simpleFastInstruction('2026-12-05', 'en', '');
  assert.match(prompt, /never mandatory/i);
  assert.match(prompt, /prevent.*blank areas/i);
  assert.doesNotMatch(prompt, /without competing pre-tool filler; Orvix speaks the brief action acknowledgment/);
});

test('tools dispatch immediately with zero forced controller audio or fake progress transcripts when AI chooses silence', async t => {
  const f = fixture(t);
  const calls = [
    { name: 'browser_act', args: { action: 'youtube_search', args: { query: 'Anupam Roy' } } },
    { name: 'web_search', args: { query: 'solar cells' } },
    { name: 'list_directory', args: { path: 'Desktop' } },
  ];
  for (let i = 0; i < calls.length; i++) {
    await f.v.runTool({ ...calls[i], id: 'call-' + i });
  }
  assert.equal(f.events.filter(e => e.message === 'dispatch').length, 3);
  assert.equal(f.played.length, 0, 'No controller-injected ack audio should play');
  assert.equal(f.transcripts.filter(x => x.phase === 'progress').length, 0, 'No fake spoken progress transcripts');
  assert.ok(f.progress.some(p => p.phase === 'working'), 'Lightweight visible UI stage updates stay intact');
});

test('AI-chosen short/Bangla pre-tool speech plays unconditionally and merges post-toolCall chunks into one progress bubble without spilling into final answer', async t => {
  const f = fixture(t);
  f.v.beginTask('ঢাকার আবহাওয়া কেমন?');
  f.v.language = 'bn';
  // Model speaks first 2-word fragment before toolCall arrives (previously dropped by validProgress/word-count guard).
  f.v.receive({
    serverContent: {
      outputTranscription: { text: 'ঢাকার আবহাওয়াটা ' },
      modelTurn: { parts: [{ inlineData: { data: 'PRE_1', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(f.played.length, 0, 'Buffered cleanly until toolCall distinguishes ack from unverified reply');
  f.v.receive({
    toolCall: { functionCalls: [{ id: 'w1', name: 'get_weather', args: { location: 'Dhaka' } }] },
  });
  assert.deepEqual(f.played, ['PRE_1'], 'Pre-tool PCM flushes immediately without validProgress censorship');
  // Rest of the pre-tool sentence arrives right after toolCall before submitResults.
  f.v.receive({
    serverContent: {
      outputTranscription: { text: 'দেখে নিচ্ছি।' },
      modelTurn: { parts: [{ inlineData: { data: 'PRE_2', mimeType: 'audio/pcm;rate=24000' } }] },
      generationComplete: true,
    },
  });
  assert.deepEqual(f.played, ['PRE_1', 'PRE_2']);
  await f.drain();
  const progressEntries = f.transcripts.filter(x => x.phase === 'progress');
  const ids = new Set(progressEntries.map(x => x.id));
  assert.equal(ids.size, 1, 'Pre-tool utterance updates a single transcript ID');
  assert.equal(progressEntries.at(-1).text, 'ঢাকার আবহাওয়াটা দেখে নিচ্ছি।');
  assert.equal(progressEntries.at(-1).delivery, 'complete');
  assert.equal(f.v.turnText, '', 'Pre-tool wording must not leak into post-tool turnText');
});

test('fast early read waits for active pre-tool sentence boundary without leaking into final response, while overlapping tool execution', async t => {
  const f = fixture(t);
  let resolveSearch;
  f.v.dispatch = async () => new Promise(r => resolveSearch = r);
  f.v.beginTask('Search solar efficiency');
  f.v.receive({
    serverContent: {
      outputTranscription: { text: 'Let me look ' },
      modelTurn: { parts: [{ inlineData: { data: 'PCM_A', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  f.v.receive({ toolCall: { functionCalls: [{ id: 's1', name: 'web_search', args: { query: 'solar efficiency' } }] } });
  const pendingTool = f.v.runTool({ id: 's1', name: 'web_search', args: { query: 'solar efficiency' } });
  await tick();
  assert.ok(resolveSearch, 'Tool executes immediately in parallel with pre-tool speech');
  resolveSearch({ status: 'ok', results: [] });
  await tick();
  // Result should hold briefly until pre-tool sentence completes so "that up." stays in progress, not post-tool result.
  assert.equal(f.v.resultSubmittedAt, undefined);
  f.v.receive({ serverContent: { outputTranscription: { text: 'that up.' }, generationComplete: true } });
  await pendingTool;
  assert.ok(f.v.resultSubmittedAt !== undefined);
  assert.equal(f.transcripts.filter(x => x.phase === 'progress').at(-1).text, 'Let me look that up.');
  assert.equal(f.v.turnText, '');
});

test('non-blocking read results settle once without unsupported scheduling', async t => {
  const f = fixture(t), responses = [];
  f.v.session = { sendToolResponse: r => responses.push(r), close() {} };
  const receipt = await f.v.runTool({ id: 'nonblocking', name: 'web_search', args: { query: 'example' } });
  f.v.pendingResponses.push(receipt);
  f.v.submitResults();
  assert.equal(responses.length, 1);
  assert.equal('scheduling' in responses[0].functionResponses[0], false);
  assert.equal('willContinue' in responses[0].functionResponses[0], false);
});

test('stop prevents subsequent tool dispatch cleanly', async t => {
  const f = fixture(t);
  f.v.stop();
  const result = await f.v.runTool({ name: 'browser_observe', args: { scope: 'page' } });
  assert.equal(f.events.filter(e => e.message === 'dispatch').length, 0);
  assert.equal(result.result.status, 'cancelled');
});

test('Fast UI messagesForDisplay deduplicates identical progress/status updates and preserves clean Thinking labels', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/App.tsx'), 'utf8');
  const fn = source.slice(source.indexOf('function messagesForDisplay('), source.indexOf('\nfunction App()'));
  const mod = new Module(__filename, module);
  mod._compile(require('esbuild').transformSync(fn + '\nmodule.exports={messagesForDisplay};', { loader: 'ts', format: 'cjs' }).code, __filename);
  const { messagesForDisplay } = mod.exports;
  const out = messagesForDisplay([
    { id: 'u1', role: 'user', mode: 'Fast', text: 'Check Dhaka' },
    { id: 'p1', role: 'assistant', mode: 'Fast', phase: 'progress', delivery: 'complete', text: 'Let me check Dhaka.' },
    { id: 's1', role: 'assistant', mode: 'Fast', phase: 'status', progressPhase: 'working', text: 'Let me check Dhaka.' },
    { id: 'f1', role: 'assistant', mode: 'Fast', phase: 'final', delivery: 'complete', text: 'Dhaka is 28 C.' },
  ]);
  assert.equal(out[1].updates.length, 1);
  assert.equal(out[1].updates[0].text, 'Let me check Dhaka.');
  const emptyFiltered = messagesForDisplay([
    { id: 'u2', role: 'user', mode: 'Fast', text: 'hi' },
    { id: 's2', role: 'assistant', mode: 'Fast', phase: 'status', progressPhase: 'waiting', text: '   ' },
  ]);
  assert.equal(emptyFiltered.length, 1, 'Empty assistant status entries must not produce a blank Orvix bubble');
});

test('Fast UI renders verified 4-level thinking switcher (MINIMAL/LOW/MEDIUM/HIGH) with glass pill styles', () => {
  const appSource = fs.readFileSync(path.join(__dirname, '../src/App.tsx'), 'utf8');
  const cssSource = fs.readFileSync(path.join(__dirname, '../src/styles.css'), 'utf8');
  assert.match(appSource, /orvix\.fastThinkingDepth/);
  assert.match(appSource, /\["MINIMAL",\s*"LOW",\s*"MEDIUM",\s*"HIGH"\]/);
  assert.match(appSource, /thinking-depth\$\{mode === "Fast" \? " is-fast" : ""\}/);
  assert.match(appSource, /autoGreeting:\s*options\?\.autoGreeting/);
  assert.match(cssSource, /\.thinking-depth\.is-fast/);
});
