// ============================================================================
// Orvix WhatsApp Engine Daemon Service Manager (Electron)
// Manages the Baileys server on port 3001 as a silent background child process
// ============================================================================

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, exec, execSync } = require('node:child_process');

const PORT = 3001;
const HOST = '127.0.0.1';
let activeChild = null;
let isStarting = false;
let getMainWindowRef = null;

function broadcastWhatsAppStatus(payload) {
  try {
    const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
    if (win && !win.isDestroyed()) {
      win.webContents.send('whatsapp:status-changed', payload);
    }
  } catch {}
}

function checkWhatsAppHealth(timeoutMs = 1500) {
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
        res.on('data', (chunk) => { raw += chunk; });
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

function getSpawnExecutable() {
  if (process.env.NODE_BINARY && fs.existsSync(process.env.NODE_BINARY)) {
    return process.env.NODE_BINARY;
  }
  try {
    const { spawnSync } = require('node:child_process');
    const res = spawnSync('node', ['--version'], { encoding: 'utf8', windowsHide: true });
    if (res.status === 0) {
      return 'node';
    }
  } catch {
    // ignore
  }
  return process.execPath;
}

async function startWhatsAppService() {
  if (isStarting) return { starting: true };
  isStarting = true;

  try {
    // 1. Check if port 3001 is already alive
    const existing = await checkWhatsAppHealth(1000);
    if (existing.ok) {
      console.log('[WhatsAppService] Daemon already active on port', PORT);
      isStarting = false;
      broadcastWhatsAppStatus({ running: true, port: PORT, external: true });
      return { running: true, port: PORT, external: true };
    }

    const serverDir = path.join(__dirname, '..', 'whatsapp-server');
    const entryScript = path.join(serverDir, 'dist', 'index.js');

    if (!fs.existsSync(entryScript)) {
      console.warn('[WhatsAppService] dist/index.js not found in whatsapp-server, checking for src/index.ts');
      isStarting = false;
      return { running: false, error: 'entry_not_built' };
    }

    const executable = getSpawnExecutable();
    console.log('[WhatsAppService] Spawning WhatsApp daemon with', executable, ':', entryScript);

    const env = {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
      WH_ELECTRON: '1',
      ELECTRON_RUN_AS_NODE: '1', // Critical: instructs electron.exe to run as pure Node CLI if used as binary
      ORVIX_PARENT_PID: String(process.pid),
    };

    activeChild = spawn(executable, [entryScript], {
      cwd: serverDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    activeChild.stdout?.on('data', (data) => {
      const text = data.toString().trim();
      if (text) console.log(`[WhatsAppDaemon] ${text}`);
    });

    activeChild.stderr?.on('data', (data) => {
      const text = data.toString().trim();
      if (text) console.warn(`[WhatsAppDaemon:err] ${text}`);
    });

    activeChild.on('close', (code, signal) => {
      console.log(`[WhatsAppService] Daemon exited with code ${code}, signal ${signal}`);
      activeChild = null;
    });

    activeChild.on('error', (err) => {
      console.error('[WhatsAppService] Daemon spawn error:', err);
      activeChild = null;
    });

    // Wait up to 15 seconds for /api/health to become ready
    const startTime = Date.now();
    while (Date.now() - startTime < 15000) {
      await new Promise((r) => setTimeout(r, 600));
      const check = await checkWhatsAppHealth(800);
      if (check.ok) {
        console.log('[WhatsAppService] WhatsApp daemon successfully verified online!');
        isStarting = false;
        broadcastWhatsAppStatus({ running: true, port: PORT, pid: activeChild?.pid || null });
        return { running: true, port: PORT, pid: activeChild.pid };
      }
    }

    console.warn('[WhatsAppService] Daemon started but healthcheck timed out.');
    isStarting = false;
    return { running: false, error: 'healthcheck_timeout' };
  } catch (e) {
    console.error('[WhatsAppService] Failed to start service:', e);
    isStarting = false;
    return { running: false, error: e.message };
  }
}

async function stopWhatsAppService() {
  console.log('[WhatsAppService] Stopping WhatsApp daemon...');

  // 1. Send graceful shutdown request to daemon if responsive
  try {
    await requestWhatsApp('/api/shutdown', 'POST');
    await new Promise((r) => setTimeout(r, 300));
  } catch {}

  // 2. Kill spawned activeChild process
  if (activeChild) {
    const pid = activeChild.pid;
    console.log('[WhatsAppService] Terminating activeChild PID:', pid);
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

  // 3. Proactively clean up any lingering process on port 3001
  if (process.platform === 'win32') {
    try {
      const netstatOutput = execSync('netstat -ano', { encoding: 'utf8' });
      const lines = netstatOutput.split('\n');
      for (const line of lines) {
        if (line.includes(':3001') && line.includes('LISTENING')) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0' && pid !== String(process.pid)) {
            console.log(`[WhatsAppService] Found lingering port 3001 process (PID ${pid}), terminating...`);
            try {
              execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
            } catch {}
          }
        }
      }
    } catch {}
  }

  broadcastWhatsAppStatus({ running: false, port: PORT, pid: null });
  return { stopped: true };
}

function requestWhatsApp(apiPath, method = 'GET', body = null) {
  return new Promise((resolve) => {
    const postData = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path: apiPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {}),
        },
        timeout: 10000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(raw) });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: raw });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'WhatsApp engine request timeout' });
    });

    req.on('error', (err) => {
      resolve({ ok: false, error: err.message });
    });

    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

