const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function loadTs(file) {
  const code = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '../src', file)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['@google/genai'],
    logLevel: 'silent',
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.paths = module.paths;
  m._compile(code, __filename);
  return m.exports;
}

const waitUntil = async (fn, ms = 1000) => {
  const deadline = Date.now() + ms;
  while (!fn() && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
};

test('system-control validates inputs, gates destructive power actions, and merges vitals', async () => {
  const { createSystemControl, SETTINGS_URIS } = require('../electron/system-control.cjs');
  const opened = [];
  const approvals = [];
  const sys = createSystemControl({
    shell: { openExternal: async uri => { opened.push(uri); } },
    getSnapshot: async () => ({
      BatteryPercent: 82,
      Charging: true,
      OnAcPower: true,
      Windows: [{ Active: true, App: 'Code', Title: 'Orvix' }],
      Media: [{ Title: 'Track', Artist: 'Artist' }],
    }),
    emitApproval: ev => approvals.push(ev),
  });

  const missingLevel = await sys.execute({ action: 'volume_set' });
  assert.equal(missingLevel.status, 'invalid_request');

  const openedWifi = await sys.execute({ action: 'open_settings', page: 'wi-fi' });
  assert.equal(openedWifi.status, 'ok');
  assert.equal(openedWifi.uri, SETTINGS_URIS.wifi);
  assert.deepEqual(opened, [SETTINGS_URIS.wifi]);

  const lockPending = await sys.execute({ action: 'lock_screen' });
  assert.equal(lockPending.status, 'confirmation_required');
  assert.equal(sys.hasApproval(lockPending.approvalId), true);
  assert.equal(approvals[0].type, 'approval');

  const declined = await sys.resolveApproval(lockPending.approvalId, false);
  assert.equal(declined.status, 'confirmation_declined');
  assert.equal(sys.hasApproval(lockPending.approvalId), false);
});

test('fast-background routes coding/research to Agent, pc_workflow to fastWorker, and tracks milestones & cancel', async () => {
  const { createFastBackground } = require('../electron/fast-background.cjs');
  const events = [];
  let finishAgent;
  const cancelledAgentTasks = [];
  const steered = [];

  const bg = createFastBackground({
    runAgentRequest: input => new Promise(resolve => {
      finishAgent = value => resolve(value);
      bg._lastInput = input;
    }),
    agentEngine: {
      steer: async (taskId, text) => steered.push({ taskId, text }),
      cancel: (taskId, src) => cancelledAgentTasks.push({ taskId, src }),
    },
    fastWork: { settings: () => ({ workerEnabled: false }) },
    fastWorker: {},
    credentials: { getKey: tier => (tier === 'google' ? 'fake-key' : '') },
    getTaskStore: () => ({ listHeaders: () => [] }),
    emit: ev => events.push(ev),
  });

  const pcBlocked = await bg.start({ goal: 'Automate UI', kind: 'pc_workflow' });
  assert.equal(pcBlocked.status, 'setup_required');

  const started = await bg.start({ goal: 'Refactor auth module', kind: 'coding', workspace: 'C:/repo' });
  assert.equal(started.status, 'started');
  assert.equal(events[0].type, 'started');

  await bg.steer(started.jobId, 'Focus on OAuth token refresh');
  assert.equal(steered.length, 1);
  assert.match(steered[0].text, /OAuth token refresh/);

  bg.handleAgentEvent({
    type: 'approval',
    status: 'pending',
    taskId: started.taskId,
    approvalId: 'ap-1',
    command: 'npm test',
  });
  assert.equal(events.some(e => e.type === 'approval_needed' && e.pendingApproval?.approvalId === 'ap-1'), true);

  finishAgent({ ok: true, result: { text: 'Updated auth refresh and tests passed.' } });
  await waitUntil(() => events.some(e => e.type === 'completed'));
  const statusRes = bg.status(started.jobId);
  assert.equal(statusRes.job.status, 'completed');
  assert.match(statusRes.job.summary, /auth refresh/);

  const second = await bg.start({ goal: 'Deep research', kind: 'research' });
  const cancelled = bg.cancel(second.jobId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelledAgentTasks.some(c => c.taskId === second.taskId), true);
});

test('readSearchResultPage upgrades empty SPA shells via rendered fallback and blocks CAPTCHAs cleanly', async () => {
  const { readSearchResultPage } = require('../electron/search.cjs');
  const origFetch = global.fetch;
  try {
    global.fetch = async url => ({
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'text/html; charset=utf-8']]),
      text: async () => '<html><head><title>App Docs</title></head><body><div id="root"></div><noscript>Enable JavaScript to run</noscript></body></html>',
    });

    const rendered = await readSearchResultPage(
      { url: 'https://docs.example.com/models' },
      {
        renderPage: async target => ({
          url: target,
          title: 'Model Catalog',
          links: [{ url: 'https://docs.example.com/models/gemini-4', title: 'Gemini 4' }],
          linksTruncated: false,
          fullContent: 'Gemini 4 Live supports unified native audio streaming, 128k context window compression, and low-latency function calling across parallel read tools. '.repeat(4),
        }),
      },
    );
    assert.equal(rendered.status, 'ok');
    assert.equal(rendered.renderMode, 'rendered_browser');
    assert.match(rendered.content, /Gemini 4 Live/);

    const blocked = await readSearchResultPage(
      { url: 'https://protected.example.com/page' },
      { renderPage: async target => ({ blocked: true, url: target, title: 'Just a moment...' }) },
    );
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.message, /access challenge/i);
  } finally {
    global.fetch = origFetch;
  }
});

test('compact Fast tool catalog cuts token footprint while preserving capabilities and desktop toggle', () => {
  const { buildFastToolDeclarations } = loadTs('fastToolCatalog.ts');
  const coreOnly = buildFastToolDeclarations({ desktopEnabled: false });
  const withDesktop = buildFastToolDeclarations({ desktopEnabled: true });

  const coreNames = new Set(coreOnly.map(d => d.name));
  for (const requiredName of ['system_control', 'delegate_background_task', 'manage_background_task', 'get_pc_status', 'web_search', 'read_web_page', 'browser_act']) {
    assert.ok(coreNames.has(requiredName), `Missing ${requiredName}`);
  }
  assert.equal(coreNames.has('desktop_act'), false);
  assert.ok(withDesktop.some(d => d.name === 'desktop_act'));
  assert.ok(withDesktop.some(d => d.name === 'open_in_explorer'));
  assert.ok(withDesktop.every(d => d.behavior === 'NON_BLOCKING'));

  const serializedChars = JSON.stringify(withDesktop).length;
  assert.ok(serializedChars < 20_000, `Expected compact schema under 20k chars, got ${serializedChars}`);
});

test('MicSilenceGate pauses idle PCM with hangover, preserves pre-roll, and flushes cleanly on onset', () => {
  const { MicSilenceGate } = loadTs('audioEngine.ts');
  const sent = [];
  let pauses = 0;
  const gate = new MicSilenceGate(chunk => sent.push(chunk), {
    preRollMs: 150,
    hangoverMs: 150,
    initialOpenMs: 100,
    onSilencePause: () => pauses++,
  });

  const silence = new Int16Array(800); // 50ms zero samples
  const voiced = new Int16Array(800);
  for (let i = 0; i < voiced.length; i++) {
    // ~500 Hz tone well above noise floor & peak/rms threshold
    voiced[i] = (i % 32 < 4 ? 12000 : -2000);
  }

  // First 100ms stays open for startup lead-in, then closes on silence
  assert.equal(gate.push(silence, 'S0'), true);
  assert.equal(gate.push(silence, 'S1'), false);
  assert.equal(pauses, 1);
  assert.equal(gate.isOpen, false);

  // Additional silent frames stay local inside preRoll ring buffer
  assert.equal(gate.push(silence, 'S2'), false);
  assert.equal(gate.push(silence, 'S3'), false);
  assert.equal(gate.push(silence, 'S4'), false);
  assert.equal(sent.length, 1); // only S0 before pause

  // Onset flushes recent preRoll BEFORE current voiced frame
  assert.equal(gate.push(voiced, 'V1'), true);
  assert.equal(gate.isOpen, true);
  assert.deepEqual(sent.slice(1), ['S2', 'S3', 'S4', 'V1']);
});

