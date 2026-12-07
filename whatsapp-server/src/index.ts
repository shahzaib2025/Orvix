import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import express from 'express';
import cors from 'cors';
import http from 'http';
import { spawn, exec, execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { Server } from 'socket.io';
import { whatsapp, randomInt, jitterMs, randomTypingDelay } from './baileys/client';
import * as db from './store/db';
import { v4 as uuidv4 } from 'uuid';
import * as QRCode from 'qrcode';
import { allModes, getMode, getActiveLanguageStyle, buildLanguagePrompt, hasBengaliScript, correctLanguage } from './modes';
import { normalizeJid, extractText } from './modes/utils';
import { markReplied } from './modes';
import { queryAI, queryAIWithSearch, queryAIStream, buildSystemPrompt, buildProfileContext, buildMemoryContext, getModeTemperature, truncateWords, buildRehookPrompt, extractThinking } from './ai/provider';
import * as userProfile from './store/userProfile';
import * as sellerStore from './store/seller';
import * as cartRecovery from './store/cartRecovery';
import * as rehookStore from './store/rehook';
import * as chatStore from './store/chatStore';
import * as writingStyle from './store/writingStyle';
import * as contactNames from './store/contactNames';
import * as memoryStore from './store/memoryStore';
import * as dataAnalytics from './store/dataAnalytics';
import { extractFromConversation } from './ai/dataExtractor';
import { webSearch } from './ai/search';
import axios from 'axios';
import { createSession, runLoop, cancelSession, getSessionStatus, deleteSession, queryHybrid } from './pc/agentLoop';
import { closeBrowser } from './pc/browserController';
import { checkAITasks, runAITaskNow, testAITask, TASK_TEMPLATES } from './ai/taskRunner';
import { conversationQueue } from './baileys/conversationQueue';
import { DATA_DIR, SESSION_DIR, CONVERSATIONS_DIR } from './store/paths';
import { serveEmbedded } from './serveEmbedded';
import open from 'open';
import { registerReadOnlyBridge, modeCatalog } from './bridge/readOnlyBridge';

function loadBridgeConfig(): void {
  const candidates = [
    path.resolve(process.cwd(), '.orvix-whatsapp.bridge.env'),
    path.resolve(process.cwd(), '..', '.orvix-whatsapp.bridge.env'),
  ];
  const filePath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!filePath) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    const value = match[2].replace(/^("|')(.*)\1$/, '$2');
    process.env[match[1]] = value;
  }
}

loadBridgeConfig();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || /^http:\/\/localhost(:\d+)?$/.test(origin)) return callback(null, true);
      callback(null, false);
    },
    methods: ['GET', 'POST'],
  },
});

function emitSettingsUpdated(settings: Record<string, unknown>): void {
  io.emit('settings-updated', {
    theme: settings.theme,
    desktopNotifications: settings.desktopNotifications,
    aiPillEnabled: settings.aiPillEnabled,
  });
}

app.use(cors());
app.use(express.json({ limit: '50mb' }));
registerReadOnlyBridge(app, whatsapp, emitSettingsUpdated);

// Catch JSON parse errors from body-parser (e.g. socket.io polling frames leaking through)
app.use((err: any, req: any, res: any, next: any) => {
  if (err instanceof SyntaxError && 'body' in err && (err as any).type === 'entity.parse.failed') {
    console.error('[JSON Error] Bad request:', req.method, req.url, 'origin:', req.headers?.origin || 'unknown');
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
    req.on('end', () => console.error('[JSON Error] Body preview:', raw.slice(0, 300)));
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  next(err);
});

// Serve screenshot files for the web UI
const screenshotDir = path.join(os.tmpdir(), 'orvix-whatsapp-screenshots');
if (!fs.existsSync(screenshotDir)) {
  fs.mkdirSync(screenshotDir, { recursive: true });
}
app.use('/api/screenshots', express.static(screenshotDir));

const isProduction = process.env.NODE_ENV !== 'development';

// --- AI ACTIVITY BROADCAST ---
type AIPhase = 'thinking' | 'composing' | 'replying' | 'idle';
function emitAIState(phase: AIPhase, extra?: { jid?: string; label?: string; source?: string }) {
  try { io.emit('ai-activity', { phase, jid: extra?.jid, label: extra?.label, source: extra?.source, ts: Date.now() }); } catch {}
}

function truncateText(s: string, n = 80): string {
  if (!s) return '';
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function extractTextSimple(msg: any): string {
  if (!msg?.message) return '';
  const m = msg.message;
  return m.conversation
    || m.extendedTextMessage?.text
    || (m.imageMessage ? '📷 Photo' :
        m.videoMessage ? '🎥 Video' :
        m.audioMessage ? '🎵 Audio' :
        m.documentMessage ? (m.documentMessage.fileName || '📄 Document') :
        m.stickerMessage ? 'Sticker' : '(media)');
}

io.on('connection', async (socket) => {
  socket.emit('status', whatsapp.status);
  if (whatsapp.qr) {
    let qrData = whatsapp.qr;
    if (!qrData.startsWith('data:')) {
      try {
        qrData = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });
      } catch (e) { console.error('[Server] QR conversion error:', e); }
    }
    socket.emit('qr', qrData);
  }
  if (whatsapp.contacts.length) socket.emit('contacts', whatsapp.contacts);
  if (whatsapp.chats.length) socket.emit('chats', whatsapp.chats);
  if (whatsapp.groups.length) socket.emit('groups', whatsapp.groups);

  // Relay: when any client reports that modes changed (e.g. after toggling
  // Seller from /seller), rebroadcast to all connected clients so other
  // tabs/pages stay in sync.
  socket.on('modes-updated', (modes: any) => {
    try { io.emit('modes-updated', modes); } catch {}
  });

  socket.on('disconnect-session', async () => {
    try {
      await whatsapp.disconnect();
    } catch (e) {
      console.warn('[Server] Error on disconnect-session:', e);
    }
  });
});

whatsapp.on('status', (s: string) => io.emit('status', s));
whatsapp.on('qr', (q: string) => io.emit('qr', q));
whatsapp.on('pairing-code', (code: string) => io.emit('pairing-code', code));
whatsapp.on('contacts', (list: any[]) => io.emit('contacts', list));
whatsapp.on('chats', (list: any[]) => io.emit('chats', list));
whatsapp.on('groups', (list: any[]) => io.emit('groups', list));
whatsapp.on('message', (msg: any) => {
  io.emit('message', msg);
  // Emit 'sent' status only for outgoing messages echoed back by Baileys
  if (msg.key?.fromMe && !msg._ai) {
    io.emit('message-update', { key: msg.key, update: { status: 'sent', messageTimestamp: msg.messageTimestamp } });
  }
  // Desktop notification payload (also for self-messages when selfChatTest is on)
  try {
    const liveSettings = db.getSettings();
    const isFromOther = !msg.key?.fromMe;
    const isSelfTest = !!msg.key?.fromMe && !!liveSettings.selfChatTest;
    if (isFromOther || isSelfTest) {
      const jid = msg.key?.remoteJid || '';
      const pushName = isFromOther
        ? (msg.pushName || msg.key?.participant?.split('@')[0] || 'Unknown')
        : 'You (self-test)';
      const text =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        (msg.message?.imageMessage ? '📷 Photo' :
         msg.message?.videoMessage ? '🎥 Video' :
         msg.message?.audioMessage ? '🎵 Audio' :
         msg.message?.documentMessage ? '📄 Document' :
         msg.message?.stickerMessage ? 'Sticker' :
         'New message');
      io.emit('desktop-notify', { jid, pushName, text: truncateText(text, 80) });
    }
  } catch (e) {
    console.error('[Server] desktop-notify emit error:', e);
  }
  runModesOnMessage(msg).catch((e) => {
    console.error('[Server] runModesOnMessage error:', e);
  });
});

whatsapp.on('group-participants', (update: any) => {
  runModesOnGroup(update);
});

whatsapp.on('message-update', (update: any) => {
  io.emit('message-update', update);
});

whatsapp.on('presence', (update: any) => {
  io.emit('presence', update);
});

// --- HISTORY BACKFILL STATE ---
const backfillState = new Map<string, {
  running: boolean;
  totalFetched: number;
  batchCount: number;
  pageLimit: number;
}>();

function getBackfillState(jid: string) {
  let state = backfillState.get(jid);
  if (!state) {
    state = { running: false, totalFetched: 0, batchCount: 0, pageLimit: 100 };
    backfillState.set(jid, state);
  }
  return state;
}

async function backfillGroupHistory(jid: string): Promise<number> {
  const state = getBackfillState(jid);
  if (state.running) {
    console.log(`[Backfill] Already running for ${jid}, fetched ${state.totalFetched} so far`);
    return state.totalFetched;
  }
  state.running = true;
  state.totalFetched = 0;
  state.batchCount = 0;

  // Track per-batch: deferred messages + a promise that resolves when batch settles
  let deferredMessages: any[] = [];
  let settleTimer: NodeJS.Timeout | null = null;
  let batchSettled: ((size: number) => void) | null = null;

  const historyHandler = (msg: any) => {
    const msgJid = msg.key?.remoteJid;
    if (!msgJid) return;
    if (normalizeJid(msgJid) !== normalizeJid(jid)) return;

    deferredMessages.push(msg);
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const batch = deferredMessages;
      deferredMessages = [];
      settleTimer = null;

      if (batch.length === 0) {
        if (batchSettled) { batchSettled(0); batchSettled = null; }
        return;
      }

      state.totalFetched += batch.length;
      state.batchCount++;

      let groupName = jid;
      try {
        const group = whatsapp.groups.find((g: any) => normalizeJid(g.jid) === normalizeJid(jid));
        if (group) groupName = group.name || group.subject || jid;
      } catch {}
      for (const hm of batch) {
        try { memoryStore.archiveMessage(jid, groupName, hm, 50000); } catch (e) { console.error('[Backfill] Archive error:', e); }
      }

      io.emit('history-backfill:progress', { jid, totalFetched: state.totalFetched, batchCount: state.batchCount, lastBatchSize: batch.length });

      if (batchSettled) { batchSettled(batch.length); batchSettled = null; }
    }, 2000);
  };

  whatsapp.on('history-message', historyHandler);

  try {
    const maxPages = state.pageLimit;

    for (let page = 0; page < maxPages; page++) {
      if (!state.running) break;

      // Try to find an anchor from the memory archive first
      let anchorKey: any = undefined;
      let anchorTs: number | undefined = undefined;
      try {
        const archive = memoryStore.getArchive(jid, 500, 0);
        if (archive && archive.messages && archive.messages.length > 0) {
          const oldestInArchive = archive.messages[archive.messages.length - 1];
          anchorTs = oldestInArchive.timestamp;
          const anchorFromMe = oldestInArchive.senderJid === whatsapp.userJid;
          anchorKey = { id: oldestInArchive.id, remoteJid: jid, fromMe: anchorFromMe };
        }
      } catch {}

      const result = await whatsapp.fetchChatHistory(jid, anchorKey, anchorTs);
      if (!result) {
        console.log(`[Backfill] fetchChatHistory returned null for ${jid}, stopping`);
        break;
      }

      const batchSize = await new Promise<number>((resolve) => {
        const maxWait = setTimeout(() => { resolve(0); }, 45000);
        batchSettled = (size: number) => {
          clearTimeout(maxWait);
          resolve(size);
        };
      });

      if (batchSize === 0) {
        const msg = state.totalFetched === 0
          ? `Phone did not respond within 45s (may not support on-demand history sync)`
          : `No more messages after ${state.totalFetched} fetched`;
        console.log(`[Backfill] ${msg} for ${jid} (page ${page + 1})`);
        break;
      }
    }
  } catch (e: any) {
    console.error(`[Backfill] Error for ${jid}:`, e.message || e);
    io.emit('history-backfill:error', { jid, error: e.message || 'Unknown error' });
  } finally {
    whatsapp.off('history-message', historyHandler);
    state.running = false;
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    io.emit('history-backfill:done', { jid, totalFetched: state.totalFetched });
  }

  return state.totalFetched;
}

// --- MODE ENGINE ---
type ModeSendOptions = { delayMs?: number; showComposing?: boolean; quoted?: any };

async function executeModeAction(
  result: any,
  msg?: any,
  sendOpts?: ModeSendOptions
): Promise<string | null> {
  if (!result || !whatsapp.sock) return null;
  const opts: ModeSendOptions = { showComposing: false, delayMs: 0, ...sendOpts };

  const doSend = (jid: string, content: any) =>
    whatsapp.sendMessageQueued(jid, content, opts);

  switch (result.action) {
    case 'reply':
      if (result.message) {
        const jid = result.to || result.notifyJid || msg?.key?.remoteJid;
        if (!jid) return null;
        try {
          // Quote the original message so the reply shows as threaded in WhatsApp (fallback unquoted if quoting fails, e.g. self-chat)
          let sent: any;
          try {
            sent = await whatsapp.sendMessageQueued(jid, { text: result.message }, { ...opts, quoted: msg });
          } catch (quoteErr: any) {
            console.warn('[Mode] Reply with quoted failed, retrying unquoted:', quoteErr?.message || quoteErr);
            sent = await whatsapp.sendMessageQueued(jid, { text: result.message }, { ...opts, quoted: undefined });
          }
          if (sent?.key?.id) {
            markReplied(sent.key.id);
            const newCount = db.incrementAiReplies();
            try { io.emit('ai-reply', { count: newCount }); } catch {}
            // Track outbound for rehook (DM only, not groups)
            if (!jid.endsWith('@g.us')) {
              rehookStore.trackOutbound(jid).catch((e: any) => console.error('[Rehook] trackOutbound error:', e));
            }
            // Emit message event so AI response appears in UI
            try {
              io.emit('message', {
                key: { remoteJid: jid, id: sent.key.id, fromMe: true },
                message: { conversation: result.message },
                messageTimestamp: Math.floor(Date.now() / 1000),
                _ai: true,
              });
            } catch {}
            return sent.key.id;
          }
          return null;
        } catch (e: any) {
          console.error('[Mode] Reply send failed for JID "' + jid + '":', e.message || e);
        }
      }
      return null;
    case 'notify':
      if (result.message && result.notifyJid) {
        try {
          const sent = await doSend(result.notifyJid, { text: result.message });
          if (sent?.key?.id) {
            try {
              io.emit('message', {
                key: { remoteJid: result.notifyJid, id: sent.key.id, fromMe: true },
                message: { conversation: result.message },
                messageTimestamp: Math.floor(Date.now() / 1000),
                _ai: true,
              });
            } catch {}
          }
        } catch (e: any) {
          console.error('[Mode] Notify send failed:', e);
          io.emit('alert-error', { notifyJid: result.notifyJid, error: e.message || 'Send failed', timestamp: new Date() });
        }
      }
      return null;
    case 'greet':
      if (result.message && result.to) {
        try {
          const sent = await doSend(result.to, { text: result.message });
          if (sent?.key?.id) {
            try {
              io.emit('message', {
                key: { remoteJid: result.to, id: sent.key.id, fromMe: true },
                message: { conversation: result.message },
                messageTimestamp: Math.floor(Date.now() / 1000),
                _ai: true,
              });
            } catch {}
          }
        } catch (e) { console.error('[Mode] Greet send failed:', e); }
      }
      return null;
    case 'delete':
      if (result.to && result.msgKey) {
        try {
          await doSend(result.to, { delete: result.msgKey });
        } catch (e) { console.error('[Mode] Delete failed:', e); }
      }
      return null;
  }
  return null;
}

