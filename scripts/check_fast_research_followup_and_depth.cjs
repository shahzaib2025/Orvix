const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

function load(file) {
  const m = new Module(__filename, module);
  m.paths = module.paths;
  m._compile(
    require('esbuild').buildSync({
      entryPoints: [path.join(__dirname, '../src', file)],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['@google/genai'],
      write: false,
      logLevel: 'silent',
    }).outputFiles[0].text,
    __filename,
  );
  return m.exports;
}

const { moreInfoFollowup } = load('fastTaskContinuity.ts');
const { fastRequestIntent } = load('fastRequest.ts');
const { routeFastRequest } = load('fastLatency.ts');
const { earlyResearchAcknowledgment, needsWorkAcknowledgment } = load('simpleFastResearch.ts');
const { resolveResearchContinuation } = load('fastResearchContext.ts');
const { buildPlan } = load('fastPlan.ts');
const { simpleFastInstruction, simpleFastCheck } = load('simpleFastFlow.ts');
const { buildFastToolDeclarations } = load('fastToolCatalog.ts');
const { SimpleFastVoiceSession } = load('simpleFastVoice.ts');
const tick = () => new Promise(r => setImmediate(r));

function fixture(t) {
  const events = [], transcripts = [], progress = [], played = [], sent = [];
  let playing = 0;
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive(_kind, message, details) { events.push({ message, details }); },
      searchWeb: async args => { events.push({ message: 'searchWeb', args }); return { status: 'ok', results: [{ title: 'Florian BD', url: 'https://florianbd.com/', snippet: 'Smart web tools.' }] }; },
      readSearchPage: async args => { events.push({ message: 'readSearchPage', args }); return { status: 'ok', source: 'direct_page', url: args.url, content: 'Detailed original page content for research.' }; },
      searchClass10Textbook: async args => { events.push({ message: 'searchTextbook', args }); return { status: 'ok', bookId: args.bookId, title: 'পদার্থবিজ্ঞান', results: [{ page: 92, excerpt: 'তরঙ্গ ও শব্দ...' }] }; },
      readClass10TextbookPages: async args => { events.push({ message: 'readTextbookPages', args }); return { status: 'ok', bookId: args.bookId, title: 'পদার্থবিজ্ঞান', pages: args.pages, content: 'সপ্তম অধ্যায়: তরঙ্গ ও শব্দ...' }; },
    },
  };
  const v = new SimpleFastVoiceSession([], {
    onStatus() {},
    onProgress: p => progress.push(p),
    onTranscript: e => transcripts.push(e),
  });
  v.stopped = false;
  v.kick = () => {};
  v.session = {
    sendClientContent: p => sent.push({ type: 'client', ...p }),
    sendRealtimeInput: p => sent.push({ type: 'realtime', ...p }),
    sendToolResponse: p => sent.push({ type: 'tool', ...p }),
    close() {},
  };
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
      }, 25);
      return Date.now();
    },
    clearPlayback() { playing = 0; },
    close() { playing = 0; },
    resetPlaybackStats() {},
    getPlaybackStats() { return { audioSec: 1.5 }; },
  };
  v.narrator = { close() {}, render: async () => ['RENDERED_PCM'] };
  v.ensureTask = async () => {};
  t.after(() => v.stop());
  return { v, events, transcripts, progress, played, sent, isPlaying: () => playing > 0 };
}

test('short Bangla "r" / "আর" / "আরো" follow-ups are recognized cleanly without disturbing click routing or trailing conjunctions', () => {
  for (const text of ['r', 'r?', 'R.', 'ar', 'aro', 'আর', 'আর?', 'আরো', 'আরও', 'আর কি', 'আর কিছু', 'aro bolo', 'আরও বিস্তারিত', 'বিস্তারিত বলো', 'tell me more', 'more info']) {
    assert.equal(moreInfoFollowup(text), true, `expected moreInfoFollowup: ${text}`);
    assert.equal(fastRequestIntent(text), 'add', `expected add intent: ${text}`);
    assert.equal(earlyResearchAcknowledgment(text), true, `expected early ack ready: ${text}`);
    assert.equal(needsWorkAcknowledgment(text), true, `expected work ack: ${text}`);
    assert.equal(routeFastRequest(text, false, true), 'lookup', `expected lookup with active topic: ${text}`);
  }
  for (const text of ['hello', 'hi', 'হ্যাঁ', 'না', '?', 'Google latest model আর', 'ইনপুটে ক্লিক করো', 'খুলে দাও']) {
    assert.equal(moreInfoFollowup(text), false, `unexpected moreInfoFollowup: ${text}`);
  }
  assert.equal(earlyResearchAcknowledgment('Google latest model আর'), false);
  assert.equal(resolveResearchContinuation('Terra model and', 'GPT model updates').continued, false);
  assert.equal(resolveResearchContinuation('r', 'GPT upcoming models').continued, true);
  // Click routing explicitly remains untouched as requested by user.
  assert.equal(routeFastRequest('ইনপুট বক্সে ক্লিক করো'), 'conversation');
});

test('Bangla NCTB physics/curriculum and research phrases route to lookup and textbook plan', () => {
  for (const text of ['নতুন কারিকুলামের পদার্থবিজ্ঞান বইয়ের সপ্তম অধ্যায় সম্পর্কে বলো', 'Florian BD নিয়ে রিসার্চ করো', 'Florian BD সম্পর্কে বিস্তারিত জানাও']) {
    assert.equal(routeFastRequest(text), 'lookup', text);
  }
  const plan = buildPlan('পদার্থবিজ্ঞান সপ্তম অধ্যায় বলো এবং একটি উদাহরণ দাও');
  assert.ok(plan);
  assert.ok(plan[0].tools.includes('search_class10_textbook'));
  assert.ok(plan[0].tools.includes('web_search'));
});

