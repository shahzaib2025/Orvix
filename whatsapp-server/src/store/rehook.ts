import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

export interface PendingRehook {
  customerJid: string;
  customerName: string;
  conversationJid: string;
  lastInboundAt: string;
  lastOutboundAt: string;
  lastRehookSentAt: string | null;
  rehookCount: number;
  stopped: boolean;
  createdAt: string;
}

const REHOOK_FILE = path.join(DATA_DIR, 'rehook.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Simple promise-based mutex to prevent concurrent file access
let readWriteLock: Promise<void> = Promise.resolve();

function withLock<T>(fn: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    readWriteLock = readWriteLock.then(async () => {
      try {
        resolve(fn());
      } catch (e) {
        reject(e);
      }
    });
  });
}

function normalizeJid(jid: string): string {
  return jid?.split('@')[0] || '';
}

function readRehooks(): PendingRehook[] {
  try {
    if (fs.existsSync(REHOOK_FILE)) {
      return JSON.parse(fs.readFileSync(REHOOK_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('[Rehook] read error:', e);
  }
  return [];
}

function writeRehooks(data: PendingRehook[]): void {
  writeJSONAtomic(REHOOK_FILE, data);
}

export function trackOutbound(customerJid: string): Promise<void> {
  const norm = normalizeJid(customerJid);
  if (!norm) return Promise.resolve();
  return withLock(() => {
    const list = readRehooks();
    const existing = list.find(c => normalizeJid(c.customerJid) === norm && !c.stopped);
    if (existing) {
      existing.lastOutboundAt = new Date().toISOString();
      writeRehooks(list);
    }
  });
}

export function trackInbound(customerJid: string, customerName?: string, conversationJid?: string): Promise<void> {
  const norm = normalizeJid(customerJid);
  if (!norm) return Promise.resolve();
  return withLock(() => {
    const list = readRehooks();
    const existing = list.find(c => normalizeJid(c.customerJid) === norm && !c.stopped);
    if (existing) {
      existing.lastInboundAt = new Date().toISOString();
      existing.lastOutboundAt = new Date().toISOString();
      existing.customerName = customerName || existing.customerName;
      writeRehooks(list);
      return;
    }
    list.push({
      customerJid: norm,
      customerName: customerName || 'there',
      conversationJid: conversationJid || customerJid,
      lastInboundAt: new Date().toISOString(),
      lastOutboundAt: new Date().toISOString(),
      lastRehookSentAt: null,
      rehookCount: 0,
      stopped: false,
      createdAt: new Date().toISOString(),
    });
    writeRehooks(list);
  });
}

export function markRehookSent(customerJid: string): Promise<void> {
  const norm = normalizeJid(customerJid);
  if (!norm) return Promise.resolve();
  return withLock(() => {
    const list = readRehooks();
    const entry = list.find(c => normalizeJid(c.customerJid) === norm);
    if (entry) {
      entry.lastRehookSentAt = new Date().toISOString();
      entry.rehookCount = (entry.rehookCount || 0) + 1;
      writeRehooks(list);
    }
  });
}

export function stopRehook(customerJid: string): void {
  const norm = normalizeJid(customerJid);
  if (!norm) return;
  const list = readRehooks();
  const entry = list.find(c => normalizeJid(c.customerJid) === norm);
  if (entry) {
    entry.stopped = true;
    writeRehooks(list);
  }
}

export function removeRehook(customerJid: string): void {
  const norm = normalizeJid(customerJid);
  if (!norm) return;
  const list = readRehooks().filter(c => normalizeJid(c.customerJid) !== norm);
  writeRehooks(list);
}

export function listPendingRehooks(): PendingRehook[] {
  return readRehooks();
}