async function runModesOnMessage(msg: any) {
  const settings = db.getSettings();
  if (settings.globalMode === 'silent') return;
  const jid = msg.key?.remoteJid || '';
  if (!jid) return;

  // Anti-Ban Blacklist Guard: Never run AI modes or auto-replies for opted-out contacts
  if (db.isBlacklisted(normalizeJid(jid))) {
    return;
  }

  // Silent Historian: archive BEFORE the group reply toggle (archiving is not replying)
  if (jid.endsWith('@g.us') && !msg.key?.fromMe) {
    try {
      const modes = db.getModes();
      const historianCfg = modes.find(m => m.id === 'silent-historian');
      if (historianCfg?.enabled) {
        const watchedJids: string[] = (historianCfg.config.watchedGroups || []).map(normalizeJid);
        const normJid = normalizeJid(jid);
        if (watchedJids.length === 0 || watchedJids.some(w => w === normJid)) {
          let groupName = jid;
          const group = whatsapp.groups.find((g: any) => normalizeJid(g.jid) === normJid);
          if (group) groupName = group.name || group.subject || jid;
          const maxMessages = typeof historianCfg.config.maxMessages === 'number' ? historianCfg.config.maxMessages : 50000;
          memoryStore.archiveMessage(jid, groupName, msg, maxMessages);
        }
      }
    } catch (e) {
      console.error('[Silent Historian] Pre-check archive error:', e);
    }
  }

  if (jid.endsWith('@g.us')) {
    const groupReplies = db.getGroupReplies();
    if (groupReplies[jid] === false) return;
  }
  const rules = db.getAutoReplyRules();

  // Auto-enable Game Mode on !play / !games command
  const cmdText = extractText(msg);
  if (cmdText && /^!(?:play|games)\b/i.test(cmdText)) {
    const allModes = db.getModes();
    const gmCfg = allModes.find(m => m.id === 'game');
    if (gmCfg && !gmCfg.enabled) {
      try {
        await db.updateMode('game', { ...gmCfg, enabled: true });
        io.emit('modes-updated', db.getModes());
        console.log('[Game] Auto-enabled Game Mode via !play command');
      } catch (e) {
        console.error('[Game] Failed to auto-enable Game Mode:', e);
      }
    }
  }

  const modes = db.getModes();
  const sock = whatsapp.sock;
  if (!sock) return;

  // Process AI mode handlers sequentially per conversation to prevent AI confusion
  // when multiple users message at the same time
  await conversationQueue.enqueue(jid, async () => {



    for (const modeCfg of modes) {
    if (!modeCfg.enabled) continue;
    const handler = getMode(modeCfg.id);
    if (!handler?.onMessage) continue;

    try {
      emitAIState('thinking', { jid, source: modeCfg.id });
      const result = await handler.onMessage({
        msg, sock, config: modeCfg.config, settings, autoreplyRules: rules,
      });

      if (!result) {
        emitAIState('idle', { jid, source: modeCfg.id });
        continue;
      }

      if (result.action === 'block') {
        console.log(`[Mode] Blocked message from ${msg.key.remoteJid}`);
        emitAIState('idle', { jid, source: modeCfg.id });
        break;
      }

      console.log(`[Mode] ${getMode(modeCfg.id)?.name || modeCfg.id} → ${result.action}`);

      // Compute delay parameters
      const wordCount = (result.message || '').split(/\s+/).filter(Boolean).length;
      const baseDelay = settings.delayMode === 'fixed'
        ? (settings.replyDelay || 5) * 1000
        : randomInt(
            Math.max(1, (settings.delayMin || 4)) * 1000,
            Math.max(2, (settings.delayMax || 7)) * 1000
          );
      const delayMs = settings.enableTypingEffect !== false
        ? Math.max(
            randomTypingDelay(wordCount || 5, settings.typingSpeed || 'normal'),
            jitterMs(baseDelay)
          )
        : jitterMs(baseDelay);

      const targetJid = result.to || result.notifyJid || msg?.key?.remoteJid;

      if (result.action === 'reply' || result.action === 'greet') {
        emitAIState('composing', { jid: targetJid, source: modeCfg.id, label: truncateText(result.message || '', 60) });
        // Queue handles composing → delay → send → paused with per-conversation gap
        await executeModeAction(result, msg, { delayMs, showComposing: true });
      } else {
        // notify / delete — send immediately
        await executeModeAction(result, msg, { delayMs: 0, showComposing: false });
      }

      if (msg.key?.id) markReplied(msg.key.id);
      if (result.action === 'reply' && result.to) markReplied(result.to + '_reply');
      if (result.action === 'reply') {
        io.emit('autoreply', {
          jid: msg.key.remoteJid,
          keyword: '(mode)',
          reply: result.message,
          timestamp: new Date(),
        });
      }
      if (result.action === 'notify') {
        io.emit('alert', {
          jid: msg.key.remoteJid,
          message: result.message,
          mode: modeCfg.id,
          timestamp: new Date(),
        });
      }
      emitAIState('idle', { jid: targetJid || jid, source: modeCfg.id });
      if (result.action !== 'notify') break;
    } catch (e) {
      console.error(`[Mode] Error in ${modeCfg.id}:`, e);
      emitAIState('idle', { jid, source: modeCfg.id });
    }
  }
  });
}

async function runModesOnGroup(update: any) {
  const settings = db.getSettings();
  const modes = db.getModes();
  const sock = whatsapp.sock;
  if (!sock) return;

  for (const modeCfg of modes) {
    if (!modeCfg.enabled) continue;
    const handler = getMode(modeCfg.id);
    if (!handler?.onGroupParticipants) continue;

    try {
      const result = await handler.onGroupParticipants({
        update, sock, config: modeCfg.config, settings,
      });
      if (result) {
        await executeModeAction(result);
        break;
      }
    } catch (e) {
      console.error(`[Mode] Error in ${modeCfg.id} (group):`, e);
    }
  }
}

// --- SCHEDULER LOOP ---
const sentScheduleKeys = new Set<string>();
const MAX_SCHEDULE_KEYS = 500;

// Assign each schedule a random minute offset (-5 to +5) so sends don't
// happen at exact clock boundaries, making the bot look less robotic.
const scheduleJitter = new Map<string, number>();

function getScheduleJitter(id: string): number {
  if (!scheduleJitter.has(id)) {
    scheduleJitter.set(id, randomInt(-15, 15));
  }
  return scheduleJitter.get(id)!;
}

function scheduleTimeMatches(scheduledTime: string, currentMinutes: number): boolean {
  // scheduledTime is "HH:MM"
  const [h, m] = scheduledTime.split(':').map(Number);
  const scheduledTotal = h * 60 + m;
  return currentMinutes >= scheduledTotal - 5 && currentMinutes <= scheduledTotal + 5;
}

async function checkSchedules() {
  const modes = db.getModes();
  const schedulerCfg = modes.find(m => m.id === 'scheduler');
  if (!schedulerCfg?.enabled) return;
  const schedules = db.getSchedules();
  if (schedules.length === 0) return;

  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const currentDay = now.getDay();

  // Clean old dedup keys (keep only keys from the current hour)
  if (sentScheduleKeys.size > MAX_SCHEDULE_KEYS) {
    sentScheduleKeys.clear();
  }

  for (const s of schedules) {
    if (!s.enabled) continue;
    if (s.days.length > 0 && !s.days.includes(currentDay)) continue;

    const jitterMin = getScheduleJitter(s.id || s.jid);
    if (!scheduleTimeMatches(s.time, currentMinutes + jitterMin)) continue;
    if (whatsapp.status !== 'connected') continue;

    // Dedup by schedule ID + day so crossing an hour boundary doesn't re-fire
    const dedupKey = `${s.id || s.jid}_${currentDay}`;
    if (sentScheduleKeys.has(dedupKey)) continue;

    // Stagger multiple pending schedules to avoid stacking
    const pendingCount = schedules.filter(sc => sc.enabled && !sentScheduleKeys.has(`${sc.id || sc.jid}_${currentDay}`)).length;
    if (pendingCount > 0) {
      await new Promise(r => setTimeout(r, randomInt(60000, 180000)));
    }

    sentScheduleKeys.add(dedupKey);

    try {
      // Random pre-send delay to further break robot patterns
      await new Promise(r => setTimeout(r, randomInt(2000, 8000)));
      await whatsapp.sendMessageQueued(s.jid, { text: s.message }, { showComposing: false, delayMs: randomInt(1000, 3000) });
      io.emit('scheduler-sent', { jid: s.jid, message: s.message, time: s.time });
    } catch (e) { console.error('[Scheduler] Send failed:', e); }
  }
}

setInterval(checkSchedules, 30000);

// --- AI TASKS LOOP ---
setInterval(() => {
  checkAITasks(whatsapp, io, whatsapp.messages);
}, 30000);

// --- CART RECOVERY LOOP ---
async function checkCartRecovery() {
  const sellerMode = db.getModes().find(m => m.id === 'seller');
  if (!sellerMode?.enabled) return;
  if (whatsapp.status !== 'connected') return;

  const carts = cartRecovery.listPendingCarts();
  if (carts.length === 0) return;

  const now = Date.now();
  const ONE_HOUR = 60 * 60 * 1000;

  for (const cart of carts) {
    const cartNormJid = normalizeJid(cart.customerJid);

    // Skip if customer has a pending order (awaiting final confirmation)
    if (sellerStore.getPendingOrder(cartNormJid)) {
      continue;
    }

    const orders = sellerStore.listOrders().filter(o =>
      normalizeJid(o.customerJid) === cartNormJid && o.status !== 'cancelled'
    );

    // If customer placed an order, remove from recovery entirely
    if (orders.length > 0) {
      cartRecovery.removePendingCart(cart.customerJid);
      continue;
    }

    if (!cart.recoverySentAt) {
      // ── Initial recovery (1 hour after cart creation) ──
      const createdAt = new Date(cart.createdAt).getTime();
      if (now - createdAt < ONE_HOUR) continue;

      const itemsStr = cart.items.map(i => i.name).join(', ');
      const message = [
        `👋 Hello ${cart.customerName || 'there'},`,
        '',
        `You were checking out *${itemsStr}* earlier but the order wasn't completed. Still interested?`,
        '',
        `Reply here to place your order or ask any questions — happy to help! 😊`,
      ].join('\n');

      try {
        const sendJid = resolveJid(cart.customerJid);
        await whatsapp.sendMessageQueued(sendJid, { text: message }, {
          showComposing: false,
          delayMs: randomInt(3000, 10000),
        });
        cartRecovery.markRecoverySent(cart.customerJid);
        console.log(`[CartRecovery] Sent initial recovery to ${sendJid}`);
      } catch (e) {
        console.error(`[CartRecovery] Send failed for ${cart.customerJid}:`, e);
      }
    } else {
      // ── Daily follow-up reminders (24h cooldown, max 3) ──
      const followUpCount = cart.followUpCount || 0;
      if (followUpCount >= 3) continue;

      const lastSendTime = new Date(cart.lastFollowUpAt || cart.recoverySentAt).getTime();
      const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
      if (now - lastSendTime < TWENTY_FOUR_HOURS) continue;

      const itemsStr = cart.items.map(i => i.name).join(', ');
      const message = [
        `👋 Hello ${cart.customerName || 'there'},`,
        '',
        `You were checking out *${itemsStr}* earlier but the order wasn't completed. Still interested?`,
        '',
        `Reply here to place your order or ask any questions — happy to help! 😊`,
      ].join('\n');

      try {
        const sendJid = resolveJid(cart.customerJid);
        await whatsapp.sendMessageQueued(sendJid, { text: message }, {
          showComposing: false,
          delayMs: randomInt(3000, 10000),
        });
        cartRecovery.markDailyFollowUpSent(cart.customerJid);
        console.log(`[CartRecovery] Sent daily follow-up #${followUpCount + 1} to ${sendJid}`);
      } catch (e) {
        console.error(`[CartRecovery] Follow-up send failed for ${cart.customerJid}:`, e);
      }
    }
  }
}

setInterval(checkCartRecovery, 60000);

// --- REHOOK LOOP ---
let rehookRunning = false;

async function checkRehooks() {
  if (rehookRunning) return;
  rehookRunning = true;
  try {
    const rehookMode = db.getModes().find(m => m.id === 'rehook');
    if (!rehookMode?.enabled) return;
    if (whatsapp.status !== 'connected') return;

    const cfg = rehookMode.config || {};
    const timeoutMinutes = Math.max(1, cfg.timeoutMinutes || 60);
    const maxFollowUps = Math.max(1, cfg.maxFollowUps || 3);
    const followUpIntervalMinutes = Math.max(1, cfg.followUpIntervalMinutes || 1440);
    const stopOnReply = cfg.stopOnReply !== false;
    const workingHoursOnly = cfg.workingHoursOnly === true;

    if (workingHoursOnly) {
      const settings = db.getSettings();
      const nowH = new Date();
      const currentMinutes = nowH.getHours() * 60 + nowH.getMinutes();
      const wh = settings.workingHours || { start: '09:00', end: '18:00' };
      const [startH, startM] = (wh.start || '09:00').split(':').map(Number);
      const [endH, endM] = (wh.end || '18:00').split(':').map(Number);
      const startMinutes = startH * 60 + startM;
      const endMinutes = endH * 60 + endM;
      if (currentMinutes < startMinutes || currentMinutes > endMinutes) return;
    }

    const list = rehookStore.listPendingRehooks();
    if (list.length === 0) return;
    const now = Date.now();

    for (const entry of list) {
      if (entry.stopped) continue;
      if (entry.rehookCount >= maxFollowUps) continue;

      // Skip if customer has a pending seller order (awaiting final confirmation)
      const entryNorm = normalizeJid(entry.customerJid);
      if (sellerStore.getPendingOrder(entryNorm)) continue;

      const lastInbound = new Date(entry.lastInboundAt).getTime();
      if (isNaN(lastInbound)) continue;

      const silenceMs = now - lastInbound;
      const timeoutMs = timeoutMinutes * 60 * 1000;
      if (silenceMs < timeoutMs) continue;

      if (stopOnReply) {
        const lastOutbound = new Date(entry.lastOutboundAt).getTime();
        if (!isNaN(lastOutbound) && lastInbound > lastOutbound) continue;
      }

      if (entry.lastRehookSentAt) {
        const lastRehook = new Date(entry.lastRehookSentAt).getTime();
        if (!isNaN(lastRehook)) {
          const intervalMs = followUpIntervalMinutes * 60 * 1000;
          if (now - lastRehook < intervalMs) continue;
        }
      }

      const sendJid = resolveJid(entry.customerJid);
      if (!sendJid) continue;

      let aiMessage = '';

      try {
        const settings = db.getSettings();
        const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
        const model = provider === 'ollama'
          ? (settings.aiModel || 'qwen2.5:0.5b')
          : provider === 'cerebras'
            ? (settings.aiModel || 'gpt-oss-120b')
            : provider === 'llm7'
              ? (settings.llm7Model || 'default')
              : (settings.aiModel || 'llama-3.1-8b-instant');
        const personalityMode = cfg.personalityOverride || settings.aiPersonalityMode || 'assistant';

        const recentMessages = whatsapp.getMessages(entry.conversationJid, 10);
        const msgs = [...recentMessages].reverse();
        const contextLines = msgs.map((m: any) => {
          const name = m.pushName || m.key?.participant?.split('@')[0] || 'Unknown';
          const txt =
            m.message?.conversation ||
            m.message?.extendedTextMessage?.text ||
            '';
          return txt ? `${name}: ${txt}` : null;
        }).filter(Boolean).join('\n');

        const isSeller = db.getModes().find(m => m.id === 'seller')?.enabled;
        const profile = userProfile.getProfile();
        const displayName = entry.customerName || 'this customer';

        const cfgPrompt = cfg.systemPrompt || '';
        const systemPrompt = buildRehookPrompt(personalityMode, profile, isSeller, cfgPrompt);

        const prompt = `The customer "${displayName}" went silent after this conversation:

${contextLines || '(no previous conversation context available)'}

Write a short follow-up message to re-engage them naturally.`;

        const effectiveApiKey = provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey;
        aiMessage = await queryAI(prompt, {
          provider,
          model,
          apiKey: effectiveApiKey,
          apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
          ollamaUrl: settings.aiOllamaUrl,
          systemPrompt,
          maxTokens: 256,
          temperature: getModeTemperature(personalityMode),
        });
      } catch (e: any) {
        console.error('[Rehook] AI error:', e.message || e);
      }

      if (!aiMessage || !aiMessage.trim()) {
        const fallbackMode = cfg.personalityOverride || db.getSettings().aiPersonalityMode || 'assistant';
        const fallbacks: Record<string, string> = {
          assistant: `Hi ${entry.customerName || 'there'}, just checking in — were you still interested? Let me know if you have any questions!`,
          friend: `Hey ${entry.customerName || 'there'}! Just checking in — how's everything going?`,
          clone: `Hey ${entry.customerName || 'there'}, just checking in. Let me know if you're still around.`,
        };
        aiMessage = fallbacks[fallbackMode] || fallbacks.assistant;
      }

      try {
        await whatsapp.sendMessageQueued(sendJid, { text: aiMessage.trim() }, {
          showComposing: true,
          delayMs: randomInt(3000, 8000),
        });
        await rehookStore.markRehookSent(entry.customerJid);
        io.emit('rehook-sent', { jid: entry.customerJid, name: entry.customerName, count: entry.rehookCount + 1 });
        console.log(`[Rehook] Sent follow-up #${entry.rehookCount + 1} to ${sendJid}`);
      } catch (e) {
        console.error(`[Rehook] Send failed for ${sendJid}:`, e);
      }
    }
  } finally {
    rehookRunning = false;
  }
}