test('LiveScreenCapture skips identical static frames inside heartbeat while sending changed frames immediately', async t => {
  const sent = [];
  let frameTag = 'A';
  const video = { muted: false, playsInline: false, readyState: 2, videoWidth: 1920, videoHeight: 1080, play: async () => {}, pause() {}, srcObject: null };
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {}, fillStyle: '', fillRect() {} }), toDataURL: () => `data:image/jpeg;base64,FRAME_${frameTag}_` + 'x'.repeat(120) };
  global.document = { createElement: kind => (kind === 'video' ? video : canvas) };
  const { LiveScreenCapture } = loadTs('screenSharing.ts');
  const track = { readyState: 'live', addEventListener() {}, stop() {} };
  const capture = new LiveScreenCapture(f => { sent.push(f); return true; }, () => {}, () => {});
  t.after(() => capture.stop());

  await capture.start({ getVideoTracks: () => [track], getTracks: () => [track] });
  assert.equal(sent.length, 1);

  // Force next capture tick past 1000ms throttle with identical frame -> deduplicated
  capture.lastFrameAt = Date.now() - 1200;
  await capture.capture();
  assert.equal(sent.length, 1);

  // Change screen content -> immediately sent
  frameTag = 'B';
  capture.lastFrameAt = Date.now() - 1200;
  await capture.capture();
  assert.equal(sent.length, 2);
});

test('SimpleFastVoiceSession preserves inline pre-tool speech, runs parallel reads, handles system_control & barge-in', async t => {
  const sent = [];
  const bgEvents = [];
  let bgHandler;
  const sysCalls = [];
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive() {},
      cancelFastTask() {},
      setFastApprovalQueue: async () => {},
      createLiveToken: async () => ({ token: 'fake-token', model: 'gemini-4-live' }),
      getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: false }),
      getPcSnapshot: async () => null,
      recallCompanionMemories: async () => ({ items: [] }),
      systemControl: async input => { sysCalls.push(input); return { status: 'ok', volume: 50, verification: { verified: true } }; },
      getWeather: async ({ location }) => ({ status: 'ok', location, temperatureC: 28 }),
      onFastWorkEvent: () => () => {},
      onFastBackgroundEvent: cb => { bgHandler = cb; return () => {}; },
    },
  };

  let capturedConfig;
  class FakeSDK {
    constructor() {
      this.live = {
        connect: async input => {
          capturedConfig = input.config;
          return {
            sendClientContent: x => sent.push({ client: x }),
            sendRealtimeInput: x => sent.push({ realtime: x }),
            sendToolResponse: x => sent.push({ tool: x }),
            close() {},
          };
        },
      };
    }
  }

  const esbuildCode = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '../src/simpleFastVoice.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['@google/genai'],
    logLevel: 'silent',
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.paths = module.paths;
  const origReq = m.require.bind(m);
  m.require = name => (name === '@google/genai' ? {
    GoogleGenAI: FakeSDK,
    MediaResolution: { MEDIA_RESOLUTION_MEDIUM: 'MEDIA_RESOLUTION_MEDIUM', MEDIA_RESOLUTION_HIGH: 'MEDIA_RESOLUTION_HIGH' },
    Modality: { AUDIO: 'AUDIO' },
    ActivityHandling: { START_OF_ACTIVITY_INTERRUPTS: 'START_OF_ACTIVITY_INTERRUPTS' },
    Behavior: { NON_BLOCKING: 'NON_BLOCKING' },
    FunctionResponseScheduling: { WHEN_IDLE: 'WHEN_IDLE', SILENT: 'SILENT' },
    ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' },
    Type: { STRING: 'STRING', INTEGER: 'INTEGER', NUMBER: 'NUMBER', BOOLEAN: 'BOOLEAN', ARRAY: 'ARRAY', OBJECT: 'OBJECT' },
  } : origReq(name));
  m._compile(esbuildCode, __filename);

  const { SimpleFastVoiceSession } = m.exports;
  const v = new SimpleFastVoiceSession([], { onStatus() {}, onTranscript() {}, onProgress: ev => bgEvents.push(ev) }, null, { thinkingDepth: 'HIGH' });
  t.after(() => v.stop());
  const played = [];
  let clearCount = 0;
  v.audioEngine = {
    hasPlayback: false,
    playAudio: c => { played.push(c); return Date.now(); },
    clearPlayback: () => { clearCount++; },
    ensureContext: async () => {},
    close() {},
  };
  await v.start(false);

  // Verify Gemini 4 config settings
  assert.equal(capturedConfig.thinkingConfig.thinkingLevel, 'HIGH');
  assert.equal(capturedConfig.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');
  assert.equal(capturedConfig.contextWindowCompression.triggerTokens, '24000');
  assert.equal(capturedConfig.contextWindowCompression.slidingWindow.targetTokens, '12000');

  // Inline pre-tool audio is preserved on toolCall and parallel reads execute together without deferring
  v.beginTask('Check weather in Dhaka and Tokyo');
  v.receive({
    serverContent: {
      outputTranscription: { text: 'Checking both cities now.' },
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'INTRO_PCM' } }] },
    },
    toolCall: {
      functionCalls: [
        { id: 'w1', name: 'get_weather', args: { location: 'Dhaka' } },
        { id: 'w2', name: 'get_weather', args: { location: 'Tokyo' } },
      ],
    },
  });
  await waitUntil(() => sent.some(s => s.tool), 2500);
  assert.deepEqual(played, ['INTRO_PCM']);
  const toolResp = sent.find(s => s.tool);
  assert.equal(toolResp.tool.functionResponses.length, 2);
  assert.equal(toolResp.tool.functionResponses[0].response.status, 'ok');
  assert.equal(toolResp.tool.functionResponses[1].response.status, 'ok');

  // Direct system_control runs cleanly even when voice ack playback is muted/unavailable
  v.taskActive = false;
  v.serverBusy = false;
  const sysRes = await v.runTool({ id: 's1', name: 'system_control', args: { action: 'volume_set', level: 50 } });
  assert.equal(sysRes.result.status, 'ok');
  assert.deepEqual(sysCalls[0], { action: 'volume_set', level: 50 });

  // Unconditional barge-in clear even while speaking=true
  v.speaking = true;
  v.pauseProviderResponse();
  assert.equal(clearCount, 1);
  assert.equal(v.speaking, false);

  // Background completion event injects notification once idle
  v.taskActive = false;
  v.serverBusy = false;
  bgHandler({
    type: 'completed',
    jobId: 'job-1',
    taskId: 'fast-bg-1',
    kind: 'coding',
    goal: 'Fix login bug',
    status: 'completed',
    latestMilestone: 'Done',
    milestones: [],
    pendingApproval: null,
    pendingQuestion: null,
    summary: 'Login bug resolved and tests pass.',
    error: '',
    startedAt: Date.now() - 5000,
    updatedAt: Date.now(),
    completedAt: Date.now(),
  });
  await waitUntil(() => sent.some(s => s.client?.turns?.[0]?.parts?.[0]?.text?.includes('Login bug resolved')));
  assert.ok(sent.some(s => s.client?.turns?.[0]?.parts?.[0]?.text?.includes('Login bug resolved')));
});

