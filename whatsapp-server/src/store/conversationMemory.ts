import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

export type MemoryCategory = 'order' | 'product' | 'care' | 'logistics' | 'negotiation' | 'decision' | 'greeting' | 'general';

export interface MemoryTurn {
  role: 'user' | 'assistant';
  content: string;
  category: MemoryCategory;
  timestamp: number;
}

const MEMORY_ROOT = path.join(DATA_DIR, 'seller', 'memory');
if (!fs.existsSync(MEMORY_ROOT)) fs.mkdirSync(MEMORY_ROOT, { recursive: true });

function sanitize(jid: string): string {
  return jid.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function catPath(jid: string, cat: MemoryCategory): string {
  const dir = path.join(MEMORY_ROOT, sanitize(jid));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${cat}.json`);
}

function readCat(jid: string, cat: MemoryCategory): MemoryTurn[] {
  const fp = catPath(jid, cat);
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch {}
  return [];
}

function writeCat(jid: string, cat: MemoryCategory, data: MemoryTurn[]): void {
  try {
    writeJSONAtomic(catPath(jid, cat), data.slice(-50));
  } catch {}
}

export function classifyContent(text: string, role?: string): MemoryCategory {
  const t = text.toLowerCase().trim();
  if (/\b(catalog|show\s+(me|product|plant)|recommend|what.*(have|offer)|available|product.?list)\b/.test(t) || /(dekhan|ki.?ache)/i.test(t)) return 'product';
  if (/\b(water|watering|light|soil|care|prune|pruning|fertilizer|fertiliser|leaf|leaves|yellow|brown|disease|root|repot|sun|sunlight|droop|grow|growth)\b/.test(t)) return 'care';
  if (/\b(delivery|address|payment|pay|payable|location|area|shipping|ship|phone|email|contact|call)\b/.test(t)) return 'logistics';
  if (/\b(price|cost|expensive|cheaper|discount|negotiate|bargain|deal|offer)\b/.test(t) || /(komao|dam|mull|beshi|dammi)/i.test(t)) return 'negotiation';
  if (/\b(order|buy|want.*\d+|need.*\d+|take.*\d+|qty|qnty|quantity|pieces?|pcs|total|confirm|place|submit)\b/.test(t) || /(kinbo|nibo|dain|den|lagbe|chai|dorkar)/i.test(t)) return 'order';
  if ((/\b(yes|no|correct|wrong|instead|change|actually|wait|right|that'?s|ok|okay|ha|hmm|sure)\b/.test(t) || /\b(not\s+\w+)\b/.test(t)) && role === 'user') return 'decision';
  if (role === 'assistant' && t.length < 200 && /\b(welcome|greeting|hello|hi)\b/.test(t)) return 'greeting';
  return 'general';
}

export function saveTurn(jid: string, turn: MemoryTurn): void {
  const cat = turn.category;
  if (cat === 'general' && turn.content.length < 5) return;
  const existing = readCat(jid, cat);
  existing.push(turn);
  writeCat(jid, cat, existing);
}

export function queryMemory(jid: string, category: MemoryCategory, limit = 6): MemoryTurn[] {
  return readCat(jid, category).slice(-limit);
}

export function searchMemory(jid: string, keywords: string[], limit = 4): string {
  if (!keywords.length) return '';
  const cats: MemoryCategory[] = ['order', 'product', 'care', 'logistics', 'negotiation', 'decision', 'greeting', 'general'];
  const hits: { cat: MemoryCategory; content: string; ts: number }[] = [];
  const kwLower = keywords.map(k => k.toLowerCase());
  for (const cat of cats) {
    for (const t of readCat(jid, cat)) {
      const lower = t.content.toLowerCase();
      if (kwLower.some(k => lower.includes(k))) {
        hits.push({ cat, content: t.content, ts: t.timestamp });
      }
    }
  }
  hits.sort((a, b) => b.ts - a.ts);
  const top = hits.slice(0, limit);
  return top.length
    ? top.map(h => `[${h.cat}] ${h.content}`).join('\n')
    : '';
}

export function clearMemory(jid: string): void {
  const dir = path.join(MEMORY_ROOT, sanitize(jid));
  try {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    const rfp = path.join(MEMORY_ROOT, sanitize(jid) + '._retrieved');
    if (fs.existsSync(rfp)) fs.unlinkSync(rfp);
  } catch {}
}

export function saveFetchedContext(jid: string, context: string): void {
  if (!context) return;
  const fp = path.join(MEMORY_ROOT, sanitize(jid) + '._retrieved');
  try { fs.writeFileSync(fp, context, 'utf-8'); } catch {}
}

export function loadFetchedContext(jid: string): string {
  const fp = path.join(MEMORY_ROOT, sanitize(jid) + '._retrieved');
  try {
    if (fs.existsSync(fp)) {
      const ctx = fs.readFileSync(fp, 'utf-8');
      fs.unlinkSync(fp);
      return ctx.trim();
    }
  } catch {}
  return '';
}