test('repeated "r" follow-ups keep root research subject and pass prior summary across multiple turns', async t => {
  const f = fixture(t);
  f.v.identity = { name: 'Mahdis', company: 'Florian BD', website: 'https://florianbd.com' };
  f.v.beginTask('Florian BD সম্পর্কে বলো');
  assert.equal(f.v.route, 'lookup');
  f.v.turnText = 'আপনার প্রোফাইল অনুযায়ী Florian BD আপনার কোম্পানি (https://florianbd.com)।';
  await f.v.deliverReport();

  f.v.beginTask('r');
  assert.equal(f.v.route, 'lookup');
  assert.equal(f.v.moreInfoTopic, 'Florian BD সম্পর্কে বলো');
  const prompt1 = f.v.requestPrompt();
  assert.match(prompt1, /আর \/ আরও/);
  assert.match(prompt1, /Florian BD সম্পর্কে বলো/);
  assert.match(prompt1, /multi-step retrieval/i);
  f.v.receipts = [
    { name: 'web_search', args: { query: 'Florian BD' }, result: { status: 'ok', results: [{ url: 'https://florianbd.com/', snippet: 'Smart AI Plant Matcher.' }], stepCheck: { verified: true } } },
  ];
  f.v.turnText = 'Florian BD-তে AI Plant Matcher V2 সহ স্মার্ট ওয়েব টুল রয়েছে।';
  await f.v.deliverReport();

  // Second consecutive "r" must STILL anchor to Florian BD (not overwrite topic with "r").
  f.v.beginTask('আর');
  assert.equal(f.v.route, 'lookup');
  assert.equal(f.v.gatheringFollowup, true);
  assert.equal(f.v.retainedResearch.goal, 'Florian BD সম্পর্কে বলো');
  assert.match(f.v.requestPrompt(), /AI Plant Matcher V2/);
});