test('live-auth pre-warms multi-use tokens, serves instant cache hits, and supports forceRefresh', async () => {
  const vm = require('node:vm');
  let mintCalls = 0;
  const sandbox = {
    module: { exports: {} },
    process: { env: { GEMINI_API_KEY_A: 'synthetic-key-a', GEMINI_API_KEY_PRIORITY: 'A' } },
    console: { info() {}, warn() {} },
    require: name => (name === './google-genai.cjs'
      ? {
          googleGenAI: () => ({
            authTokens: {
              create: async () => ({ name: `token-${++mintCalls}` }),
            },
          }),
        }
      : require(name)),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../electron/live-auth.cjs'), 'utf8'), sandbox);
  const authApi = sandbox.module.exports;

  const warmed = await authApi.warmLiveToken();
  assert.ok(warmed?.token, 'warmLiveToken should populate token');
  assert.equal(mintCalls, 1);

  const first = await authApi.createLiveToken('Fast');
  const second = await authApi.createLiveToken('Fast');
  assert.equal(first.token, 'token-1');
  assert.equal(second.token, 'token-1');
  assert.equal(mintCalls, 1, 'Cached warm token should serve Fast connects with 0 extra HTTP mints');

  const refreshed = await authApi.createLiveToken('Fast', 'LOW', { forceRefresh: true });
  assert.equal(refreshed.token, 'token-2');
  assert.equal(mintCalls, 2);
});

test('SimpleFastVoiceSession starts without blocking on slow PC snapshot and streams continuous un-gated audio', async t => {
  const sent = [];
  let micTiming;
  let micCallback;
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive() {},
      cancelFastTask() {},
      setFastApprovalQueue: async () => {},
      createLiveToken: async () => ({ token: 'warm-token', model: 'gemini-4-live' }),
      getFastSettings: async () => ({ desktopEnabled: false, transcriptionHints: false }),
      getPcSnapshot: () => new Promise(resolve => setTimeout(() => resolve({ Windows: [] }), 1500)),
      recallCompanionMemories: async () => ({ items: [] }),
      onFastWorkEvent: () => () => {},
      onFastBackgroundEvent: () => () => {},
    },
  };

  class FastSDK {
    constructor() {
      this.live = {
        connect: async () => ({
          sendClientContent: x => sent.push({ client: x }),
          sendRealtimeInput: x => sent.push({ realtime: x }),
          sendToolResponse: x => sent.push({ tool: x }),
          close() {},
        }),
      };
    }
  }

  const esbuildCode = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '../src/simpleFastVoice.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['@google/genai'],
    logLevel: 'silent',
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.paths = module.paths;
  const origReq = m.require.bind(m);
  m.require = name => (name === '@google/genai' ? {
    GoogleGenAI: FastSDK,
    MediaResolution: { MEDIA_RESOLUTION_MEDIUM: 'MEDIA_RESOLUTION_MEDIUM' },
    Modality: { AUDIO: 'AUDIO' },
    ActivityHandling: { START_OF_ACTIVITY_INTERRUPTS: 'START_OF_ACTIVITY_INTERRUPTS' },
    Behavior: { NON_BLOCKING: 'NON_BLOCKING' },
    FunctionResponseScheduling: { WHEN_IDLE: 'WHEN_IDLE', SILENT: 'SILENT' },
    ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' },
    Type: { STRING: 'STRING', INTEGER: 'INTEGER', NUMBER: 'NUMBER', BOOLEAN: 'BOOLEAN', ARRAY: 'ARRAY', OBJECT: 'OBJECT' },
  } : origReq(name));
  m._compile(esbuildCode, __filename);

  const { SimpleFastVoiceSession } = m.exports;
  const v = new SimpleFastVoiceSession([], { onStatus() {}, onTranscript() {} });
  t.after(() => v.stop());
  v.audioEngine = {
    hasPlayback: false,
    hasMicrophone: true,
    microphoneState: 'active',
    ensureContext: async () => {},
    enableMicrophone: async (cb, _act, timing) => { micCallback = cb; micTiming = timing; },
    playAudio() {},
    clearPlayback() {},
    close() {},
  };

  const startedAt = Date.now();
  await v.start(true);
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 600, `Expected connect without waiting 1500ms for PC snapshot, took ${elapsedMs}ms`);
  assert.equal(Boolean(micTiming?.gateSilence), false, 'Should not drop PCM frames via gateSilence on live server VAD');
  assert.equal(micTiming?.onSilencePause, undefined, 'Should not send mid-session audioStreamEnd');

  micCallback('PCM_CHUNK_1');
  micCallback('PCM_CHUNK_2');
  assert.equal(sent.filter(s => s.realtime?.audio?.data).length, 2);
  assert.equal(sent.filter(s => s.realtime?.audioStreamEnd).length, 0);

  v.stop();
  assert.equal(sent.filter(s => s.realtime?.audioStreamEnd === true).length, 1);
});

function compileFastModule(relPath, FastSDK) {
  const esbuildCode = require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, '..', relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['@google/genai'],
    logLevel: 'silent',
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.paths = module.paths;
  const origReq = m.require.bind(m);
  m.require = name => (name === '@google/genai' ? {
    GoogleGenAI: FastSDK || class { constructor() { this.live = { connect: async () => ({ sendClientContent() {}, sendRealtimeInput() {}, sendToolResponse() {}, close() {} }) }; } },
    MediaResolution: { MEDIA_RESOLUTION_MEDIUM: 'MEDIA_RESOLUTION_MEDIUM' },
    Modality: { AUDIO: 'AUDIO' },
    ActivityHandling: { START_OF_ACTIVITY_INTERRUPTS: 'START_OF_ACTIVITY_INTERRUPTS' },
    Behavior: { NON_BLOCKING: 'NON_BLOCKING' },
    FunctionResponseScheduling: { WHEN_IDLE: 'WHEN_IDLE', SILENT: 'SILENT' },
    ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' },
    Type: { STRING: 'STRING', INTEGER: 'INTEGER', NUMBER: 'NUMBER', BOOLEAN: 'BOOLEAN', ARRAY: 'ARRAY', OBJECT: 'OBJECT' },
  } : origReq(name));
  m._compile(esbuildCode, __filename);
  return m.exports;
}

function makeSimpleFastHarness(t) {
  const logs = [];
  const played = [];
  const transcripts = [];
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive: (kind, message, details) => logs.push({ kind, message: String(message || ''), details }),
      cancelFastTask() {},
    },
  };
  const { SimpleFastVoiceSession } = compileFastModule('src/simpleFastVoice.ts');
  const v = new SimpleFastVoiceSession([], {
    onStatus() {},
    onTranscript: value => transcripts.push(value),
  });
  t.after(() => v.stop());
  v.stopped = false;
  v.session = { sendClientContent() {}, sendToolResponse() {}, close() {} };
  v.audioEngine = {
    hasPlayback: false,
    playAudio: data => { played.push(data); return Date.now(); },
    clearPlayback() {},
    close() {},
  };
  v.narrator = { close() {} };
  v.progressVoice = { close() {} };
  return { v, logs, played, transcripts };
}

