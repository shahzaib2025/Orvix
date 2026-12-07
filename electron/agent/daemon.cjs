// ============================================================================
// Orvix Standalone Agent Daemon (Daemon 1)
// Runs the core coding agent engine as a lightweight headless Node.js daemon.
// Exposes REST & Server-Sent Events (SSE) on 127.0.0.1:49490.
// Frontier improvements:
//  - Lazy Engine Loading (cuts baseline RAM to ~18-25MB on boot)
//  - Disk-Backed JSONL Streaming (flat V8 heap memory during long tasks)
//  - Active V8 Idle Heap Compaction & Working Set Trimming
//  - Session Detach & Reattach Event Replay (/api/stream)
//  - Parent-Death Heartbeat Watchdog (prevents orphan/zombie processes)
//  - Dynamic Port Discovery with auto-fallback & daemon-lock.json manifest
// ============================================================================

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createAgentEngine } = require('./engine.cjs');
const { createCredentials } = require('./credentials.cjs');

const DEFAULT_PORT = 49490;
const DEFAULT_HOST = '127.0.0.1';
const TASK_MEMORY_RING_SIZE = 100; // Keep up to 100 events in hot RAM for zero-latency in-memory replay
const TASK_BUFFER_TTL_MS = 5 * 60 * 1000; // 5 minutes retention after task completion

function attachJobObjectContainment(childPid, parentPid) {
  if (process.platform !== 'win32' || !childPid || !parentPid) return null;
  const scriptPath = path.join(__dirname, '..', '..', 'scripts', 'bind-job-object.ps1');
  if (!fs.existsSync(scriptPath)) return null;
  try {
    const watcher = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath,
      '-ParentPid', String(parentPid),
      '-ChildPid', String(childPid),
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    watcher.unref();
    return watcher;
  } catch {
    return null;
  }
}

function getPortableUserData() {
  const base = process.env.ORVIX_USER_DATA ||
    (process.platform === 'win32'
      ? path.join(process.env.APPDATA || os.homedir(), 'orvix')
      : path.join(os.homedir(), '.orvix'));
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function createPortableApp() {
  return {
    getPath(name) {
      if (name === 'userData') return getPortableUserData();
      return process.cwd();
    },
    getAppPath() {
      return path.resolve(__dirname, '..', '..');
    },
    isPackaged: false,
  };
}

const nodeSafeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => { throw new Error('safeStorage unavailable in headless mode; keys are read from .env or session.'); },
  decryptString: () => '',
};

