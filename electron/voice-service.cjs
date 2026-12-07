// ============================================================================
// Orvix Voice Engine Daemon Service Manager (Electron)
// Manages the Voice Daemon on port 49493 as an on-demand background child process
// ============================================================================

const http = require('node:http');
const path = require('node:path');
const { spawn, execSync } = require('node:child_process');

const PORT = 49493;
const HOST = '127.0.0.1';
let activeChild = null;
let isStarting = false;
let getMainWindowRef = null;

function broadcastVoiceStatus(payload) {
  try {
    const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
    if (win && !win.isDestroyed()) {
      win.webContents.send('voice:status-changed', payload);
    }
  } catch {}
}

function checkVoiceHealth(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: HOST,
        port: PORT,
        path: '/api/health',
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            resolve({ ok: true, data });
          } catch {
            resolve({ ok: res.statusCode === 200, data: null });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });

    req.on('error', (err) => {
      resolve({ ok: false, error: err.message });
    });
  });
}

function requestVoice(apiPath, method = 'GET', body = null) {
  return new Promise((resolve) => {
    const postData = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path: apiPath,
        method,
        timeout: 4000,
        headers: postData
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
            }
          : {},
      },
      (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: raw });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });

    req.on('error', (err) => {
      resolve({ ok: false, error: err.message });
    });

    if (postData) req.write(postData);
    req.end();
  });
}

async function startVoiceService() {
  if (isStarting) {
    return { starting: true, port: PORT };
  }

  // 1. Check if already online
  const initialHealth = await checkVoiceHealth(800);
  if (initialHealth.ok) {
    broadcastVoiceStatus({ running: true, port: PORT, pid: activeChild?.pid || null });
    return { running: true, port: PORT, pid: activeChild?.pid || null };
  }

  isStarting = true;
  console.log('[VoiceService] Spawning Voice Daemon on port', PORT, '...');

  try {
    const daemonScript = path.join(__dirname, 'voice-daemon.cjs');
    const child = spawn(process.execPath, [daemonScript], {
      detached: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ORVIX_VOICE_PORT: String(PORT), ORVIX_PARENT_PID: String(process.pid) },
    });

    activeChild = child;

    child.stdout.on('data', data => {
      const line = data.toString().trim();
      if (line) console.log(`[VoiceDaemon stdout] ${line}`);
    });

    child.stderr.on('data', data => {
      const line = data.toString().trim();
      if (line) console.warn(`[VoiceDaemon stderr] ${line}`);
    });

    child.on('close', code => {
      console.log(`[VoiceService] Voice daemon exited with code ${code}`);
      activeChild = null;
      broadcastVoiceStatus({ running: false, port: PORT, pid: null });
    });

    // Await readiness (poll up to 5s)
    const startedAt = Date.now();
    while (Date.now() - startedAt < 5000) {
      await new Promise(r => setTimeout(r, 250));
      const health = await checkVoiceHealth(500);
      if (health.ok) {
        console.log('[VoiceService] Voice daemon is healthy and ready.');
        isStarting = false;
        broadcastVoiceStatus({ running: true, port: PORT, pid: child.pid });
        return { running: true, port: PORT, pid: child.pid };
      }
    }

    throw new Error('Voice daemon spawned but failed health check within 5s');
  } catch (err) {
    console.error('[VoiceService] Failed to start Voice daemon:', err.message);
    isStarting = false;
    await stopVoiceService();
    return { running: false, error: err.message };
  }
}

async function stopVoiceService() {
  console.log('[VoiceService] Stopping Voice daemon...');

  // 1. Attempt graceful shutdown request
  try {
    await requestVoice('/api/shutdown', 'POST');
    await new Promise(r => setTimeout(r, 200));
  } catch {}

  // 2. Kill spawned activeChild process tree
  if (activeChild) {
    const pid = activeChild.pid;
    console.log('[VoiceService] Terminating activeChild PID:', pid);
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
      } catch {}
    } else {
      try {
        activeChild.kill('SIGKILL');
      } catch {}
    }
    activeChild = null;
  }

  // 3. Proactively clean up any lingering process on port 49493
  if (process.platform === 'win32') {
    try {
      const netstatOutput = execSync('netstat -ano', { encoding: 'utf8' });
      for (const line of netstatOutput.split('\n')) {
        if (line.includes(`:${PORT}`) && line.includes('LISTENING')) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0' && pid !== String(process.pid)) {
            console.log(`[VoiceService] Cleaning up lingering port ${PORT} process (PID ${pid})...`);
            try {
              execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
              await new Promise(r => setTimeout(r, 400));
            } catch {}
          }
        }
      }
    } catch {}
  }

  broadcastVoiceStatus({ running: false, port: PORT, pid: null });
  return { stopped: true };
}

function touchVoiceActivity() {
  return requestVoice('/api/activity', 'POST').catch(() => {});
}

function installVoiceService({ ipcMain, getMainWindow }) {
  if (getMainWindow) getMainWindowRef = getMainWindow;
  if (!ipcMain) return;

  ipcMain.handle('voice:get-status', async () => {
    const health = await checkVoiceHealth(800);
    return {
      running: health.ok,
      port: PORT,
      pid: activeChild?.pid || null,
      details: health.data || null,
    };
  });

  ipcMain.handle('voice:start', async () => {
    return await startVoiceService();
  });

  ipcMain.handle('voice:stop', async () => {
    return await stopVoiceService();
  });

  ipcMain.handle('voice:activity', () => {
    touchVoiceActivity();
    return { ok: true };
  });
}

module.exports = {
  startVoiceService,
  stopVoiceService,
  checkVoiceHealth,
  touchVoiceActivity,
  installVoiceService,
  PORT,
};
