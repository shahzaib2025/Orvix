import { default as makeWASocket, DisconnectReason, useMultiFileAuthState, fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
import { wrapSocket, getStealthSocketConfig, credsSnapshot, LidResolver } from 'baileys-antiban';
import { Boom } from '@hapi/boom';
import * as fs from 'fs';
import * as path from 'path';
import pino from 'pino';
import * as QRCode from 'qrcode';
import { DATA_DIR, SESSION_DIR } from '../store/paths';
import * as db from '../store/db';
import { markReplied } from '../modes/state';

const MSG_FILE = path.join(DATA_DIR, 'messages.json');
const CONTACTS_FILE = path.join(DATA_DIR, 'contacts.json');
const CHATS_FILE = path.join(DATA_DIR, 'chats.json');
const GROUPS_FILE = path.join(DATA_DIR, 'groups.json');
const LID_MAP_FILE = path.join(DATA_DIR, 'lid-map.json');
const MAX_MESSAGES = 2000;
const CONNECT_TIMEOUT_MS = 45000;
const RECONNECT_DELAY_MS = 5000;
const MAX_RECONNECT_ATTEMPTS = 3;
const PERSIST_DEBOUNCE_MS = 2000;
const MAX_PERSIST_RETRY = 3;

function phoneNumberFromValue(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text.includes('@lid')) return '';
  if (text.includes('@')) {
    const [local, host] = text.split('@');
    if (host !== 's.whatsapp.net' && host !== 'c.us') return '';
    return local.replace(/\D/g, '');
  }
  const digits = text.replace(/\D/g, '');
  return digits.length >= 5 ? digits : '';
}

function isDisplayableContactName(value: unknown): value is string {
  const text = String(value || '').trim();
  return Boolean(text) && !text.includes('@lid') && !/^lid[:\d]/i.test(text);
}