test('SimpleFastVoiceSession accepts spoken voice reply without inputTranscription while ignoring idle punctuation', async t => {
  const { v, logs, played, transcripts } = makeSimpleFastHarness(t);

  // Unsolicited response with NO pending mic speech must still be ignored.
  v.receive({
    serverContent: {
      outputTranscription: { text: '...' },
      modelTurn: { parts: [{ inlineData: { data: 'UNSOLICITED_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
      turnComplete: true,
    },
  });
  assert.equal(played.length, 0);
  const idleIgnoredCount = logs.filter(l => l.message.endsWith('Late response ignored')).length;
  assert.equal(idleIgnoredCount, 1);

  // Real spoken utterance followed by provider audio before/without inputTranscription.
  v.inputSpeechStartedAt = Date.now() - 400;
  v.inputSpeechSegments = 1;
  v.inputSpeechEndedAt = Date.now() - 50;

  v.receive({
    serverContent: {
      outputTranscription: { text: 'Sure, here is your answer.' },
      modelTurn: { parts: [{ inlineData: { data: 'VOICE_REPLY_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(v.taskActive, true);
  assert.deepEqual(played, ['VOICE_REPLY_PCM']);
  assert.equal(logs.filter(l => l.message.endsWith('Late response ignored')).length, idleIgnoredCount);

  // Delayed inputTranscription for the same spoken utterance updates taskText without interrupting playback.
  v.receive({
    serverContent: {
      inputTranscription: { text: 'Tell me something cool', finished: true },
    },
  });
  assert.equal(v.taskActive, true);
  assert.equal(v.taskText, 'Tell me something cool');
  assert.equal(logs.some(l => l.message.endsWith('Playback interrupted')), false);

  v.receive({ serverContent: { turnComplete: true, interactionStatus: 'IDLE' } });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(v.taskActive, false);
  assert.ok(transcripts.some(item => item.role === 'assistant' && item.phase === 'final' && item.text.includes('Sure, here is your answer.')));
});

test('SimpleFastVoiceSession does not cut off streamed conversation replies on generationComplete before trailing audio', async t => {
  const { v, logs, played, transcripts } = makeSimpleFastHarness(t);

  v.receive({ serverContent: { inputTranscription: { text: 'Explain photosynthesis', finished: true } } });
  v.receive({
    serverContent: {
      outputTranscription: { text: 'Plants convert sunlight ' },
      modelTurn: { parts: [{ inlineData: { data: 'PART_1', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  // First generationComplete arrives before trailing PCM & turnComplete (like gemini-4-live).
  v.receive({ serverContent: { generationComplete: true } });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(v.taskActive, true, 'Streamed turn must stay active past interim generationComplete');
  assert.equal(v.turnComplete, false);

  v.receive({
    serverContent: {
      outputTranscription: { text: 'into chemical energy.' },
      modelTurn: { parts: [{ inlineData: { data: 'PART_2', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  v.receive({ serverContent: { generationComplete: true, turnComplete: true, interactionStatus: 'IDLE' } });
  await new Promise(resolve => setTimeout(resolve, 30));

  assert.deepEqual(played, ['PART_1', 'PART_2']);
  assert.equal(v.taskActive, false);
  assert.equal(logs.some(l => l.message.endsWith('Late response ignored')), false);
  assert.ok(transcripts.some(item => item.role === 'assistant' && item.phase === 'final' && item.text.includes('into chemical energy.')));
});

test('VoiceSession skips VoiceDaemon start/stop for Fast profile while preserving it for Thinking', async t => {
  let startCalls = 0;
  let stopCalls = 0;
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      startVoiceService: async () => { startCalls++; return { running: true, port: 49493 }; },
      stopVoiceService: async () => { stopCalls++; return { stopped: true }; },
      logLive() {},
      cancelFastTask() {},
    },
  };
  const { VoiceSession } = compileFastModule('src/liveVoice.ts');
  const fastSession = new VoiceSession('Fast', 'LOW', [], { onStatus() {}, onTranscript() {} });
  fastSession.delegate = {
    hasMicrophone: false,
    microphoneState: 'inactive',
    getAudioLevel: () => 0,
    setMemoryProject() {},
    setScreenSharing() {},
    start: async () => {},
    stop() {},
    sendText() {},
    enableMicrophone: async () => {},
  };
  await fastSession.start(false);
  fastSession.stop();
  assert.equal(startCalls, 0);
  assert.equal(stopCalls, 0);

  const thinkingSession = new VoiceSession('Thinking', 'LOW', [], { onStatus() {}, onTranscript() {} });
  thinkingSession.delegate = fastSession.delegate;
  await thinkingSession.start(false);
  thinkingSession.stop();
  assert.equal(startCalls, 1);
  assert.equal(stopCalls, 1);
});

test('Pre-tool generationComplete does not drop upcoming get_weather and emits per-word stream timings', async t => {
  const { v, logs } = makeSimpleFastHarness(t);
  let weatherCalls = 0;
  v.runTool = async call => {
    weatherCalls++;
    const receipt = {
      id: call.id,
      name: call.name,
      args: call.args,
      result: { status: 'ok', location: 'Rangpur, Bangladesh', temperature: '22 degrees C', conditions: 'clear sky', stepCheck: { verified: true } },
    };
    v.receipts.push(receipt);
    return receipt;
  };
  v.speak = async () => true;
  v.session.sendToolResponse = () => {};

  v.beginTask('weather ki eikhane?');
  assert.equal(v.route, 'lookup');
  assert.equal(v.streamConversation, false);

  v.receive({
    serverContent: {
      outputTranscription: { text: 'রংপুরের আবহাওয়া ' },
      modelTurn: { parts: [{ inlineData: { data: 'PRE_TOOL_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  await new Promise(resolve => setTimeout(resolve, 15));
  v.receive({
    serverContent: {
      outputTranscription: { text: 'দেখছি।' },
    },
  });
  // Provider emits generationComplete right after pre-tool phrase BEFORE toolCall arrives.
  v.receive({ serverContent: { generationComplete: true } });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(v.reporting, false, 'Pre-tool generationComplete must not enter deliverReport early');
  assert.equal(v.taskActive, true);

  v.receive({
    toolCall: { functionCalls: [{ id: 'w-1', name: 'get_weather', args: { location: 'Rangpur' } }] },
  });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(weatherCalls, 1, 'get_weather must dispatch instead of being dropped');
  assert.equal(logs.some(l => l.message.includes('Late response ignored during final delivery')), false);

  const wordLogs = logs.filter(l => l.message.endsWith('Stream word'));
  assert.equal(wordLogs.length, 3);
  assert.match(wordLogs[0].details.detail, /#1 @ \+\d+ms \(\+\d+ms\) "রংপুরের"/);
  assert.match(wordLogs[2].details.detail, /#3 @ \+\d+ms \(\+\d+ms\) "দেখছি।"/);
  assert.ok(wordLogs[2].details.deltaMs >= 10, `Expected measurable deltaMs between streamed chunks, got ${wordLogs[2].details.deltaMs}`);
});

test('Unexecuted weather announcement recovers by fetching resolved city weather and saved profile location', async t => {
  const { v } = makeSimpleFastHarness(t);
  let weatherArgs;
  const submitted = [];
  v.runTool = async call => {
    weatherArgs = call.args;
    const receipt = {
      id: call.id,
      name: call.name,
      args: call.args,
      result: { status: 'ok', location: 'Rangpur, Bangladesh', temperature: '23 degrees C', conditions: 'clear sky', stepCheck: { verified: true } },
    };
    v.receipts.push(receipt);
    return receipt;
  };
  v.session.sendClientContent = payload => submitted.push(payload);
  v.speak = async () => true;

  v.beginTask('weather ki eikhane?');
  v.taskAckPending = false;
  v.turnText = 'রংপুরের আবহাওয়া দেখছি।';
  await v.report();
  assert.equal(weatherArgs?.location, 'Rangpur');
  assert.ok(submitted.length >= 1);

  // Also verify saved UserIdentity.location seeds firstOperation immediately for "weather ki eikhane?".
  const { SimpleFastVoiceSession } = compileFastModule('src/simpleFastVoice.ts');
  const vProfile = new SimpleFastVoiceSession([], { onStatus() {}, onTranscript() {} }, { location: 'Rangpur' });
  t.after(() => vProfile.stop());
  vProfile.stopped = false;
  vProfile.beginTask('weather ki eikhane?');
  assert.equal(vProfile.firstOperation?.name, 'get_weather');
  assert.equal(vProfile.firstOperation?.args?.location, 'Rangpur');
});

test('Single-city get_weather streams audio immediately without waiting for generationComplete and typed turn ignores prior noise', async t => {
  const { v, logs, played } = makeSimpleFastHarness(t);
  v.inputSpeechStartedAt = Date.now() - 400;
  v.inputSpeechSegments = 1;
  v.inputSpeechEndedAt = Date.now() - 200;

  v.beginTask('weather in Rangpur');
  assert.equal(v.inputSpeechStartedAt, undefined, 'Typed turn without pending transcript clears ambient noise timing');

  v.receipts = [{
    name: 'get_weather',
    args: { location: 'Rangpur' },
    result: { status: 'ok', location: 'Rangpur, Bangladesh', temperature: '17.3 degrees C', conditions: 'clear sky', stepCheck: { verified: true } },
  }];
  v.resultSubmittedAt = Date.now();
  v.taskAckPending = false;

  v.receive({
    serverContent: {
      outputTranscription: { text: 'রংপুরে ' },
      modelTurn: { parts: [{ inlineData: { data: 'WEATHER_STREAM_1', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(v.streamConversation, true, 'Single-city verified weather enables live streaming');
  assert.deepEqual(played, ['WEATHER_STREAM_1']);
  assert.equal(v.turnAudio.length, 0);

  // Bare trailing turnComplete during reporting must not spam Late response ignored.
  v.reporting = true;
  v.receive({ serverContent: { turnComplete: true, interactionStatus: 'IDLE' } });
  assert.equal(logs.some(l => l.message.includes('Late response ignored during final delivery')), false);
});

test('Blocked or unavailable non-comparison read_web_page followups stream audio immediately and HTTP 401/403 returns blocked guidance', async t => {
  const { readSearchResultPage } = require('../electron/search.cjs');
  const prevFetch = global.fetch;
  global.fetch = async () => new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/html' } });
  t.after(() => { global.fetch = prevFetch; });
  const blocked = await readSearchResultPage({ url: 'https://www.nytimes.com/example' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.httpStatus, 403);
  assert.match(blocked.message, /Choose another open public result/);

  const { v, played } = makeSimpleFastHarness(t);
  v.beginTask('Tell me more about that report');
  v.language = 'bn';
  v.receipts = [
    { name: 'read_web_page', args: { url: 'https://www.reuters.com/a' }, result: { status: 'blocked', stepCheck: { verified: false } } },
    { name: 'read_web_page', args: { url: 'https://www.nytimes.com/b' }, result: { status: 'unavailable', stepCheck: { verified: false } } },
  ];
  v.resultSubmittedAt = Date.now();
  v.taskAckPending = false;
  v.receive({
    serverContent: {
      outputTranscription: { text: 'বিভিন্ন প্রতিবেদন অনুযায়ী, ' },
      modelTurn: { parts: [{ inlineData: { data: 'FALLBACK_STREAM_1', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(v.streamConversation, true, 'Unavailable/blocked general followup streams instead of waiting silent');
  assert.deepEqual(played, ['FALLBACK_STREAM_1']);
});

test('SimpleFastVoiceSession delivers Chrome screenshots via realtime video, compacts browser payloads, and keeps full local receipts', async t => {
  const { v } = makeSimpleFastHarness(t);
  const videoInputs = [];
  const toolResponses = [];
  v.session.sendRealtimeInput = payload => videoInputs.push(payload);
  v.session.sendToolResponse = payload => toolResponses.push(payload);
  v.beginTask('Search wikipedia for quantum computing on Chrome');

  const elements = Array.from({ length: 120 }, (_, i) => ({
    ref: `s1:el:${i}`,
    tag: i === 85 ? 'input' : i === 95 ? 'button' : 'div',
    role: i === 85 ? 'searchbox' : i === 95 ? 'button' : 'generic',
    name: i === 85 ? 'Search Wikipedia' : i === 95 ? 'Go Wikipedia quantum computing' : `Spacer item ${i}`,
    editable: i === 85,
    text: `Element ${i} ` + 'x'.repeat(220),
  }));
  const tabs = Array.from({ length: 25 }, (_, i) => ({
    ref: `s1:tab:${i + 1}`,
    title: i === 22 ? 'Wikipedia quantum computing' : `Background tab ${i + 1}`,
    url: i === 22 ? 'https://en.wikipedia.org/wiki/Quantum_computing' : `https://example.com/${i + 1}`,
    active: i === 20,
  }));
  const longText = [
    ...Array.from({ length: 80 }, (_, i) => `Unrelated boilerplate paragraph number ${i} ${'z'.repeat(100)}`),
    'Wikipedia target paragraph explaining quantum computing qubits and superposition in detail.',
  ].join('\n');

  const rawResult = {
    status: 'ok',
    task: { id: 'task-huge', goal: 'Large internal snapshot', steps: new Array(20).fill({ title: 'step' }) },
    resolvedTarget: { ref: 's1:tab:21', url: 'https://en.wikipedia.org/' },
    observation: {
      scope: 'page',
      text: longText,
      elements,
      tabs,
      totalTabs: 25,
      screenshot: { width: 1280, height: 720, mimeType: 'image/jpeg', data: 'CHROME_BASE64_JPEG_BYTES' },
      page: {
        url: 'https://en.wikipedia.org/',
        text: 'P'.repeat(4200),
        screenshot: { width: 800, height: 600, mimeType: 'image/jpeg', data: 'NESTED_PAGE_BYTES' },
      },
    },
  };

  v.receipts = [{ id: 'obs-1', name: 'browser_observe', args: { scope: 'page', screenshot: true }, result: rawResult }];
  v.pendingResponses = [{ id: 'obs-1', name: 'browser_observe', args: { scope: 'page', screenshot: true }, result: rawResult }];
  v.submitResults(true);

  assert.equal(videoInputs.length, 2);
  assert.deepEqual(videoInputs[0], { video: { data: 'CHROME_BASE64_JPEG_BYTES', mimeType: 'image/jpeg' } });
  assert.deepEqual(videoInputs[1], { video: { data: 'NESTED_PAGE_BYTES', mimeType: 'image/jpeg' } });

  assert.equal(toolResponses.length, 1);
  const serialized = JSON.stringify(toolResponses[0]);
  assert.equal(serialized.includes('CHROME_BASE64_JPEG_BYTES'), false);
  assert.equal(serialized.includes('NESTED_PAGE_BYTES'), false);

  const sentResp = toolResponses[0].functionResponses[0].response;
  assert.equal('task' in sentResp, false, 'Internal fast-work task snapshot must be omitted from tool response');
  assert.equal(sentResp.observation.screenshot.delivered, true);
  assert.equal(sentResp.observation.page.screenshot.delivered, true);
  assert.equal(sentResp.observation.elements.length, 60);
  assert.equal(sentResp.observation.elementsTruncated, true);
  assert.equal(sentResp.observation.originalElementCount, 120);
  assert.ok(sentResp.observation.elements.some(e => e.ref === 's1:el:85'), 'Relevant editable control preserved');
  assert.ok(sentResp.observation.elements.some(e => e.ref === 's1:el:95'), 'Relevant goal button preserved');
  assert.ok(sentResp.observation.text.length <= 3000, 'Text capped to 3000 when screenshot delivered');
  assert.equal(sentResp.observation.textTruncated, true);
  assert.ok(sentResp.observation.text.includes('Wikipedia target paragraph'));
  assert.equal(sentResp.observation.tabs.length, 15);
  assert.equal(sentResp.observation.totalTabs, 25);
  assert.equal(sentResp.observation.tabsTruncated, true);
  assert.ok(sentResp.observation.tabs.some(tb => tb.ref === 's1:tab:21'), 'Active tab preserved');
  assert.ok(sentResp.observation.tabs.some(tb => tb.ref === 's1:tab:23'), 'Goal-matching tab preserved');

  // Local receipts remain intact and uncompacted.
  assert.equal(v.receipts[0].result.task.id, 'task-huge');
  assert.equal(v.receipts[0].result.observation.elements.length, 120);
  assert.equal(v.receipts[0].result.observation.tabs.length, 25);
  assert.equal(v.receipts[0].result.observation.screenshot.data, 'CHROME_BASE64_JPEG_BYTES');

  // Send failure degrades cleanly to status='partial' and screenshot unsupported.
  v.session.sendRealtimeInput = () => { throw new Error('video stream rejected'); };
  const failRaw = {
    status: 'ok',
    observation: { screenshot: { width: 640, height: 360, mimeType: 'image/jpeg', data: 'FAIL_BYTES' } },
  };
  v.pendingResponses = [{ id: 'obs-2', name: 'browser_observe', args: { scope: 'page', screenshot: true }, result: failRaw }];
  v.submitResults(true);
  const failResp = toolResponses[1].functionResponses[0].response;
  assert.equal(failResp.status, 'partial');
  assert.deepEqual(failResp.observation.screenshot, { status: 'unsupported', message: 'Screenshot input is unavailable.' });
});

test('SimpleFastVoiceSession skips preflight browserObserve when no tab is pinned and validates when pinned', async t => {
  const { v } = makeSimpleFastHarness(t);
  let observeCalls = 0;
  let tabsInventory = [{ ref: 's1:tab:9', url: 'https://www.youtube.com/watch?v=1' }];
  global.window.orvixDesktop.browserObserve = async () => {
    observeCalls++;
    return { status: 'ok', observation: { tabs: tabsInventory, totalTabs: tabsInventory.length } };
  };
  v.ensureTask = async () => 'task-yt';
  const dispatchedArgs = [];
  v.dispatch = async (_name, args) => {
    dispatchedArgs.push(args);
    return { status: 'ok', resolvedTarget: { ref: 's1:tab:9', url: 'https://www.youtube.com/' }, stepCheck: { verified: true } };
  };
  v.beginTask('Play lofi music on YouTube');

  await v.runTool({ id: 'yt-1', name: 'browser_act', args: { action: 'youtube_search', args: { query: 'lofi' } } });
  assert.equal(observeCalls, 0, 'First call with no pinned tab skips unnecessary preflight browserObserve');
  assert.equal(v.browserTaskTabs.get('youtube.com'), 's1:tab:9');

  // Second call on the same site sees a pinned tab and validates it via browserObserve; missing pin gets cleared.
  tabsInventory = [{ ref: 's1:tab:1', url: 'https://www.google.com/' }];
  await v.runTool({ id: 'yt-2', name: 'browser_act', args: { action: 'youtube_search', args: { query: 'jazz' } } });
  assert.equal(observeCalls, 1, 'Pinned tab triggers validation preflight');
  assert.equal(dispatchedArgs[1].target, undefined, 'Stale closed pinned tab was cleared before routing');
});

test('Chrome extension runs non-screenshot observe concurrently with in-flight act while keeping screenshot observe queued', async () => {
  const vm = require('node:vm');
  const listeners = [];
  let releaseAct;
  const actGate = new Promise(resolve => { releaseAct = resolve; });
  const tabsState = [
    { id: 1, windowId: 1, active: true, highlighted: true, index: 0, title: 'Google', url: 'https://www.google.com/', incognito: false, pinned: false, audible: false, mutedInfo: { muted: false }, groupId: -1 },
  ];
  const chromeMock = {
    webNavigation: {
      onCommitted: { addListener: fn => listeners.push(fn) },
      onHistoryStateUpdated: { addListener() {} },
      onReferenceFragmentUpdated: { addListener() {} },
    },
    tabs: {
      onRemoved: { addListener() {} },
      get: async id => tabsState.find(t => t.id === id),
      update: async (id, props) => {
        if (props.active) await actGate;
        return tabsState.find(t => t.id === id);
      },
    },
    windows: {
      WINDOW_ID_CURRENT: -2,
      get: async id => ({ id, focused: true, state: 'normal', type: 'normal', incognito: false, tabs: tabsState }),
      getAll: async () => [{ id: 1, focused: true, state: 'normal', type: 'normal', incognito: false, tabs: tabsState }],
      getLastFocused: async () => ({ id: 1 }),
      update: async id => ({ id, focused: true, state: 'normal' }),
    },
    tabGroups: { query: async () => [] },
    permissions: { getAll: async () => ({ permissions: ['tabs', 'debugger', 'scripting', 'bookmarks', 'history', 'downloads', 'sessions', 'tabGroups', 'webNavigation'], origins: ['<all_urls>'] }) },
    debugger: {
      onEvent: { addListener() {} },
      onDetach: { addListener() {} },
      getTargets: async () => [],
      attach: async () => {},
      sendCommand: async (_t, method) => {
        if (method === 'Page.captureScreenshot') return { data: 'SHOT_B64' };
        if (method === 'Page.getLayoutMetrics') return { layoutViewport: { clientWidth: 1280, clientHeight: 720 }, visualViewport: { scale: 1 } };
        if (method === 'Runtime.evaluate') return { result: { value: { clientWidth: 1280, clientHeight: 720, width: 1280, height: 720 } } };
        return {};
      },
    },
    scripting: {
      executeScript: async () => [{ frameId: 0, documentId: 'doc-1', result: { clientWidth: 1280, clientHeight: 720, width: 1280, height: 720 } }],
    },
  };
  const ctx = {
    chrome: chromeMock,
    URL,
    Date,
    Promise,
    Map,
    Set,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    setTimeout,
    clearTimeout,
    TextEncoder,
    TextDecoder,
    crypto: require('node:crypto').webcrypto,
    fetch: async () => ({ ok: true }),
    youtubeTrace: () => {},
  };
  const code = fs.readFileSync(path.join(__dirname, '../PC-Monitor-Test/extension/browser-background.js'), 'utf8');
  vm.runInNewContext(`${code}\nthis.__OrvixBrowser = OrvixBrowser;`, ctx);
  const OrvixBrowser = ctx.__OrvixBrowser;

  const order = [];
  const actPromise = OrvixBrowser.run({ id: 'act-1', kind: 'act', input: { action: 'tab_activate', target: 'current' } })
    .then(res => { order.push('act-1'); return res; });
  await new Promise(r => setTimeout(r, 20));

  // Verify the queued act owns runningJob/traceRequestId while paused.
  assert.equal(OrvixBrowser.currentRequestId(), 'act-1');
  const fastReadPromise = OrvixBrowser.run({ id: 'obs-fast', kind: 'observe', input: { scope: 'browser' } })
    .then(res => { order.push('obs-fast'); return res; });
  const shotReadPromise = OrvixBrowser.run({ id: 'obs-shot', kind: 'observe', input: { scope: 'browser', screenshot: true } })
    .then(res => { order.push('obs-shot'); return res; });

  const fastRes = await fastReadPromise;
  assert.equal(fastRes.status, 'ok');
  assert.equal(OrvixBrowser.currentRequestId(), 'act-1', 'Concurrent read must not clear active queued job traceRequestId');
  assert.doesNotThrow(() => OrvixBrowser.checkpoint(), 'Concurrent read must not clear runningJob checkpoint');
  assert.deepEqual(order, ['obs-fast'], 'Non-screenshot observe finishes before in-flight act');

  releaseAct();
  const [actRes, shotRes] = await Promise.all([actPromise, shotReadPromise]);
  assert.equal(actRes.status, 'ok');
  assert.equal(shotRes.status, 'ok');
  assert.equal(shotRes.observation.screenshot.data, 'SHOT_B64');
  assert.deepEqual(order, ['obs-fast', 'act-1', 'obs-shot']);
});

test('fast-work permits verified HTTPS search Enter without confirmation while gating unverified or unsafe Enter', async () => {
  const { createFastWork } = require('../electron/fast-work.cjs');
  let actions = 0;
  const engine = createFastWork({
    browser: {
      observe: async () => ({
        status: 'ok',
        observation: {
          scope: 'page',
          url: 'https://en.wikipedia.org/wiki/Main_Page',
          title: 'Wikipedia',
          elements: [
            { ref: 's1:el:1', tag: 'input', type: 'search', role: 'searchbox', name: 'Search Wikipedia', editable: true },
            { ref: 's1:el:2', tag: 'input', type: 'text', name: 'Delete Search Account', editable: true },
          ],
        },
      }),
      act: async () => {
        actions++;
        return {
          status: 'ok',
          resolvedTarget: { ref: 's1:el:1', url: 'https://en.wikipedia.org/wiki/Bangladesh' },
          observation: { url: 'https://en.wikipedia.org/wiki/Bangladesh', title: 'Bangladesh - Wikipedia' },
          verification: { verified: true, evidence: 'Navigated to Bangladesh.' },
        };
      },
      cancel() {},
    },
    desktop: { observe: async () => ({ status: 'ok', observation: {} }), cancel() {} },
    windows: { observe: async () => ({ status: 'ok', observation: {} }), cancel() {} },
  });

  const task = engine.update({ text: 'Search Wikipedia for Bangladesh', executionMode: 'simple' });
  const obs = await engine.execute(task.id, 'browser_observe', { scope: 'page', target: 'current' });
  assert.equal(obs.status, 'ok');

  const safeQueryEnter = await engine.execute(task.id, 'browser_act', {
    action: 'key',
    target: 's1:el:1',
    args: { key: 'Enter' },
    expect: { kind: 'search_query', value: 'Bangladesh' },
  });
  assert.equal(safeQueryEnter.status, 'ok');
  assert.equal(actions, 1);

  const safeUrlEnter = await engine.execute(task.id, 'browser_act', {
    action: 'key',
    target: 's1:el:1',
    args: { key: 'Enter' },
    expect: { kind: 'url', value: 'https://en.wikipedia.org/wiki/Bangladesh' },
  });
  assert.equal(safeUrlEnter.status, 'ok');
  assert.equal(actions, 2);

  const unverifiedEnter = await engine.execute(task.id, 'browser_act', {
    action: 'key',
    target: 's1:el:1',
    args: { key: 'Enter' },
  });
  assert.equal(unverifiedEnter.status, 'confirmation_required', 'Enter without explicit expect still requires confirmation');
  assert.equal(actions, 2);

  const consequentialEnter = await engine.execute(task.id, 'browser_act', {
    action: 'key',
    target: 's1:el:2',
    args: { key: 'Enter' },
    expect: { kind: 'search_query', value: 'confirm' },
  });
  assert.equal(consequentialEnter.status, 'confirmation_required', 'Consequential target still requires confirmation');
  assert.equal(actions, 2);
});

test('SimpleFastVoiceSession emits no synthetic stage or tool filler to onProgress and only surfaces model-spoken or written text', async t => {
  const { SimpleFastVoiceSession } = compileFastModule('src/simpleFastVoice.ts');
  const progressEvents = [];
  const transcripts = [];
  const logs = [];
  global.window = {
    speechSynthesis: { cancel() {}, getVoices: () => [] },
    orvixDesktop: {
      logLive: (kind, message, details) => logs.push({ kind, message: String(message || ''), details }),
      cancelFastTask() {},
      browserObserve: async () => ({ status: 'ok', observation: { tabs: [] } }),
    },
  };
  const v = new SimpleFastVoiceSession([], {
    onStatus() {},
    onTranscript: value => transcripts.push(value),
    onProgress: ev => progressEvents.push(ev),
  });
  t.after(() => v.stop());
  v.stopped = false;
  v.session = { sendClientContent() {}, sendToolResponse() {}, sendRealtimeInput() {}, close() {} };
  v.audioEngine = { hasPlayback: false, playAudio: () => Date.now(), clearPlayback() {}, close() {} };
  v.narrator = { close() {} };
  v.progressVoice = { close() {} };
  v.ensureTask = async () => 'task-no-fake';
  v.dispatch = async () => ({ status: 'ok', stepCheck: { verified: true } });

  v.beginTask('ক্রোমে ইউটিউব খোলো');
  await v.runTool({ id: 'b1', name: 'browser_act', args: { action: 'tab_open', args: { url: 'https://www.youtube.com/' } } });
  v.pendingResponses = [{ id: 'b1', name: 'browser_act', args: { action: 'tab_open' }, result: { status: 'ok' } }];
  v.submitResults(true);

  const nonEmptyProgress = progressEvents.filter(e => String(e.text || '').trim().length > 0);
  assert.deepEqual(nonEmptyProgress, [], 'No synthetic stage/tool strings emitted without model speech or text');

  // When the model actually speaks pre-tool text, that model text is surfaced.
  v.beginTask('Check weather in Dhaka');
  v.receive({
    serverContent: {
      outputTranscription: { text: 'ঢাকার আবহাওয়া দেখছি।' },
      modelTurn: { parts: [{ inlineData: { data: 'PRE_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
    },
    toolCall: { functionCalls: [{ id: 'w1', name: 'get_weather', args: { location: 'Dhaka' } }] },
  });
  const modelProgress = progressEvents.filter(e => String(e.text || '').trim().length > 0);
  assert.ok(modelProgress.some(e => e.text.includes('ঢাকার আবহাওয়া দেখছি')), 'Actual model-spoken text is preserved');
});

test('Audible-progress watchdog ignores silent thought/empty packets and triggers timely stall recovery', async t => {
  const { v } = makeSimpleFastHarness(t);
  assert.equal(v.silenceIdleMs, 8_000);
  assert.equal(v.silenceMaxMs, 45_000);
  assert.equal(v.resultWaitMs, 8_000);
  assert.equal(v.resultRetryMs, 6_000);

  v.silenceIdleMs = 50;
  v.silenceMaxMs = 200;
  let recoveries = 0;
  v.recoverStalledResponse = async () => {
    recoveries++;
    v.serverBusy = false;
  };

  v.beginTask('Search latest AI developments');
  v.serverBusy = true;
  v.receipts = [{ id: 's1', name: 'web_search', args: { query: 'AI' }, result: { status: 'ok', results: [], stepCheck: { verified: true } } }];
  v.resultSubmittedAt = Date.now();
  v.armSilenceNotice(true);
  const initialProgressAt = v.lastProviderProgressAt;

  // Silent thought-only packet + ignored empty generationComplete must NOT reset lastProviderProgressAt.
  v.receive({ serverContent: { modelTurn: { parts: [{ thought: true, text: 'internal reasoning' }] } } });
  v.receive({ serverContent: { generationComplete: true } });
  assert.equal(v.lastProviderProgressAt, initialProgressAt, 'Silent thought/empty boundary packets must not push watchdog deadline');

  await waitUntil(() => recoveries === 1, 400);
  assert.equal(recoveries, 1, 'Stalled response recovers promptly when no audible speech arrives');
});

test('Cohesive planning separates web update parts from textbook parts and speaks Chapter 7 milestone before finishing BD follow-up', async t => {
  const { buildPlan, planStatus } = compileFastModule('src/fastPlan.ts');
  const { simpleFastWorkProgress } = compileFastModule('src/simpleFastFlow.ts');
  const plan = buildPlan('Class 10 Physics Chapter 7 এবং তারপর বাংলাদেশের নতুন কারিকুলাম আপডেট খোঁজো');
  assert.ok(plan && plan.length === 2);
  assert.ok(plan[0].tools.includes('search_class10_textbook'));
  assert.deepEqual(plan[1].tools, ['web_search', 'read_web_page'], 'Web update part cannot be falsely satisfied by textbook tools');

  const tbReceipt = {
    id: 'tb1',
    name: 'read_class10_textbook_pages',
    args: { bookId: 'physics', pages: [92, 93] },
    result: { status: 'ok', bookId: 'physics', pages: [92, 93], content: 'অধ্যায় ৭: তরঙ্গ ও শব্দ। মূল সমীকরণ v = fλ এবং প্রতিধ্বনির শর্ত।', stepCheck: { verified: true } },
  };
  assert.deepEqual(planStatus(plan, [tbReceipt]).pending.map(p => p.index), [2]);

  const progressPayload = simpleFastWorkProgress('Physics Chapter 7', [tbReceipt], []);
  assert.equal(progressPayload.researchNotes.length, 1);
  assert.match(progressPayload.researchNotes[0].summary, /v = fλ/);

  // Non-destructive milestone delivery speaks Part 1 instead of resetting output while Part 2 remains pending.
  const { v, played, transcripts } = makeSimpleFastHarness(t);
  const clientMessages = [];
  v.session.sendClientContent = payload => clientMessages.push(payload);
  v.beginTask('Class 10 Physics Chapter 7 এবং তারপর বাংলাদেশের নতুন কারিকুলাম আপডেট খোঁজো');
  v.receipts = [tbReceipt];
  v.resultSubmittedAt = Date.now();
  v.turnText = 'সপ্তম অধ্যায়ে তরঙ্গ ও শব্দের ধারণা, v = fλ সমীকরণ এবং প্রতিধ্বনির গুরুত্বপূর্ণ প্রশ্ন রয়েছে।';
  v.turnAudio = ['CH7_MILESTONE_PCM'];
  v.turnComplete = true;

  await v.pump();
  assert.deepEqual(played, ['CH7_MILESTONE_PCM'], 'Part 1 native milestone audio must play cleanly before Part 2 finishes');
  assert.ok(transcripts.some(tr => tr.phase === 'progress' && tr.text.includes('v = fλ')), 'Milestone transcript committed cleanly');
  assert.equal(v.milestoneSummaries.length, 1);
  const nudgeText = clientMessages.at(-1)?.turns?.[0]?.parts?.[0]?.text || '';
  assert.match(nudgeText, /Already spoken to the user \(do not repeat\)/);
  assert.match(nudgeText, /বাংলাদেশের নতুন কারিকুলাম আপডেট খোঁজো/);

  // Complete Part 2 and deliver final synthesized report.
  v.receipts.push({
    id: 'ws1',
    name: 'read_web_page',
    args: { url: 'https://nctb.gov.bd/notice' },
    result: { status: 'ok', source: 'direct_page', url: 'https://nctb.gov.bd/notice', content: '২০২৬ সালের আপডেটে ব্যবহারিক অংশ যুক্ত হয়েছে।', stepCheck: { verified: true } },
  });
  v.turnText = 'বাংলাদেশের সর্বশেষ আপডেটে ব্যবহারিক অংশ যুক্ত হয়েছে, যা সপ্তম অধ্যায়ের শব্দের পরীক্ষার সাথে যুক্ত।';
  v.turnAudio = ['BD_FINAL_PCM'];
  v.turnComplete = true;
  v.serverBusy = false;

  await v.pump();
  assert.deepEqual(played, ['CH7_MILESTONE_PCM', 'BD_FINAL_PCM']);
  assert.ok(transcripts.some(tr => tr.phase === 'final' && tr.text.includes('ব্যবহারিক অংশ যুক্ত হয়েছে')));
});

test('Direct lookup streaming waits past short opener fragments, drops self-echo barge-in, and search strips CSS blobs', async t => {
  const { v, logs } = makeSimpleFastHarness(t);
  v.beginTask('physics boi er class 10 er 7th chapter ki');
  assert.equal(v.route, 'lookup');

  // Short opener fragment must NOT lock streamConversation before seeing whether it finishes as a lookup promise.
  v.receive({
    serverContent: {
      outputTranscription: { text: 'আমি আপনার' },
      modelTurn: { parts: [{ inlineData: { data: 'OPEN_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(v.streamConversation, false, 'Short unpunctuated lookup opener stays buffered');

  // Completing with a promise phrase stays unstreamed so recovery can execute tools cleanly.
  v.receive({
    serverContent: {
      outputTranscription: { text: ' জন্য সপ্তম অধ্যায়ের নামটি দেখে নিচ্ছি।' },
      modelTurn: { parts: [{ inlineData: { data: 'PROMISE_PCM', mimeType: 'audio/pcm;rate=24000' } }] },
    },
  });
  assert.equal(v.streamConversation, false);

  // While AI playback is active, acoustic self-echo matching Orvix's own spoken phrase must be ignored without interrupting.
  v.taskActive = true;
  v.audioEngine.hasPlayback = true;
  v.speechCaptionText = 'এই অধ্যায়ের কোনো নির্দিষ্ট বিষয় বা গাণিতিক সমস্যা নিয়ে আলোচনা করতে চান?';
  let interrupted = 0;
  v.interruptCurrent = () => { interrupted++; };
  v.receive({ serverContent: { inputTranscription: { text: 'সমস্যা নিয়ে আলোচনা', finished: true } } });
  assert.equal(interrupted, 0, 'Self-echo of active AI speech must not trigger barge-in interruption');
  assert.ok(logs.some(l => l.message.includes('Acoustic self-echo ignored')));

  // Genuine explicit user interruption still fires immediately even during playback.
  assert.equal(v.isLikelySelfEcho('অন্য অধ্যায় দেখাও'), false);

  // readSearchResultPage strips <style> before <h1> slicing and rejects raw minified CSS blobs.
  const { readSearchResultPage } = require('../electron/search.cjs');
  const prevFetch = global.fetch;
  global.fetch = async () => new Response(
    '<html><head><style>@charset "UTF-8";.StatusBadge-module_wrapper_YSlO4S{display:inline-flex;padding:4px}</style></head><body><h1>Physics</h1><main>@charset "UTF-8";.StatusBadge-module_wrapper_YSlO4S{color:#fff;padding:4px}.Pill_x{margin:0;color:red}.Menu_y{display:flex;gap:8px}</main></body></html>',
    { status: 200, headers: { 'content-type': 'text/html' } },
  );
  t.after(() => { global.fetch = prevFetch; });
  const cssPage = await readSearchResultPage({ url: 'https://www.scribd.com/document/999/test' }, { renderPage: async () => null });
  assert.notEqual(cssPage.status, 'ok', 'Minified CSS noise must not be returned as readable page content');
});
