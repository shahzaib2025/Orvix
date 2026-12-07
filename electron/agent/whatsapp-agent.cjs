/**
 * WhatsApp Integration for Orvix Agent
 * Connects Orvix Desktop Agent (OpenCode) to the local WhatsApp daemon.
 * Strictly for desktop Agent only (completely isolated from voice models).
 */

const http = require('node:http');

const PORT = 3001;
const HOST = '127.0.0.1';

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
      resolve({ ok: false, error: 'WhatsApp daemon request timed out' });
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

let ephemeralAgentSession = false;
let autoTeardownTimer = null;

async function checkHealth(timeoutMs = 1200) {
  const res = await requestWhatsApp('/api/health');
  return res.ok;
}

/**
 * Ensures the WhatsApp service is online and ready for the Agent.
 * If offline, it spins up the service on-demand and mutes autonomous background bots.
 */
async function ensureWhatsAppReady() {
  if (autoTeardownTimer) {
    clearTimeout(autoTeardownTimer);
    autoTeardownTimer = null;
  }

  const isAlive = await checkHealth(1000);
  if (isAlive) {
    // Service is already alive. Ensure background bots are muted during agent command
    await requestWhatsApp('/api/settings/global-mode', 'POST', { globalMode: 'silent' }).catch(() => {});
    return { ok: true, wasOffline: false };
  }

  // Service is OFF: Agent spins it up on demand
  console.log('[WhatsAppAgent] WhatsApp daemon is OFF. Agent spinning up WhatsApp service on demand...');
  ephemeralAgentSession = true;

  const { startWhatsAppService } = require('../whatsapp-service.cjs');
  const startRes = await startWhatsAppService();
  if (!startRes.running) {
    ephemeralAgentSession = false;
    throw new Error('Could not start WhatsApp daemon: ' + (startRes.error || 'timeout'));
  }

  // Await connection readiness (poll up to 15s)
  const startTime = Date.now();
  while (Date.now() - startTime < 15000) {
    await new Promise((r) => setTimeout(r, 600));
    const statusRes = await requestWhatsApp('/api/status');
    if (statusRes.ok) {
      break;
    }
  }

  // Mute autonomous background bots so they don't fire during the agent's work
  await requestWhatsApp('/api/settings/global-mode', 'POST', { globalMode: 'silent' }).catch(() => {});

  console.log('[WhatsAppAgent] On-demand WhatsApp daemon ready (Agent Session active).');
  return { ok: true, wasOffline: true };
}

function scheduleAutoTeardown(idleMs = 30000) {
  if (!ephemeralAgentSession) return;
  if (autoTeardownTimer) clearTimeout(autoTeardownTimer);
  autoTeardownTimer = setTimeout(async () => {
    await shutdownEphemeralWhatsApp();
  }, idleMs);
}

async function shutdownEphemeralWhatsApp() {
  if (autoTeardownTimer) {
    clearTimeout(autoTeardownTimer);
    autoTeardownTimer = null;
  }
  if (!ephemeralAgentSession) return;
  ephemeralAgentSession = false;
  console.log('[WhatsAppAgent] Agent task completed. Tearing down WhatsApp service to 0% CPU...');
  try {
    const { stopWhatsAppService } = require('../whatsapp-service.cjs');
    await stopWhatsAppService();
  } catch (e) {
    console.warn('[WhatsAppAgent] Error during ephemeral shutdown:', e.message);
  }
}

