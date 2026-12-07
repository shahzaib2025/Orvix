// ============================================================================
// Orvix Voice Daemon (Daemon 3)
// Dedicated on-demand audio and voice bridge running on 127.0.0.1:49493.
// Stopped by default; automatically exits after 60 seconds of silence.
// Includes parent-death heartbeat watchdog to guarantee zero orphaned processes.
// ============================================================================

const http = require('node:http');

const PORT = parseInt(process.env.ORVIX_VOICE_PORT || '49493', 10);
const HOST = '127.0.0.1';
const DEFAULT_INACTIVITY_MS = 60000; // 60s silence auto-teardown

let lastActivityTime = Date.now();
let isShuttingDown = false;
let activeStreams = 0;

function touchActivity() {
  lastActivityTime = Date.now();
}

function isProcessAlive(pid) {
  if (!pid || isNaN(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Parent-death heartbeat watchdog
const parentPid = process.env.ORVIX_PARENT_PID ? parseInt(process.env.ORVIX_PARENT_PID, 10) : null;
let parentWatchdog = null;
if (parentPid && !isNaN(parentPid) && parentPid > 0) {
  parentWatchdog = setInterval(() => {
    if (isShuttingDown) return;
    if (!isProcessAlive(parentPid)) {
      console.log(`[VoiceDaemon] Parent PID ${parentPid} vanished. Auto-terminating to avoid orphan...`);
      shutdown(0, 'Parent death watchdog');
    }
  }, 2500);
  parentWatchdog.unref?.();
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || HOST}`);

  // Health probe
  if (url.pathname === '/api/health' || url.pathname === '/health') {
    touchActivity();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      ok: true,
      daemon: 'orvix-voice',
      status: 'ready',
      port: PORT,
      pid: process.pid,
      parentPid: parentPid || null,
      parentAlive: parentPid ? isProcessAlive(parentPid) : null,
      uptime: process.uptime(),
      silenceSeconds: Math.floor((Date.now() - lastActivityTime) / 1000),
      activeStreams,
    }));
  }

  // Status probe
  if (url.pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      ok: true,
      running: !isShuttingDown,
      pid: process.pid,
      port: PORT,
      parentPid: parentPid || null,
      parentAlive: parentPid ? isProcessAlive(parentPid) : null,
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      silenceSeconds: Math.floor((Date.now() - lastActivityTime) / 1000),
      activeStreams,
    }));
  }

  // Heartbeat activity notification from client (speaking or streaming audio)
  if (url.pathname === '/api/activity' && req.method === 'POST') {
    touchActivity();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, timestamp: lastActivityTime }));
  }

  // Graceful shutdown requested by manager
  if (url.pathname === '/api/shutdown' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, message: 'Voice daemon shutting down' }));
    shutdown(0, 'Remote shutdown request');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

// Periodic silence watchdog check
const watchdogInterval = setInterval(() => {
  if (isShuttingDown) return;
  const elapsedSilence = Date.now() - lastActivityTime;
  if (elapsedSilence >= DEFAULT_INACTIVITY_MS && activeStreams === 0) {
    console.log(`[VoiceDaemon] Inactivity threshold reached (${Math.floor(elapsedSilence / 1000)}s silence). Auto-stopping cleanly to release resources...`);
    shutdown(0, 'Inactivity silence timeout');
  }
}, 5000);

function shutdown(code = 0, reason = '') {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearInterval(watchdogInterval);
  if (parentWatchdog) clearInterval(parentWatchdog);
  console.log(`[VoiceDaemon] Exiting (${reason})...`);
  server.close(() => {
    process.exit(code);
  });
  // Force exit after 1.5s if keep-alive sockets linger
  setTimeout(() => process.exit(code), 1500).unref();
}

process.on('SIGINT', () => shutdown(0, 'SIGINT'));
process.on('SIGTERM', () => shutdown(0, 'SIGTERM'));

function listenWithRetry(targetPort, attemptsLeft = 5) {
  const onError = (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      console.warn(`[VoiceDaemon] Port ${targetPort} temporarily in use. Retrying in 300ms...`);
      setTimeout(() => listenWithRetry(targetPort, attemptsLeft - 1), 300);
    } else {
      console.error('[VoiceDaemon] Fatal listen error:', err);
      process.exit(1);
    }
  };
  server.once('error', onError);
  server.listen(targetPort, HOST, () => {
    server.removeListener('error', onError);
    console.log(`[VoiceDaemon] Online on http://${HOST}:${targetPort} (PID ${process.pid})`);
    console.log(`[VoiceDaemon] Auto-teardown active: will stop after ${DEFAULT_INACTIVITY_MS / 1000}s of silence.`);
  });
}

listenWithRetry(PORT);
