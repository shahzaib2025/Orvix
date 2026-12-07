const { spawn } = require('node:child_process');
const path = require('node:path');

function shouldUsePowerShell(command) {
  if (process.platform !== 'win32') return false;
  if (!command || typeof command !== 'string') return false;
  if (/^(?:bash(?:\.exe)?|sh(?:\.exe)?)\b/i.test(command.trim())) return false;
  if (/\bfor\s+\w+\s+in\s+[^;]+;\s*do\b/i.test(command)) return false;
  return /[\$@]|\b(?:Get-|Set-|New-|Remove-|Start-|Stop-|Test-Path|Select-Object|Where-Object|Measure-Object|ForEach-Object|Out-File|Export-|Import-|Invoke-)\b|\b-(?:eq|ne|gt|lt|ge|le|like|notlike|match|notmatch|and|or|not)\b|\b(?:powershell|pwsh)\b|\.ps1\b/i.test(command);
}

function createPreviewServer(signal, dependencies = {}) {
  const children = new Set();
  const launch = dependencies.spawn ?? spawn;
  const startupMs = dependencies.startupMs ?? 12000;
  const onChange = typeof dependencies.onChange === 'function' ? dependencies.onChange : null;
  const notifyChange = () => { try { onChange?.(); } catch {} };
  // Remembers the last preview command per directory so a server that died
  // mid-run can be revived without the model re-deriving the command.
  const lastLaunch = new Map();
  function stop(child) {
    if (!children.delete(child)) return;
    notifyChange();
    if (!child.pid || child.exitCode !== null) return;
    if (dependencies.stop) { dependencies.stop(child); return; }
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => { try { child.kill(); } catch {} });
      killer.once('close', code => { if (code !== 0) { try { child.kill(); } catch {} } });
    } else {
      try { child.kill('SIGTERM'); } catch {}
    }
  }
  function localPreviewUrl(output) {
    const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
    for (const match of plain.matchAll(/https?:\/\/[^\s<>"')]+/gi)) {
      try { const url = new URL(match[0]); if (!url.username && !url.password && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.href; }
      catch { /* Ignore incomplete startup output until the URL is available. */ }
    }
    return null;
  }
  async function ready(child, reused, operationSignal = signal) {
    const sig = operationSignal || signal || new AbortController().signal;
    const deadline = Date.now() + startupMs;
    while (!child.orvixError && child.exitCode === null && !localPreviewUrl(child.orvixOutput) && Date.now() < deadline) {
      if (sig.aborted) { stop(child); throw new Error('Task cancelled.'); }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (sig.aborted) { stop(child); throw new Error('Task cancelled.'); }
    if (child.orvixError) throw child.orvixError;
    const url = localPreviewUrl(child.orvixOutput);
    return { running: child.exitCode === null, pid: child.pid, reused, status: child.exitCode !== null ? 'stopped' : url ? 'ready' : 'starting', url,
      output: child.orvixOutput.slice(-2500), note: url ? 'Use this observed URL. Server persists across turns; it stops on task cancel, task delete, or app shutdown.' : 'No local URL observed yet. Repeat this tool with the same command and directory to inspect the existing server; do not guess a port. Server persists across turns; it stops on task cancel, task delete, or app shutdown.' };
  }
  async function start(command, directory, callSignal = signal) {
    const trimmed = String(command ?? '').trim();
    if (!trimmed || trimmed === 'undefined') throw new Error('A preview command is required (e.g. "npx -y serve .", "python -m http.server 3000", or "npm run dev").');
    const signals = [signal, callSignal].filter(Boolean);
    const operationSignal = signals.length > 1 ? AbortSignal.any(signals) : (signals[0] || new AbortController().signal);
    if (operationSignal.aborted) throw new Error('Task cancelled.');
    const existing = [...children].find(child => child.exitCode === null && child.orvixLaunch.command === trimmed && child.orvixLaunch.directory === directory);
    if (existing) return ready(existing, true, operationSignal);
    const childEnv = { ...process.env };
    for (const name of Object.keys(childEnv)) if (/^(?:ORVIX_OPENCODE_(?:ZEN|GO)_KEY|ORVIX_KILO_KEY|KILO_API_KEY|ORVIX_INCEPTION_API_KEY)$/i.test(name)) delete childEnv[name];
    const staticPreview = trimmed === 'static';
    if (staticPreview) childEnv.ELECTRON_RUN_AS_NODE = '1';
    const isWin = process.platform === 'win32';
    const usePs = isWin && shouldUsePowerShell(trimmed);
    const child = launch(staticPreview ? process.execPath : isWin ? (usePs ? 'powershell.exe' : 'cmd.exe') : '/bin/sh',
      staticPreview ? [path.join(__dirname.replace(/([\\/])app\.asar(?=[\\/]|$)/i, '$1app.asar.unpacked'), 'static-preview.cjs'), directory] : isWin ? (usePs ? ['-NoProfile', '-NonInteractive', '-Command', trimmed] : ['/d', '/s', '/c', trimmed]) : ['-lc', trimmed],
      { cwd: directory, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.orvixLaunch = { directory, command: trimmed, startedAt: Date.now() };
    lastLaunch.set(directory, trimmed);
    children.add(child);
    notifyChange();
    const abort = () => stop(child);
    operationSignal.addEventListener('abort', abort, { once: true });
    child.orvixOutput = '';
    const capture = chunk => { child.orvixOutput = (child.orvixOutput + chunk.toString()).slice(-4000); };
    child.stdout.on('data', capture); child.stderr.on('data', capture);
    child.on('close', () => { children.delete(child); operationSignal.removeEventListener('abort', abort); notifyChange(); });
    child.on('error', error => { child.orvixError = error; children.delete(child); operationSignal.removeEventListener('abort', abort); notifyChange(); });
    const result = await ready(child, false, operationSignal);
    notifyChange();
    return result;
  }
  function stopUrl(url) {
    if (!url) return false;
    const target = String(url).trim().toLowerCase();
    let stopped = false;
    for (const child of [...children]) {
      if (child.exitCode === null) {
        const observed = localPreviewUrl(child.orvixOutput);
        const matchesObserved = observed && (observed.toLowerCase() === target || observed.toLowerCase().includes(target) || target.includes(observed.toLowerCase()));
        const matchesOutput = child.orvixOutput && child.orvixOutput.toLowerCase().includes(target);
        if (matchesObserved || matchesOutput) {
          stop(child);
          stopped = true;
        }
      }
    }
    return stopped;
  }
  function stopAll() { for (const child of [...children]) stop(child); }
  function inspect() {
    return [...children].filter(child => {
      if (child.exitCode !== null) return false;
      if (child.pid) {
        try {
          process.kill(child.pid, 0);
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }).map(child => ({
      pid: child.pid,
      url: localPreviewUrl(child.orvixOutput),
      command: child.orvixLaunch.command,
      directory: child.orvixLaunch.directory,
      startedAt: child.orvixLaunch.startedAt,
      running: true
    }));
  }
  // Revives the preview server for a directory when a capture finds it gone.
  // Returns { restarted: false } when a live server already exists (nothing to
  // do) or when no command was ever recorded (caller must ask the model).
  async function ensure(directory) {
    const live = inspect().filter(server => server.directory === directory);
    if (live.length) return { restarted: false, running: true, url: live[0].url ?? null };
    const command = lastLaunch.get(directory);
    if (!command) return { restarted: false, running: false, reason: 'unknown-command' };
    const started = await start(command, directory);
    return { restarted: true, running: started.running, url: started.url ?? null, command };
  }
  return {
    start,
    stopAll,
    stopUrl,
    ensure,
    inspect
  };
}

module.exports = { createPreviewServer };