async function resolveChatJid(target) {
  if (!target) return null;
  const str = String(target).trim();
  if (str.includes('@s.whatsapp.net') || str.includes('@g.us') || str.includes('@lid')) {
    return str;
  }
  // Try searching contact
  const res = await requestWhatsApp(`/api/contacts/search?q=${encodeURIComponent(str)}`);
  if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
    const first = res.data[0];
    return first.jid || first.id || null;
  }
  // If digits only
  const digits = str.replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits}@s.whatsapp.net`;
  }
  return null;
}

/**
 * Searches WhatsApp contacts, returns names, phone numbers, JIDs, and status/about
 */
async function getWhatsAppContacts({ query = '', limit = 20 } = {}) {
  await ensureWhatsAppReady();
  try {
    const maxResults = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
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

    const sliced = contacts.slice(0, maxResults);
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

    scheduleAutoTeardown();
    return {
      success: true,
      count: enriched.length,
      contacts: enriched,
    };
  } catch (err) {
    scheduleAutoTeardown();
    throw err;
  }
}

/**
 * Lists recent WhatsApp conversations and unread counts
 */
async function listWhatsAppChats({ filter = 'all', limit = 15 } = {}) {
  await ensureWhatsAppReady();
  try {
    const maxResults = Math.min(Math.max(parseInt(limit, 10) || 15, 1), 50);
    const res = await requestWhatsApp('/api/chats');
    if (!res.ok || !Array.isArray(res.data)) {
      scheduleAutoTeardown();
      return { success: false, error: 'Could not fetch chats from WhatsApp daemon. Make sure daemon is running.' };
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

    const formatted = list.slice(0, maxResults).map((c) => {
      const jid = c.jid || c.id || '';
      return {
        name: c.name || (jid.endsWith('@g.us') ? 'Group Chat' : jid.split('@')[0]),
        jid,
        unreadCount: c.unreadCount || 0,
        lastMessage: c.lastMessage || '(media or empty)',
        timestamp: c.conversationTimestamp ? new Date(c.conversationTimestamp * 1000).toLocaleString() : undefined,
        isGroup: jid.endsWith('@g.us'),
      };
    });

    scheduleAutoTeardown();
    return {
      success: true,
      count: formatted.length,
      chats: formatted,
    };
  } catch (err) {
    scheduleAutoTeardown();
    throw err;
  }
}

/**
 * Reads conversation messages from a specific WhatsApp contact or group
 */
async function readWhatsAppMessages({ chat_id, limit = 15, unread_only = false } = {}) {
  await ensureWhatsAppReady();
  try {
    if (!chat_id) {
      scheduleAutoTeardown();
      return { success: false, error: 'chat_id is required (contact name, phone number, or JID).' };
    }

    const resolvedJid = await resolveChatJid(chat_id);
    if (!resolvedJid) {
      scheduleAutoTeardown();
      return { success: false, error: `Could not find a contact or chat matching "${chat_id}".` };
    }

    const maxResults = Math.min(Math.max(parseInt(limit, 10) || 15, 1), 50);
    const res = await requestWhatsApp(`/api/messages/${encodeURIComponent(resolvedJid)}?limit=${maxResults}`);
    if (!res.ok || !Array.isArray(res.data)) {
      scheduleAutoTeardown();
      return { success: true, chatJid: resolvedJid, count: 0, messages: [] };
    }

    const formatted = res.data.map((m) => {
      const fromMe = Boolean(m.key?.fromMe);
      const sender = fromMe ? 'You' : (m.pushName || 'Them');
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
        sender,
        text,
        timestamp: m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleString() : undefined,
      };
    }).filter((m) => m.text !== '');

    scheduleAutoTeardown();
    return {
      success: true,
      chatJid: resolvedJid,
      count: formatted.length,
      messages: formatted,
    };
  } catch (err) {
    scheduleAutoTeardown();
    throw err;
  }
}

/**
 * Sends a WhatsApp message via humanized anti-ban queue
 */
async function sendWhatsAppMessage({ to, message, quoted_message_id } = {}) {
  await ensureWhatsAppReady();
  try {
    if (!to || !message) {
      scheduleAutoTeardown();
      return { success: false, error: 'Both "to" and "message" are required.' };
    }

    const resolvedJid = await resolveChatJid(to);
    if (!resolvedJid) {
      scheduleAutoTeardown();
      return { success: false, error: `Could not resolve recipient "${to}" to a valid WhatsApp contact or number.` };
    }

    const res = await requestWhatsApp('/api/send', 'POST', {
      jid: resolvedJid,
      text: String(message),
      quotedMessage: quoted_message_id ? { id: quoted_message_id } : undefined,
    });

    scheduleAutoTeardown();
    if (!res.ok) {
      return { success: false, error: res.data?.error || 'WhatsApp message send failed' };
    }

    return {
      success: true,
      sentTo: resolvedJid,
      message,
      sentAt: new Date().toLocaleTimeString(),
    };
  } catch (err) {
    scheduleAutoTeardown();
    throw err;
  }
}

/**
 * Searches past message history for keywords
 */
async function searchWhatsAppHistory({ query = '', chat_id, limit = 10 } = {}) {
  await ensureWhatsAppReady();
  try {
    const q = String(query).toLowerCase().trim();
    if (!q) {
      scheduleAutoTeardown();
      return { success: true, count: 0, results: [] };
    }

    const maxResults = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 30);
    let targetJid = null;
    if (chat_id) {
      targetJid = await resolveChatJid(chat_id);
    }

    const chatsRes = await requestWhatsApp('/api/chats');
    const chats = chatsRes.ok && Array.isArray(chatsRes.data) ? chatsRes.data : [];
    const matched = [];

    const chatsToSearch = targetJid ? [{ jid: targetJid }] : chats.slice(0, 10);

    for (const chat of chatsToSearch) {
      const jid = chat.jid || chat.id;
      if (!jid) continue;
      const msgRes = await requestWhatsApp(`/api/messages/${encodeURIComponent(jid)}?limit=50`);
      if (msgRes.ok && Array.isArray(msgRes.data)) {
        for (const m of msgRes.data) {
          const text = m.message?.conversation ||
                       m.message?.extendedTextMessage?.text ||
                       m.message?.imageMessage?.caption || '';
          if (text && text.toLowerCase().includes(q)) {
            matched.push({
              chatJid: jid,
              sender: m.key?.fromMe ? 'You' : (m.pushName || 'Contact'),
              text,
              timestamp: m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleString() : undefined,
            });
            if (matched.length >= maxResults) break;
          }
        }
      }
      if (matched.length >= maxResults) break;
    }

    scheduleAutoTeardown();
    return {
      success: true,
      count: matched.length,
      results: matched,
    };
  } catch (err) {
    scheduleAutoTeardown();
    throw err;
  }
}

module.exports = {
  getWhatsAppContacts,
  listWhatsAppChats,
  readWhatsAppMessages,
  sendWhatsAppMessage,
  searchWhatsAppHistory,
  ensureWhatsAppReady,
  shutdownEphemeralWhatsApp,
  scheduleAutoTeardown,
};