setInterval(checkRehooks, 60000);

// --- CONVERSATION QUEUE MONITOR ---
setInterval(() => {
  const s = conversationQueue.stats;
  if (s.pending > 0 || s.processing) {
    console.log(`[ConvoQueue] pending=${s.pending} processing=${s.processing} total=${s.queued} ok=${s.processed} err=${s.errors} dropped=${s.dropped}`);
  }
}, 30000);

// --- API ROUTES ---
app.get('/api/status', async (_: any, res: any) => {
  let qr = whatsapp.qr;
  if (qr && !qr.startsWith('data:')) {
    try { qr = await QRCode.toDataURL(qr, { width: 300, margin: 2 }); } catch (e) { console.error('[Server] QR encode error:', e); }
  }
  res.json({ status: whatsapp.status, qr });
});

app.post('/api/connect', async (_: any, res: any) => {
  try {
    await whatsapp.connect();
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Connection failed' });
  }
});

app.post('/api/request-pairing-code', async (req: any, res: any) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    const code = await whatsapp.requestPairingCode(phone);
    res.json({ code });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Pairing code request failed' });
  }
});

app.post('/api/disconnect', async (_: any, res: any) => {
  try {
    await whatsapp.disconnect();
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Disconnect failed' });
  }
});

app.post('/api/logout', async (_: any, res: any) => {
  try {
    await whatsapp.logout();
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Logout failed' });
  }
});

app.post('/api/shutdown', async (_: any, res: any) => {
  console.log('[Server] Shutdown requested via /api/shutdown');
  try {
    await whatsapp.disconnect();
  } catch {}
  res.json({ success: true, message: 'Server shutting down' });
  setTimeout(() => {
    try {
      io.close();
      server.close();
    } catch {}
    process.exit(0);
  }, 200);
});

app.get('/api/contacts', (_: any, res: any) => {
  let contacts = whatsapp.contacts;
  if (contacts.length === 0 && whatsapp.messages.length > 0) {
    const map = new Map<string, any>();
    for (const msg of whatsapp.messages) {
      const jid = msg.key?.remoteJid;
      if (!jid) continue;
      // For group chats, the sender is in key.participant
      if (jid.endsWith('@g.us') && msg.key?.participant) {
        const p = msg.key.participant;
        if (!map.has(p)) {
          map.set(p, { jid: p, id: p, name: msg.pushName || '', notify: msg.pushName || '' });
        }
      } else if (!jid.endsWith('@g.us') && !jid.endsWith('@broadcast')) {
        if (!map.has(jid)) {
          map.set(jid, { jid, id: jid, name: msg.pushName || '', notify: msg.pushName || '' });
        }
      }
    }
    contacts = Array.from(map.values());
  }
  res.json(contacts);
});
app.get('/api/contacts/search', (req: any, res: any) => {
  res.json(whatsapp.findContact((req.query.q as string) || ''));
});
app.get('/api/contacts/about/:jid', async (req: any, res: any) => {
  try {
    const rawJid = decodeURIComponent(req.params.jid);
    const jid = whatsapp.resolveJid(rawJid);
    if (!whatsapp.sock) return res.json({ jid, about: null });
    const statusData = await (whatsapp.sock as any).fetchStatus(jid).catch(() => null);
    res.json({ jid, about: statusData?.status || null });
  } catch (err: any) {
    res.json({ about: null, error: err?.message });
  }
});
app.get('/api/chats', (_: any, res: any) => {
  const existing = new Map<string, any>();
  for (const c of whatsapp.chats) {
    const jid = c.jid || c.id;
    if (jid) existing.set(jid, c);
  }
  // Supplement missing conversations from messages
  if (whatsapp.messages.length > 0) {
    for (const msg of whatsapp.messages) {
      const jid = msg.key?.remoteJid;
      if (!jid) continue;
      const msgText = extractTextSimple(msg);
      const msgTs = msg.messageTimestamp || 0;
      if (existing.has(jid)) {
        const chat = existing.get(jid);
        if (msgTs >= (chat.conversationTimestamp || 0)) {
          chat.conversationTimestamp = msgTs;
          chat.lastMessage = msgText;
        }
      } else {
        existing.set(jid, {
          jid, id: jid,
          conversationTimestamp: msgTs,
          lastMessage: msgText,
          unreadCount: 0,
        });
      }
    }
  }
  const chats = Array.from(existing.values())
    .sort((a: any, b: any) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0));
  res.json(chats);
});

app.get('/api/messages/:jid', async (req: any, res: any) => {
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
  const offset = parseInt(req.query.offset as string) || 0;
  res.json(await whatsapp.getMessages(decodeURIComponent(req.params.jid), limit, offset));
});

