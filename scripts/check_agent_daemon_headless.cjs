const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createAgentDaemonServer } = require('../electron/agent/daemon.cjs');

test('Standalone Agent Daemon boots, serves health, and stops cleanly', async () => {
  const testPort = 49495; // Dedicated test port
  const daemon = createAgentDaemonServer({ port: testPort });

  await daemon.start();
  assert.equal(daemon.port, testPort);

  // Probe /api/health
  const health = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${testPort}/api/health`, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
    }).on('error', reject);
  });

  assert.equal(health.statusCode, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.daemon, 'orvix-agent');
  assert.equal(health.body.status, 'ready');

  // Probe /api/status
  const status = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${testPort}/api/status`, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
    }).on('error', reject);
  });

  assert.equal(status.statusCode, 200);
  assert.equal(status.body.ok, true);
  assert.equal(typeof status.body.memory?.heapUsed, 'number');

  await daemon.stop();
});

test('Agent Daemon event buffer, task listing, and /api/stream reattach', async () => {
  const testPort = 49496;
  const daemon = createAgentDaemonServer({ port: testPort });
  await daemon.start();

  // Seed simulated task events into daemon's buffer
  const taskId = 'task-sim-test-123';
  daemon.taskEventBuffers.set(taskId, {
    taskId,
    events: [
      { seq: 1, type: 'activity', text: 'Initializing workspace', taskId },
      { seq: 2, type: 'tool', toolName: 'read_file', taskId },
      { seq: 3, type: 'stream', delta: 'Found answer in file.', taskId },
    ],
    status: 'completed',
    result: { success: true },
    error: null,
    startedAt: Date.now() - 5000,
    updatedAt: Date.now(),
    ttlTimer: null,
  });

  // 1. Probe /api/tasks
  const tasksRes = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${testPort}/api/tasks`, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
    }).on('error', reject);
  });

  assert.equal(tasksRes.statusCode, 200);
  assert.equal(tasksRes.body.ok, true);
  assert.equal(tasksRes.body.tasks.length, 1);
  assert.equal(tasksRes.body.tasks[0].taskId, taskId);
  assert.equal(tasksRes.body.tasks[0].eventCount, 3);
  assert.equal(tasksRes.body.tasks[0].status, 'completed');

  // 2. Reattach to stream: GET /api/stream?taskId=task-sim-test-123&fromSeq=2
  const streamRes = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${testPort}/api/stream?taskId=${taskId}&fromSeq=2`, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, data }));
    }).on('error', reject);
  });

  assert.equal(streamRes.statusCode, 200);
  assert.ok(streamRes.data.includes('read_file'), 'Should include event with seq >= 2');
  assert.ok(streamRes.data.includes('Found answer in file.'), 'Should include event 3');
  assert.ok(!streamRes.data.includes('Initializing workspace'), 'Should skip event with seq 1 (< 2)');
  assert.ok(streamRes.data.includes('event: result'), 'Should deliver final result event');
  assert.ok(streamRes.data.includes('event: done'), 'Should deliver done event');

  await daemon.stop();
});

test('Agent Daemon auto-port fallback on EADDRINUSE', async () => {
  const basePort = 49497;
  const daemon1 = createAgentDaemonServer({ port: basePort });
  await daemon1.start();
  assert.equal(daemon1.port, basePort);

  // Start second daemon requesting the same port with fallback enabled
  const daemon2 = createAgentDaemonServer({ port: basePort, autoPortFallback: true });
  await daemon2.start();
  // Should have automatically bound to next available port (basePort + 1)
  assert.equal(daemon2.port, basePort + 1);

  // Verify health on fallback port
  const health2 = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${daemon2.port}/api/health`, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });
  assert.equal(health2.ok, true);
  assert.equal(health2.port, basePort + 1);

  await daemon1.stop();
  await daemon2.stop();
});

test('Agent Daemon asynchronous write streams and getEventsForReplay merging', async () => {
  const testPort = 49498;
  const daemon = createAgentDaemonServer({ port: testPort });
  await daemon.start();

  const taskId = 'task-async-stream-test';

  // Record 5 events through the asynchronous write-stream pipeline
  for (let i = 1; i <= 5; i++) {
    daemon.recordTaskEvent({
      taskId,
      type: 'stream',
      phase: 'delta',
      delta: `Token ${i} `,
    });
  }

  const entry = daemon.taskEventBuffers.get(taskId);
  assert.ok(entry, 'Task buffer entry should exist');
  assert.equal(entry.events.length, 5);

  // Retrieve events for replay from seq >= 3
  const replayed = daemon.getEventsForReplay(entry, 3);
  assert.equal(replayed.length, 3);
  assert.equal(replayed[0].seq, 3);
  assert.equal(replayed[1].seq, 4);
  assert.equal(replayed[2].seq, 5);

  await daemon.stop();
});

test('Agent Daemon live SSE broadcast to connected stream client', async () => {
  const testPort = 49499;
  const daemon = createAgentDaemonServer({ port: testPort });
  await daemon.start();

  const taskId = 'task-live-broadcast-test';

  // Seed task entry as running
  daemon.taskEventBuffers.set(taskId, {
    taskId,
    events: [],
    status: 'running',
    result: null,
    error: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    ttlTimer: null,
  });

  // Connect client to /api/stream
  const receivedChunks = [];
  const clientReq = http.get(`http://127.0.0.1:${testPort}/api/stream?taskId=${taskId}`, res => {
    res.on('data', chunk => {
      receivedChunks.push(chunk.toString());
    });
  });

  // Wait 30ms for connection registration
  await new Promise(r => setTimeout(r, 30));

  // Broadcast a live event
  daemon.broadcastEvent({
    taskId,
    type: 'stream',
    phase: 'delta',
    delta: 'Live SSE token received directly without Electron IPC',
  });

  // Wait 50ms for chunk receipt
  await new Promise(r => setTimeout(r, 50));

  const totalReceived = receivedChunks.join('');
  assert.ok(totalReceived.includes('Live SSE token received directly without Electron IPC'));

  clientReq.destroy();
  await daemon.stop();
});

test('Win32 Job Object containment script exists and contains Job Object Win32 APIs', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ps1Path = path.join(__dirname, 'bind-job-object.ps1');
  assert.ok(fs.existsSync(ps1Path), 'scripts/bind-job-object.ps1 must exist');

  const ps1Content = fs.readFileSync(ps1Path, 'utf8');
  assert.ok(ps1Content.includes('CreateJobObject'), 'Must call CreateJobObject');
  assert.ok(ps1Content.includes('JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE'), 'Must configure JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE');
  assert.ok(ps1Content.includes('AssignProcessToJobObject'), 'Must assign child process to job object');
});