async function resolveChatJid(target) {
  if (!target) return null;
  const str = String(target).trim();
  if (str.includes('@s.whatsapp.net') || str.includes('@g.us') || str.includes('@lid')) {
    return str;
  }
  // Try finding contact by query
  const res = await requestWhatsApp(`/api/contacts/search?q=${encodeURIComponent(str)}`);
  if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
    const first = res.data[0];
    return first.jid || first.id || null;
  }
  // If digits only, append @s.whatsapp.net
  const digits = str.replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits}@s.whatsapp.net`;
  }
  return null;
}

function installWhatsAppService({ ipcMain, app, getMainWindow }) {
  if (getMainWindow) getMainWindowRef = getMainWindow;
  if (ipcMain) {
    ipcMain.handle('whatsapp:get-status', async () => {
      const health = await checkWhatsAppHealth(1000);
      return {
        running: health.ok,
        port: PORT,
        pid: activeChild?.pid || null,
        details: health.data || null,
      };
    });

    ipcMain.handle('whatsapp:start', async () => {
      return await startWhatsAppService();
    });

    ipcMain.handle('whatsapp:stop', async () => {
      await stopWhatsAppService();
      return { stopped: true };
    });

    ipcMain.handle('whatsapp:restart', async () => {
      await stopWhatsAppService();
      await new Promise((r) => setTimeout(r, 800));
      return await startWhatsAppService();
    });

    // =========================================================================
    // PRIVATE ORVIX AGENT TOOLS (Exclusively for Orvix Desktop Agent)
    // =========================================================================

    // 1. Get / Search WhatsApp Contacts & Profiles
    ipcMain.handle('whatsapp:agent-get-contacts', async (_event, args = {}) => {
      try {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const limit = typeof args.limit === 'number' && args.limit > 0 ? args.limit : 20;

        let contacts = [];
        if (query) {
          const searchRes = await requestWhatsApp(`/api/contacts/search?q=${encodeURIComponent(query)}`);
          if (searchRes.ok && Array.isArray(searchRes.data)) {
            contacts = searchRes.data;
          }
        }
        if (contacts.length === 0) {
          const allRes = await requestWhatsApp('/api/contacts');
          if (allRes.ok && Array.isArray(allRes.data)) {
            contacts = query
              ? allRes.data.filter((c) => {
                  const q = query.toLowerCase();
                  return (c.name && c.name.toLowerCase().includes(q)) ||
                         (c.notify && c.notify.toLowerCase().includes(q)) ||
                         (c.phoneNumber && c.phoneNumber.includes(query.replace(/\D/g, ''))) ||
                         (c.jid && c.jid.toLowerCase().includes(q));
                })
              : allRes.data;
          }
        }

        const sliced = contacts.slice(0, limit);
        const enriched = await Promise.all(
          sliced.map(async (c) => {
            const jid = c.jid || c.id || '';
            let about = c.status || null;
            if (!about && jid && !jid.endsWith('@g.us')) {
              const aboutRes = await requestWhatsApp(`/api/contacts/about/${encodeURIComponent(jid)}`);
              if (aboutRes.ok && aboutRes.data?.about) {
                about = aboutRes.data.about;
              }
            }
            return {
              name: c.name || c.notify || 'Unknown',
              phoneNumber: c.phoneNumber || (jid.includes('@') ? jid.split('@')[0] : jid),
              jid,
              isGroup: jid.endsWith('@g.us'),
              about: about || undefined,
            };
          })
        );

        return {
          status: 'ok',
          count: enriched.length,
          contacts: enriched,
        };
      } catch (err) {
        return { status: 'error', message: err?.message || 'Failed to fetch contacts' };
      }
    });

    // 2. List Recent Active Chats
    ipcMain.handle('whatsapp:agent-list-chats', async (_event, args = {}) => {
      try {
        const filter = args.filter || 'all';
        const limit = typeof args.limit === 'number' && args.limit > 0 ? args.limit : 15;

        const res = await requestWhatsApp('/api/chats');
        if (!res.ok || !Array.isArray(res.data)) {
          return { status: 'ok', count: 0, chats: [] };
        }

        let list = res.data;
        if (filter === 'unread_only') {
          list = list.filter((c) => (c.unreadCount || 0) > 0);
        } else if (filter === 'groups_only') {
          list = list.filter((c) => (c.jid || c.id || '').endsWith('@g.us'));
        } else if (filter === 'direct_only') {
          list = list.filter((c) => {
            const jid = c.jid || c.id || '';
            return !jid.endsWith('@g.us') && !jid.endsWith('@broadcast');
          });
        }

        const formatted = list.slice(0, limit).map((c) => {
          const jid = c.jid || c.id || '';
          return {
            name: c.name || (jid.endsWith('@g.us') ? 'Group Chat' : jid.split('@')[0]),
            jid,
            unreadCount: c.unreadCount || 0,
            lastMessage: c.lastMessage || '(media or empty)',
            timestamp: c.conversationTimestamp ? new Date(c.conversationTimestamp * 1000).toLocaleTimeString() : undefined,
            isGroup: jid.endsWith('@g.us'),
          };
        });

        return { status: 'ok', count: formatted.length, chats: formatted };
      } catch (err) {
        return { status: 'error', message: err?.message || 'Failed to list chats' };
      }
    });

    // 3. Read Messages from Contact or Group
    ipcMain.handle('whatsapp:agent-read-messages', async (_event, args = {}) => {
      try {
        const chatId = args.chatId;
        if (!chatId) {
          return { status: 'error', message: 'chatId is required (provide contact name, phone, or JID)' };
        }

        const resolvedJid = await resolveChatJid(chatId);
        if (!resolvedJid) {
          return { status: 'error', message: `Could not resolve contact or chat matching "${chatId}"` };
        }

        const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 50) : 15;
        const res = await requestWhatsApp(`/api/messages/${encodeURIComponent(resolvedJid)}?limit=${limit}`);
        if (!res.ok || !Array.isArray(res.data)) {
          return { status: 'ok', chatJid: resolvedJid, count: 0, messages: [] };
        }

        const formatted = res.data.map((m) => {
          const fromMe = Boolean(m.key?.fromMe);
          const senderName = fromMe ? 'You' : (m.pushName || 'Them');
          let text = '';
          if (m.message) {
            text = m.message.conversation ||
                   m.message.extendedTextMessage?.text ||
                   m.message.imageMessage?.caption ||
                   m.message.videoMessage?.caption ||
                   (m.message.imageMessage ? '[Photo]' : '') ||
                   (m.message.audioMessage ? '[Voice Note]' : '') ||
                   (m.message.documentMessage ? `[File: ${m.message.documentMessage.fileName || 'attachment'}]` : '') ||
                   '';
          }
          return {
            id: m.key?.id,
            fromMe,
            sender: senderName,
            text,
            timestamp: m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleTimeString() : undefined,
          };
        }).filter((m) => m.text !== '');

        return {
          status: 'ok',
          chatJid: resolvedJid,
          count: formatted.length,
          messages: formatted,
        };
      } catch (err) {
        return { status: 'error', message: err?.message || 'Failed to read messages' };
      }
    });

    // 4. Send Message via Anti-Ban Queue
    ipcMain.handle('whatsapp:agent-send-message', async (_event, args = {}) => {
      try {
        const { to, message, quotedMessageId } = args;
        if (!to || !message) {
          return { status: 'error', message: 'Both "to" and "message" are required.' };
        }

        const resolvedJid = await resolveChatJid(to);
        if (!resolvedJid) {
          return { status: 'error', message: `Could not resolve recipient "${to}" to a valid WhatsApp contact or number.` };
        }

        const res = await requestWhatsApp('/api/send', 'POST', {
          jid: resolvedJid,
          text: String(message),
          quotedMessage: quotedMessageId ? { id: quotedMessageId } : undefined,
        });

        if (!res.ok) {
          return { status: 'error', message: res.data?.error || 'WhatsApp message send failed' };
        }

        return {
          status: 'ok',
          sentTo: resolvedJid,
          messagePreview: message.length > 60 ? `${message.slice(0, 60)}...` : message,
          dispatchedAt: new Date().toLocaleTimeString(),
        };
      } catch (err) {
        return { status: 'error', message: err?.message || 'Failed to send WhatsApp message' };
      }
    });

    // 5. Search Message History
    ipcMain.handle('whatsapp:agent-search-history', async (_event, args = {}) => {
      try {
        const query = typeof args.query === 'string' ? args.query.toLowerCase().trim() : '';
        if (!query) return { status: 'ok', count: 0, results: [] };

        const limit = typeof args.limit === 'number' && args.limit > 0 ? args.limit : 10;
        let targetJid = null;
        if (args.chatId) {
          targetJid = await resolveChatJid(args.chatId);
        }

        // Fetch recent chats to inspect messages
        const chatsRes = await requestWhatsApp('/api/chats');
        const chats = chatsRes.ok && Array.isArray(chatsRes.data) ? chatsRes.data : [];
        const matched = [];

        const chatsToInspect = targetJid
          ? [{ jid: targetJid }]
          : chats.slice(0, 8);

        for (const chat of chatsToInspect) {
          const jid = chat.jid || chat.id;
          if (!jid) continue;
          const msgRes = await requestWhatsApp(`/api/messages/${encodeURIComponent(jid)}?limit=40`);
          if (msgRes.ok && Array.isArray(msgRes.data)) {
            for (const m of msgRes.data) {
              const text = m.message?.conversation ||
                           m.message?.extendedTextMessage?.text ||
                           m.message?.imageMessage?.caption || '';
              if (text && text.toLowerCase().includes(query)) {
                matched.push({
                  chatJid: jid,
                  sender: m.key?.fromMe ? 'You' : (m.pushName || 'Contact'),
                  text,
                  timestamp: m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleString() : undefined,
                });
                if (matched.length >= limit) break;
              }
            }
          }
          if (matched.length >= limit) break;
        }

        return { status: 'ok', count: matched.length, results: matched };
      } catch (err) {
        return { status: 'error', message: err?.message || 'Failed to search messages' };
      }
    });
  }

  if (app) {
    app.on('before-quit', () => {
      stopWhatsAppService();
    });
  }
}

module.exports = {
  checkWhatsAppHealth,
  startWhatsAppService,
  stopWhatsAppService,
  installWhatsAppService,
};