export function randomInt(min: number, max: number): number {
  if (min > max) [min, max] = [max, min];
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function jitterMs(baseMs: number, jitterRange?: number): number {
  const range = jitterRange ?? Math.min(1000, Math.round(baseMs * 0.3));
  return baseMs + randomInt(100, Math.max(100, range));
}

/**
 * True Box-Muller Gaussian (Normal) Distribution delay generator.
 * Real human responses cluster around a bell curve, not uniform randomness.
 */
export function gaussianDelay(meanMs: number, stdevMs: number, minMs = 800, maxMs = 12000): number {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const num = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  const result = Math.round(num * stdevMs + meanMs);
  return Math.min(Math.max(result, minMs), maxMs);
}

/**
 * Calculates human reading duration based on incoming word count.
 * Prevents answering instantly (0ms) before a human could realistically read.
 */
export function calculateReadingDelay(wordCount: number): number {
  const base = Math.min(Math.max(wordCount * 110, 1100), 6500);
  return gaussianDelay(base, base * 0.22, 900, 7500);
}

/**
 * Calculates typing duration based on character count (35-50ms per character).
 */
export function calculateHumanTypingDuration(charCount: number): number {
  const mean = Math.min(Math.max(charCount * 40, 1200), 7500);
  return gaussianDelay(mean, mean * 0.2, 900, 8500);
}

/**
 * Injects invisible zero-width unicode characters (\u200B, \u200C, \u200D)
 * into words to break repetitive SHA-256 payload hashing by Meta spam filters.
 */
export function injectTextEntropy(text: string): string {
  if (!text || text.length < 8) return text;
  const zeroWidth = ['\u200B', '\u200C', '\u200D'];
  return text.split(' ').map((word, idx) => {
    if (idx % 3 === 0 && word.length > 2) {
      const char = zeroWidth[Math.floor(Math.random() * zeroWidth.length)];
      const mid = Math.floor(word.length / 2);
      return word.slice(0, mid) + char + word.slice(mid);
    }
    return word;
  }).join(' ');
}

/**
 * Detects whether an incoming message is an opt-out / stop request.
 * Covers English, common Bengali phrases, and standard SMS/WhatsApp opt-out keywords.
 */
const STOP_PATTERNS = [
  /^\s*(?:stop|unsubscribe|cancel|end|quit|optout|opt-out)\b/i,
  /\b(?:don'?t\s+message\s+(?:me\s+)?(?:again)?|leave\s+me\s+alone|remove\s+(?:my\s+number|me)|not\s+interested|wrong\s+number|who\s+(?:are\s+you|is\s+this)|stop\s+messaging)\b/i,
  /\b(?:amar\s+number\s+muche\s+phelun|ar\s+message\s+diben\s+na|ar\s+message\s+korben\s+na|message\s+pathaben\s+na)\b/i,
  /(?:^|\s)(?:থামুন|আর\s+মেসেজ\s+দিবেন\s+না|মেসেজ\s+বন্ধ\s+করুন)(?:\s|$|[.,!?])/i
];

export function isStopRequest(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length > 120) return false;
  return STOP_PATTERNS.some(p => p.test(trimmed));
}

/**
 * Applies micro-jitter salting to media buffers (images, PDFs, documents)
 * to ensure that identical files have distinct SHA-256 hashes across recipients.
 */
export function jitterMediaBuffer(buffer: Buffer): Buffer {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return buffer;
  const salt = Buffer.from(`\n%salt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  return Buffer.concat([buffer, salt]);
}

export function randomTypingDelay(wordCount: number, speed: 'slow' | 'normal' | 'fast' = 'normal'): number {
  const perWord = speed === 'slow' ? 300 : speed === 'fast' ? 80 : 150;
  const base = wordCount * perWord;
  return jitterMs(base, Math.min(1500, base * 0.4));
}

interface QueuedMessage {
  jid: string;
  content: any;
  options: {
    delayMs?: number;
    showComposing?: boolean;
    typingSpeed?: 'slow' | 'normal' | 'fast';
    quoted?: any;
  };
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

const MIN_CONVERSATION_GAP_MS = 3000;
const GLOBAL_RATE_WINDOW_MS = 60000;
const MAX_GLOBAL_RATE = 30;
const MAX_QUEUE_SIZE = 200;

export class WhatsAppClient {
  public sock: any = null;
  /** Raw baileys socket (unwrapped, no anti-ban) used for instant-mode sends */
  public rawSock: any = null;
  /** When true, sendMessage bypasses anti-ban for instant AI replies */
  public instantMode: boolean = false;
  public qr: string | null = null;
  public pairingCode: string | null = null;
  public status: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  public userJid: string | null = null;
  public lidJid: string | null = null;
  public lidResolver: LidResolver | null = null;
  public contacts: any[] = [];
  public chats: any[] = [];
  public messages: any[] = [];
  public groups: any[] = [];
  private eventCallbacks: Map<string, Function[]> = new Map();
  private reconnectTimer: any = null;
  private connectionTimer: any = null;
  private persistTimer: any = null;
  private isConnecting = false;
  private reconnectAttempts = 0;
  private hasConnectedOnce = false;
  private knownMessageIds: Set<string> = new Set();
  private groupsFetched = false;
  private sockCleanup: (() => void) | null = null;
  private pairingCodePromise: { resolve: (code: string) => void; reject: (err: Error) => void } | null = null;
  public isOnline = false;

  private sendQueue: QueuedMessage[] = [];
  private processingQueue = false;
  private lastSentAt: Map<string, number> = new Map();
  private globalSendTimestamps: number[] = [];
  private queuePaused = false;
  private offlineTimer: any = null;

  constructor() {
    this.initLidResolver();
    this.loadData();
    this.on('status', (status: string) => {
      if (status === 'connected') {
        this.queuePaused = false;
        if (this.sendQueue.length > 0 && !this.processingQueue) {
          this.processQueue();
        }
      }
    });
  }

  private initLidResolver() {
    try {
      this.lidResolver = new LidResolver({
        canonical: 'pn',
        maxEntries: 10_000,
        persistence: {
          load: async () => {
            try {
              return JSON.parse(await fs.promises.readFile(LID_MAP_FILE, 'utf8'));
            } catch { return {}; }
          },
          save: async (map) => {
            try {
              await fs.promises.writeFile(LID_MAP_FILE, JSON.stringify(map));
            } catch (e) {
              console.error('[Client] lid-map persist error:', e);
            }
          },
        },
      });
    } catch (e) {
      console.error('[Client] LidResolver init error:', e);
    }
  }

  private learnLidPair(first: unknown, second: unknown): void {
    if (typeof first !== 'string' || typeof second !== 'string') return;
    const lid = first.endsWith('@lid') ? first : second.endsWith('@lid') ? second : '';
    const pn = first.endsWith('@lid') ? second : second.endsWith('@lid') ? first : '';
    if (lid && pn && !pn.endsWith('@lid')) this.lidResolver?.learn({ lid, pn });
  }

  private normalizeContactRecord(contact: any): any {
    const rawJid = String(contact?.jid || contact?.id || contact?.lid || '').trim();
    const lid = [contact?.lid, contact?.id, contact?.jid].find((value) => String(value || '').endsWith('@lid')) || '';
    let phoneNumber = phoneNumberFromValue(contact?.phoneNumber)
      || phoneNumberFromValue(contact?.pn)
      || phoneNumberFromValue(contact?.jid)
      || phoneNumberFromValue(contact?.id);

    if (lid && phoneNumber) {
      this.lidResolver?.learn({ lid, pn: `${phoneNumber}@s.whatsapp.net` });
    }

    const resolvedJid = this.resolveJid(rawJid);
    phoneNumber = phoneNumber || phoneNumberFromValue(resolvedJid);
    const canonicalJid = phoneNumber ? `${phoneNumber}@s.whatsapp.net` : resolvedJid;
    const name = [contact?.name, contact?.notify, contact?.verifiedName, contact?.pushName, contact?.displayName]
      .find(isDisplayableContactName) || phoneNumber || '';

    const safeContact = { ...(contact || {}) };
    delete safeContact.lid;
    return {
      ...safeContact,
      jid: canonicalJid,
      id: canonicalJid,
      name,
      notify: name,
      phoneNumber,
    };
  }

  private normalizeChatRecord(chat: any): any {
    const rawJid = String(chat?.jid || chat?.id || '').trim();
    const resolvedJid = this.resolveJid(rawJid);
    const contact = this.contacts.find((entry: any) =>
      String(entry?.jid || entry?.id || '') === resolvedJid || String(entry?.jid || entry?.id || '') === rawJid
    );
    const phoneNumber = phoneNumberFromValue(chat?.phoneNumber)
      || phoneNumberFromValue(contact?.phoneNumber)
      || phoneNumberFromValue(resolvedJid);
    const name = [chat?.name, chat?.subject, chat?.notify, contact?.name, contact?.notify]
      .find(isDisplayableContactName) || phoneNumber || '';

    return {
      ...chat,
      jid: resolvedJid,
      id: resolvedJid,
      name,
      phoneNumber,
    };
  }

  /** Toggle instant mode at runtime — when true, sendMessage bypasses anti-ban entirely */
  setInstantMode(enabled: boolean) {
    this.instantMode = enabled;
    try {
      if (this.sock?.antiban) {
        if (enabled) {
          try {
            // Force warm-up to graduated so anti-ban never blocks for warm-up
            if (this.sock.antiban.warmUp) {
              (this.sock.antiban.warmUp as any).state = (this.sock.antiban.warmUp as any).state || {};
              (this.sock.antiban.warmUp as any).state.graduated = true;
            }
          } catch {}
          console.log('[Client] 🔥 Instant mode ON — anti-ban bypassed');
        } else {
          try {
            if (this.sock.antiban.warmUp) {
              (this.sock.antiban.warmUp as any).state = (this.sock.antiban.warmUp as any).state || {};
              (this.sock.antiban.warmUp as any).state.graduated = false;
            }
          } catch {}
          console.log('[Client] 🛡️ Instant mode OFF — anti-ban protections active');
        }
      }
    } catch {}
  }

  async setOnlinePresence(online: boolean) {
    if (!this.sock || !this.sock.sendPresenceUpdate) return;
    try {
      await this.sock.sendPresenceUpdate(online ? 'available' : 'unavailable');
      this.isOnline = online;
    } catch {}
  }

  private loadData() {
    const readJSON = (file: string, fallback: any = []) => {
      try {
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8'));
      } catch (e) {
        console.error(`[Client] Corrupted data file, resetting: ${file}`, e);
      }
      return fallback;
    };

    try {
      this.messages = readJSON(MSG_FILE, []);
      for (const message of this.messages) {
        this.learnLidPair(message?.key?.remoteJid, message?.key?.remoteJidAlt);
        this.learnLidPair(message?.key?.participant, message?.key?.participantAlt);
      }
      this.contacts = readJSON(CONTACTS_FILE, []).map((c: any) => this.normalizeContactRecord(c));
      this.chats = readJSON(CHATS_FILE, []).map((c: any) => this.normalizeChatRecord(c));
      this.groups = readJSON(GROUPS_FILE, []);
      for (const group of this.groups) {
        for (const participant of Array.isArray(group?.participants) ? group.participants : []) {
          this.learnLidPair(participant?.id, participant?.lid);
        }
      }
      this.populateMessageIds();
    } catch (e) {
      console.error('[Client] loadData error:', e);
    }
  }

  private populateMessageIds() {
    this.knownMessageIds = new Set<string>();
    for (const msg of this.messages) {
      const id = msg.key?.id;
      if (id) this.knownMessageIds.add(id);
    }
  }

  private schedulePersist() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.doPersist(), PERSIST_DEBOUNCE_MS);
  }

  private doPersist() {
    this.persistTimer = null;
    for (let attempt = 0; attempt < MAX_PERSIST_RETRY; attempt++) {
      try {
        fs.writeFileSync(MSG_FILE, JSON.stringify(this.messages.slice(0, MAX_MESSAGES)), 'utf-8');
        break;
      } catch (e) {
        console.error(`[Client] persist attempt ${attempt + 1} failed:`, e);
        if (attempt < MAX_PERSIST_RETRY - 1) {
          const dir = path.dirname(MSG_FILE);
          try { fs.mkdirSync(dir, { recursive: true }); } catch {}
        }
      }
    }
    try {
      fs.writeFileSync(CONTACTS_FILE, JSON.stringify(this.contacts), 'utf-8');
      fs.writeFileSync(CHATS_FILE, JSON.stringify(this.chats), 'utf-8');
      fs.writeFileSync(GROUPS_FILE, JSON.stringify(this.groups), 'utf-8');
    } catch (e) { console.error('[Client] persist data error:', e); }
  }

  on(event: string, cb: Function) {
    if (!this.eventCallbacks.has(event)) {
      this.eventCallbacks.set(event, []);
    }
    this.eventCallbacks.get(event)!.push(cb);
  }

  private emit(event: string, ...args: any[]) {
    const cbs = this.eventCallbacks.get(event);
    if (cbs) cbs.forEach(cb => cb(...args));
  }

  off(event: string, cb: Function) {
    const cbs = this.eventCallbacks.get(event);
    if (cbs) {
      const idx = cbs.indexOf(cb);
      if (idx >= 0) cbs.splice(idx, 1);
    }
  }

  private clearSocket() {
    if (this.sockCleanup) {
      this.sockCleanup();
      this.sockCleanup = null;
    }
    if (this.sock) {
      try {
        this.sock.ws?.close?.();
      } catch {}
      this.sock = null;
    }
    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }
  }

  async connect(phoneNumber?: string) {
    if (this.status === 'connected') {
      console.log('[Client] Already connected, skipping');
      return;
    }

    // If already connecting, restart (e.g., user clicked "Connect" while auto-connect was running)
    if (this.isConnecting) {
      console.log('[Client] Already connecting, restarting fresh');
      this.clearSocket();
      this.isConnecting = false;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
    }

    this.isConnecting = true;

    try {
      this.clearSocket();
      this.qr = null;
      this.pairingCode = null;
      this.status = 'connecting';
      this.emit('status', this.status);

      console.log('[Client] Loading auth state from:', SESSION_DIR);

      // Atomic creds snapshot before risky reconnection — prevents code-500 corruption loops
      const snapshot = credsSnapshot({ credsPath: path.join(SESSION_DIR, 'creds.json') });
      await snapshot.take().catch(() => {});

      const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
      console.log('[Client] Auth state loaded, creating socket');

      const { version: waVersion } = await fetchLatestWaWebVersion().catch(() => ({ version: undefined }));
      if (waVersion) {
        console.log('[Client] Using WA Web version:', waVersion.join('.'));
      }

      const stealthConfig = getStealthSocketConfig();
      const groupMetadataCache = new Map<string, { data: any; expiry: number }>();

      const sock = makeWASocket({
        version: waVersion,
        auth: state,
        browser: stealthConfig.browser,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        markOnlineOnConnect: stealthConfig.markOnlineOnConnect,
        syncFullHistory: false,
        connectTimeoutMs: CONNECT_TIMEOUT_MS,
        keepAliveIntervalMs: 30000,
        emitOwnEvents: false,
        cachedGroupMetadata: async (jid: string) => {
          const cached = groupMetadataCache.get(jid);
          if (cached && Date.now() < cached.expiry) return cached.data;
          try {
            const data = await sock.groupMetadata(jid);
            groupMetadataCache.set(jid, { data, expiry: Date.now() + 15 * 60 * 1000 });
            return data;
          } catch {
            return cached?.data;
          }
        },
        options: {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          },
        },
      });

      // Store raw socket for instant-mode bypass
      this.rawSock = sock;

      // Wrap socket with anti-ban protection — human-like messaging patterns, warm-up, health monitoring
      const settings = db.getSettings();
      this.instantMode = settings.disableAiWarmup === true;
      const antiBanConfig: any = {
        preset: 'moderate' as const,
        warmupDays: settings.disableAiWarmup ? 0 : 14,
        day1Limit: settings.disableAiWarmup ? 999999 : 25,
        rateLimiter: settings.disableAiWarmup
          ? { maxPerDay: 999999, maxPerHour: 999999, maxPerMinute: 999999 }
          : { maxPerDay: 500, maxPerHour: 40, maxPerMinute: 15 },
        logging: true,
        persist: path.join(DATA_DIR, 'antiban-state.json'),
        jidCanonicalizer: { enabled: true, canonical: 'pn' },
        onRiskChange: (status: any) => {
          const stats = this.sock.antiban?.getStats?.();
          console.log(`[AntiBan] Risk: ${status.risk} (score: ${status.score}) — ${status.recommendation}`);
          if (stats) {
            console.log(`[AntiBan] Stats: sent=${stats.messagesAllowed} blocked=${stats.messagesBlocked} warmupDay=${stats.warmUp?.currentDay} health=${stats.health?.risk}`);
          }
          if (status.risk === 'high' || status.risk === 'critical') {
            this.emit('ban-risk', status);
          }
        },
      };
      this.sock = wrapSocket(sock, antiBanConfig);
      console.log('[Client] Socket wrapped with baileys-antiban protection');

      // Persist credential updates (QR scan, key exchange) to disk
      sock.ev.on('creds.update', saveCreds);

      if (phoneNumber) {
        const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
        if (!cleanPhone) throw new Error('Invalid phone number');
        try {
          const rawCode = await sock.requestPairingCode(cleanPhone);
          const formatted = (rawCode.match(/.{1,4}/g) || [rawCode]).join('-');
          this.pairingCode = formatted;
          this.emit('pairing-code', formatted);
          if (this.pairingCodePromise) {
            this.pairingCodePromise.resolve(formatted);
            this.pairingCodePromise = null;
          }
        } catch (e: any) {
          console.error('[Client] Pairing code request failed:', e);
          if (this.pairingCodePromise) {
            this.pairingCodePromise.reject(new Error(e?.message || 'Pairing code request failed'));
            this.pairingCodePromise = null;
          }
          throw e;
        }
      }

      const onConnectionUpdate = (update: any) => this.handleConnectionUpdate(sock, update);
      const onContactsUpsert = (contacts: any[]) => this.handleContactsUpsert(contacts);
      const onMessagingHistory = ({ chats, contacts, messages }: any) => this.handleMessagingHistory(chats, contacts, messages);
      const onChatsUpsert = (chats: any[]) => this.handleChatsUpsert(chats);
      const onMessagesUpsert = (data: any) => this.handleMessagesUpsert(data);
      const onMessagesUpdate = (updates: any[]) => this.handleMessagesUpdate(updates);
      const onGroupParticipants = (update: any) => this.emit('group-participants', update);
      const onPresenceUpdate = (update: any) => this.emit('presence', update);

      sock.ev.on('connection.update', onConnectionUpdate);
      sock.ev.on('contacts.upsert', onContactsUpsert);
      sock.ev.on('messaging-history.set', onMessagingHistory);
      sock.ev.on('chats.upsert', onChatsUpsert);
      sock.ev.on('messages.upsert', onMessagesUpsert);
      sock.ev.on('messages.update', onMessagesUpdate);
      sock.ev.on('group-participants.update', onGroupParticipants);
      sock.ev.on('presence.update', onPresenceUpdate);

      this.sockCleanup = () => {
        try {
          sock.ev.removeAllListeners('creds.update');
          sock.ev.removeAllListeners('connection.update');
          sock.ev.removeAllListeners('contacts.upsert');
          sock.ev.removeAllListeners('messaging-history.set');
          sock.ev.removeAllListeners('chats.upsert');
          sock.ev.removeAllListeners('messages.upsert');
          sock.ev.removeAllListeners('messages.update');
          sock.ev.removeAllListeners('group-participants.update');
          sock.ev.removeAllListeners('presence.update');
        } catch {}
      };

      this.connectionTimer = setTimeout(() => {
        if (this.status === 'connecting' && !this.qr) {
          const hasExistingSession = fs.existsSync(SESSION_DIR) && fs.existsSync(path.join(SESSION_DIR, 'creds.json'));
          if (hasExistingSession) {
            console.log('[Client] Connection timed out while waiting for QR with existing session — clearing stale credentials and retrying');
            this.clearSession();
          } else {
            console.log('[Client] Connection timed out while waiting for QR (no existing session)');
          }
          this.endConnection(new Boom('Connection timed out', { statusCode: DisconnectReason.timedOut }));
        }
      }, CONNECT_TIMEOUT_MS);

    } catch (e: any) {
      console.error('[Client] connect() error:', e);
      this.status = 'disconnected';
      this.isConnecting = false;
      this.emit('status', this.status);
      this.scheduleReconnect();
    }
  }

  private handleConnectionUpdate(sock: any, update: any) {
    const { connection, lastDisconnect, qr } = update;

    if (qr && this.status === 'connecting' && !this.pairingCode) {
      console.log('[Client] QR code received');
      this.qr = qr;
      QRCode.toDataURL(qr, { width: 300, margin: 2 })
        .then((img) => this.emit('qr', img))
        .catch(() => this.emit('qr', qr));
    }

    if (connection === 'connecting') {
      console.log('[Client] Baileys connection status: connecting');
      this.emit('status', 'connecting');
    }

    if (connection === 'open') {
      console.log('[Client] Baileys connection opened');
      this.onConnected(sock, lastDisconnect);
    }

    if (connection === 'close') {
      const error = lastDisconnect?.error;
      const msg = error?.message || error?.output?.payload?.message || 'Unknown';
      const statusCode = error?.output?.statusCode || error?.data?.statusCode || '?';
      const errorData = error?.data ? JSON.stringify(error.data).slice(0, 200) : '';
      console.log('[Client] Baileys connection closed:', msg, '(reason code:', statusCode + ')', errorData);
      this.onDisconnected(lastDisconnect).catch((e) => {
        console.error('[Client] onDisconnected error:', e);
      });
    }
  }

  private onConnected(sock: any, _lastDisconnect?: any) {
    this.status = 'connected';
    this.qr = null;
    this.pairingCode = null;
    this.isConnecting = false;
    this.hasConnectedOnce = true;
    this.reconnectAttempts = 0;
    // Do not broadcast online presence — stay invisible until actively replying
    this.isOnline = false;

    // Notify AntiBan of successful reconnection for post-reconnect throttling
    this.sock.antiban?.onReconnect();

    if (sock.user?.id) {
      try {
        const id = sock.user.id;
        const parts = id.split(':');
        const withoutDevice = parts[0];
        const atIdx = withoutDevice.lastIndexOf('@');
        this.userJid = atIdx > 0
          ? withoutDevice.slice(0, atIdx) + '@' + withoutDevice.slice(atIdx + 1)
          : withoutDevice;
      } catch { this.userJid = sock.user.id; }
    }
    if (sock.user?.lid) {
      try {
        const lid = sock.user.lid;
        const parts = lid.split(':');
        const withoutDevice = parts[0];
        const atIdx = withoutDevice.lastIndexOf('@');
        this.lidJid = atIdx > 0
          ? withoutDevice.slice(0, atIdx) + '@' + withoutDevice.slice(atIdx + 1)
          : withoutDevice;
      } catch { this.lidJid = sock.user.lid; }
    }

    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.emit('status', 'connected');
    this.emit('ready');

    if (!this.groupsFetched) {
      this.fetchAllGroups().then(() => this.emit('groups', this.groups));
    } else {
      this.emit('groups', this.groups);
    }
  }

  private async onDisconnected(lastDisconnect?: any) {
    this.status = 'disconnected';
    this.pairingCode = null;
    this.isConnecting = false;

    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer);
      this.connectionTimer = null;
    }

    // Notify AntiBan of disconnection for risk assessment
    const statusCode = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.data?.statusCode;
    this.sock.antiban?.onDisconnect(statusCode);

    this.emit('status', 'disconnected');

    const shouldReconnect = await this.shouldReconnect(lastDisconnect);
    if (shouldReconnect) {
      this.scheduleReconnect();
    }
  }

  private async shouldReconnect(lastDisconnect?: any): Promise<boolean> {
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      console.log('[Client] Max reconnect attempts reached, giving up');
      return false;
    }

    if (!lastDisconnect) return true;

    const error = lastDisconnect.error;
    if (!error) return true;

    let statusCode: number | undefined;

    if (error instanceof Boom) {
      statusCode = error.output?.statusCode;
    } else if (error.data?.statusCode) {
      statusCode = error.data.statusCode;
    } else if (typeof error === 'object' && 'statusCode' in error) {
      statusCode = (error as any).statusCode;
    }

    // Always retry on restartRequired (515) — transient server directive
    if (statusCode === DisconnectReason.restartRequired) {
      console.log('[Client] Restart required, retrying...');
      return true;
    }

    if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
      console.log('[Client] 401/loggedOut, clearing session and retrying...');
      this.clearSession();
      return true;
    }

    if (!this.hasConnectedOnce) {
      console.log('[Client] Never connected successfully, not reconnecting');
      return false;
    }

    if (statusCode === DisconnectReason.badSession || statusCode === 500) {
      console.log('[Client] Bad session, attempting credential restore...');
      // Restore from snapshot BEFORE clearing — clearSession destroys .snapshots/
      const snapshot = credsSnapshot({ credsPath: path.join(SESSION_DIR, 'creds.json') });
      const restored = await snapshot.restoreLatest().catch(() => false);
      if (restored) {
        console.log('[Client] Credentials restored from snapshot, retrying...');
        return true;
      }
      console.log('[Client] No snapshot available, clearing session data');
      this.clearSession();
      return true;
    }

    return true;
  }

  private async endConnection(error?: Boom) {
    this.clearSocket();
    this.status = 'disconnected';
    this.isConnecting = false;
    this.emit('status', 'disconnected');
    const shouldRetry = await this.shouldReconnect({ error } as any);
    if (shouldRetry) {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectAttempts++;
    const delay = Math.min(RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempts - 1), 120000);
    console.log(`[Client] Scheduling reconnect attempt ${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms...`);
    this.reconnectTimer = setTimeout(() => {
      console.log('[Client] Attempting reconnect...');
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private handleContactsUpsert(contacts: any[]) {
    let changed = false;
    for (const rawContact of contacts) {
      const c = this.normalizeContactRecord(rawContact);
      const rawJid = String(rawContact?.jid || rawContact?.id || '').trim();
      const idx = this.contacts.findIndex(x => x.jid === c.jid || x.id === c.id || x.jid === rawJid || x.id === rawJid);
      if (idx >= 0) {
        this.contacts[idx] = c;
      } else {
        this.contacts.push(c);
      }
      changed = true;
    }
    if (changed) {
      this.schedulePersist();
      this.emit('contacts', this.contacts);
    }
  }

  private handleMessagingHistory(chats: any[], contacts: any[], messages?: any[]) {
    if (contacts) {
      this.contacts = contacts.map((contact: any) => this.normalizeContactRecord(contact));
      this.schedulePersist();
      this.emit('contacts', this.contacts);
    }
    if (chats) {
      this.chats = chats.map((chat: any) => this.normalizeChatRecord(chat));
      this.schedulePersist();
      this.emit('chats', this.chats);
    }
    if (messages && Array.isArray(messages)) {
      console.log(`[Client] handleMessagingHistory: received ${messages.length} history messages`);
      let stored = 0;
      let chatsChanged = false;
      for (const msg of messages) {
        if (!msg?.key?.id || !msg?.message) continue;
        if (this.knownMessageIds.has(msg.key.id)) continue;
        this.knownMessageIds.add(msg.key.id);

        // Store in messages array
        this.messages.push(msg);
        if (this.messages.length > MAX_MESSAGES) {
          const removed = this.messages.splice(0, this.messages.length - MAX_MESSAGES);
          for (const r of removed) {
            if (r.key?.id) this.knownMessageIds.delete(r.key.id);
          }
        }

        // Update chat entry
        const jid = msg.key?.remoteJid;
        if (jid) {
          const canonicalJid = this.resolveJid(jid);
          const contact = this.contacts.find((entry: any) => (entry?.jid || entry?.id) === canonicalJid);
          const phoneNumber = phoneNumberFromValue(contact?.phoneNumber) || phoneNumberFromValue(canonicalJid);
          const displayName = [contact?.name, contact?.notify, msg.pushName].find(isDisplayableContactName) || phoneNumber || '';
          const msgText = msg.message?.conversation
            || msg.message?.extendedTextMessage?.text
            || (msg.message?.imageMessage ? '📷 Photo' :
                msg.message?.videoMessage ? '🎥 Video' :
                msg.message?.audioMessage ? '🎵 Audio' :
                msg.message?.documentMessage ? (msg.message.documentMessage.fileName || '📄 Document') :
                msg.message?.stickerMessage ? 'Sticker' : '');
          const msgTs = msg.messageTimestamp || 0;
          const existing = this.chats.find((c: any) => (c.jid || c.id) === canonicalJid || (c.jid || c.id) === jid);
          if (existing) {
            existing.jid = canonicalJid;
            existing.id = canonicalJid;
            if (displayName) existing.name = displayName;
            if (phoneNumber) existing.phoneNumber = phoneNumber;
            if (msgTs > (existing.conversationTimestamp || 0)) {
              existing.conversationTimestamp = msgTs;
              existing.lastMessage = msgText;
            }
          } else {
            this.chats.push({
              jid: canonicalJid, id: canonicalJid,
              name: displayName,
              phoneNumber,
              conversationTimestamp: msgTs,
              lastMessage: msgText,
              unreadCount: 0,
            });
          }
          chatsChanged = true;
        }

        stored++;
      }
      this.schedulePersist();
      if (chatsChanged) {
        this.emit('chats', this.chats);
      }
      console.log(`[Client] handleMessagingHistory: stored ${stored} history messages`);
    } else {
      console.log(`[Client] handleMessagingHistory: no messages array (chats=${chats?.length}, contacts=${contacts?.length})`);
    }
  }

  private handleChatsUpsert(chats: any[]) {
    let changed = false;
    for (const rawChat of chats) {
      const c = this.normalizeChatRecord(rawChat);
      const idx = this.chats.findIndex(x => x.jid === c.jid);
      if (idx >= 0) {
        this.chats[idx] = c;
      } else {
        this.chats.push(c);
      }
      changed = true;
    }
    if (changed) {
      this.schedulePersist();
      this.emit('chats', this.chats);
    }
  }

  private handleMessagesUpsert({ messages, type }: any) {
    let chatsChanged = false;
    for (const msg of messages) {
      if (!msg?.message) continue;

      const fromMe = msg.key?.fromMe === true;
      const jid = msg.key?.remoteJid || '';
      const msgId = msg.key?.id;

      if (msgId && this.knownMessageIds.has(msgId)) continue;

      const msgText = msg.message?.conversation
        || msg.message?.extendedTextMessage?.text
        || (msg.message?.imageMessage ? '📷 Photo' :
            msg.message?.videoMessage ? '🎥 Video' :
            msg.message?.audioMessage ? '🎵 Audio' :
            msg.message?.documentMessage ? (msg.message.documentMessage.fileName || '📄 Document') :
            msg.message?.stickerMessage ? 'Sticker' : '');
      const msgTs = msg.messageTimestamp || 0;

      // Teach LidResolver from LID/PN pairs in incoming message keys
      const rj = msg.key?.remoteJid, rja = msg.key?.remoteJidAlt;
      if (rj && rja && typeof rj === 'string' && typeof rja === 'string') {
        const lid = rj.endsWith('@lid') ? rj : rja;
        const pn = rj.endsWith('@lid') ? rja : rj;
        this.lidResolver?.learn({ lid, pn });
      }
      const pt = msg.key?.participant, pta = msg.key?.participantAlt;
      if (pt && pta && typeof pt === 'string' && typeof pta === 'string') {
        const lid = pt.endsWith('@lid') ? pt : pta;
        const pn = pt.endsWith('@lid') ? pta : pt;
        this.lidResolver?.learn({ lid, pn });
      }

      console.log(`[Msg] type=${type} fromMe=${fromMe} jid=${jid} text="${msgText}"`);

      if (msgId) this.knownMessageIds.add(msgId);

      this.messages.push(msg);
      if (this.messages.length > MAX_MESSAGES) {
        const removed = this.messages.splice(0, this.messages.length - MAX_MESSAGES);
        for (const r of removed) {
          if (r.key?.id) this.knownMessageIds.delete(r.key.id);
        }
      }

      // Update or create the conversation entry with latest timestamp + last message
      if (jid) {
        const canonicalJid = this.resolveJid(jid);
        const contact = this.contacts.find((entry: any) => (entry?.jid || entry?.id) === canonicalJid);
        const phoneNumber = phoneNumberFromValue(contact?.phoneNumber) || phoneNumberFromValue(canonicalJid);
        const displayName = [contact?.name, contact?.notify, msg.pushName].find(isDisplayableContactName) || phoneNumber || '';
        const existing = this.chats.find((c: any) => (c.jid || c.id) === canonicalJid || (c.jid || c.id) === jid);
        if (existing) {
          existing.jid = canonicalJid;
          existing.id = canonicalJid;
          if (displayName) existing.name = displayName;
          if (phoneNumber) existing.phoneNumber = phoneNumber;
          if (msgTs > (existing.conversationTimestamp || 0)) {
            existing.conversationTimestamp = msgTs;
            existing.lastMessage = msgText;
          }
        } else {
          this.chats.push({
            jid: canonicalJid, id: canonicalJid,
            name: displayName,
            phoneNumber,
            conversationTimestamp: msgTs,
            lastMessage: msgText,
            unreadCount: 0,
          });
        }
        chatsChanged = true;
      }

      this.schedulePersist();
      this.emit('message', msg);

      // Detect Stop / Opt-Out request from recipient (critical anti-ban protection)
      if (!fromMe && jid && !jid.endsWith('@g.us')) {
        const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
        if (text && isStopRequest(text)) {
          const canonicalJid = this.resolveJid(jid);
          if (!db.isBlacklisted(canonicalJid)) {
            db.addToBlacklist(canonicalJid, 'recipient_stop_intent');
            console.warn(`[AntiBan OptOut] Recipient ${canonicalJid} requested to stop: "${text}". Added to blacklist.`);
            this.emit('opt-out', { jid: canonicalJid, text });
          }
        }
      }

      // Feed incoming messages to AntiBan for reply-ratio and contact-graph tracking
      if (!fromMe && this.sock?.antiban) {
        const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
        this.sock.antiban.onIncomingMessage(this.resolveJid(jid), text);
      }
    }
  }

  private handleMessagesUpdate(updates: any[]) {
    const changed = new Set<string>();
    for (const update of updates) {
      const key = update.key;
      if (!key?.id) continue;
      const idx = this.messages.findIndex((m: any) => m.key?.id === key.id && m.key?.remoteJid === key.remoteJid);
      if (idx >= 0) {
        Object.assign(this.messages[idx], update.update);
        this.emit('message-update', this.messages[idx]);
        changed.add(key.remoteJid);
      }
    }
    if (changed.size > 0) {
      this.schedulePersist();
    }
  }

  private clearSession() {
    try {
      if (fs.existsSync(SESSION_DIR)) {
        fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      }
    } catch (e) {
      console.error('[Client] clearSession error:', e);
    }
  }

  /** Canonicalize any JID (LID → PN) using the LidResolver. Returns original if no mapping found. */
  resolveJid(jid: string): string {
    if (!jid || !this.lidResolver) return jid;
    try {
      return this.lidResolver.resolveCanonical(jid) || jid;
    } catch {
      return jid;
    }
  }

  async sendMessage(jid: string, content: any) {
    if (!this.sock) throw new Error('Not connected');
    if (this.status !== 'connected') throw new Error('Not connected (status: ' + this.status + ')');
    return await this.sock.sendMessage(this.resolveJid(jid), content);
  }

  async getProfilePicture(jid: string): Promise<string | null> {
    if (!this.sock) return null;
    try {
      return await this.sock.profilePictureUrl(this.resolveJid(jid), 'image') || null;
    } catch { return null; }
  }

  async reactToMessage(jid: string, msgKey: any, emoji: string) {
    if (!this.sock) throw new Error('Not connected');
    const key = { remoteJid: this.resolveJid(jid), fromMe: msgKey.fromMe, id: msgKey.id, participant: msgKey.participant };
    return await this.sendMessageQueued(jid, { react: { key, text: emoji } }, { showComposing: false, delayMs: 0 });
  }

  async deleteMessage(jid: string, msgKey: any, forEveryone = true) {
    if (!this.sock) throw new Error('Not connected');
    if (forEveryone) {
      const key = { remoteJid: this.resolveJid(jid), fromMe: msgKey.fromMe, id: msgKey.id, participant: msgKey.participant };
      return await this.sendMessageQueued(jid, { delete: key }, { showComposing: false, delayMs: 0 });
    }
    // Delete for me: just remove from local array
    const idx = this.messages.findIndex((m: any) =>
      m.key?.id === msgKey.id && m.key?.remoteJid === jid
    );
    if (idx >= 0) {
      const removed = this.messages.splice(idx, 1);
      for (const r of removed) if (r.key?.id) this.knownMessageIds.delete(r.key.id);
      this.schedulePersist();
    }
    return { success: true };
  }

  async forwardMessage(jid: string, msgKey: any) {
    if (!this.sock) throw new Error('Not connected');
    // Find the original message
    const original = this.messages.find((m: any) =>
      m.key?.id === msgKey.id && (m.key?.remoteJid === msgKey.remoteJid || this.resolveJid(m.key?.remoteJid) === this.resolveJid(msgKey.remoteJid))
    );
    if (original) {
      return await this.sendMessageQueued(jid, { forward: original.key }, { showComposing: false, delayMs: 0 });
    }
    throw new Error('Original message not found');
  }

  sendMessageQueued(
    jid: string,
    content: any,
    options: { delayMs?: number; showComposing?: boolean; typingSpeed?: 'slow' | 'normal' | 'fast'; quoted?: any } = {}
  ): Promise<any> {
    const resolvedJid = this.resolveJid(jid);
    if (db.isBlacklisted(resolvedJid)) {
      console.warn(`[AntiBan Guard] Blocked message send to blacklisted recipient ${resolvedJid} (opt-out previously recorded).`);
      return Promise.reject(new Error(`[AntiBan Guard] Recipient ${jid} has opted out and is blacklisted.`));
    }
    if (this.sendQueue.length >= MAX_QUEUE_SIZE) {
      return Promise.reject(new Error('Send queue is full (max ' + MAX_QUEUE_SIZE + '). Try again later.'));
    }
    return new Promise((resolve, reject) => {
      this.sendQueue.push({ jid, content, options, resolve, reject });
      if (!this.processingQueue) {
        this.processQueue();
      }
    });
  }

  private async processQueue() {
    if (this.processingQueue) return;
    this.processingQueue = true;

    while (this.sendQueue.length > 0) {
      // Pause queue while disconnected — items stay queued for retry after reconnect
      if (this.status !== 'connected') {
        this.queuePaused = true;
        this.processingQueue = false;
        return;
      }

      const item = this.sendQueue.shift()!;
      const { jid: rawJid, content, options, resolve, reject } = item;
      const jid = this.resolveJid(rawJid);
      const sendOpts: any = {};
      if (options.quoted) sendOpts.quoted = options.quoted;

      if (db.isBlacklisted(jid)) {
        console.warn(`[AntiBan Guard] Dropping queued message to blacklisted recipient ${jid}.`);
        reject(new Error(`[AntiBan Guard] Recipient ${rawJid} has opted out and is blacklisted.`));
        continue;
      }

      try {
        if (this.instantMode) {
          // Even in fast mode, enforce a minimal human safety floor to avoid raw 0ms bot flags
          if (!this.rawSock || this.status !== 'connected') {
            this.sendQueue.unshift(item);
            this.queuePaused = true;
            this.processingQueue = false;
            return;
          }
          if (content && typeof content === 'object') {
            if (typeof content.text === 'string') content.text = injectTextEntropy(content.text);
            if (Buffer.isBuffer(content.image)) content.image = jitterMediaBuffer(content.image);
            if (Buffer.isBuffer(content.document)) content.document = jitterMediaBuffer(content.document);
          }
          if (this.sock?.sendPresenceUpdate) {
            this.sock.sendPresenceUpdate('composing', jid).catch(() => {});
          }
          await new Promise(r => setTimeout(r, gaussianDelay(950, 180, 800, 1500)));
          if (this.sock?.sendPresenceUpdate) {
            this.sock.sendPresenceUpdate('paused', jid).catch(() => {});
          }
          const result = await this.rawSock.sendMessage(jid, content, sendOpts);
          if (result?.key?.id) markReplied(result.key.id);
          this.lastSentAt.set(jid, Date.now());
          this.globalSendTimestamps.push(Date.now());
          resolve(result);
          continue;
        }

        // SAFE MODE: full anti-ban protections below
        // Check global rate limit: max MAX_GLOBAL_RATE messages per 60s window
        const now = Date.now();
        this.globalSendTimestamps = this.globalSendTimestamps.filter(t => now - t < GLOBAL_RATE_WINDOW_MS);
        if (this.globalSendTimestamps.length >= MAX_GLOBAL_RATE) {
          const oldest = this.globalSendTimestamps[0];
          const wait = GLOBAL_RATE_WINDOW_MS - (now - oldest) + 100;
          console.log(`[Queue] Global rate limit hit, waiting ${wait}ms`);
          await new Promise(r => setTimeout(r, wait));
        }

        // Re-check connection after potential wait
        if (this.status !== 'connected') {
          this.sendQueue.unshift(item);
          this.queuePaused = true;
          this.processingQueue = false;
          return;
        }

        // Per-conversation Gaussian minimum gap (Box-Muller jitter)
        const lastSentTs = this.lastSentAt.get(jid) || 0;
        const targetGap = gaussianDelay(MIN_CONVERSATION_GAP_MS, 600, 2000, 5500);
        const gap = targetGap - (Date.now() - lastSentTs);
        if (gap > 0) {
          await new Promise(r => setTimeout(r, gap));
        }

        // Apply Zero-Width Unicode Entropy to prevent template payload hashing
        if (content && typeof content === 'object') {
          if (typeof content.text === 'string') {
            content.text = injectTextEntropy(content.text);
          }
          if (Buffer.isBuffer(content.image)) {
            content.image = jitterMediaBuffer(content.image);
          }
          if (Buffer.isBuffer(content.document)) {
            content.document = jitterMediaBuffer(content.document);
          }
        }

        // Composing presence — must be globally 'available' for DMs to show typing indicator
        if (options.showComposing !== false) {
          try {
            if (this.sock?.sendPresenceUpdate) {
              if (!this.isOnline) {
                await this.sock.sendPresenceUpdate('available');
                this.isOnline = true;
              }
              await this.sock.sendPresenceUpdate('composing', jid);
            }
          } catch {}
        }

        // Delay - calculated with human typing pacing if text is present
        let delay = options.delayMs || 0;
        if (delay === 0 && content?.text && typeof content.text === 'string') {
          delay = calculateHumanTypingDuration(content.text.length);
        }
        if (delay > 0) {
          await new Promise(r => setTimeout(r, delay));
        }

        // Final connection check before send
        if (!this.sock || this.status !== 'connected') {
          this.sendQueue.unshift(item);
          this.queuePaused = true;
          this.processingQueue = false;
          return;
        }

        // Send through anti-ban wrapped socket
        let result: any;
        try {
          result = await this.sock.sendMessage(jid, content, sendOpts);
          if (result?.key?.id) markReplied(result.key.id);
        } catch (sendErr: any) {
          // Circuit breaker on 429 or 403
          const status = sendErr?.output?.statusCode || sendErr?.status;
          if (status === 429 || status === 403) {
            console.error(`[CircuitBreaker] Critical error ${status} encountered! Pausing outbound queues for 15 minutes to preserve account.`);
            this.queuePaused = true;
            this.sendQueue.unshift(item);
            setTimeout(() => {
              this.queuePaused = false;
              this.processQueue();
            }, 15 * 60 * 1000);
            return;
          }
          throw sendErr;
        }

        // Track timing + global rate
        this.lastSentAt.set(jid, Date.now());
        this.globalSendTimestamps.push(Date.now());

        // Paused presence + schedule delayed offline (looks human — open, reply, close)
        if (options.showComposing !== false) {
          try {
            if (this.sock?.sendPresenceUpdate) {
              await this.sock.sendPresenceUpdate('paused', jid);
            }
          } catch {}
          // Schedule going offline after a natural delay
          if (this.offlineTimer) clearTimeout(this.offlineTimer);
          this.offlineTimer = setTimeout(() => {
            if (this.isOnline) {
              this.sock?.sendPresenceUpdate('unavailable').catch(() => {});
              this.isOnline = false;
            }
          }, 15000);
        }

        // Brief pause before next message
        await new Promise(r => setTimeout(r, randomInt(200, 600)));

        resolve(result);
      } catch (e: any) {
        console.error(`[Queue] Send failed to ${jid}:`, e.message || e);
        // If the failure was due to a disconnect, re-queue instead of dropping
        if (this.status !== 'connected') {
          this.sendQueue.unshift(item);
          this.queuePaused = true;
          this.processingQueue = false;
          return;
        }
        reject(e);
      }
    }

    this.processingQueue = false;
  }

  async readMessages(keys: { remoteJid: string; id: string; participant?: string }[]) {
    if (!this.sock || this.status !== 'connected') throw new Error('Not connected');
    await this.sock.readMessages(keys);
  }

  async getContacts() {
    return this.contacts;
  }

  async getChats() {
    return this.chats;
  }

  getMessages(jid: string, limit = 50, offset = 0) {
    const canonicalJid = this.resolveJid(jid);
    const matching: any[] = [];
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const storedJid = this.messages[i].key?.remoteJid;
      if (!storedJid) continue;
      let match = storedJid === jid || storedJid === canonicalJid;
      if (!match) {
        try { match = this.resolveJid(storedJid) === canonicalJid; } catch {}
      }
      if (match) matching.push(this.messages[i]);
    }
    return matching.slice(offset, offset + limit);
  }

  findContact(query: string) {
    const lower = query.toLowerCase();
    const digits = query.replace(/\D/g, '');
    return this.contacts.filter((c: any) =>
      c.name?.toLowerCase().includes(lower) ||
      c.notify?.toLowerCase().includes(lower) ||
      (digits && c.phoneNumber?.includes(digits)) ||
      (c.jid && !c.jid.endsWith('@lid') && c.jid.includes(lower))
    );
  }

  async disconnect() {
    this.isConnecting = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.clearSocket();
    this.isConnecting = false;
    this.status = 'disconnected';
    this.emit('status', 'disconnected');
  }

  async logout() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }

    this.clearSocket();
    this.isConnecting = false;
    this.groupsFetched = false;

    if (this.sock) {
      try {
        await this.sock.logout('User requested logout');
      } catch (e) {
        console.error('[Client] logout error:', e);
      }
      this.sock = null;
    }

    this.status = 'disconnected';
    this.qr = null;
    this.pairingCode = null;
    this.userJid = null;
    this.lidJid = null;
    this.emit('status', 'disconnected');
    this.clearSession();
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    if (this.status === 'connected') {
      throw new Error('Already connected. Disconnect first to pair a new device.');
    }

    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
    if (!cleanPhone) throw new Error('Invalid phone number');

    // If a socket already exists and is still alive, use it directly
    if (this.sock && typeof this.sock.requestPairingCode === 'function') {
      try {
        const rawCode = await this.sock.requestPairingCode(cleanPhone);
        const formatted = (rawCode.match(/.{1,4}/g) || [rawCode]).join('-');
        return formatted;
      } catch (e: any) {
        console.log('[Client] Existing socket pairing failed, falling back to fresh connect:', e.message);
      }
    }

    // Cancel in-progress connect and start fresh with phone number
    if (this.isConnecting) {
      console.log('[Client] Cancelling in-progress connect for pairing code request');
      this.clearSocket();
      this.isConnecting = false;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
    }

    return new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pairingCodePromise) {
          this.pairingCodePromise = null;
          reject(new Error('Pairing code request timed out after 30 seconds'));
        }
      }, 30000);

      this.pairingCodePromise = {
        resolve: (code: string) => {
          clearTimeout(timeout);
          resolve(code);
        },
        reject: (err: Error) => {
          clearTimeout(timeout);
          reject(err);
        },
      };

      this.connect(phoneNumber).then(() => {
        clearTimeout(timeout);
        if (this.pairingCodePromise) {
          this.pairingCodePromise = null;
          reject(new Error('Already authenticated, no pairing code needed'));
        }
      }).catch((e) => {
        clearTimeout(timeout);
        if (this.pairingCodePromise) {
          this.pairingCodePromise = null;
          reject(e);
        }
      });
    });
  }

  async fetchAllGroups() {
    if (!this.sock) return this.groups;
    try {
      const map: Record<string, any> = await this.sock.groupFetchAllParticipating();
      const groups = Object.values(map).map((g: any) => ({
        jid: g.id,
        name: g.subject || g.id,
        subject: g.subject || '',
        participants: g.participants || [],
      }));
      // Teach LidResolver from group participants
      for (const g of groups) {
        for (const p of g.participants) {
          const pid = typeof p === 'string' ? p : p.id;
          const plid = p.lid;
          if (pid && plid) {
            this.lidResolver?.learn({ lid: plid, pn: pid });
          }
        }
      }
      this.groups = groups;
      this.groupsFetched = true;
      this.schedulePersist();
    } catch (e) {
      console.error('[Client] fetchAllGroups error:', e);
      if (this.status === 'connected') {
        setTimeout(() => this.fetchAllGroups(), 30000);
      }
    }
  }

  async fetchChatHistory(jid: string, anchorKey?: any, anchorTs?: number): Promise<{ requestId: string; oldestKey: any; oldestTs: number } | null> {
    if (!this.rawSock || this.status !== 'connected') {
      console.error('[Client] fetchChatHistory: not connected');
      return null;
    }
    let oldestKey = anchorKey;
    let oldestTs = anchorTs;
    if (!oldestKey || !oldestTs) {
      const chatMessages = this.messages.filter((m: any) => {
        const storedJid = m.key?.remoteJid;
        if (!storedJid) return false;
        return storedJid === jid || this.resolveJid(storedJid) === this.resolveJid(jid);
      });
      if (chatMessages.length === 0) {
        console.log(`[Client] fetchChatHistory: no messages found for ${jid}, cannot anchor pagination`);
        return null;
      }
      const oldest = chatMessages.reduce((a: any, b: any) =>
        (a.messageTimestamp || 0) < (b.messageTimestamp || 0) ? a : b
      );
      oldestKey = oldest.key;
      oldestTs = oldest.messageTimestamp || Math.floor(Date.now() / 1000);
    }
    // Try rawSock first, then fall back to wrapped sock
    const sockToUse = (this.rawSock?.fetchMessageHistory ? this.rawSock : this.sock);
    if (!sockToUse || typeof sockToUse.fetchMessageHistory !== 'function') {
      console.error('[Client] fetchChatHistory: no socket with fetchMessageHistory available');
      return null;
    }
    try {
      // Convert seconds (what WA uses) to milliseconds (what fetchMessageHistory expects)
      const oldestTsMs = oldestTs * 1000;
      const requestId = await sockToUse.fetchMessageHistory(50, oldestKey, oldestTsMs);
      console.log(`[Client] fetchChatHistory: requested 50 msgs older than ts=${oldestTsMs} (${new Date(oldestTsMs).toISOString()}) for ${jid}, requestId=${requestId}`);
      console.log(`[Client] fetchChatHistory: anchor key:`, JSON.stringify(oldestKey));
      return { requestId, oldestKey, oldestTs };
    } catch (e: any) {
      console.error(`[Client] fetchChatHistory error for ${jid}:`, e.message || e);
      return null;
    }
  }

  async getGroupMetadata(jid: string) {
    if (!this.sock) return null;
    try {
      return await this.sock.groupMetadata(jid);
    } catch (e) {
      console.error('[Client] getGroupMetadata error:', e);
      return null;
    }
  }

  async getGroups(): Promise<{ jid: string; name: string; subject: string; participants: any[] }[]> {
    if (!this.groupsFetched && this.sock && this.status === 'connected') {
      await this.fetchAllGroups();
    }
    return this.groups;
  }
}

export const whatsapp = new WhatsAppClient();