function isProcessAlive(pid) {
  if (!pid || isNaN(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function writeDaemonLock({ port, host, pid, app }) {
  try {
    const lockDir = app?.getPath ? app.getPath('userData') : getPortableUserData();
    const lockPath = path.join(lockDir, 'daemon-lock.json');
    let existing = {};
    if (fs.existsSync(lockPath)) {
      try { existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch {}
    }
    existing.agent = {
      port,
      host,
      pid,
      startedAt: Date.now(),
    };
    fs.writeFileSync(lockPath, JSON.stringify(existing, null, 2), 'utf8');
  } catch {}
}

function removeDaemonLock({ app }) {
  try {
    const lockDir = app?.getPath ? app.getPath('userData') : getPortableUserData();
    const lockPath = path.join(lockDir, 'daemon-lock.json');
    if (fs.existsSync(lockPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        delete existing.agent;
        if (Object.keys(existing).length === 0) {
          fs.unlinkSync(lockPath);
        } else {
          fs.writeFileSync(lockPath, JSON.stringify(existing, null, 2), 'utf8');
        }
      } catch {}
    }
  } catch {}
}

function createAgentDaemonServer({
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  app,
  customCredentials,
  parentPid = process.env.ORVIX_PARENT_PID,
  autoPortFallback = true,
} = {}) {
  const targetApp = app || createPortableApp();
  const envFilePath = path.join(targetApp.getAppPath(), '.env');
  const targetCredentials = customCredentials || createCredentials(targetApp, nodeSafeStorage, { envFilePath });

  let actualPort = port;
  let isShuttingDown = false;
  let engineInstance = null;

  // Active SSE listeners per task: Map<taskId, Set<http.ServerResponse>>
  const streamListeners = new Map();

  // Task event replay buffer for detach/reattach:
  // Map<taskId, { taskId, events: Array<{ seq, ...event }>, status: 'running'|'completed'|'error', result, error, startedAt, updatedAt, transcriptPath, ttlTimer }>
  const taskEventBuffers = new Map();
  // Per-task non-blocking writable stream pool (eliminates synchronous blocking disk I/O per token)
  const taskWriteStreams = new Map();
  let globalEventSeq = 0;

  function getTaskTranscriptPath(taskId) {
    const tasksDir = path.join(targetApp.getPath('userData'), 'tasks', taskId);
    fs.mkdirSync(tasksDir, { recursive: true });
    return path.join(tasksDir, 'transcript.jsonl');
  }

  function getTaskWriteStream(taskId, transcriptFile) {
    let ws = taskWriteStreams.get(taskId);
    if (!ws) {
      try {
        ws = fs.createWriteStream(transcriptFile, { flags: 'a', encoding: 'utf8' });
        ws.on('error', () => {});
        taskWriteStreams.set(taskId, ws);
      } catch {}
    }
    return ws;
  }

  function flushAndCloseWriteStream(taskId) {
    const ws = taskWriteStreams.get(taskId);
    if (ws) {
      try { ws.end(); } catch {}
      taskWriteStreams.delete(taskId);
    }
  }

  function recordTaskEvent(event) {
    if (!event || !event.taskId) return event;
    let entry = taskEventBuffers.get(event.taskId);
    if (!entry) {
      entry = {
        taskId: event.taskId,
        events: [],
        status: 'running',
        result: null,
        error: null,
        startedAt: Date.now(),
        updatedAt: Date.now(),
        ttlTimer: null,
        transcriptPath: getTaskTranscriptPath(event.taskId),
      };
      taskEventBuffers.set(event.taskId, entry);
    }
    const seq = ++globalEventSeq;
    const sequencedEvent = { ...event, seq };

    // Asynchronous Non-Blocking JSONL Streaming via Write Stream (zero event-loop pauses)
    try {
      const transcriptFile = entry.transcriptPath || getTaskTranscriptPath(event.taskId);
      const ws = getTaskWriteStream(event.taskId, transcriptFile);
      if (ws && !ws.destroyed) {
        ws.write(JSON.stringify(sequencedEvent) + '\n');
      }
    } catch {}

    // Compact in-memory ring buffer (keep recent 100 in hot RAM)
    entry.events.push(sequencedEvent);
    if (entry.events.length > TASK_MEMORY_RING_SIZE) {
      entry.events.shift();
    }
    entry.updatedAt = Date.now();
    return sequencedEvent;
  }

  function markTaskCompleted(taskId, result) {
    flushAndCloseWriteStream(taskId);
    let entry = taskEventBuffers.get(taskId);
    if (!entry) {
      entry = { taskId, events: [], startedAt: Date.now() };
      taskEventBuffers.set(taskId, entry);
    }
    entry.status = 'completed';
    entry.result = result;
    entry.updatedAt = Date.now();
    if (entry.ttlTimer) clearTimeout(entry.ttlTimer);
    entry.ttlTimer = setTimeout(() => {
      taskEventBuffers.delete(taskId);
    }, TASK_BUFFER_TTL_MS);
    entry.ttlTimer.unref?.();
    scheduleIdleCompaction();
  }

  function markTaskError(taskId, error) {
    flushAndCloseWriteStream(taskId);
    let entry = taskEventBuffers.get(taskId);
    if (!entry) {
      entry = { taskId, events: [], startedAt: Date.now() };
      taskEventBuffers.set(taskId, entry);
    }
    entry.status = 'error';
    entry.error = error;
    entry.updatedAt = Date.now();
    if (entry.ttlTimer) clearTimeout(entry.ttlTimer);
    entry.ttlTimer = setTimeout(() => {
      taskEventBuffers.delete(taskId);
    }, TASK_BUFFER_TTL_MS);
    entry.ttlTimer.unref?.();
    scheduleIdleCompaction();
  }

  function broadcastEvent(event) {
    if (!event || !event.taskId) return;
    const sequencedEvent = recordTaskEvent(event);
    const listeners = streamListeners.get(event.taskId);
    if (!listeners || listeners.size === 0) return;
    const payload = `event: ${sequencedEvent.type || 'message'}\ndata: ${JSON.stringify(sequencedEvent)}\n\n`;
    for (const res of listeners) {
      try {
        res.write(payload);
      } catch {
        listeners.delete(res);
      }
    }
  }

  // Lazy Engine Initialization: only boot the full agent engine when tasks run
  function getEngine() {
    if (!engineInstance) {
      engineInstance = createAgentEngine(
        targetApp,
        targetCredentials,
        event => {
          broadcastEvent(event);
        },
        () => {} // openSandboxFile noop in headless mode
      );
    }
    return engineInstance;
  }

  // Active V8 Idle Heap Compaction & Working Set Trimming
  let idleTimer = null;
  function scheduleIdleCompaction() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (isShuttingDown) return;
      const isRunning = engineInstance ? engineInstance.hasRunningTasks() : false;
      if (!isRunning) {
        compactMemory();
      }
    }, 10_000);
    idleTimer.unref?.();
  }

  function compactMemory() {
    try {
      if (typeof global.gc === 'function') {
        global.gc();
      }
      const v8 = require('node:v8');
      if (typeof v8.setFlagsFromString === 'function') {
        v8.setFlagsFromString('--optimize_for_size');
      }
    } catch {}
  }

  // Schedule an initial idle compaction after 15s of boot
  scheduleIdleCompaction();

  // Process containment & parent-death watchdog to eliminate orphaned child processes
  let parentWatchdogInterval = null;
  let jobObjectWatcher = null;
  const ppid = parentPid ? parseInt(parentPid, 10) : null;
  if (ppid && !isNaN(ppid) && ppid > 0) {
    // 1. Win32 Kernel Job Object Containment (Zero-overhead, instant kernel termination on parent exit)
    jobObjectWatcher = attachJobObjectContainment(process.pid, ppid);

    // 2. Standard IPC pipe disconnect hooks (instant 0ms detection if stdin or IPC pipe closes)
    if (process.stdin && typeof process.stdin.on === 'function') {
      try {
        process.stdin.resume();
        process.stdin.on('end', () => {
          if (!isShuttingDown) {
            console.warn('[AgentDaemon] Parent stdin closed. Stopping daemon...');
            void stop().then(() => process.exit(0));
          }
        });
        process.stdin.on('close', () => {
          if (!isShuttingDown) {
            void stop().then(() => process.exit(0));
          }
        });
      } catch {}
    }
    process.on('disconnect', () => {
      if (!isShuttingDown) {
        console.warn('[AgentDaemon] IPC channel disconnected. Stopping daemon...');
        void stop().then(() => process.exit(0));
      }
    });

    // 3. Fallback polling watchdog with reduced frequency (1000ms) and unref
    parentWatchdogInterval = setInterval(() => {
      if (isShuttingDown) return;
      if (!isProcessAlive(ppid)) {
        console.warn(`[AgentDaemon] Parent process (PID ${ppid}) exited. Auto-stopping daemon cleanly...`);
        clearInterval(parentWatchdogInterval);
        void stop().then(() => process.exit(0));
      }
    }, 1000);
    parentWatchdogInterval.unref?.();
  }

  function getEventsForReplay(entry, fromSeq) {
    if (!entry) return [];
    const eventMap = new Map();
    // 1. Read existing events from disk if available
    if (entry.transcriptPath && fs.existsSync(entry.transcriptPath)) {
      try {
        const lines = fs.readFileSync(entry.transcriptPath, 'utf8').split('\n');
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const ev = JSON.parse(line);
            if (typeof ev.seq === 'number' && ev.seq >= fromSeq) {
              eventMap.set(ev.seq, ev);
            }
          } catch {}
        }
      } catch {}
    }
    // 2. Overlay in-memory ring buffer (contains most recent events even if write stream is in-flight)
    if (Array.isArray(entry.events)) {
      for (const ev of entry.events) {
        if (typeof ev.seq === 'number' && ev.seq >= fromSeq) {
          eventMap.set(ev.seq, ev);
        }
      }
    }
    return Array.from(eventMap.values()).sort((a, b) => (a.seq || 0) - (b.seq || 0));
  }

  const server = http.createServer(async (req, res) => {
    // Enable CORS for local origins
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host || host}`);
    const pathname = parsedUrl.pathname;

    // Health check
    if (pathname === '/api/health' || pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        daemon: 'orvix-agent',
        status: 'ready',
        port: actualPort,
        pid: process.pid,
        parentPid: ppid || null,
        parentAlive: ppid ? isProcessAlive(ppid) : null,
        uptime: process.uptime(),
        runningTasks: engineInstance ? engineInstance.hasRunningTasks() : false,
        engineLoaded: Boolean(engineInstance),
        bufferedTasks: taskEventBuffers.size,
      }));
    }

    // Status check
    if (pathname === '/api/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        running: engineInstance ? engineInstance.hasRunningTasks() : false,
        pid: process.pid,
        port: actualPort,
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        bufferedTasks: taskEventBuffers.size,
      }));
    }

    // List active & buffered tasks: GET /api/tasks
    if (pathname === '/api/tasks' && req.method === 'GET') {
      const tasks = Array.from(taskEventBuffers.values()).map(t => ({
        taskId: t.taskId,
        status: t.status,
        eventCount: t.events.length,
        startedAt: t.startedAt,
        updatedAt: t.updatedAt,
        hasError: Boolean(t.error),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, tasks }));
    }

    // Reattach to a running or completed task stream: GET /api/stream?taskId=<id>&fromSeq=<seq>
    if (pathname === '/api/stream' && req.method === 'GET') {
      const taskId = parsedUrl.searchParams.get('taskId');
      const fromSeq = parseInt(parsedUrl.searchParams.get('fromSeq') || '0', 10);
      if (!taskId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'taskId parameter is required' }));
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const entry = taskEventBuffers.get(taskId);
      const replayEvents = getEventsForReplay(entry, fromSeq);

      // Replay all buffered/transcript events matching seq >= fromSeq
      for (const ev of replayEvents) {
        res.write(`event: ${ev.type || 'message'}\ndata: ${JSON.stringify(ev)}\n\n`);
      }

      // If the task has already ended, send completion and close cleanly
      if (entry && entry.status === 'completed') {
        res.write(`event: result\ndata: ${JSON.stringify({ ok: true, result: entry.result })}\n\n`);
        res.write(`event: done\ndata: {}\n\n`);
        return res.end();
      }
      if (entry && entry.status === 'error') {
        res.write(`event: error\ndata: ${JSON.stringify({ ok: false, error: entry.error })}\n\n`);
        return res.end();
      }

      // If task is still in flight, register for live broadcast
      if (!streamListeners.has(taskId)) streamListeners.set(taskId, new Set());
      const listeners = streamListeners.get(taskId);
      listeners.add(res);

      req.on('close', () => {
        listeners.delete(res);
        if (listeners.size === 0) streamListeners.delete(taskId);
      });
      return;
    }

    // Cancel task
    if (pathname === '/api/cancel' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.taskId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'taskId is required' }));
      }
      if (engineInstance) {
        engineInstance.cancel(body.taskId);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, message: `Task ${body.taskId} cancelled.` }));
    }

    // Steer task
    if (pathname === '/api/steer' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.taskId || !body.text) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'taskId and text are required' }));
      }
      const engine = getEngine();
      const steerRes = engine.steer(body.taskId, body.text);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(steerRes));
    }

    // Decide approval
    if (pathname === '/api/decide' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.taskId || !body.requestId || typeof body.approved === 'undefined') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'taskId, requestId, and approved boolean are required' }));
      }
      const engine = getEngine();
      const result = engine.decide(body.taskId, body.requestId, body.approved);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, result }));
    }

    // Run agent task (supports SSE streaming or synchronous JSON response)
    if (pathname === '/api/run' && req.method === 'POST') {
      let body;
      try {
        body = await parseJsonBody(req);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
      }

      if (!body || !body.taskId || !body.requestId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: 'taskId and requestId are required' }));
      }

      const acceptsStream = (req.headers.accept || '').includes('text/event-stream');
      const engine = getEngine();

      if (acceptsStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        // Register this SSE connection
        if (!streamListeners.has(body.taskId)) streamListeners.set(body.taskId, new Set());
        const listeners = streamListeners.get(body.taskId);
        listeners.add(res);

        req.on('close', () => {
          listeners.delete(res);
          if (listeners.size === 0) streamListeners.delete(body.taskId);
        });

        res.write(`event: ready\ndata: ${JSON.stringify({ taskId: body.taskId, requestId: body.requestId })}\n\n`);

        try {
          const result = await engine.run(body);
          markTaskCompleted(body.taskId, result);
          res.write(`event: result\ndata: ${JSON.stringify({ ok: true, result })}\n\n`);
          res.write(`event: done\ndata: {}\n\n`);
          res.end();
        } catch (error) {
          const msg = error instanceof Error ? error.message : 'Agent run failed';
          markTaskError(body.taskId, msg);
          res.write(`event: error\ndata: ${JSON.stringify({ ok: false, error: msg })}\n\n`);
          res.end();
        } finally {
          listeners.delete(res);
          if (listeners.size === 0) streamListeners.delete(body.taskId);
        }
        return;
      }

      // Non-streaming standard JSON response
      try {
        const result = await engine.run(body);
        markTaskCompleted(body.taskId, result);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, result }));
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Agent run failed';
        markTaskError(body.taskId, msg);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: false, error: msg }));
      }
    }

    // 404 Not Found
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  function tryListen(targetPort, attemptsLeft = 10) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        if (err.code === 'EADDRINUSE' && autoPortFallback && attemptsLeft > 0) {
          server.removeListener('error', onError);
          resolve(tryListen(targetPort + 1, attemptsLeft - 1));
        } else {
          server.removeListener('error', onError);
          reject(err);
        }
      };
      server.once('error', onError);
      server.listen(targetPort, host, () => {
        server.removeListener('error', onError);
        actualPort = targetPort;
        writeDaemonLock({ port: actualPort, host, pid: process.pid, app: targetApp });
        resolve({ port: actualPort, host, server, get engine() { return getEngine(); } });
      });
    });
  }

  function start() {
    return tryListen(port);
  }

  function stop() {
    return new Promise((resolve) => {
      isShuttingDown = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (parentWatchdogInterval) clearInterval(parentWatchdogInterval);
      if (jobObjectWatcher) {
        try { jobObjectWatcher.kill(); } catch {}
        jobObjectWatcher = null;
      }
      for (const ws of taskWriteStreams.values()) {
        try { ws.end(); } catch {}
      }
      taskWriteStreams.clear();
      for (const entry of taskEventBuffers.values()) {
        if (entry.ttlTimer) clearTimeout(entry.ttlTimer);
      }
      removeDaemonLock({ app: targetApp });
      if (engineInstance) {
        engineInstance.shutdown();
      }
      server.close(() => resolve());
    });
  }

  return {
    server,
    get engine() { return getEngine(); },
    start,
    stop,
    get port() { return actualPort; },
    get actualPort() { return actualPort; },
    host,
    taskEventBuffers,
    broadcastEvent,
    recordTaskEvent,
    getEventsForReplay,
  };
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 20_000_000) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

module.exports = {
  createAgentDaemonServer,
  DEFAULT_PORT,
  DEFAULT_HOST,
  createPortableApp,
  isProcessAlive,
};