test('textbook tools persist across "r" follow-ups and pre-tool audio never blocks parallel read dispatch in pump()', async t => {
  const f = fixture(t);
  let searchStartedWhileAudioPlaying = false;
  let readsStarted = 0;
  window.orvixDesktop.searchWeb = async () => {
    searchStartedWhileAudioPlaying = f.isPlaying();
    return { status: 'ok', results: [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }] };
  };
  window.orvixDesktop.readSearchPage = async ({ url }) => {
    readsStarted++;
    return { status: 'ok', source: 'direct_page', url, content: 'Full page detail for ' + url };
  };

  f.v.beginTask('নতুন কারিকুলামের পদার্থবিজ্ঞান সপ্তম অধ্যায়');
  // Emulate pre-tool audio already speaking before toolCall arrives.
  f.v.receive({
    serverContent: {
      outputTranscription: { text: 'নতুন অধ্যায়টা ' },
      modelTurn: { parts: [{ inlineData: { data: 'ACK_AUDIO', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  f.v.receive({
    toolCall: { functionCalls: [{ id: 's1', name: 'web_search', args: { query: 'NCTB physics chapter 7' } }] },
  });
  assert.equal(f.isPlaying(), true);
  await f.v.pump();
  assert.equal(searchStartedWhileAudioPlaying, true, 'web_search must dispatch concurrently while pre-tool audio plays');

  // Parallel batch of read_web_page calls should also bypass playback wait.
  f.v.calls = [
    { id: 'r1', name: 'read_web_page', args: { url: 'https://example.com/a' } },
    { id: 'r2', name: 'read_web_page', args: { url: 'https://example.com/b' } },
  ];
  f.v.audioEngine.playAudio('ACK_AUDIO_2');
  await f.v.pump();
  assert.equal(readsStarted, 2);

  // Textbook receipts should enter retainedResearch too.
  f.v.receipts = [
    { name: 'search_class10_textbook', args: { bookId: 'physics', query: 'সপ্তম অধ্যায়' }, result: { status: 'ok', results: [{ page: 92 }], stepCheck: { verified: true } } },
    { name: 'read_class10_textbook_pages', args: { bookId: 'physics', pages: [92] }, result: { status: 'ok', pages: [92], content: 'তরঙ্গ ও শব্দ।', stepCheck: { verified: true } } },
  ];
  f.v.turnText = 'সপ্তম অধ্যায়ে তরঙ্গ ও শব্দ আলোচনা করা হয়েছে।';
  await f.v.deliverReport();
  assert.equal(f.v.retainedResearch.receipts.length, 2);
});

test('general multi-step searches allow up to 5 distinct queries and buffered final speak reports non-zero words', async t => {
  const f = fixture(t);
  let generalSearches = 0, publisherSearches = 0;
  window.orvixDesktop.searchWeb = async ({ query }) => {
    if (/openai/i.test(query)) publisherSearches++;
    else generalSearches++;
    return { status: 'unavailable' };
  };
  f.v.beginTask('Research deep general topic');
  for (let i = 0; i < 7; i++) {
    await f.v.runTool({ id: 'g' + i, name: 'web_search', args: { query: 'general topic angle ' + i } });
  }
  assert.equal(generalSearches, 5, 'general multi-step searches allow 5 distinct queries');
  for (let i = 0; i < 4; i++) {
    await f.v.runTool({ id: 'o' + i, name: 'web_search', args: { query: 'OpenAI GPT angle ' + i } });
  }
  assert.equal(publisherSearches, 2, 'single-publisher budget remains 2');

  // Verify buffered speak() preserves spoken word counts in Audio playback drained log.
  f.v.streamedConversationAudio = false;
  f.v.turnText = 'এখানে পাঁচটি বাংলা শব্দ আছে।';
  f.v.turnAudio = ['PCM_FINAL'];
  await f.v.deliverReport();
  await new Promise(r => setTimeout(r, 40));
  const drained = f.events.filter(e => e.message.endsWith('Audio playback drained')).at(-1);
  assert.ok(drained);
  assert.equal(drained.details.words, 5);
});

test('prompts, tool catalog, and simpleFastCheck drive multistep research, detail, and capability follow-ups', () => {
  const prompt = simpleFastInstruction('2026-12-05', 'bn', '');
  assert.match(prompt, /Bengali script/);
  assert.match(prompt, /multi-step research/i);
  assert.match(prompt, /follow-up questions/i);
  assert.match(prompt, /physics, chemistry, biology/);
  const webCheck = simpleFastCheck('web_search', { status: 'ok', results: [] });
  assert.match(webCheck.instruction, /read_web_page/);
  assert.match(webCheck.instruction, /follow-up questions/);
  const tools = buildFastToolDeclarations();
  const textbookTool = tools.find(tool => tool.name === 'search_class10_textbook');
  assert.match(textbookTool.description, /physics, chemistry, biology/);
});

test('fallback read failure does not block live streaming and interrupting mid-reply preserves "r" context', async t => {
  const f = fixture(t);
  f.v.beginTask('নতুন কারিকুলামের পদার্থবিজ্ঞান সপ্তম অধ্যায়');
  f.v.resultSubmittedAt = Date.now();
  f.v.receipts = [
    { name: 'search_class10_textbook', args: { bookId: 'physics', query: 'সপ্তম অধ্যায়' }, result: { status: 'unavailable', stepCheck: { verified: false } } },
    { name: 'web_search', args: { query: 'NCTB Physics Ch 7' }, result: { status: 'ok', results: [{ url: 'https://example.com/physics', snippet: 'তরঙ্গ ও শব্দ।' }], stepCheck: { verified: true } } },
  ];
  assert.equal(f.v.canStreamSearchReply({ outputTranscription: { text: 'সপ্তম অধ্যায় তরঙ্গ ও শব্দ নিয়ে।' } }), true);

  f.v.receipts.push({ name: 'read_class10_textbook_pages', args: { bookId: 'physics', pages: [92] }, result: { status: 'ok', pages: [92], content: 'তরঙ্গ ও শব্দ', stepCheck: { verified: true } } });
  assert.equal(f.v.canStreamResearchReply({ outputTranscription: { text: 'তরঙ্গ ও শব্দ সম্পর্কে বিস্তারিত।' } }), true);

  // Mid-stream interruption before deliverReport must still preserve topic & receipts for "r".
  f.v.serverBusy = true;
  f.v.turnText = 'সপ্তম অধ্যায়ে তরঙ্গ ও শব্দের উৎপত্তি আলোচনা হয়েছে।';
  f.v.sendText('r');
  const interruptedPrompt = f.sent.find(item => item.type !== 'tool' && item.type !== 'client')?.text || '';
  assert.equal(f.v.pendingTyped, 'r');
  assert.equal(f.v.retainedResearch.goal, 'নতুন কারিকুলামের পদার্থবিজ্ঞান সপ্তম অধ্যায়');
  assert.ok(f.sent.length > 0);
  // Request sent on interruption already carries the Bangla "আর / আরও" topic prompt.
  const sentStr = JSON.stringify(f.sent);
  assert.match(sentStr, /আর \/ আরও/);
  assert.match(sentStr, /তরঙ্গ ও শব্দের উৎপত্তি/);
  void interruptedPrompt;
});

test('early submit waits cleanly when sibling read calls remain queued so opening streamed words are never reset', async t => {
  const f = fixture(t);
  f.v.beginTask('Research Florian BD');
  f.v.calls = [{ id: 'queued-2', name: 'read_web_page', args: { url: 'https://florianbd.gt.tc/' } }];
  await f.v.runTool({ id: 'first-1', name: 'read_web_page', args: { url: 'https://florianbd.com/' } });
  // Must NOT early-submit while queued-2 sits in this.calls.
  assert.equal(f.v.submittedResultIds.has('first-1'), false);
  assert.equal(f.v.resultSubmittedAt, undefined);
});

{
  const { test: regTest } = require('node:test');
  const regAssert = require('node:assert/strict');
  const regPath = require('node:path');
  const RegModule = require('node:module');
  const regEsbuild = require('esbuild');

  function loadSessionClass() {
    const out = regEsbuild.buildSync({
      entryPoints: [regPath.resolve(__dirname, '../src/simpleFastVoice.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
    });
    const mod = new RegModule(__filename, module);
    mod.paths = [regPath.resolve(__dirname, '../node_modules'), ...module.paths];
    mod._compile(out.outputFiles[0].text, __filename);
    return mod.exports.SimpleFastVoiceSession;
  }

  function makeSessionHarness(t, searchImpl) {
    const prevWindow = global.window;
    const sent = [];
    const toolResponses = [];
    const transcripts = [];
    const logs = [];
    t.after(() => { global.window = prevWindow; });
    global.window = {
      speechSynthesis: { cancel() {}, getVoices: () => [] },
      orvixDesktop: {
        getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: true }),
        searchWeb: searchImpl || (async ({ query }) => ({
          status: 'ok',
          provider: 'Serper',
          query,
          count: 1,
          results: [{ title: 'Source', url: 'https://example.org/info', snippet: 'Verified sample details.' }],
        })),
        readSearchPage: async ({ url }) => ({
          status: 'ok',
          url,
          title: 'Source Page',
          source: 'direct_page',
          content: 'Detailed verified content for multi-step lookup.',
        }),
        searchClass10Textbook: async () => ({ status: 'unavailable', message: 'Not built' }),
        logLive: (_k, msg, d) => logs.push({ msg, d }),
      },
    };
    const SimpleFastVoiceSession = loadSessionClass();
    const v = new SimpleFastVoiceSession([], {
      onStatus() {},
      onProgress() {},
      onTranscript: entry => transcripts.push(entry),
    });
    v.stopped = false;
    v.language = 'bn';
    v.audioEngine.ensureContext = async () => {};
    v.audioEngine.playAudio = () => Date.now();
    v.narrator.render = async () => ['PCM'];
    v.speak = async (_t, _p, _m, _a, displayText) => {
      transcripts.push({ role: 'assistant', phase: 'final', delivery: 'complete', text: displayText ?? _t });
      return true;
    };
    v.session = {
      sendClientContent: x => sent.push({ type: 'client', ...x }),
      sendRealtimeInput: x => sent.push({ type: 'realtime', ...x }),
      sendToolResponse: x => toolResponses.push(x),
      close() {},
    };
    return { v, sent, toolResponses, transcripts, logs };
  }

  regTest('stale post-tool generationComplete with zero words does not settle turn with incomplete fallback', async t => {
    const { v, toolResponses, transcripts, logs } = makeSessionHarness(t);
    v.sendText('Florian BD সম্পর্কে বিস্তারিত বলো');
    await new Promise(r => setTimeout(r, 20));
    // Pre-tool phrase starts before toolCall, then toolCall fires immediately.
    v.receive({
      serverContent: {
        outputTranscription: { text: 'দেখে' },
        modelTurn: { parts: [{ inlineData: { data: 'PRE1', mimeType: 'audio/pcm;rate=24000' } }] },
      },
    });
    v.receive({
      toolCall: { functionCalls: [{ id: 'c1', name: 'web_search', args: { query: 'Florian BD' } }] },
    });
    // Wait until tool_search finishes and submitResults runs (up to pre-tool 2s wait or manual settle).
    v.receive({ serverContent: { outputTranscription: { text: ' নিচ্ছি।' }, generationComplete: true } });
    await new Promise(r => setTimeout(r, 30));
    regAssert.equal(toolResponses.length, 1);

    // Simulate 1-2 stale untranscribed PCM chunks + generationComplete arriving right after submitResults.
    v.receive({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { data: 'STALE_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        generationComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 30));
    regAssert.equal(v.taskActive, true, 'Stale zero-word generationComplete must keep taskActive true');
    regAssert.equal(v.reporting, false, 'Stale zero-word generationComplete must not enter deliverReport');
    regAssert.equal(
      transcripts.some(x => x.phase === 'final' && /সম্পূর্ণভাবে পাওয়া যায়নি/.test(x.text || '')),
      false,
      'Must not emit incomplete fallback on stale boundary',
    );
    regAssert.ok(logs.some(l => l.msg.includes('Empty provider response boundary ignored')));

    // Now deliver the real post-tool reply.
    v.receive({
      serverContent: {
        outputTranscription: { text: 'Florian BD একটি অনলাইন উদ্ভিদ মার্কেটপ্লেস, যেখানে পাঁচ হাজারের বেশি গাছ রয়েছে।' },
        modelTurn: { parts: [{ inlineData: { data: 'REAL_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 40));
    regAssert.equal(v.taskActive, false);
    const finalEntry = transcripts.filter(x => x.phase === 'final' && x.delivery === 'complete').at(-1);
    regAssert.ok(finalEntry?.text?.includes('Florian BD একটি অনলাইন উদ্ভিদ মার্কেটপ্লেস'));
  });

  regTest('new lookup topic clears prior unrelated retainedResearch so subsequent "r" stays on new topic', async t => {
    const { v, sent } = makeSessionHarness(t);
    v.sendText('Florian BD সম্পর্কে বিস্তারিত বলো');
    await new Promise(r => setTimeout(r, 20));
    v.receive({ toolCall: { functionCalls: [{ id: 'f1', name: 'web_search', args: { query: 'Florian BD' } }] } });
    await new Promise(r => setTimeout(r, 30));
    v.receive({
      serverContent: {
        outputTranscription: { text: 'Florian BD একটি অনলাইন নার্সারি প্ল্যাটফর্ম।' },
        modelTurn: { parts: [{ inlineData: { data: 'PCM1', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 40));

    // Switch to an unrelated textbook/curriculum lookup topic that gets interrupted before completing.
    v.sendText('নতুন কারিকুলামের পদার্থবিজ্ঞান বইয়ের সপ্তম অধ্যায়টি সম্পর্কে বলো');
    await new Promise(r => setTimeout(r, 20));
    v.receive({ serverContent: { interrupted: true } });
    v.receive({ serverContent: { turnComplete: true } });
    await new Promise(r => setTimeout(r, 40));

    // Follow up with Bangla ASR "r": must inherit Physics Chapter 7, never Florian BD.
    const sentBefore = sent.length;
    v.sendText('r');
    await new Promise(r => setTimeout(r, 20));
    const latestPayload = JSON.stringify(sent.slice(sentBefore));
    regAssert.match(latestPayload, /পদার্থবিজ্ঞান বইয়ের সপ্তম অধ্যায়/);
    regAssert.doesNotMatch(latestPayload, /Florian BD/);
  });
}

{
  const { test: rtTest } = require('node:test');
  const rtAssert = require('node:assert/strict');
  const rtPath = require('node:path');
  const RtModule = require('node:module');
  const rtEsbuild = require('esbuild');

  function compileWithFakeSdk(sdkClass) {
    const code = rtEsbuild.buildSync({
      entryPoints: [rtPath.resolve(__dirname, '../src/simpleFastVoice.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      external: ['@google/genai'],
      logLevel: 'silent',
    }).outputFiles[0].text;
    const mod = new RtModule(__filename, module);
    mod.paths = rtPath.resolve(__dirname, '../node_modules') ? [rtPath.resolve(__dirname, '../node_modules'), ...module.paths] : module.paths;
    const origReq = mod.require.bind(mod);
    mod.require = name => (name === '@google/genai' ? {
      GoogleGenAI: sdkClass,
      MediaResolution: { MEDIA_RESOLUTION_MEDIUM: 'MEDIA_RESOLUTION_MEDIUM' },
      Modality: { AUDIO: 'AUDIO' },
      ActivityHandling: { START_OF_ACTIVITY_INTERRUPTS: 'START_OF_ACTIVITY_INTERRUPTS' },
      Behavior: { NON_BLOCKING: 'NON_BLOCKING' },
      FunctionResponseScheduling: { WHEN_IDLE: 'WHEN_IDLE', SILENT: 'SILENT' },
      ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' },
      Type: { STRING: 'STRING', INTEGER: 'INTEGER', NUMBER: 'NUMBER', BOOLEAN: 'BOOLEAN', ARRAY: 'ARRAY', OBJECT: 'OBJECT' },
    } : origReq(name));
    mod._compile(code, __filename);
    return mod.exports.SimpleFastVoiceSession;
  }

  rtTest('routeFastRequest classifies biographical/who-is queries as lookup while keeping plain concepts conversation', () => {
    const code = rtEsbuild.buildSync({
      entryPoints: [rtPath.resolve(__dirname, '../src/fastLatency.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
    }).outputFiles[0].text;
    const mod = new RtModule(__filename, module);
    mod._compile(code, __filename);
    const { routeFastRequest } = mod.exports;
    rtAssert.equal(routeFastRequest('Who is Alice Wong?'), 'lookup');
    rtAssert.equal(routeFastRequest('Tell me about Alice Huang and what happened recently'), 'lookup');
    rtAssert.equal(routeFastRequest('অ্যালিস ওং সম্পর্কে বিস্তারিত বলো'), 'lookup');
    rtAssert.equal(routeFastRequest('Explain RAM'), 'conversation');
  });

  rtTest('Fast connects with default ThinkingLevel.LOW, filters thought parts, and recovers cleanly from 1006 -> 1008 handle lock', async t => {
    const prevWindow = global.window;
    t.after(() => { global.window = prevWindow; });
    const connects = [];
    const statuses = [];
    const transcripts = [];
    const callbacksList = [];

    class FakeGenAI {
      constructor() {
        this.live = {
          connect: async opts => {
            connects.push(opts.config);
            callbacksList.push(opts.callbacks);
            return {
              sendClientContent() {},
              sendRealtimeInput() {},
              sendToolResponse() {},
              close() {},
            };
          },
        };
      }
    }

    global.window = {
      speechSynthesis: { cancel() {}, getVoices: () => [] },
      orvixDesktop: {
        createLiveToken: async () => ({ token: 'tok', model: 'gemini-4-live' }),
        getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: true }),
        logLive() {},
      },
    };

    const SimpleFastVoiceSession = compileWithFakeSdk(FakeGenAI);
    const v = new SimpleFastVoiceSession([], {
      onStatus: s => statuses.push(s),
      onProgress() {},
      onTranscript: e => transcripts.push(e),
    });
    t.after(() => v.stop());
    v.audioEngine.ensureContext = async () => {};
    v.audioEngine.playAudio = () => Date.now();
    v.narrator.render = async () => ['PCM'];
    v.speak = async () => true;
    v.reconnectWait = async () => {};

    await v.start(false);
    rtAssert.equal(connects.length, 1);
    rtAssert.equal(connects[0].thinkingConfig.thinkingLevel, 'LOW');

    // Thought parts must never enter spoken/visible turnText.
    v.beginTask('হ্যালো');
    v.receive({
      serverContent: {
        modelTurn: {
          parts: [
            { thought: true, text: 'INTERNAL_THOUGHT_SECRET' },
            { text: 'হ্যালো, কেমন আছেন?' },
          ],
        },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 30));
    rtAssert.equal(transcripts.some(x => String(x.text || '').includes('INTERNAL_THOUGHT_SECRET')), false);

    // Issue a resumption handle, drop with 1006, reject retry #1 with 1008 already connected,
    // and verify retry #2 falls back to handle-free connect cleanly without crashing.
    v.receive({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-123' } });
    callbacksList[0].onclose({ code: 1006, reason: '' });
    await new Promise(r => setTimeout(r, 30));
    rtAssert.equal(connects.length, 2);
    rtAssert.deepEqual(connects[1].sessionResumption, { handle: 'handle-123' });

    callbacksList[1].onclose({ code: 1008, reason: 'BidiGenerateContent session is already connected to an existing client' });
    await new Promise(r => setTimeout(r, 40));
    rtAssert.equal(connects.length, 3);
    rtAssert.deepEqual(connects[2].sessionResumption, {});
    rtAssert.equal(statuses.includes('error'), false, 'Session must recover cleanly without exhausting reconnectLimit');
  });
}

{
  const { test: dlTest } = require('node:test');
  const dlAssert = require('node:assert/strict');
  const dlPath = require('node:path');
  const DlModule = require('node:module');
  const dlEsbuild = require('esbuild');

  dlTest('delayed toolCall after ThinkingLevel.HIGH pre-tool lookup announcement turnComplete is retained instead of cancelled', async t => {
    const prevWindow = global.window;
    t.after(() => { global.window = prevWindow; });
    const transcripts = [];
    const logs = [];
    const sentTools = [];

    global.window = {
      speechSynthesis: { cancel() {}, getVoices: () => [] },
      orvixDesktop: {
        getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: true }),
        searchWeb: async ({ query }) => ({
          status: 'ok',
          provider: 'Serper',
          query,
          count: 1,
          results: [{ title: 'Alice Wong Bio', url: 'https://example.org/alice', snippet: 'Disability rights activist.' }],
        }),
        readSearchPage: async ({ url }) => ({
          status: 'ok',
          url,
          title: 'Alice Wong Bio',
          source: 'direct_page',
          content: 'Alice Wong founded the Disability Visibility Project in 2014 and published Year of the Tiger.',
        }),
        logLive: (_k, msg, d) => logs.push({ msg: String(msg || ''), d }),
      },
    };

    const code = dlEsbuild.buildSync({
      entryPoints: [dlPath.resolve(__dirname, '../src/simpleFastVoice.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
    }).outputFiles[0].text;
    const mod = new DlModule(__filename, module);
    mod.paths = [dlPath.resolve(__dirname, '../node_modules'), ...module.paths];
    mod._compile(code, __filename);
    const { SimpleFastVoiceSession } = mod.exports;

    const v = new SimpleFastVoiceSession([], {
      onStatus() {},
      onProgress() {},
      onTranscript: entry => transcripts.push(entry),
    });
    t.after(() => v.stop());
    v.stopped = false;
    v.language = 'bn';
    v.audioEngine.ensureContext = async () => {};
    v.audioEngine.playAudio = () => Date.now();
    v.narrator.render = async () => ['PCM'];
    v.speak = async (_t, _p, _m, _a, displayText) => {
      transcripts.push({ role: 'assistant', phase: 'final', delivery: 'complete', text: displayText ?? _t });
      return true;
    };
    v.session = {
      sendClientContent() {},
      sendRealtimeInput() {},
      sendToolResponse: r => sentTools.push(r),
      close() {},
    };

    v.sendText('Alice Wong সম্পর্কে বলো');
    await new Promise(r => setTimeout(r, 20));
    // Under ThinkingLevel.HIGH, model emits spoken acknowledgment + tc=true BEFORE emitting toolCall.
    v.receive({
      serverContent: {
        outputTranscription: { text: 'আমি Alice Wong সম্পর্কে তথ্য খুঁজে বের করছি।' },
        modelTurn: { parts: [{ inlineData: { data: 'ACK_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 30));
    dlAssert.equal(v.taskActive, true, 'Turn must remain active waiting for tool call after promise announcement');
    dlAssert.ok(logs.some(l => l.msg.includes('Lookup acknowledgment retained while waiting for tool call')));

    // Delayed web_search arrives 60ms after tc=true.
    v.receive({
      toolCall: { functionCalls: [{ id: 'delayed-1', name: 'web_search', args: { query: 'Alice Wong biography' } }] },
    });
    await new Promise(r => setTimeout(r, 40));
    dlAssert.equal(sentTools.length, 1);
    dlAssert.equal('scheduling' in sentTools[0].functionResponses[0], false);

    v.receive({
      toolCall: { functionCalls: [{ id: 'delayed-2', name: 'read_web_page', args: { url: 'https://example.org/alice' } }] },
    });
    await new Promise(r => setTimeout(r, 40));
    dlAssert.equal(sentTools.length, 2);

    v.receive({
      serverContent: {
        outputTranscription: { text: 'অ্যালিস ওং ছিলেন একজন বিশিষ্ট প্রতিবন্ধী অধিকারকর্মী এবং লেখক।' },
        modelTurn: { parts: [{ inlineData: { data: 'FINAL_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 50));
    dlAssert.equal(v.taskActive, false);
    const finalEntry = transcripts.filter(x => x.phase === 'final' && x.delivery === 'complete').at(-1);
    dlAssert.ok(finalEntry?.text?.includes('অ্যালিস ওং ছিলেন একজন বিশিষ্ট প্রতিবন্ধী অধিকারকর্মী'));
  });

  dlTest('unsearched technical-error apology and stalled read_web_page recovery execute bounded tools cleanly', async t => {
    const prevWindow = global.window;
    t.after(() => { global.window = prevWindow; });
    const transcripts = [];
    const logs = [];
    const clientContents = [];
    const searchedQueries = [];
    const readUrls = [];

    global.window = {
      speechSynthesis: { cancel() {}, getVoices: () => [] },
      orvixDesktop: {
        getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: true }),
        searchWeb: async ({ query }) => {
          searchedQueries.push(query);
          return {
            status: 'ok',
            provider: 'Serper',
            query,
            count: 2,
            results: [
              { title: 'YouTube Video', url: 'https://www.youtube.com/watch?v=123', snippet: 'Video' },
              { title: 'Alice Wong Bio', url: 'https://example.org/alice-wong', snippet: 'Disability rights activist.' },
              { title: 'Alice Wong Books', url: 'https://example.org/alice-books', snippet: 'Author of Year of the Tiger.' },
              { title: 'Alice Wong News', url: 'https://example.org/alice-news', snippet: 'Disability Visibility Project.' },
            ],
          };
        },
        readSearchPage: async ({ url }) => {
          readUrls.push(url);
          return {
            status: 'ok',
            url,
            title: 'Alice Wong Bio',
            source: 'direct_page',
            content: 'Alice Wong founded the Disability Visibility Project in 2014 and authored Year of the Tiger.',
          };
        },
        logLive: (_k, msg, d) => logs.push({ msg: String(msg || ''), d }),
      },
    };

    const code = dlEsbuild.buildSync({
      entryPoints: [dlPath.resolve(__dirname, '../src/simpleFastVoice.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
    }).outputFiles[0].text;
    const mod = new DlModule(__filename, module);
    mod.paths = [dlPath.resolve(__dirname, '../node_modules'), ...module.paths];
    mod._compile(code, __filename);
    const { SimpleFastVoiceSession } = mod.exports;

    const v = new SimpleFastVoiceSession([], {
      onStatus() {},
      onProgress() {},
      onTranscript: entry => transcripts.push(entry),
    });
    t.after(() => v.stop());
    v.stopped = false;
    v.language = 'bn';
    v.audioEngine.ensureContext = async () => {};
    v.audioEngine.playAudio = () => Date.now();
    v.narrator.render = async () => ['PCM'];
    v.speak = async (_t, _p, _m, _a, displayText) => {
      transcripts.push({ role: 'assistant', phase: 'final', delivery: 'complete', text: displayText ?? _t });
      return true;
    };
    v.session = {
      sendClientContent: c => clientContents.push(c),
      sendRealtimeInput() {},
      sendToolResponse() {},
      close() {},
    };

    v.sendText('Alice Wong সম্পর্কে বিস্তারিত বলো');
    await new Promise(r => setTimeout(r, 20));
    v.receive({
      serverContent: {
        outputTranscription: { text: 'তথ্য সংগ্রহের জন্য আমি বেশ কিছু অনুসন্ধানের কাজ শুরু করে দিয়েছি। দুঃখিত, প্রযুক্তিগত ত্রুটির কারণে তথ্যগুলো আনতে পারছি না।' },
        modelTurn: { parts: [{ inlineData: { data: 'BAD_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 60));

    dlAssert.deepEqual(searchedQueries, ['Alice Wong']);
    dlAssert.deepEqual(readUrls, ['https://example.org/alice-wong', 'https://example.org/alice-books']);
    dlAssert.equal(v.taskActive, true);
    dlAssert.ok(logs.some(l => l.msg.includes('Unsearched lookup failure suppressed')));
    dlAssert.ok(clientContents.some(c => JSON.stringify(c).includes('Disability Visibility Project in 2014')));
    dlAssert.equal(transcripts.some(x => x.phase === 'final' && String(x.text || '').includes('দুঃখিত')), false);

    // Phase 2 recovery: read_web_page skips YouTube & already-read URLs and reads the remaining open HTTPS page.
    await v.recoverStalledLookup(v.lifecycle, v.turnId, true);
    await new Promise(r => setTimeout(r, 40));
    dlAssert.deepEqual(readUrls, ['https://example.org/alice-wong', 'https://example.org/alice-books', 'https://example.org/alice-news']);

    v.receive({
      serverContent: {
        outputTranscription: { text: 'অ্যালিস ওং ২০১৪ সালে ডিজঅ্যাবিলিটি ভিজিবিলিটি প্রজেক্ট প্রতিষ্ঠা করেন।' },
        modelTurn: { parts: [{ inlineData: { data: 'FINAL_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
        turnComplete: true,
      },
    });
    await new Promise(r => setTimeout(r, 50));
    dlAssert.equal(v.taskActive, false);
    const finalEntry = transcripts.filter(x => x.phase === 'final' && x.delivery === 'complete').at(-1);
    dlAssert.ok(finalEntry?.text?.includes('অ্যালিস ওং ২০১৪ সালে'));
  });

  dlTest('post-read synthesis waiting filler is held until detailed answer completes', async t => {
    const prevWindow = global.window;
    t.after(() => { global.window = prevWindow; });
    const transcripts = [];
    const clientContents = [];

    global.window = {
      speechSynthesis: { cancel() {}, getVoices: () => [] },
      orvixDesktop: {
        getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: true }),
        logLive: () => {},
      },
    };

    const code = dlEsbuild.buildSync({
      entryPoints: [dlPath.resolve(__dirname, '../src/simpleFastVoice.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
    }).outputFiles[0].text;
    const mod = new DlModule(__filename, module);
    mod.paths = [dlPath.resolve(__dirname, '../node_modules'), ...module.paths];
    mod._compile(code, __filename);
    const { SimpleFastVoiceSession } = mod.exports;

    const v = new SimpleFastVoiceSession([], {
      onStatus() {},
      onProgress() {},
      onTranscript: entry => transcripts.push(entry),
    });
    t.after(() => v.stop());
    v.stopped = false;
    v.language = 'bn';
    v.audioEngine.ensureContext = async () => {};
    v.audioEngine.playAudio = () => Date.now();
    v.narrator.render = async () => ['PCM'];
    v.speak = async (_t, _p, _m, _a, displayText) => {
      transcripts.push({ role: 'assistant', phase: 'final', delivery: 'complete', text: displayText ?? _t });
      return true;
    };
    v.session = {
      sendClientContent: c => clientContents.push(c),
      sendRealtimeInput() {},
      sendToolResponse() {},
      close() {},
    };

    v.beginTask('Alice Wong সম্পর্কে বিস্তারিত বলো');
    v.receipts = [
      { name: 'web_search', args: { query: 'Alice Wong' }, result: { status: 'ok', count: 1, results: [{ title: 'Bio', url: 'https://example.org/a', snippet: 'Bio' }] } },
      { name: 'read_web_page', args: { url: 'https://example.org/a' }, result: { status: 'ok', source: 'direct_page', url: 'https://example.org/a', content: 'Alice Wong founded Disability Visibility Project and authored Year of the Tiger.' } },
    ];
    v.turnText = 'তথ্যগুলো একত্রিত করছি, দয়া করে একটু অপেক্ষা করুন।';
    v.turnComplete = true;
    await v.report();
    dlAssert.equal(v.taskActive, true, 'Post-read synthesis filler must not terminate turn');
    dlAssert.equal(transcripts.some(x => x.phase === 'final' && String(x.text || '').includes('একত্রিত করছি')), false);

    v.turnText = 'অ্যালিস ওং ডিসএবিলিটি ভিজিবিলিটি প্রজেক্ট প্রতিষ্ঠা করেন। আপনি কি আরও জানতে চান?';
    v.turnComplete = true;
    v.serverBusy = false;
    await v.report();
    dlAssert.equal(v.taskActive, false);
  });
}

test('routeFastRequest keeps descriptive Bangla তৈরি করে, recap questions, and "what type of" conversational', () => {
  for (const text of [
    'NVIDIA কী তৈরি করে?',
    'What type of chip does NVIDIA make?',
    'আমি আগে কী জানতে চেয়েছিলাম?',
    'What did I ask earlier?',
    'In the long run how does this work?',
  ]) {
    assert.equal(routeFastRequest(text), 'conversation', text);
  }
  assert.equal(routeFastRequest('open YouTube'), 'action');
  assert.equal(routeFastRequest('একটি ফাইল তৈরি কর'), 'action');
});

test('multi-packet read-only siblings execute without deferCall and textbook promise runs search_class10_textbook even with plan', async t => {
  const f = fixture(t);
  global.window.orvixDesktop.getPcStatus = async () => ({ status: 'ok', os: 'Windows 11' });

  // Part 1: Multi-packet read-only sibling arrival in pump() must NOT defer sibling read calls
  f.v.beginTask('NVIDIA আর AMD সম্পর্কে খোঁজ করো');
  let resolveFirstSearch;
  const firstSearchPromise = new Promise(resolve => { resolveFirstSearch = resolve; });
  global.window.orvixDesktop.searchWeb = async args => {
    f.events.push({ message: 'searchWeb', args });
    if (String(args.query || '').includes('NVIDIA')) return firstSearchPromise;
    return { status: 'ok', results: [{ title: 'AMD', url: 'https://amd.com/', snippet: 'AMD chips.' }] };
  };
  f.v.calls.push({ id: 'c1', name: 'web_search', args: { query: 'NVIDIA chips' } });
  const pumpPromise = f.v.pump();
  await tick();
  // Sibling read call arrives in the next WebSocket packet while c1 is still awaiting.
  f.v.calls.push({ id: 'c2', name: 'web_search', args: { query: 'AMD chips' } });
  f.v.calls.push({ id: 'c3', name: 'get_pc_status', args: { section: 'summary' } });
  resolveFirstSearch({ status: 'ok', results: [{ title: 'NVIDIA', url: 'https://nvidia.com/', snippet: 'NVIDIA GPUs.' }] });
  await pumpPromise;
  assert.equal(f.events.some(e => e.message === 'Extra proposal deferred'), false, 'Sibling read-only calls must coalesce instead of deferring');
  assert.equal(f.events.filter(e => e.message === 'searchWeb').length, 2);

  // Part 2: Textbook query with active multi-part plan + "সময় লাগছে, দেখে নিচ্ছি" recovers via search_class10_textbook & read_class10_textbook_pages
  const f2 = fixture(t);
  f2.v.beginTask('Class 10 Physics Chapter 7 এবং এর সূত্রগুলো পড়িয়ে দাও');
  assert.equal(f2.v.route, 'lookup');
  assert.ok(f2.v.plan && f2.v.plan.length >= 1);
  f2.v.turnText = 'তথ্যটি পেতে আরো কিছুক্ষণ সময় লাগছে, আমি এটি দেখে নিচ্ছি।';
  f2.v.turnComplete = true;
  f2.v.lookupAnnouncementWaits = 1;
  await f2.v.pump();
  assert.ok(f2.events.some(e => e.message === 'searchTextbook' && e.args.bookId === 'physics'), 'Textbook search must run automatically');
  assert.ok(f2.events.some(e => e.message === 'readTextbookPages' && e.args.bookId === 'physics'), 'Matched textbook pages must be read');
  assert.equal(f2.v.planNudges, 0, 'Plan must not burn nudges before retrieval when an empty promise was spoken');
});

test('FastThinkingDepth levels (MINIMAL/LOW/MEDIUM/HIGH), VAD tuning, and autoGreeting with lastActiveAt gap work cleanly', async () => {
  const { buildSync } = require('esbuild');
  const compiledCode = buildSync({
    entryPoints: [path.join(__dirname, '../src/simpleFastVoice.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['@google/genai'],
    write: false,
    logLevel: 'silent',
  }).outputFiles[0].text;
  const connectConfigs = [];
  const clientTurns = [];
  const fakeGenAi = {
    GoogleGenAI: class {
      constructor() {
        this.live = {
          connect: async opts => {
            connectConfigs.push(opts.config);
            return {
              sendClientContent: p => clientTurns.push(p),
              sendRealtimeInput() {},
              sendToolResponse() {},
              close() {},
            };
          },
        };
      }
    },
    MediaResolution: { MEDIA_RESOLUTION_MEDIUM: 'MEDIA_RESOLUTION_MEDIUM' },
    Modality: { AUDIO: 'AUDIO' },
    ActivityHandling: { START_OF_ACTIVITY_INTERRUPTS: 'START_OF_ACTIVITY_INTERRUPTS' },
    Behavior: { NON_BLOCKING: 'NON_BLOCKING' },
    FunctionResponseScheduling: { WHEN_IDLE: 'WHEN_IDLE', SILENT: 'SILENT' },
    ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' },
    Type: { STRING: 'STRING', INTEGER: 'INTEGER', NUMBER: 'NUMBER', BOOLEAN: 'BOOLEAN', ARRAY: 'ARRAY', OBJECT: 'OBJECT' },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === '@google/genai') return fakeGenAi;
    return origLoad.apply(this, arguments);
  };
  let CustomSession;
  try {
    const mod = new Module('fast-depth-check', module);
    mod.paths = module.paths;
    mod._compile(compiledCode, 'fast-depth-check.js');
    CustomSession = mod.exports.SimpleFastVoiceSession;
  } finally {
    Module._load = origLoad;
  }

  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      createLiveToken: async () => ({ token: 'fake-key', model: 'gemini-4-live' }),
      logLive() {},
      cancelFastTask() {},
      setFastApprovalQueue: async () => {},
      getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: false }),
      getPcSnapshot: async () => ({ Windows: [] }),
      recallCompanionMemories: async () => ({ items: [] }),
      onFastWorkEvent: () => () => {},
      onFastBackgroundEvent: () => () => {},
    },
  };

  for (const depth of ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']) {
    const hist = [];
    const session = new CustomSession(
      hist,
      { onStatus() {}, onTranscript() {} },
      { displayName: 'Arafat' },
      {
        thinkingDepth: depth,
        autoGreeting: depth === 'LOW',
        lastActiveAt: Date.now() - 3 * 3_600_000,
      }
    );
    session.audioEngine = {
      hasPlayback: false,
      hasMicrophone: false,
      microphoneState: 'inactive',
      ensureContext: async () => {},
      enableMicrophone: async () => {},
      playAudio() {},
      clearPlayback() {},
      close() {},
      resetPlaybackStats() {},
      getPlaybackStats() { return { audioSec: 0 }; },
    };
    await session.start(false);
    session.stop();
  }

  assert.deepEqual(connectConfigs.map(c => c.thinkingConfig.thinkingLevel), ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);
  for (const cfg of connectConfigs) {
    assert.equal(cfg.realtimeInputConfig.automaticActivityDetection.startOfSpeechSensitivity, 'START_SENSITIVITY_HIGH');
    assert.equal(cfg.realtimeInputConfig.automaticActivityDetection.endOfSpeechSensitivity, 'END_SENSITIVITY_HIGH');
  }
  assert.equal(clientTurns.length, 1, 'Only autoGreeting=true session triggers proactive welcome turn');
  const promptText = clientTurns[0].turns[0].parts[0].text;
  assert.match(promptText, /SESSION_OPEN_GREETING/);
  assert.match(promptText, /3 hour\(s\)/);
  assert.match(promptText, /Arafat/);
});

test('Banglish who-is ("alis huang ke \'"), story routing, and busy sendText clientContent interruption never stall', async t => {
  assert.equal(routeFastRequest("alis huang ke '"), 'lookup');
  assert.equal(routeFastRequest('alis huang ke?'), 'lookup');
  assert.equal(routeFastRequest('tumi ke?'), 'conversation');
  assert.equal(routeFastRequest('a golden touch story ta bolo to '), 'conversation');

  // Case 1: sendText while previous turn is waiting for boundary sends sendClientContent (never sendRealtimeInput({ text }))
  // and promotes Turn 2 immediately if Turn 1 already finished without emitting an extra interrupted packet.
  const f = fixture(t);
  f.v.beginTask('অ্যালিস হুয়াং কে?');
  f.v.taskActive = false;
  f.v.serverBusy = false;
  f.v.providerAwaitingTurnComplete = true;
  f.v.sendText('a golden touch story ta bolo to ');
  assert.equal(f.sent.filter(item => item.type === 'realtime' && item.text).length, 0, 'Must never sendRealtimeInput({ text }) on busy interruption');
  assert.equal(f.sent.filter(item => item.type === 'client').length, 1, 'Must interrupt/send via sendClientContent');
  f.v.pendingTypedSentAt = Date.now() - 350;
  f.v.receive({
    serverContent: {
      outputTranscription: { text: 'গ্রিক পৌরাণিক রাজা মিডাসের ' },
      modelTurn: { parts: [{ inlineData: { data: 'PCM_STORY', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(f.v.discardUntilBoundary, false, 'Turn 2 must not be swallowed if prior settled turn emits no interrupt boundary');
  assert.equal(f.v.taskText, 'a golden touch story ta bolo to');
  assert.equal(f.v.turnText, 'গ্রিক পৌরাণিক রাজা মিডাসের ');
  assert.equal(f.v.pendingTyped, undefined);

  // Case 2: Casual conversation turn must not emit noisy "অনুরোধটি দেখছি…" progress banner
  const f2 = fixture(t);
  const statuses = [];
  const f2orig = f2.v.callbacks.onProgress;
  f2.v.callbacks.onProgress = p => { statuses.push(p); f2orig(p); };
  f2.v.beginTask('hi');
  assert.equal(statuses.some(s => s.phase === 'working'), false);
});