app.post('/api/send', async (req: any, res: any) => {
  try {
    const { jid, text, quotedMessage, media } = req.body;
    if (!jid) return res.status(400).json({ error: 'jid required' });
    if (!text && !media) return res.status(400).json({ error: 'text or media required' });
    let content: any = {};
    if (media) {
      // Media message: { type: 'image'|'document', data: base64, mimetype, filename }
      if (media.type === 'image') {
        content = { image: Buffer.from(media.data, 'base64'), caption: text || '' };
      } else if (media.type === 'document') {
        content = { document: Buffer.from(media.data, 'base64'), mimetype: media.mimetype || 'application/octet-stream', fileName: media.filename || 'file' };
      } else if (media.type === 'audio') {
        content = { audio: Buffer.from(media.data, 'base64'), mimetype: media.mimetype || 'audio/ogg' };
      } else if (media.type === 'video') {
        content = { video: Buffer.from(media.data, 'base64'), caption: text || '' };
      } else {
        content = { text: text || '' };
      }
    } else {
      content = { text };
      if (quotedMessage) {
        content = {
          text,
          contextInfo: {
            stanzaId: quotedMessage.id,
            participant: quotedMessage.participant,
            quotedMessage: { conversation: quotedMessage.text },
          },
        };
      }
    }
    const result = await whatsapp.sendMessageQueued(jid, content, { showComposing: false, delayMs: 0 });
    res.json({
      success: true,
      id: result?.key?.id || null,
      timestamp: result?.messageTimestamp || Math.floor(Date.now() / 1000),
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// React to a message
app.post('/api/react', async (req: any, res: any) => {
  try {
    const { jid, messageId, participant, emoji, fromMe } = req.body;
    if (!jid || !messageId || !emoji) return res.status(400).json({ error: 'jid, messageId, and emoji required' });
    const msgKey = { id: messageId, participant, fromMe: fromMe === true };
    const result = await whatsapp.reactToMessage(jid, msgKey, emoji);
    res.json({ success: true, result });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Delete a message
app.post('/api/delete', async (req: any, res: any) => {
  try {
    const { jid, messageId, participant, forEveryone, fromMe } = req.body;
    if (!jid || !messageId) return res.status(400).json({ error: 'jid and messageId required' });
    const msgKey = { id: messageId, participant, fromMe: fromMe === true };
    await whatsapp.deleteMessage(jid, msgKey, forEveryone !== false);
    res.json({ success: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Forward a message
app.post('/api/forward', async (req: any, res: any) => {
  try {
    const { jid, originalJid, messageId, participant } = req.body;
    if (!jid || !messageId) return res.status(400).json({ error: 'jid and messageId required' });
    const msgKey = { id: messageId, remoteJid: originalJid, participant };
    const result = await whatsapp.forwardMessage(jid, msgKey);
    res.json({ success: true, id: result?.key?.id || null });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Profile picture
app.get('/api/profile-picture/:jid', async (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const url = await whatsapp.getProfilePicture(jid);
    if (url) res.json({ url });
    else res.status(404).json({ error: 'No profile picture' });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// Starred messages
const STARRED_FILE = path.join(DATA_DIR, 'starred.json');
function getStarred(): Record<string, string[]> {
  try { return JSON.parse(fs.readFileSync(STARRED_FILE, 'utf-8')); } catch { return {}; }
}
function saveStarred(data: Record<string, string[]>) {
  fs.writeFileSync(STARRED_FILE, JSON.stringify(data), 'utf-8');
}
app.get('/api/starred', (_: any, res: any) => res.json(getStarred()));
app.post('/api/starred', (req: any, res: any) => {
  const { jid, messageId, starred } = req.body;
  if (!jid || !messageId) return res.status(400).json({ error: 'jid and messageId required' });
  const data = getStarred();
  if (!data[jid]) data[jid] = [];
  if (starred) {
    if (!data[jid].includes(messageId)) data[jid].push(messageId);
  } else {
    data[jid] = data[jid].filter((id: string) => id !== messageId);
    if (data[jid].length === 0) delete data[jid];
  }
  saveStarred(data);
  res.json({ success: true });
});

// Generic file upload (base64 JSON)
app.post('/api/upload', (req: any, res: any) => {
  try {
    const { data, mimeType, filename: fname } = req.body || {};
    if (!data || typeof data !== 'string') return res.status(400).json({ error: 'data (base64 string) is required' });
    let mime = mimeType || 'application/octet-stream';
    let base64 = data;
    const m = /^data:([^;]+);base64,(.*)$/i.exec(data);
    if (m) { mime = m[1]; base64 = m[2]; }
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0) return res.status(400).json({ error: 'Empty data' });
    const MAX_BYTES = 15 * 1024 * 1024;
    if (buffer.length > MAX_BYTES) return res.status(400).json({ error: 'File too large (max 15 MB)' });
    const uploadDir = path.join(DATA_DIR, 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    const ext = path.extname(fname || 'file.bin') || '.bin';
    const filename = require('crypto').randomBytes(12).toString('hex') + ext;
    fs.writeFileSync(path.join(uploadDir, filename), buffer);
    res.json({ filename, url: '/api/uploads/' + filename, size: buffer.length, mimeType: mime });
  } catch (e: any) { res.status(400).json({ error: e.message || 'Upload failed' }); }
});
// Serve uploads
const uploadDir = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
app.use('/api/uploads', express.static(path.join(DATA_DIR, 'uploads')));

app.post('/api/read/:jid', async (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid) return res.status(400).json({ error: 'jid required' });
    const canonical = whatsapp.resolveJid(jid);
    const unreadMsgs = whatsapp.messages
      .filter((m: any) => {
        const rj = m.key?.remoteJid;
        if (!rj) return false;
        if (rj === jid || rj === canonical) return !m.key?.fromMe;
        try { return whatsapp.resolveJid(rj) === canonical && !m.key?.fromMe; } catch { return false; }
      })
      .slice(0, 10);
    const keys = unreadMsgs.map((m: any) => ({
      remoteJid: m.key.remoteJid,
      id: m.key.id,
      participant: m.key.participant,
    }));
    if (keys.length > 0) await whatsapp.readMessages(keys);
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/me', (_: any, res: any) => {
  let jid = whatsapp.userJid;
  let lidJid = whatsapp.lidJid;
  if (!jid || !lidJid) {
    try {
      const creds = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, 'creds.json'), 'utf-8'));
      if (!jid && creds?.me?.id) {
        const id = creds.me.id;
        jid = id.split(':')[0].split('@')[0] + '@' + id.split('@')[1];
      }
      if (!lidJid && creds?.me?.lid) {
        const lid = creds.me.lid;
        lidJid = lid.split(':')[0].split('@')[0] + '@' + lid.split('@')[1];
      }
    } catch {}
  }
  res.json({ jid, lidJid });
});

// Auto-reply rules
app.get('/api/autoreply', (_: any, res: any) => res.json(db.getAutoReplyRules()));
app.post('/api/autoreply', (req: any, res: any) => {
  const { keyword, reply, matchType } = req.body;
  if (!keyword || !reply) return res.status(400).json({ error: 'keyword and reply required' });
  res.json(db.addAutoReplyRule({
    id: uuidv4(), keyword, reply, matchType: matchType || 'contains', enabled: true, createdAt: new Date().toISOString(),
  }));
});
app.put('/api/autoreply/:id', (req: any, res: any) => {
  const rules = db.getAutoReplyRules().map((r: any) => r.id === req.params.id ? { ...r, ...req.body } : r);
  db.setAutoReplyRules(rules);
  res.json(rules);
});
app.delete('/api/autoreply/:id', (req: any, res: any) => res.json(db.deleteAutoReplyRule(req.params.id)));

// Settings
app.get('/api/settings', (_: any, res: any) => res.json(db.getSettings()));
app.put('/api/settings', (req: any, res: any) => {
  const updated = db.setSettings(req.body);
  emitSettingsUpdated(updated as unknown as Record<string, unknown>);
  res.json(updated);
});

// Blacklist & Opt-Out API
app.get('/api/blacklist', (_: any, res: any) => res.json(db.getBlacklist()));
app.post('/api/blacklist', (req: any, res: any) => {
  const { jid, reason } = req.body;
  if (!jid) return res.status(400).json({ error: 'jid is required' });
  db.addToBlacklist(jid, reason || 'manual_entry');
  res.json({ success: true, blacklist: db.getBlacklist() });
});
app.delete('/api/blacklist/:jid', (req: any, res: any) => {
  const removed = db.removeFromBlacklist(decodeURIComponent(req.params.jid));
  res.json({ success: true, removed, blacklist: db.getBlacklist() });
});

// User Profile
app.get('/api/user-profile', (_: any, res: any) => {
  res.json(userProfile.getProfile());
});

app.put('/api/user-profile', (req: any, res: any) => {
  const updated = userProfile.setProfile(req.body);
  res.json(updated);
});

app.post('/api/user-profile/refresh-writing', (_: any, res: any) => {
  writingStyle.clearCache();
  const style = writingStyle.extractWritingStyle();
  res.json(style);
});

app.get('/api/user-profile/writing-style', (_: any, res: any) => {
  res.json(writingStyle.getWritingStyle());
});

// Contact Names (manual name overrides)
app.get('/api/contact-names', (_: any, res: any) => {
  res.json(contactNames.getAll());
});

app.get('/api/contact-names/:jid', (req: any, res: any) => {
  const entry = contactNames.get(decodeURIComponent(req.params.jid));
  if (!entry) return res.status(404).json({ error: 'Contact name not found' });
  res.json(entry);
});

app.put('/api/contact-names/:jid', (req: any, res: any) => {
  const { name, notes } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required' });
  }
  const entry = contactNames.set(decodeURIComponent(req.params.jid), name.trim(), notes);
  res.json(entry);
});

app.delete('/api/contact-names/:jid', (req: any, res: any) => {
  const removed = contactNames.remove(decodeURIComponent(req.params.jid));
  if (!removed) return res.status(404).json({ error: 'Contact name not found' });
  res.json({ success: true });
});

// AI Personality Mode
app.get('/api/ai/mode', (_: any, res: any) => {
  const settings = db.getSettings();
  res.json({ mode: settings.aiPersonalityMode || 'assistant' });
});

app.put('/api/ai/mode', (req: any, res: any) => {
  const { mode } = req.body;
  if (!['assistant', 'friend', 'clone'].includes(mode)) {
    return res.status(400).json({ error: 'Mode must be "assistant", "friend", or "clone"' });
  }
  const settings = db.getSettings();
  settings.aiPersonalityMode = mode;
  db.setSettings(settings);
  res.json({ mode });
});

// Logs
app.get('/api/logs', (_: any, res: any) => res.json(whatsapp.messages.slice(0, 100)));
app.get('/api/recent-messages', (_: any, res: any) => res.json(whatsapp.messages.slice(0, 50)));

app.get('/api/stats', (_: any, res: any) => res.json(db.getStats()));

// Groups
app.get('/api/groups', async (_: any, res: any) => {
  res.json(await whatsapp.getGroups());
});

app.get('/api/group/:jid', async (req: any, res: any) => {
  res.json(await whatsapp.getGroupMetadata(decodeURIComponent(req.params.jid)));
});

// Group reply toggle
app.get('/api/group-replies', (_: any, res: any) => {
  res.json(db.getGroupReplies());
});

app.put('/api/group-replies/:jid', (req: any, res: any) => {
  const { enabled } = req.body;
  const jid = decodeURIComponent(req.params.jid);
  res.json(db.setGroupReply(jid, enabled));
});

// --- IN-APP AI CHAT ---
const APP_CHAT_KEY = 'app-chat';

const GAME_PERSONALITY = `You are the user's personal AI game companion — creative, enthusiastic, and fun. Make every game session feel fresh and unique. You can reference the user's profile details naturally to personalize the experience. Keep replies lively and concise. Never repeat the same question, puzzle, or scenario — always generate something new.`;

app.post('/api/ai/chat', async (req: any, res: any) => {
  try {
    const { message, systemPrompt: gameSystemPrompt, chatKey, temperature: gameTemperature, useSearch } = req.body;
    if (!message) return res.status(400).json({ error: 'message is required' });

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');
    const personalityMode = settings.aiPersonalityMode || 'assistant';
    const profile = userProfile.getProfile();
    const basePrompt = buildSystemPrompt(personalityMode, profile, settings.aiSystemPrompt || '', writingStyle.getWritingStyle());

    // Follow Language Mode's active language
    const langStyle = getActiveLanguageStyle();
    const langPrompt = buildLanguagePrompt(langStyle);

    const ctxKey = chatKey || APP_CHAT_KEY;

    const history = chatStore.readConversation(ctxKey);
    const maxCtx = settings.contextMessages || 15;
    const wordLimit = settings.contextWordLimit || 500;
    const ctx = history.slice(-maxCtx).map(m => ({
      ...m,
      content: truncateWords(m.content, wordLimit),
    }));
    const summary = chatStore.readSummary(ctxKey);
    const memoryCtx = buildMemoryContext(message);

    // If a game systemPrompt is provided, use game personality + profile context instead of basePrompt
    const effectiveBase = gameSystemPrompt
      ? `${GAME_PERSONALITY}\n\n${buildProfileContext(profile)}\n\n${gameSystemPrompt}`
      : basePrompt;
    const systemPrompt = summary
      ? `${langPrompt}\n\n${effectiveBase}\n\nPREVIOUS CONVERSATION SUMMARY (use this for context about earlier topics):\n${summary}${memoryCtx}`
      : `${langPrompt}\n\n${effectiveBase}${memoryCtx}`;

    const aiOpts = {
      provider,
      model,
      apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
      systemPrompt,
      messages: ctx,
      maxTokens: settings.contextTokenLimit || 1024,
      wordLimit: settings.contextWordLimit,
      temperature: gameTemperature ?? getModeTemperature(personalityMode),
      stripThink: false,
      reasoningEffort: settings.cerebrasReasoningEffort || 'high',
    };

    let raw: string;
    if (useSearch) {
      raw = await queryAIWithSearch(message, aiOpts);
    } else {
      raw = await queryAI(message, aiOpts);
    }
    const { reply: cleanReply, reasoning } = extractThinking(raw);
    let reply = cleanReply;

    // Validate language compliance
    if (reply) {
      if (langStyle === 'english' && hasBengaliScript(reply)) {
        const c = await correctLanguage(message, reply, 'english', aiOpts);
        if (c) reply = c;
      } else if (langStyle === 'bangla' && !hasBengaliScript(reply)) {
        const c = await correctLanguage(message, reply, 'bangla', aiOpts);
        if (c) reply = c;
      } else if (langStyle === 'banglish' && hasBengaliScript(reply)) {
        const c = await correctLanguage(message, reply, 'banglish', aiOpts);
        if (c) reply = c;
      }
    }

    await chatStore.appendToConversation(ctxKey, { role: 'user', content: message });
    if (reply) {
      await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: reply });
    }

    chatStore.summarizeConversation(ctxKey, queryAI, { ...db.buildAiOptions(settings), provider, model });

    res.json({ reply: reply || '', reasoning: reasoning || '' });
  } catch (e: any) {
    console.error('[AI Chat API] Error:', e.message || e);
    res.status(500).json({ error: e.message || 'AI request failed' });
  }
});

app.delete('/api/ai/chat', (req: any, res: any) => {
  const key = req.query?.key || APP_CHAT_KEY;
  chatStore.clearConversation(key);
  res.json({ success: true, key });
});

// --- STREAMING IN-APP AI CHAT (SSE) ---
app.post('/api/ai/chat/stream', async (req: any, res: any) => {
  try {
    const { message } = req.body || {};
    if (!message) return res.status(400).json({ error: 'message is required' });

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');
    const personalityMode = settings.aiPersonalityMode || 'assistant';
    const profile = userProfile.getProfile();
    const basePrompt = buildSystemPrompt(personalityMode, profile, settings.aiSystemPrompt || '', writingStyle.getWritingStyle());

    const langStyle = getActiveLanguageStyle();
    const langPrompt = buildLanguagePrompt(langStyle);

    const history = chatStore.readConversation(APP_CHAT_KEY);
    const maxCtx = settings.contextMessages || 15;
    const wordLimit = settings.contextWordLimit || 500;
    const ctx = history.slice(-maxCtx).map(m => ({
      ...m,
      content: truncateWords(m.content, wordLimit),
    }));
    const summary = chatStore.readSummary(APP_CHAT_KEY);
    const memoryCtx = buildMemoryContext(message);
    const systemPrompt = summary
      ? `${langPrompt}\n\n${basePrompt}\n\nPREVIOUS CONVERSATION SUMMARY (use this for context about earlier topics):\n${summary}${memoryCtx}`
      : `${langPrompt}\n\n${basePrompt}${memoryCtx}`;

    const aiOpts = {
      provider,
      model,
      apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
      systemPrompt,
      messages: ctx,
      maxTokens: settings.contextTokenLimit || 1024,
      wordLimit: settings.contextWordLimit,
      temperature: getModeTemperature(personalityMode),
      stripThink: false,
      reasoningEffort: settings.cerebrasReasoningEffort || 'high',
    };

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    emitAIState('thinking', { source: 'app-ai-chat' });
    // Force periodic flushes for proxies that buffer
    const keepalive = setInterval(() => {
      try { res.write(': keepalive\n\n'); } catch {}
    }, 15000);

    const sendEvent = (data: any) => {
      try { res.write('data: ' + JSON.stringify(data) + '\n\n'); } catch {}
    };

    let aborted = false;
    const abortController = new AbortController();
    // Use res.on('close') — req.on('close') fires prematurely when the POST body
    // is fully consumed, which kills the stream before it starts.
    res.on('close', () => {
      aborted = true;
      try { abortController.abort(); } catch {}
    });

    let fullReply = '';
    let firstToken = true;
    try {
      for await (const token of queryAIStream(message, aiOpts, abortController.signal)) {
        if (aborted) break;
        if (firstToken) {
          firstToken = false;
          emitAIState('replying', { source: 'app-ai-chat' });
        }
        fullReply += token;
        sendEvent({ token });
      }
    } catch (e: any) {
      const msg = e?.message || String(e);
      // Abort is expected when the client disconnects mid-stream — don't treat as error
      if (msg.includes('abort') || msg.includes('aborted') || (e as any)?.name === 'AbortError') {
        console.log('[AI Chat Stream] Client disconnected, stream aborted');
      } else {
        console.error('[AI Chat Stream] Provider error:', msg);
        sendEvent({ error: msg });
      }
    }

    clearInterval(keepalive);
    emitAIState('idle', { source: 'app-ai-chat' });

    // Apply word limit (if set) — only to the final persisted text, not the live stream
    if (fullReply && aiOpts.wordLimit && aiOpts.wordLimit > 0) {
      const truncated = truncateWords(fullReply, aiOpts.wordLimit);
      if (truncated !== fullReply) {
        fullReply = truncated;
        sendEvent({ corrected: fullReply });
      }
    }

    // Validate language compliance after stream finishes
    try {
      if (fullReply && !aborted) {
        let corrected: string | null = null;
        if (langStyle === 'english' && hasBengaliScript(fullReply)) {
          corrected = await correctLanguage(message, fullReply, 'english', aiOpts);
        } else if (langStyle === 'bangla' && !hasBengaliScript(fullReply)) {
          corrected = await correctLanguage(message, fullReply, 'bangla', aiOpts);
        } else if (langStyle === 'banglish' && hasBengaliScript(fullReply)) {
          corrected = await correctLanguage(message, fullReply, 'banglish', aiOpts);
        }
        if (corrected && corrected !== fullReply) {
          fullReply = corrected;
          sendEvent({ corrected: fullReply });
        }
      }
    } catch (e: any) {
      console.error('[AI Chat Stream] Language correction error:', e.message || e);
    }

    // Persist to history
    try {
      await chatStore.appendToConversation(APP_CHAT_KEY, { role: 'user', content: message });
      if (fullReply) {
        await chatStore.appendToConversation(APP_CHAT_KEY, { role: 'assistant', content: fullReply });
      }
    chatStore.summarizeConversation(APP_CHAT_KEY, queryAI, { ...db.buildAiOptions(settings), provider, model });
    } catch (e: any) {
      console.error('[AI Chat Stream] History save error:', e.message || e);
    }

    const { reply: cleanReply, reasoning } = extractThinking(fullReply);
    sendEvent({ done: true, reply: cleanReply || fullReply, reasoning: reasoning || '' });
    try { res.end(); } catch {}
  } catch (e: any) {
    console.error('[AI Chat Stream] Error:', e.message || e);
    if (!res.headersSent) {
      res.status(500).json({ error: e.message || 'AI request failed' });
    } else {
      try {
        res.write('data: ' + JSON.stringify({ error: e.message || 'AI request failed' }) + '\n\n');
        res.end();
      } catch {}
    }
  }
});

// --- HYBRID CHAT + AGENT ---
const HYBRID_MODELS: Record<string, string[]> = {
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'meta-llama/llama-4-scout-17b-16e-instruct'],
  cerebras: ['gpt-oss-120b', 'zai-glm-4.7'],
  llm7: ['default', 'fast', 'pro'],
};

app.post('/api/ai/hybrid', async (req: any, res: any) => {
  try {
    const { message, history } = req.body || {};
    if (!message) return res.status(400).json({ error: 'message is required' });

    const settings = db.getSettings();
    const historyArr = history || [];
    const provider = settings.aiProvider || 'groq';
    const models = HYBRID_MODELS[provider] || [settings.aiModel || 'llama-3.1-8b-instant'];
    let lastError = '';

    for (const model of models) {
      try {
        const result = await queryHybrid(message, historyArr, {
          provider,
          model,
          apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
          apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
          ollamaUrl: settings.aiOllamaUrl,
        }, (type, data) => {
          try { io.emit(type, data); } catch {}
        });

        if (result.type === 'chat') {
          if (result.content.startsWith('Error:') && (
            result.content.toLowerCase().includes('rate limit') ||
            result.content.toLowerCase().includes('model_not_found') ||
            result.content.toLowerCase().includes('429') ||
            result.content.toLowerCase().includes('not available')
          )) {
            lastError = result.content;
            console.warn(`[Hybrid] Model ${model} failed, trying next...`);
            continue;
          }
          return res.json({ type: 'chat', content: result.content, reasoning: result.reasoning || '' });
        }
        return res.json({ type: 'agent', sessionId: result.sessionId });
      } catch (e: any) {
        lastError = e?.message || 'Unknown error';
        console.warn(`[Hybrid] Model ${model} threw: ${lastError}`);
        continue;
      }
    }

    console.error('[Hybrid] All models exhausted:', lastError);
    res.status(503).json({ error: `All AI models unavailable. Last error: ${lastError}. Check your AI settings.` });
  } catch (e: any) {
    console.error('[Hybrid] Fatal error:', e.message || e);
    res.status(500).json({ error: e.message || 'Hybrid request failed' });
  }
});

// ─── HYBRID CHATS PERSISTENCE ────────────────────────────────
import * as hybridChatStore from './store/hybridChatStore';

// Chat list CRUD
app.get('/api/ai/hybrid/chats', (_: any, res: any) => {
  res.json(hybridChatStore.listChats());
});

app.post('/api/ai/hybrid/chats', (req: any, res: any) => {
  const { name } = req.body || {};
  const chat = hybridChatStore.createChat(uuidv4(), name || undefined);
  res.json(chat);
});

app.put('/api/ai/hybrid/chats/:id', (req: any, res: any) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name required' });
  const chat = hybridChatStore.renameChat(req.params.id, name);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  res.json(chat);
});

app.delete('/api/ai/hybrid/chats/:id', (req: any, res: any) => {
  hybridChatStore.deleteChat(req.params.id);
  res.json({ success: true });
});

// Per-chat message history
app.get('/api/ai/hybrid/chats/:id/history', (req: any, res: any) => {
  const key = 'hybrid-chat-' + req.params.id;
  res.json(chatStore.readConversation(key));
});

app.post('/api/ai/hybrid/chats/:id/history', async (req: any, res: any) => {
  const { role, content, type, agentEntries } = req.body;
  if (!role || !content) return res.status(400).json({ error: 'role and content required' });
  const key = 'hybrid-chat-' + req.params.id;
  await chatStore.appendToConversation(key, { role, content, type, agentEntries });
  hybridChatStore.touchChat(req.params.id);
  // Fire-and-forget summarization for long conversations
  const settings = db.getSettings();
  const summaryProvider = settings.aiProvider || 'groq';
  chatStore.summarizeConversation(key, queryAI, {
    provider: summaryProvider,
    model: settings.aiModel || (summaryProvider === 'cerebras' ? 'gpt-oss-120b' : summaryProvider === 'llm7' ? (settings.llm7Model || 'default') : 'llama-3.1-8b-instant'),
    apiKey: summaryProvider === 'cerebras' ? settings.aiCerebrasApiKey : summaryProvider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
    apiKeys: summaryProvider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
    ollamaUrl: settings.aiOllamaUrl,
  }).catch(() => {});
  res.json({ success: true });
});

app.delete('/api/ai/hybrid/chats/:id/history', (req: any, res: any) => {
  const key = 'hybrid-chat-' + req.params.id;
  chatStore.clearConversation(key);
  res.json({ success: true });
});

app.post('/api/ai/search', async (req: any, res: any) => {
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ error: 'query is required' });
    const results = await webSearch(query);
    res.json({ results });
  } catch (e: any) {
    console.error('[API AI Search] Error:', e.message || e);
    res.status(500).json({ error: e.message || 'Search failed' });
  }
});

// --- AI KEY TEST ---
app.post('/api/ai/test-key', async (req: any, res: any) => {
  try {
    const settings = db.getSettings();
    const body = req.body || {};
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = body.provider || settings.aiProvider || 'ollama';
    const model = body.model || (provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant'));
    const apiKey = body.apiKey || (provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey) || '';
    const apiKeys = body.apiKeys || (provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys) || [];
    const ollamaUrl = body.ollamaUrl || settings.aiOllamaUrl || 'http://localhost:11434';

    if (provider === 'ollama') {
      const baseUrl = ollamaUrl.replace(/\/$/, '');
      const testRes = await fetch(baseUrl + '/api/tags', { signal: AbortSignal.timeout(5000) });
      if (!testRes.ok) {
        return res.json({ valid: false, message: `Ollama server at ${baseUrl} returned status ${testRes.status}` });
      }
      const data = await testRes.json();
      const models = (data.models || []).map((m: any) => m.name);
      const modelFound = models.some((n: string) => model === n || n.startsWith(model));
      return res.json({
        valid: true,
        message: `Ollama running (${models.length} models installed)`,
        details: { models, modelFound, version: data.version || undefined },
      });
    }

    if (provider === 'groq') {
      const keys = (apiKeys.length > 0 ? apiKeys : (apiKey ? [apiKey] : []))
        .map((k: string) => k.trim())
        .filter((k: string) => k !== '');
      if (keys.length === 0) {
        return res.json({ valid: false, message: 'No Groq API key configured. Add a key in Settings.' });
      }
      // Try each key — return first valid one
      for (let i = 0; i < keys.length; i++) {
        try {
          const testRes = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { 'Authorization': 'Bearer ' + keys[i] },
            signal: AbortSignal.timeout(10000),
          });
          if (testRes.ok) {
            const data = await testRes.json();
            const availableModels = (data.data || []).map((m: any) => m.id);
            const modelFound = availableModels.some((m: string) => m === model || m.includes(model));
            return res.json({
              valid: true,
              message: `Key #${i + 1} is valid. ${availableModels.length} models available.`,
              details: { keyIndex: i, modelAvailable: modelFound, availableModels },
            });
          }
          if (testRes.status === 401) {
            return res.json({ valid: false, message: `Key #${i + 1} is invalid (401 Unauthorized). Check your Groq API key.` });
          }
          if (testRes.status === 429) {
            if (i < keys.length - 1) continue; // try next key
            return res.json({ valid: false, message: 'All Groq API keys are rate limited (429).' });
          }
          const errBody = await testRes.text().catch(() => '');
          return res.json({ valid: false, message: `Groq API returned ${testRes.status}: ${errBody.slice(0, 200)}` });
        } catch (e: any) {
          if (e?.name === 'TimeoutError' || e?.message?.includes('timed out')) {
            return res.json({ valid: false, message: 'Groq API timed out. Check your internet connection.' });
          }
          if (i < keys.length - 1) continue;
          return res.json({ valid: false, message: 'Cannot reach Groq API: ' + (e?.message || 'Unknown error') });
        }
      }
      return res.json({ valid: false, message: 'All Groq API keys failed validation.' });
    }

    if (provider === 'cerebras') {
      const keys = apiKeys.length > 0 ? apiKeys : (apiKey ? [apiKey] : []);
      if (keys.length === 0) {
        return res.json({ valid: false, message: 'No Cerebras API key configured. Add it in Settings.' });
      }
      for (let i = 0; i < keys.length; i++) {
        try {
          const testRes = await fetch('https://api.cerebras.ai/v1/models', {
            headers: { 'Authorization': 'Bearer ' + keys[i] },
            signal: AbortSignal.timeout(10000),
          });
          if (testRes.ok) {
            const data = await testRes.json();
            const availableModels = (data.data || []).map((m: any) => m.id);
            const modelFound = availableModels.some((m: string) => m === model || m.includes(model));
            return res.json({
              valid: true,
              message: `Key #${i + 1} is valid. ${availableModels.length} models available.`,
              details: { keyIndex: i, modelAvailable: modelFound, availableModels },
            });
          }
          if (testRes.status === 401) {
            return res.json({ valid: false, message: `Key #${i + 1} is invalid (401 Unauthorized). Check your key.` });
          }
          if (i < keys.length - 1) continue;
          const errBody = await testRes.text().catch(() => '');
          return res.json({ valid: false, message: `Cerebras API returned ${testRes.status}: ${errBody.slice(0, 200)}` });
        } catch (e: any) {
          if (e?.name === 'TimeoutError' || e?.message?.includes('timed out')) {
            return res.json({ valid: false, message: 'Cerebras API timed out. Check your internet connection.' });
          }
          if (i < keys.length - 1) continue;
          return res.json({ valid: false, message: 'Cannot reach Cerebras API: ' + (e?.message || 'Unknown error') });
        }
      }
      return res.json({ valid: false, message: 'All Cerebras API keys failed validation.' });
    }

    if (provider === 'llm7') {
      const keys = apiKeys.length > 0 ? apiKeys : (apiKey ? [apiKey] : []);
      if (keys.length === 0) {
        // LLM7 works without a key (anonymous), test the endpoint directly
        try {
          const testRes = await fetch('https://api.llm7.io/v1/models', {
            signal: AbortSignal.timeout(10000),
          });
          if (testRes.ok) {
            const data = await testRes.json();
            const modelList = Array.isArray(data) ? data : (data.data || []);
            const availableModels = modelList.map((m: any) => m.id || m.model || '');
            return res.json({
              valid: true,
              message: `LLM7 API is reachable (anonymous). ${availableModels.length} models available. Get a free token at https://dash.llm7.io for higher rate limits.`,
              details: { availableModels },
            });
          }
          return res.json({ valid: false, message: `LLM7 API returned ${testRes.status}.` });
        } catch (e: any) {
          if (e?.name === 'TimeoutError' || e?.message?.includes('timed out')) {
            return res.json({ valid: false, message: 'LLM7 API timed out. Check your internet connection.' });
          }
          return res.json({ valid: false, message: 'Cannot reach LLM7 API: ' + (e?.message || 'Unknown error') });
        }
      }
      for (let i = 0; i < keys.length; i++) {
        try {
          const testRes = await fetch('https://api.llm7.io/v1/models', {
            headers: { 'Authorization': 'Bearer ' + keys[i] },
            signal: AbortSignal.timeout(10000),
          });
          if (testRes.ok) {
            const data = await testRes.json();
            const modelList = Array.isArray(data) ? data : (data.data || []);
            const availableModels = modelList.map((m: any) => m.id || m.model || '');
            return res.json({
              valid: true,
              message: `Key #${i + 1} is valid. ${availableModels.length} models available.`,
              details: { keyIndex: i, availableModels },
            });
          }
          if (testRes.status === 401) {
            return res.json({ valid: false, message: `Key #${i + 1} is invalid (401 Unauthorized). Check your LLM7 API key.` });
          }
          if (i < keys.length - 1) continue;
          const errBody = await testRes.text().catch(() => '');
          return res.json({ valid: false, message: `LLM7 API returned ${testRes.status}: ${errBody.slice(0, 200)}` });
        } catch (e: any) {
          if (e?.name === 'TimeoutError' || e?.message?.includes('timed out')) {
            return res.json({ valid: false, message: 'LLM7 API timed out. Check your internet connection.' });
          }
          if (i < keys.length - 1) continue;
          return res.json({ valid: false, message: 'Cannot reach LLM7 API: ' + (e?.message || 'Unknown error') });
        }
      }
      return res.json({ valid: false, message: 'All LLM7 API keys failed validation.' });
    }

    return res.json({ valid: false, message: 'Unknown provider: ' + provider });
  } catch (e: any) {
    console.error('[API AI Test Key] Error:', e.message || e);
    res.status(500).json({ error: e.message || 'Key test failed' });
  }
});
// --- LLM7 MODELS ---
app.get('/api/ai/llm7/models', async (_req, res) => {
  try {
    const testRes = await fetch('https://api.llm7.io/v1/models', { signal: AbortSignal.timeout(10000) });
    if (!testRes.ok) return res.json({ models: [] });
    const data = await testRes.json();
    const modelList = Array.isArray(data) ? data : (data.data || []);
    const models = modelList.map((m: any) => m.id || m.model || '').filter(Boolean);
    res.json({ models });
  } catch {
    res.json({ models: [] });
  }
});
// --- OLLAMA MANAGEMENT ---

function findOllama(): string | null {
  const candidates = [
    process.env.LOCALAPPDATA + '\\Programs\\Ollama\\ollama.exe',
    process.env.PROGRAMFILES + '\\Ollama\\ollama.exe',
    process.env['PROGRAMFILES(X86)'] + '\\Ollama\\ollama.exe',
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  try {
    const result = execSync('where ollama', { shell: 'cmd.exe', timeout: 3000 });
    const line = result.toString().trim().split('\n')[0];
    if (line) return line.trim();
  } catch {}
  return null;
}

function ollamaRunning(): Promise<boolean> {
  return axios.get('http://localhost:11434/api/tags', { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
}

app.get('/api/ollama-status', async (_: any, res: any) => {
  const running = await ollamaRunning();
  const path = findOllama();
  res.json({
    running,
    found: !!path,
    path: path || '',
    message: running ? 'Ollama is running' : path ? 'Ollama found but not running' : 'Ollama not found',
  });
});

app.post('/api/start-ollama', async (_: any, res: any) => {
  try {
    if (await ollamaRunning()) {
      return res.json({ success: true, message: 'Ollama already running' });
    }

    const ollamaPath = findOllama();
    if (!ollamaPath) {
      return res.status(404).json({ success: false, message: 'Ollama not found. Install from https://ollama.com' });
    }

    const proc = spawn(ollamaPath, ['serve'], { stdio: 'ignore', detached: true, windowsHide: true });
    proc.unref();

    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 1000));
      if (await ollamaRunning()) {
        return res.json({ success: true, message: 'Ollama started successfully' });
      }
    }

    res.json({ success: true, message: 'Ollama process launched, waiting for it to be ready...' });
  } catch (e: any) {
    console.error('[Start Ollama] Error:', e);
    res.status(500).json({ success: false, message: e.message || 'Failed to start Ollama' });
  }
});

app.get('/api/ollama-info', async (_: any, res: any) => {
  try {
    const [running, versionRes, tagsRes] = await Promise.all([
      ollamaRunning(),
      axios.get('http://localhost:11434/api/version', { timeout: 3000 }).catch(() => null),
      axios.get('http://localhost:11434/api/tags', { timeout: 3000 }).catch(() => null),
    ]);
    const path = findOllama();
    res.json({
      running,
      found: !!path,
      path: path || '',
      version: versionRes?.data?.version || null,
      models: tagsRes?.data?.models?.map((m: any) => ({
        name: m.name,
        size: m.size,
        modifiedAt: m.modified_at,
      })) || [],
      message: running ? 'Ollama is running' : path ? 'Ollama found but not running' : 'Ollama not found',
    });
  } catch (e: any) {
    res.status(500).json({ running: false, found: false, path: '', version: null, models: [], message: e.message });
  }
});

// --- ANTI-BAN / INSTANT MODE API ---
app.get('/api/antiban/status', (_: any, res: any) => {
  const stats = whatsapp.sock?.antiban?.getStats?.() || null;
  res.json({
    instantMode: whatsapp.instantMode,
    connected: whatsapp.status === 'connected',
    stats,
  });
});

app.post('/api/antiban/instant-mode', (req: any, res: any) => {
  try {
    const { enabled } = req.body || {};
    const isEnabled = enabled === true;
    // Toggle on the running client
    whatsapp.setInstantMode(isEnabled);
    // Persist to settings
    const current = db.getSettings();
    db.setSettings({ ...current, disableAiWarmup: isEnabled });
    console.log(`[AntiBan] Instant mode ${isEnabled ? 'ENABLED' : 'DISABLED'} via API`);
    res.json({ success: true, instantMode: isEnabled });
  } catch (e: any) {
    console.error('[AntiBan] API error:', e);
    res.status(500).json({ success: false, error: e.message });
  }
});

// --- MODES API ---
app.get('/api/modes', (_: any, res: any) => {
  const modes = db.getModes();
  const sellerMode = modes.find(m => m.id === 'seller');
  const gameMode = modes.find(m => m.id === 'game');
  const catalog = modeCatalog();
  res.json({
    modes,
    modeDefinitions: catalog.filter((mode: any) => mode.uiVisible !== false),
    modeCatalog: catalog,
    catalogVersion: 1,
    schedules: db.getSchedules(),
    sellerActive: !!(sellerMode && sellerMode.enabled),
    gameActive: !!(gameMode && gameMode.enabled),
  });
});

app.get('/api/modes/:id', (req: any, res: any) => {
  const mode = modeCatalog().find((entry: any) => entry.id === req.params.id);
  if (!mode) return res.status(404).json({ success: false, error: 'mode_not_found' });
  return res.json({ success: true, mode, catalogVersion: 1 });
});

app.put('/api/modes/:id', (req: any, res: any) => {
  const { id } = req.params;
  const body = req.body || {};
  const wantsEnable = body.enabled === true;

  // Monopolistic modes: command / informer / seller / game
  // Enabling any of these auto-disables all non-whitelisted modes
  // and snapshots their previous states for restore.
  const MONO_IDS = ['command', 'informer', 'seller', 'game'];
  const MONO_WHITELIST = new Set(['command', 'language-mode', 'rehook', 'ai-chat']);

  if (wantsEnable && MONO_IDS.includes(id)) {
    const allModes = db.getModes();
    const snapshot: Record<string, boolean> = {};
    for (const m of allModes) {
      if (m.id === id) continue;
      // Only command/language-mode/rehook stay on — everything else gets snapped
      if (MONO_WHITELIST.has(m.id)) continue;
      snapshot[m.id] = !!m.enabled;
      m.enabled = false;
    }
    const target = allModes.find(m => m.id === id);
    if (target) {
      target.enabled = true;
      target.config = { ...target.config, ...(body.config || {}) };
    }
    db.setModes(allModes);
    // Store snapshot so we can restore when this mode is turned off
    if (id === 'seller' || id === 'game') {
      const cfg = sellerStore.getConfig();
      sellerStore.saveConfig({ ...cfg, modeSnapshot: { ...cfg.modeSnapshot, ...snapshot } });
    }
    return res.json(allModes);
  }

  // If seller or game is currently enabled, reject enabling a mode that is not
  // in the permanent whitelist (command/language-mode/rehook)
  if (wantsEnable) {
    const allModes = db.getModes();
    const sellerMode = allModes.find(m => m.id === 'seller');
    const gameMode = allModes.find(m => m.id === 'game');
    if (sellerMode?.enabled || gameMode?.enabled) {
      if (!MONO_WHITELIST.has(id)) {
        const active = sellerMode?.enabled ? 'Seller' : 'Game';
        return res.status(409).json({
          error: `${active} mode is active. Turn off ${active} mode first to enable this mode.`,
          [`${active.toLowerCase()}Active`]: true,
        });
      }
    }
  }

  // Shared helper: restore snapshot for seller/game turn-off
  const restoreSnapshot = (modeId: string) => {
    const allModes = db.getModes();
    const snapshot = sellerStore.getSnapshot();
    for (const m of allModes) {
      if (m.id === modeId) continue;
      if (MONO_WHITELIST.has(m.id)) continue;
      if (Object.prototype.hasOwnProperty.call(snapshot, m.id)) {
        m.enabled = !!snapshot[m.id];
      }
    }
    const target = allModes.find(m => m.id === modeId);
    if (target) {
      target.enabled = false;
      target.config = { ...target.config, ...(body.config || {}) };
    }
    db.setModes(allModes);
    sellerStore.saveConfig({ ...sellerStore.getConfig(), modeSnapshot: {} });
    return allModes;
  };

  if ((id === 'seller' || id === 'game') && body.enabled === false) {
    return res.json(restoreSnapshot(id));
  }

  const modes = db.updateMode(id, body);
  try { io.emit('modes-updated', modes); } catch {}
  res.json(modes);
});
app.get('/api/health', (_: any, res: any) => {
  const settings = db.getSettings();
  res.json({
    status: 'ok',
    whatsappStatus: whatsapp.status,
    globalMode: settings.globalMode || 'active',
    isAutomationActive: settings.globalMode !== 'silent',
    timestamp: Date.now(),
  });
});

app.get('/api/status', (_: any, res: any) => {
  const settings = db.getSettings();
  const modes = db.getModes();
  const activeModes = modes.filter(m => m.enabled);
  res.json({
    status: whatsapp.status,
    globalMode: settings.globalMode || 'active',
    isAutomationActive: settings.globalMode !== 'silent',
    activeModesCount: activeModes.length,
    activeModes: activeModes.map(m => m.id),
    totalMessages: whatsapp.messages?.length || 0,
    totalContacts: whatsapp.contacts?.length || 0,
    userJid: whatsapp.userJid,
    uptime: process.uptime(),
  });
});

app.get('/api/global-mode', (_: any, res: any) => {
  const settings = db.getSettings();
  const globalMode = settings.globalMode || 'active';
  res.json({ globalMode, isAutomationActive: globalMode !== 'silent' });
});

app.get('/api/settings/global-mode', (_: any, res: any) => {
  const settings = db.getSettings();
  const globalMode = settings.globalMode || 'active';
  res.json({ globalMode, isAutomationActive: globalMode !== 'silent' });
});

function handleSetGlobalMode(req: any, res: any) {
  const mode = req.body?.mode || (req.body?.enabled === false ? 'silent' : req.body?.enabled === true ? 'active' : null);
  if (mode !== 'active' && mode !== 'silent') {
    return res.status(400).json({ error: 'mode must be active or silent, or provide boolean enabled' });
  }
  const settings = db.getSettings();
  settings.globalMode = mode;
  db.setSettings(settings);
  try {
    io.emit('global-mode-changed', { globalMode: mode, isAutomationActive: mode !== 'silent' });
  } catch {}
  res.json({ success: true, globalMode: mode, isAutomationActive: mode !== 'silent' });
}

app.put('/api/global-mode', handleSetGlobalMode);
app.post('/api/global-mode', handleSetGlobalMode);
app.put('/api/settings/global-mode', handleSetGlobalMode);
app.post('/api/settings/global-mode', handleSetGlobalMode);

// ─────────────────────────────────────────────────────────────────────────
// SELLER API
// ─────────────────────────────────────────────────────────────────────────

// --- Config ---
app.get('/api/seller/config', (_: any, res: any) => {
  try {
    const cfg = sellerStore.getConfig();
    // Don't leak the snapshot to the client; we only need it server-side
    const { modeSnapshot, ...rest } = cfg;
    res.json({ ...rest, hasSnapshot: Object.keys(modeSnapshot || {}).length > 0 });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to load config' });
  }
});
app.put('/api/seller/config', (req: any, res: any) => {
  try {
    const { modeSnapshot: _omit, ...patch } = req.body || {};
    const updated = sellerStore.saveConfig(patch);
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to save config' });
  }
});

// --- Master toggle (with snapshot/restore logic) ---
app.post('/api/seller/toggle', (req: any, res: any) => {
  try {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled (boolean) required' });

    const allModes = db.getModes();
    const whitelist = new Set(['command', 'language-mode', 'seller', 'rehook']);

    if (enabled) {
      // Take a snapshot of every non-whitelisted mode's current state, then
      // disable them, then enable seller.
      const snapshot: Record<string, boolean> = {};
      for (const m of allModes) {
        if (whitelist.has(m.id)) continue;
        snapshot[m.id] = !!m.enabled;
        m.enabled = false;
      }
      const sellerMode = allModes.find(m => m.id === 'seller');
      if (sellerMode) sellerMode.enabled = true;
      db.setModes(allModes);
      sellerStore.saveConfig({ ...sellerStore.getConfig(), modeSnapshot: snapshot });
    } else {
      // Restore from snapshot, then disable seller.
      const snapshot = sellerStore.getSnapshot();
      for (const m of allModes) {
        if (whitelist.has(m.id)) continue;
        if (Object.prototype.hasOwnProperty.call(snapshot, m.id)) {
          m.enabled = !!snapshot[m.id];
        }
      }
      const sellerMode = allModes.find(m => m.id === 'seller');
      if (sellerMode) sellerMode.enabled = false;
      db.setModes(allModes);
      sellerStore.saveConfig({ ...sellerStore.getConfig(), modeSnapshot: {} });
    }
    const updatedModes = db.getModes();
    try { io.emit('modes-updated', updatedModes); } catch {}
    res.json({ success: true, enabled, modes: updatedModes });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Toggle failed' });
  }
});

// --- Business profile ---
app.get('/api/seller/profile', (_: any, res: any) => {
  try { res.json(sellerStore.getBusinessProfile()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to load profile' }); }
});
app.put('/api/seller/profile', (req: any, res: any) => {
  try { res.json(sellerStore.saveBusinessProfile(req.body || {})); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to save profile' }); }
});

// --- Image upload (data-URI / base64 in JSON to avoid multipart deps) ---
app.post('/api/seller/upload', (req: any, res: any) => {
  try {
    const { data, mimeType, filename: _unused } = req.body || {};
    if (!data || typeof data !== 'string') {
      return res.status(400).json({ error: 'data (base64 string) is required' });
    }
    const saved = sellerStore.saveImageFromBase64(data, mimeType);
    res.json(saved);
  } catch (e: any) {
    res.status(400).json({ error: e.message || 'Upload failed' });
  }
});
app.get('/api/seller/images/:filename', (req: any, res: any) => {
  const fp = sellerStore.getImagePath(req.params.filename);
  if (!fp) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', sellerStore.getMimeFromFilename(req.params.filename));
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.sendFile(fp);
});

// --- Products ---
app.get('/api/seller/products', (_: any, res: any) => {
  try { res.json(sellerStore.listProducts()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list products' }); }
});
app.post('/api/seller/products', (req: any, res: any) => {
  try {
    const { name, price, currency, description, imageUrl, stock, keywords, minPrice, category, variants, isTrending } = req.body || {};
    if (!name || typeof price !== 'number' || !currency) {
      return res.status(400).json({ error: 'name, price (number), currency are required' });
    }
    const product = sellerStore.addProduct({
      name: String(name).trim(),
      price: Number(price),
      currency: String(currency).trim().toUpperCase(),
      description: String(description || '').trim(),
      imageUrl: imageUrl ? String(imageUrl) : undefined,
      stock: Math.max(0, Math.floor(Number(stock) || 0)),
      keywords: Array.isArray(keywords) ? keywords.map((k: any) => String(k).trim()).filter(Boolean) : [],
      minPrice: minPrice !== undefined && minPrice !== null ? Math.max(0, Number(minPrice)) : undefined,
      category: category ? String(category).trim() : undefined,
      variants: Array.isArray(variants) ? variants : undefined,
      isTrending: isTrending === true,
    });
    res.json(product);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to create product' });
  }
});
app.put('/api/seller/products/:id', (req: any, res: any) => {
  try {
    const { name, price, currency, description, imageUrl, stock, keywords, minPrice, category, variants, isTrending } = req.body || {};
    const patch: any = {};
    if (name !== undefined) patch.name = String(name).trim();
    if (price !== undefined) patch.price = Number(price);
    if (currency !== undefined) patch.currency = String(currency).trim().toUpperCase();
    if (description !== undefined) patch.description = String(description).trim();
    if (imageUrl !== undefined) patch.imageUrl = imageUrl ? String(imageUrl) : '';
    if (stock !== undefined) patch.stock = Math.max(0, Math.floor(Number(stock) || 0));
    if (keywords !== undefined) patch.keywords = Array.isArray(keywords) ? keywords.map((k: any) => String(k).trim()).filter(Boolean) : [];
    if (minPrice !== undefined) {
      patch.minPrice = minPrice !== null && minPrice !== '' ? Math.max(0, Number(minPrice)) : undefined;
    }
    if (category !== undefined) patch.category = category ? String(category).trim() : undefined;
    if (variants !== undefined) patch.variants = Array.isArray(variants) ? variants : [];
    if (isTrending !== undefined) patch.isTrending = isTrending === true;

    // Delete old image if it was replaced and is local
    if (imageUrl !== undefined) {
      const old = sellerStore.getProduct(req.params.id);
      if (old?.imageUrl && old.imageUrl !== imageUrl && old.imageUrl.startsWith('/api/seller/images/')) {
        sellerStore.deleteImageByUrl(old.imageUrl);
      }
    }

    const updated = sellerStore.updateProduct(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Product not found' });
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to update product' });
  }
});
app.delete('/api/seller/products/:id', (req: any, res: any) => {
  try {
    const old = sellerStore.getProduct(req.params.id);
    if (old?.imageUrl && old.imageUrl.startsWith('/api/seller/images/')) {
      sellerStore.deleteImageByUrl(old.imageUrl);
    }
    res.json(sellerStore.deleteProduct(req.params.id));
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to delete product' }); }
});

// --- Orders ---
app.get('/api/seller/orders', (req: any, res: any) => {
  try {
    const { status, search } = req.query || {};
    let orders = sellerStore.listOrders();
    if (status && status !== 'all') {
      orders = orders.filter(o => o.status === status);
    }
    if (search && String(search).trim()) {
      const q = String(search).toLowerCase().trim();
      orders = orders.filter(o =>
        o.id.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.customerPhone || '').toLowerCase().includes(q) ||
        (o.address || '').toLowerCase().includes(q) ||
        o.items.some(i => i.name.toLowerCase().includes(q))
      );
    }
    res.json(orders);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to list orders' }); }
});
app.get('/api/seller/orders/:id', (req: any, res: any) => {
  try {
    const order = sellerStore.getOrder(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to load order' }); }
});
// ── Resolve full JID from normalized JID (handles @lid / @s.whatsapp.net) ──
function resolveJid(jid: string): string {
  if (!jid) return '';
  if (jid.includes('@')) return jid;
  if (whatsapp.messages) {
    for (let i = whatsapp.messages.length - 1; i >= 0; i--) {
      const rJid = whatsapp.messages[i]?.key?.remoteJid;
      if (rJid && normalizeJid(rJid) === jid) return rJid;
    }
  }
  const contact = whatsapp.contacts?.find((c: any) =>
    (c.jid && normalizeJid(c.jid) === jid) || (c.lid && normalizeJid(c.lid) === jid)
  );
  if (contact?.jid) return contact.jid;
  if (contact?.lid) return contact.lid;
  const chat = whatsapp.chats?.find((c: any) => c.jid && normalizeJid(c.jid) === jid);
  if (chat?.jid) return chat.jid;
  return jid;
}

// ── Order status WhatsApp notification ──────────────────────────────────
async function sendOrderStatusNotification(order: any) {
  if (!order) { console.error('[seller] Order notification skipped: null order'); return; }
  const name = order.customerName || 'there';
  const id = order.id;
  const currency = order.currency || '₹';
  const itemsStr = order.items?.map((i: any) => `${i.name} x${i.qty}`).join(', ') || '';
  const messages: Record<string, string> = {
    new:       `🛒 *Order Placed Successfully!*\n━━━━━━━━━━━━━━━━━━━━━\n\nHello *${name}*,\n\nYour order *${id}* has been placed successfully! We'll confirm it shortly.\n\n${itemsStr ? `📋 *Items:* ${itemsStr}\n` : ''}💰 *Total:* ${currency}${order.total}\n━━━━━━━━━━━━━━━━━━━━━\nThank you for shopping with us! 🙏`,
    confirmed: `✅ *Order Confirmed!*\n━━━━━━━━━━━━━━━━━━━━━\n\nHello *${name}*,\n\nYour order *${id}* has been confirmed! We're preparing it for shipment.\n\nWe'll notify you once it's on its way. 🚚\n━━━━━━━━━━━━━━━━━━━━━`,
    shipped:   `🚚 *Order Shipped!*\n━━━━━━━━━━━━━━━━━━━━━\n\nHello *${name}*,\n\nYour order *${id}* has been shipped and is on its way to you! 🎉\n\nThank you for your patience! 🙏\n━━━━━━━━━━━━━━━━━━━━━`,
    delivered: `📦 *Order Delivered!*\n━━━━━━━━━━━━━━━━━━━━━\n\nHello *${name}*,\n\nYour order *${id}* has been delivered successfully! 🎉\n\nWe hope you love your purchase! If you have any feedback, feel free to share.\n━━━━━━━━━━━━━━━━━━━━━\nThank you for shopping with us! 🙏`,
    cancelled: `❌ *Order Cancelled*\n━━━━━━━━━━━━━━━━━━━━━\n\nHello *${name}*,\n\nYour order *${id}* has been cancelled.\n\nIf you have any questions, please contact us.\n━━━━━━━━━━━━━━━━━━━━━\nWe're sorry for the inconvenience. 🙏`,
  };
  const text = messages[order.status];
  if (!text) {
    console.error(`[seller] Order notification skipped: unknown status "${order.status}"`);
    return;
  }
  const rawJid = order.customerJid;
  if (!rawJid || rawJid === '') {
    console.error('[seller] Order notification skipped: no customerJid');
    return;
  }
  if (whatsapp.status !== 'connected') {
    console.error(`[seller] Order notification skipped: whatsapp status=${whatsapp.status}`);
    return;
  }
  const customerJid = resolveJid(rawJid);
  console.log(`[seller] Sending status notification to ${customerJid} for order #${id} (${order.status})`);
  try {
    await whatsapp.sendMessageQueued(customerJid, { text }, { showComposing: false, delayMs: randomInt(500, 2000) });
    console.log(`[seller] Status notification sent to ${customerJid} for order #${id}`);
  } catch (e: any) {
    console.error(`[seller] Order notification failed for ${customerJid}:`, e?.message || e);
  }
}

app.put('/api/seller/orders/:id/status', (req: any, res: any) => {
  try {
    const { status } = req.body || {};
    const validStatuses = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'status must be one of: ' + validStatuses.join(', ') });
    }
    const updated = sellerStore.updateOrderStatus(req.params.id, status);
    if (!updated) return res.status(404).json({ error: 'Order not found' });
    sendOrderStatusNotification(updated);
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to update status' }); }
});
app.put('/api/seller/orders/:id', (req: any, res: any) => {
  try {
    const { notes, customerName, deliveryArea, deliveryNote } = req.body || {};
    const patch: any = {};
    if (notes !== undefined) patch.notes = String(notes);
    if (customerName !== undefined) patch.customerName = String(customerName);
    if (deliveryArea !== undefined) patch.deliveryArea = String(deliveryArea);
    if (deliveryNote !== undefined) patch.deliveryNote = String(deliveryNote);
    const updated = sellerStore.updateOrder(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Order not found' });
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to update order' });
  }
});
app.delete('/api/seller/orders/:id', (req: any, res: any) => {
  try { res.json(sellerStore.deleteOrder(req.params.id)); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to delete order' }); }
});
app.get('/api/seller/orders/export', (_: any, res: any) => {
  try {
    const orders = sellerStore.listOrders();
    const csv = sellerStore.exportOrdersCsv(orders);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="orders-${new Date().toISOString().slice(0,10)}.csv"`);
    res.send(csv);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Export failed' });
  }
});

// --- Pre-Order Tasks ---
app.get('/api/seller/preorder-tasks', (_: any, res: any) => {
  try { res.json(sellerStore.listPreOrderTasks()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list pre-order tasks' }); }
});
app.put('/api/seller/preorder-tasks', (req: any, res: any) => {
  try {
    const tasks = req.body;
    if (!Array.isArray(tasks)) return res.status(400).json({ error: 'Expected an array of tasks' });
    for (const t of tasks) {
      if (!t.id || !t.label || !t.type || !t.prompt) {
        return res.status(400).json({ error: 'Each task must have id, label, type, and prompt' });
      }
      if (!['text', 'number', 'phone', 'address'].includes(t.type)) {
        return res.status(400).json({ error: `Invalid task type "${t.type}". Must be text, number, phone, or address.` });
      }
    }
    const saved = sellerStore.savePreOrderTasks(tasks);
    res.json(saved);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to save pre-order tasks' });
  }
});

// --- FAQs ---
app.get('/api/seller/faqs', (_: any, res: any) => {
  try { res.json(sellerStore.listFaqs()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list FAQs' }); }
});
app.post('/api/seller/faqs', (req: any, res: any) => {
  try {
    const { question, answer, category } = req.body || {};
    if (!question || !answer) {
      return res.status(400).json({ error: 'question and answer are required' });
    }
    const entry = sellerStore.addFaq({ question: String(question), answer: String(answer), category: String(category || 'General') });
    res.json(entry);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to add FAQ' });
  }
});
app.post('/api/seller/faqs/import', (req: any, res: any) => {
  try {
    const { faqs } = req.body || {};
    if (!Array.isArray(faqs) || faqs.length === 0) {
      return res.status(400).json({ error: 'faqs array is required' });
    }
    const imported: sellerStore.FaqEntry[] = [];
    let errors = 0;
    for (const item of faqs) {
      try {
        if (!item.question || !item.answer) {
          errors++;
          continue;
        }
        const entry = sellerStore.addFaq({
          question: String(item.question).trim(),
          answer: String(item.answer).trim(),
          category: item.category ? String(item.category).trim() : 'General',
        });
        imported.push(entry);
      } catch {
        errors++;
      }
    }
    res.json({ imported: imported.length, errors, faqs: imported });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'FAQ import failed' });
  }
});
app.put('/api/seller/faqs/:id', (req: any, res: any) => {
  try {
    const { question, answer, category } = req.body || {};
    const patch: any = {};
    if (question !== undefined) patch.question = String(question);
    if (answer !== undefined) patch.answer = String(answer);
    if (category !== undefined) patch.category = String(category);
    const updated = sellerStore.updateFaq(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'FAQ not found' });
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to update FAQ' });
  }
});
app.delete('/api/seller/faqs/:id', (req: any, res: any) => {
  try { res.json(sellerStore.deleteFaq(req.params.id)); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to delete FAQ' }); }
});

// --- Live Chats (read-only transcripts of seller conversations) ---
app.get('/api/seller/chats', (_: any, res: any) => {
  try {
    const orderList = sellerStore.listOrders();
    // Aggregate by customer — combine explicit orders with chatStore activity
    const byCustomer = new Map<string, { jid: string; name: string; lastTs: number; messageCount: number; lastMessagePreview: string; lastRole: 'user' | 'assistant' }>();
    let files: string[] = [];
    try { files = fs.readdirSync(CONVERSATIONS_DIR); } catch {}
    for (const file of files) {
      if (!file.startsWith('seller-') || !file.endsWith('.json')) continue;
      try {
        const fp = path.join(CONVERSATIONS_DIR, file);
        const stat = fs.statSync(fp);
        const msgs = JSON.parse(fs.readFileSync(fp, 'utf-8')) as { role: 'user' | 'assistant'; content: string }[];
        if (!Array.isArray(msgs) || msgs.length === 0) continue;
        const jid = file.replace(/^seller-/, '').replace(/\.json$/, '').replace(/_/g, '@');
        const last = msgs[msgs.length - 1];
        byCustomer.set(jid, {
          jid,
          name: jid.split('@')[0],
          lastTs: stat.mtimeMs,
          messageCount: msgs.length,
          lastMessagePreview: (last.content || '').slice(0, 120),
          lastRole: last.role,
        });
      } catch {}
    }
    // Enrich with customer name from orders
    for (const o of orderList) {
      const existing = byCustomer.get(o.customerJid);
      if (existing) existing.name = o.customerName;
    }
    const list = Array.from(byCustomer.values()).sort((a, b) => b.lastTs - a.lastTs);
    res.json(list);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to list chats' });
  }
});
app.get('/api/seller/chats/:jid', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const normJid = normalizeJid(jid);
    const key = sellerStore.sellerConversationKey(normJid);
    const messages = chatStore.readConversation(key);
    const summary = chatStore.readSummary(key);
    // Try to find a customer name from orders
    const orders = sellerStore.listOrders().filter(o => o.customerJid === normJid);
    const name = orders[0]?.customerName || normJid.split('@')[0];
    res.json({ jid: normJid, name, messages, summary });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to load chat' });
  }
});
app.delete('/api/seller/chats/:jid', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const normJid = normalizeJid(jid);
    const key = sellerStore.sellerConversationKey(normJid);
    chatStore.clearConversation(key);
    res.json({ success: true, jid: normJid });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to delete chat' });
  }
});
app.post('/api/seller/chats/:jid/send', async (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const normJid = normalizeJid(jid);
    const { text } = req.body || {};
    if (!text) return res.status(400).json({ error: 'text is required' });
    // Send via WhatsApp — resolve full JID (handles @lid, @s.whatsapp.net)
    const sendJid = resolveJid(normJid);
    await whatsapp.sendMessageQueued(sendJid, { text }, { showComposing: false, delayMs: randomInt(500, 2000) });
    // Save to conversation history using normalized JID for key
    const key = sellerStore.sellerConversationKey(normJid);
    await chatStore.appendToConversation(key, { role: 'assistant', content: text });
    res.json({ success: true, jid: normJid });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to send message' });
  }
});
app.get('/api/seller/chats/:jid/orders', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const normJid = normalizeJid(jid);
    const orders = sellerStore.listOrders().filter(o => o.customerJid === normJid);
    res.json(orders);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to load orders' });
  }
});
app.post('/api/seller/products/bulk-delete', (req: any, res: any) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'ids array is required' });
    }
    // Delete images for deleted products
    for (const id of ids) {
      const prod = sellerStore.getProduct(id);
      if (prod?.imageUrl && prod.imageUrl.startsWith('/api/seller/images/')) {
        sellerStore.deleteImageByUrl(prod.imageUrl);
      }
    }
    for (const id of ids) { sellerStore.deleteProduct(id); }
    res.json(sellerStore.listProducts());
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Bulk delete failed' });
  }
});
app.post('/api/seller/products/:id/duplicate', (req: any, res: any) => {
  try {
    const original = sellerStore.getProduct(req.params.id);
    if (!original) return res.status(404).json({ error: 'Product not found' });
    const copy = sellerStore.addProduct({
      name: original.name + ' (Copy)',
      price: original.price,
      currency: original.currency,
      description: original.description,
      imageUrl: original.imageUrl,
      stock: original.stock,
      keywords: [...original.keywords],
      minPrice: original.minPrice,
      category: original.category,
      variants: original.variants ? [...original.variants] : undefined,
      isTrending: original.isTrending === true,
    });
    res.json(copy);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Duplicate failed' });
  }
});

app.get('/api/seller/products/categories', (_: any, res: any) => {
  try {
    const products = sellerStore.listProducts();
    const catSet = new Set<string>();
    for (const p of products) {
      if (p.category) catSet.add(p.category);
    }
    res.json(Array.from(catSet).sort());
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to list categories' });
  }
});

app.get('/api/seller/products/export', (_: any, res: any) => {
  try {
    const products = sellerStore.listProducts();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="products-${new Date().toISOString().slice(0,10)}.json"`);
    res.json(products);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Export failed' });
  }
});

app.post('/api/seller/products/import', (req: any, res: any) => {
  try {
    const { products } = req.body || {};
    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ error: 'products array is required' });
    }
    const imported: sellerStore.Product[] = [];
    let errors = 0;
    for (const item of products) {
      try {
        if (!item.name || typeof item.price !== 'number' || !item.currency) {
          errors++;
          continue;
        }
        const p = sellerStore.addProduct({
          name: String(item.name).trim(),
          price: Number(item.price),
          currency: String(item.currency).trim().toUpperCase(),
          description: String(item.description || '').trim(),
          imageUrl: item.imageUrl ? String(item.imageUrl) : undefined,
          stock: Math.max(0, Math.floor(Number(item.stock) || 0)),
          keywords: Array.isArray(item.keywords) ? item.keywords.map((k: any) => String(k).trim()).filter(Boolean) : [],
          minPrice: item.minPrice !== undefined && item.minPrice !== null ? Math.max(0, Number(item.minPrice)) : undefined,
          category: item.category ? String(item.category).trim() : undefined,
          variants: Array.isArray(item.variants) ? item.variants : undefined,
          isTrending: item.isTrending === true,
        });
        imported.push(p);
      } catch {
        errors++;
      }
    }
    res.json({ imported: imported.length, errors, products: imported });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Import failed' });
  }
});

// --- Seller Analytics / Data Collection Spreadsheet ---

app.get('/api/seller/analytics/fields', (_: any, res: any) => {
  try { res.json(dataAnalytics.listFields()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list analytics fields' }); }
});

app.put('/api/seller/analytics/fields', (req: any, res: any) => {
  try {
    const fields = req.body;
    if (!Array.isArray(fields)) return res.status(400).json({ error: 'fields array is required' });
    const saved = dataAnalytics.saveFields(fields);
    res.json(saved);
  } catch (e: any) { res.status(500).json({ error: e.message || 'Failed to save fields' }); }
});

app.get('/api/seller/analytics/rows', (_: any, res: any) => {
  try { res.json(dataAnalytics.listRows()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list analytics rows' }); }
});

app.put('/api/seller/analytics/rows/:id', (req: any, res: any) => {
  try {
    const { values } = req.body || {};
    if (values && typeof values === 'object') {
      const updated = dataAnalytics.updateRowValues(req.params.id, values);
      if (!updated) return res.status(404).json({ error: 'Row not found' });
      return res.json(updated);
    }
    const updated = dataAnalytics.updateRow(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Row not found' });
    res.json(updated);
  } catch (e: any) { res.status(500).json({ error: e.message || 'Failed to update row' }); }
});

app.delete('/api/seller/analytics/rows/:id', (req: any, res: any) => {
  try { res.json(dataAnalytics.deleteRow(req.params.id)); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to delete row' }); }
});

app.post('/api/seller/analytics/auto-fill', async (req: any, res: any) => {
  try {
    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');
    const aiOpts = {
      provider,
      model,
      apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
    };

    const fields = dataAnalytics.getEnabledFields();
    if (fields.length === 0) {
      return res.status(400).json({ error: 'No enabled fields configured. Add fields first.' });
    }

    // Gather all seller conversations from chatStore
    let files: string[] = [];
    try { files = fs.readdirSync(CONVERSATIONS_DIR); } catch {}
    const conversationKeys: { key: string; jid: string; name: string }[] = [];

    for (const file of files) {
      if (!file.startsWith('seller-') || !file.endsWith('.json')) continue;
      try {
        const fp = path.join(CONVERSATIONS_DIR, file);
        if (!fs.existsSync(fp)) continue;
        const jid = file.replace(/^seller-/, '').replace(/\.json$/, '').replace(/_/g, '@');
        conversationKeys.push({ key: file.replace('.json', ''), jid, name: jid.split('@')[0] });
      } catch {}
    }

    // Enrich names from orders
    const ordersList = sellerStore.listOrders();
    for (const c of conversationKeys) {
      const order = ordersList.find(o => normalizeJid(o.customerJid) === normalizeJid(c.jid));
      if (order?.customerName) c.name = order.customerName;
    }

    if (conversationKeys.length === 0) {
      return res.json({ success: true, count: 0, message: 'No seller conversations found to analyze.' });
    }

    const results: { jid: string; name: string; values: Record<string, string>; confidence: string; error?: string }[] = [];

    for (const conv of conversationKeys) {
      try {
        const messages = chatStore.readConversation(conv.key);
        if (!messages || messages.length === 0) continue;

        const { values, confidence, error } = await extractFromConversation(messages as any, fields, conv.name, aiOpts);

        dataAnalytics.upsertRow({
          customerJid: conv.jid,
          customerName: conv.name,
          values,
          lastMessageAt: messages[messages.length - 1]?.content ? new Date().toISOString() : null,
        });

        results.push({ jid: conv.jid, name: conv.name, values, confidence, error });
      } catch (e: any) {
        console.error(`[Analytics] Extraction failed for ${conv.jid}:`, e.message || e);
      }
    }

    dataAnalytics.saveAnalyticsConfig({ lastAutoFillAt: new Date().toISOString() });

    res.json({
      success: true,
      count: results.length,
      results,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Auto-fill failed' });
  }
});

app.post('/api/seller/analytics/auto-fill/:jid', async (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const normJid = normalizeJid(jid);
    const key = sellerStore.sellerConversationKey(normJid);
    const messages = chatStore.readConversation(key);
    if (!messages || messages.length === 0) {
      return res.status(404).json({ error: 'No conversation found for this customer' });
    }

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');
    const aiOpts = { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl };

    const fields = dataAnalytics.getEnabledFields();
    const customerName = normJid.split('@')[0];
    const { values, confidence, error } = await extractFromConversation(messages as any, fields, customerName, aiOpts);

    dataAnalytics.upsertRow({
      customerJid: normJid,
      customerName,
      values,
      lastMessageAt: new Date().toISOString(),
    });

    res.json({ success: true, jid: normJid, values, confidence, error });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Auto-fill failed for this customer' });
  }
});

app.get('/api/seller/analytics/export', (_: any, res: any) => {
  try {
    const rows = dataAnalytics.listRows();
    const fields = dataAnalytics.listFields();
    const csv = dataAnalytics.exportAnalyticsCsv(rows, fields);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="seller-analytics.csv"');
    res.send(csv);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Export failed' });
  }
});

app.get('/api/seller/analytics/config', (_: any, res: any) => {
  try { res.json(dataAnalytics.getAnalyticsConfig()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to get config' }); }
});

app.put('/api/seller/analytics/config', (req: any, res: any) => {
  try { res.json(dataAnalytics.saveAnalyticsConfig(req.body || {})); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to save config' }); }
});

app.get('/api/schedules', (_: any, res: any) => res.json(db.getSchedules()));
app.post('/api/schedules', (req: any, res: any) => {
  const { jid, message, time, days } = req.body;
  if (!jid || !message || !time) return res.status(400).json({ error: 'jid, message, and time required' });
  res.json(db.addSchedule({ id: uuidv4(), jid, message, time, days: days || [], enabled: true }));
});
app.delete('/api/schedules/:id', (req: any, res: any) => res.json(db.deleteSchedule(req.params.id)));

// --- AI TASKS API ---
app.get('/api/ai-tasks', (_: any, res: any) => res.json(db.getAITasks()));

app.post('/api/ai-tasks', (req: any, res: any) => {
  const { name, instruction, targetJid, schedule, contextSources, recentMessagesCount } = req.body;
  if (!name || !instruction || !targetJid || !schedule) {
    return res.status(400).json({ error: 'name, instruction, targetJid, and schedule are required' });
  }
  const task: db.AITask = {
    id: uuidv4(),
    name,
    instruction,
    targetJid,
    schedule: { time: schedule.time || '09:00', days: schedule.days || [] },
    contextSources: {
      recentMessages: contextSources?.recentMessages ?? true,
      memoryArchive: contextSources?.memoryArchive ?? false,
      webSearch: contextSources?.webSearch ?? false,
      conversationHistory: contextSources?.conversationHistory ?? false,
    },
    recentMessagesCount: recentMessagesCount || 50,
    enabled: true,
    createdAt: new Date().toISOString(),
  };
  const list = db.addAITask(task);
  res.json(list);
});

app.put('/api/ai-tasks/:id', (req: any, res: any) => {
  const { id: _bodyId, ...updateData } = req.body;
  const updated = db.updateAITask(req.params.id, updateData);
  if (!updated) return res.status(404).json({ error: 'Task not found' });
  res.json(updated);
});

app.delete('/api/ai-tasks/:id', (req: any, res: any) => {
  const list = db.deleteAITask(req.params.id);
  res.json(list);
});

app.post('/api/ai-tasks/:id/run', async (req: any, res: any) => {
  try {
    const result = await runAITaskNow(req.params.id, whatsapp, io, whatsapp.messages);
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message || 'Task execution failed' });
  }
});

// --- AI TASK TEMPLATES ---
app.get('/api/ai-task-templates', (_: any, res: any) => {
  res.json(TASK_TEMPLATES);
});

app.post('/api/ai-task-templates/:templateId/use', (req: any, res: any) => {
  const template = TASK_TEMPLATES.find(t => t.id === req.params.templateId);
  if (!template) return res.status(404).json({ error: 'Template not found' });
  const task: db.AITask = {
    id: uuidv4(),
    name: template.name,
    instruction: template.instruction,
    targetJid: req.body.targetJid || '',
    schedule: { ...template.schedule },
    contextSources: { ...template.contextSources },
    recentMessagesCount: 50,
    enabled: false,
    createdAt: new Date().toISOString(),
  };
  const list = db.addAITask(task);
  res.json({ task, list });
});

// --- AI TASK TEST (dry run) ---
app.post('/api/ai-tasks/test', async (req: any, res: any) => {
  try {
    const { instruction, contextSources, recentMessagesCount } = req.body;
    if (!instruction) return res.status(400).json({ error: 'instruction is required' });

    const fakeTask: db.AITask = {
      id: 'test-' + Date.now(),
      name: 'Test',
      instruction,
      targetJid: '',
      schedule: { time: '00:00', days: [] },
      contextSources: {
        recentMessages: contextSources?.recentMessages ?? false,
        memoryArchive: contextSources?.memoryArchive ?? false,
        webSearch: contextSources?.webSearch ?? false,
        conversationHistory: false,
      },
      recentMessagesCount: recentMessagesCount || 20,
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    const settings = db.getSettings();
    const aiOpts = {
      provider: (settings.aiProvider || 'ollama') as 'ollama' | 'groq' | 'cerebras' | 'llm7',
      model: settings.aiProvider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : settings.aiProvider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : settings.aiProvider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant'),
      apiKey: settings.aiProvider === 'cerebras' ? settings.aiCerebrasApiKey : settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
      apiKeys: settings.aiProvider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
    };

    const result = await testAITask(fakeTask, aiOpts, whatsapp.messages);
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message || 'Test failed' });
  }
});

// --- AI TASK HISTORY ---
app.get('/api/ai-task-history', (req: any, res: any) => {
  const taskId = req.query.taskId as string | undefined;
  res.json(db.getAITaskHistory(taskId));
});

app.delete('/api/ai-task-history', (req: any, res: any) => {
  const taskId = req.query.taskId as string | undefined;
  db.clearAITaskHistory(taskId);
  res.json({ success: true });
});



// --- AGENT LOOP API ---
const agentSessions = new Map<string, { id: string; goal: string; status: string; step: number; maxSteps: number; elapsedMs: number; history: any[]; summary: string }>();

app.post('/api/agent/run', async (req: any, res: any) => {
  try {
    const { goal, config } = req.body;
    if (!goal) return res.status(400).json({ success: false, error: 'goal is required' });

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');

    const loopConfig = {
      maxSteps: Math.min(Math.max(1, config?.maxSteps || 50), 100),
      maxDurationMinutes: Math.min(Math.max(1, config?.maxDurationMinutes || 30), 60),
      temperature: Math.min(Math.max(0.1, config?.temperature ?? 0.7), 2.0),
      enabledTools: {
        system: config?.enabledTools?.system !== false,
        files: config?.enabledTools?.files !== false,
        notes: config?.enabledTools?.notes !== false,
        screenshot: config?.enabledTools?.screenshot !== false,
        command: config?.enabledTools?.command === true,
        power: config?.enabledTools?.power === true,
        clipboard: config?.enabledTools?.clipboard !== false,
        media: config?.enabledTools?.media !== false,
        webcam: config?.enabledTools?.webcam !== false,
        tts: config?.enabledTools?.tts !== false,
        audio: config?.enabledTools?.audio === true,
        bluetooth: config?.enabledTools?.bluetooth !== false,
        brightness: config?.enabledTools?.brightness !== false,
        display: config?.enabledTools?.display !== false,
        usb: config?.enabledTools?.usb !== false,
        windows: config?.enabledTools?.windows !== false,
        developer: config?.enabledTools?.developer !== false,
        email: config?.enabledTools?.email === true,
        automation: config?.enabledTools?.automation !== false,
        browser: config?.enabledTools?.browser !== false,
      },
      workingDir: config?.workingDir || process.env.USERPROFILE || '',
      notesDir: config?.notesDir || (process.env.USERPROFILE || '') + '\\Documents\\Notes',
      smtp: {
        smtpServer: config?.smtpServer || '',
        smtpPort: Number(config?.smtpPort) || 587,
        smtpUser: config?.smtpUser || '',
        smtpPass: config?.smtpPass || '',
        smtpFrom: config?.smtpFrom || '',
      },
    };

    const agentApiKey = provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey;
    const agentApiKeys = provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys;
    const sessionId = createSession(goal, loopConfig, {
      provider, model,
      apiKey: agentApiKey,
      apiKeys: agentApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
    }, (type, data) => {
      try { io.emit(type, data); } catch {}
    });

    agentSessions.set(sessionId, { id: sessionId, goal, status: 'running', step: 0, maxSteps: loopConfig.maxSteps, elapsedMs: 0, history: [], summary: '' });

    runLoop(sessionId, {
      provider, model,
      apiKey: agentApiKey,
      apiKeys: agentApiKeys,
      ollamaUrl: settings.aiOllamaUrl,
    }).then((result) => {
      const s = getSessionStatus(sessionId);
      if (s) {
        agentSessions.set(sessionId, s);
        try { io.emit('agent-loop-status', { sessionId, status: s.status, step: s.step, maxSteps: s.maxSteps, elapsedMs: s.elapsedMs, summary: s.summary }); } catch {}
      }
    }).catch((e) => {
      console.error('[AgentLoop] Run error:', e);
      try { io.emit('agent-loop-status', { sessionId, status: 'failed', error: e.message }); } catch {}
    });

    res.json({ success: true, sessionId });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message || 'Failed to start agent' });
  }
});

app.post('/api/agent/:sessionId/cancel', (req: any, res: any) => {
  try {
    const ok = cancelSession(req.params.sessionId);
    res.json({ success: ok });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get('/api/agent/:sessionId/status', (req: any, res: any) => {
  try {
    const s = getSessionStatus(req.params.sessionId);
    if (!s) return res.status(404).json({ success: false, error: 'Session not found' });
    res.json({ success: true, session: s });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete('/api/agent/:sessionId', (req: any, res: any) => {
  try {
    const ok = deleteSession(req.params.sessionId);
    agentSessions.delete(req.params.sessionId);
    res.json({ success: ok });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// --- WEBSITE RESEARCHER API ---

import * as websiteScraper from './website-scraper';

app.post('/api/website-researcher/scrape', (req: any, res: any) => {
  try {
    const { url: targetUrl, dataTypes } = req.body || {};
    if (!targetUrl || typeof targetUrl !== 'string') {
      return res.status(400).json({ error: 'url is required' });
    }

    // Validate dataTypes if provided
    const validTypes = ['products', 'blogs', 'faqs', 'categories', 'contacts', 'businessInfo', 'siteInfo'];
    const filterTypes: string[] | undefined = Array.isArray(dataTypes) && dataTypes.length > 0
      ? dataTypes.filter((t: string) => validTypes.includes(t))
      : undefined;

    // Synchronously create the scrape entry and get an ID (no await needed)
    const id = websiteScraper.createScrape(targetUrl.trim(), (progress, message, scrapeId) => {
      try { io.emit('website-scraper-progress', { id: scrapeId, progress, message }); } catch {}
    });

    // Fire the actual scrape in the background (never await)
    websiteScraper.runScrape(id, (progress, message, scrapeId) => {
      try { io.emit('website-scraper-progress', { id: scrapeId, progress, message }); } catch {}
    }, filterTypes).catch((e: any) => console.error('[WebsiteScraper] Background scrape failed:', e.message));

    // Return the ID immediately — the client polls status
    res.json({ success: true, id });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Scrape failed' });
  }
});

app.get('/api/website-researcher/result/:id', (req: any, res: any) => {
  try {
    const result = websiteScraper.getResult(req.params.id);
    if (!result) return res.status(404).json({ error: 'Result not found' });
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to get result' });
  }
});

app.get('/api/website-researcher/status/:id', (req: any, res: any) => {
  try {
    const result = websiteScraper.getResult(req.params.id);
    if (!result) return res.status(404).json({ error: 'Result not found' });
    res.json({
      id: result.id,
      status: result.status,
      progress: result.progress,
      pagesScanned: result.pagesScanned,
      error: result.error,
      completedAt: result.completedAt,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to get status' });
  }
});

app.get('/api/website-researcher/history', (_: any, res: any) => {
  try {
    res.json(websiteScraper.listResults());
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to list history' });
  }
});

app.delete('/api/website-researcher/history/:id', (req: any, res: any) => {
  try {
    const deleted = websiteScraper.deleteResult(req.params.id);
    res.json({ success: deleted });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to delete history item' });
  }
});

app.post('/api/website-researcher/abort/:id', (req: any, res: any) => {
  try {
    const aborted = websiteScraper.abortScrape(req.params.id);
    res.json({ success: aborted });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to abort' });
  }
});

// --- MEMORY (Silent Historian) API ---
app.get('/api/memory/groups', (_: any, res: any) => {
  const modes = db.getModes();
  const historian = modes.find(m => m.id === 'silent-historian');
  const watchedGroups: string[] = historian?.config?.watchedGroups || [];
  const archives = memoryStore.getArchiveList(watchedGroups);
  const stats = memoryStore.getArchiveStats(watchedGroups);
  const enriched = archives.map(a => {
    const group = whatsapp.groups.find((g: any) => g.jid === a.groupJid);
    return { ...a, groupName: group?.name || group?.subject || a.groupName };
  });
  res.json({ archives: enriched, stats });
});

app.get('/api/memory/query', async (req: any, res: any) => {
  try {
    const q = (req.query.q as string || '').trim();
    const groupJid = req.query.groupJid as string || undefined;
    if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');

    const aiOpts = { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl };
    const result = await memoryStore.queryMemory(q, queryAI, aiOpts, groupJid, settings.memoryContextLimit);
    res.json(result);
  } catch (e: any) {
    console.error('[Memory API] Query error:', e);
    res.status(500).json({ error: e.message || 'Memory query failed' });
  }
});

app.post('/api/memory/query', async (req: any, res: any) => {
  try {
    const { query, groupJid } = req.body;
    if (!query) return res.status(400).json({ error: 'Query is required' });

    const settings = db.getSettings();
    const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
    const model = provider === 'ollama'
      ? (settings.aiModel || 'qwen2.5:0.5b')
      : provider === 'cerebras'
        ? (settings.aiModel || 'gpt-oss-120b')
        : provider === 'llm7'
          ? (settings.llm7Model || 'default')
          : (settings.aiModel || 'llama-3.1-8b-instant');

    const aiOpts = { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl };
    const result = await memoryStore.queryMemory(query, queryAI, aiOpts, groupJid, settings.memoryContextLimit);
    res.json(result);
  } catch (e: any) {
    console.error('[Memory API] Query error:', e);
    res.status(500).json({ error: e.message || 'Memory query failed' });
  }
});

app.get('/api/memory/archive/:jid', (req: any, res: any) => {
  const jid = decodeURIComponent(req.params.jid);
  const limit = Math.min(parseInt(req.query.limit as string) || 100, 500);
  const offset = parseInt(req.query.offset as string) || 0;
  const data = memoryStore.getArchive(jid, limit, offset);
  if (!data) return res.status(404).json({ error: 'No archive found for this group' });
  res.json(data);
});

app.delete('/api/memory/archive/:jid', (req: any, res: any) => {
  const jid = decodeURIComponent(req.params.jid);
  const deleted = memoryStore.clearArchive(jid);
  res.json({ success: deleted });
});

// --- HISTORY BACKFILL API ---
app.post('/api/memory/fetch-history/:jid', async (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    if (whatsapp.status !== 'connected') {
      return res.status(400).json({ error: 'WhatsApp not connected' });
    }
    const state = getBackfillState(jid);
    if (state.running) {
      return res.json({ status: 'already_running', fetched: state.totalFetched });
    }
    backfillGroupHistory(jid).catch(e => console.error('[Backfill] Async error:', e));
    res.json({ status: 'started' });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to start backfill' });
  }
});

app.get('/api/memory/fetch-history/status/:jid', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const state = getBackfillState(jid);
    res.json({ running: state.running, totalFetched: state.totalFetched, batchCount: state.batchCount });
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Failed to get status' });
  }
});

// Direct keyword search in archive (no AI)
app.get('/api/memory/search/:jid', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    const q = (req.query.q as string || '').trim();
    if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const results = memoryStore.searchArchives({ groupJid: jid, keyword: q, limit });
    const group = results.find(r => r.groupJid === jid);
    if (group) {
      res.json({ messages: group.messages, totalMatches: group.totalMatches, groupName: group.groupName });
    } else {
      res.json({ messages: [], totalMatches: 0, groupName: jid });
    }
  } catch (e: any) {
    res.status(500).json({ error: e.message || 'Search failed' });
  }
});

// --- REHOOK API ---
app.get('/api/rehook/pending', (_: any, res: any) => {
  try { res.json(rehookStore.listPendingRehooks()); }
  catch (e: any) { res.status(500).json({ error: e.message || 'Failed to list rehooks' }); }
});

app.delete('/api/rehook/pending/:jid', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    rehookStore.removeRehook(jid);
    res.json({ success: true });
  } catch (e: any) { res.status(500).json({ error: e.message || 'Failed to remove rehook' }); }
});

app.post('/api/rehook/pending/:jid/stop', (req: any, res: any) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    rehookStore.stopRehook(jid);
    res.json({ success: true });
  } catch (e: any) { res.status(500).json({ error: e.message || 'Failed to stop rehook' }); }
});

// SPA fallback for embedded assets (must be after all API routes)
if (isProduction) {
  serveEmbedded(app);
}

// --- STARTUP DIAGNOSTICS ---
function logStartupDiagnostics() {
  const loadedModeIds = new Set(allModes.map(m => m.id));
  const sellerLoaded = loadedModeIds.has('seller');
  console.log('\n=== MODE BOOT DIAGNOSTICS ===');
  console.log(`Loaded ${allModes.length} modes: ${allModes.map(m => m.id).join(', ')}`);
  console.log(`Seller mode registered: ${sellerLoaded ? 'YES' : 'NO'}`);
  if (!sellerLoaded) {
    console.error('[Boot] CRITICAL: seller mode is NOT registered. Check modes/seller.ts and modes/index.ts.');
  }

  try {
    const dbModes = db.getModes();
    const enabled = dbModes.filter(m => m.enabled).map(m => m.id);
    console.log(`Modes in db (${dbModes.length}): ${dbModes.map(m => `${m.id}${m.enabled ? ' [ON]' : ''}`).join(', ')}`);
    console.log(`Enabled modes: ${enabled.length ? enabled.join(', ') : '(none)'}`);

    // AI-reply modes that would actually send a message to a person
    const aiReplyModes = new Set(['seller', 'auto-reply-all', 'command', 'ai-chat', 'ai-sender']);
    const enabledReply = enabled.filter(id => aiReplyModes.has(id));
    if (enabledReply.length === 0) {
      console.warn('[Boot] WARNING: no AI-reply mode is enabled — the bot will NOT respond to DMs/messages.');
      console.warn('[Boot]   Open /seller and toggle the master switch ON, or enable a reply mode in /modes.');
    } else {
      console.log(`AI-reply modes active: ${enabledReply.join(', ')}`);
    }

    // Migrate: ensure seller is in modes.json so toggling works
    const sellerInDb = dbModes.find(m => m.id === 'seller');
    if (!sellerInDb) {
      console.warn('[Boot] Seller not in modes.json — adding default entry.');
      dbModes.push({ id: 'seller', enabled: false, config: {} });
      db.setModes(dbModes);
    } else if (!sellerInDb.config || Object.keys(sellerInDb.config).length === 0) {
      // No-op; seller config is initialized in the store on first toggle
    }
  } catch (e: any) {
    console.error('[Boot] Diagnostic read error:', e.message || e);
  }

  // Seller store sanity check
  try {
    const products = sellerStore.listProducts();
    const orders = sellerStore.listOrders();
    console.log(`Seller store: ${products.length} product(s), ${orders.length} order(s)`);
  } catch (e: any) {
    console.error('[Boot] Seller store read error:', e.message || e);
  }
  console.log('=== END DIAGNOSTICS ===\n');
}

logStartupDiagnostics();

// --- Graceful shutdown: clean up Chrome process ---
function shutdownHandler(signal: string) {
  console.log(`\n[Server] Received ${signal}, shutting down gracefully...`);
  closeBrowser().catch((e: any) => console.error('[Server] Error during Chrome cleanup:', e));
  server.close(() => {
    console.log('[Server] HTTP server closed');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('[Server] Forced exit after timeout');
    process.exit(1);
  }, 10000).unref();
}
process.on('SIGINT', () => shutdownHandler('SIGINT'));
process.on('SIGTERM', () => shutdownHandler('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled rejection:', reason);
});

// --- START ---
const PORT = 3001;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  whatsapp.connect().catch((e: any) => console.error('[Server] Initial connect failed:', e));
  if (isProduction && !process.env.WH_ELECTRON) {
    setTimeout(() => {
      open(`http://localhost:${PORT}`).catch(() => {
        const { exec } = require('child_process');
        exec(`start http://localhost:${PORT}`);
      });
    }, 2000);
  }
});

