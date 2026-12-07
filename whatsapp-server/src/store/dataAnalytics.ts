import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { DATA_DIR, writeJSONAtomic } from './paths';

const ANALYTICS_DIR = path.join(DATA_DIR, 'seller', 'analytics');
const FIELDS_FILE = path.join(ANALYTICS_DIR, 'fields.json');
const ROWS_FILE = path.join(ANALYTICS_DIR, 'rows.json');
const CONFIG_FILE = path.join(ANALYTICS_DIR, 'config.json');

if (!fs.existsSync(ANALYTICS_DIR)) fs.mkdirSync(ANALYTICS_DIR, { recursive: true });

export type FieldType = 'text' | 'number' | 'phone' | 'email' | 'date' | 'select';

export interface AnalyticsField {
  id: string;
  label: string;
  type: FieldType;
  aiPrompt: string;
  order: number;
  enabled: boolean;
  options?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsRow {
  id: string;
  customerJid: string;
  customerName: string;
  values: Record<string, string>;
  lastMessageAt: string | null;
  lastAutoFilledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsConfig {
  lastAutoFillAt: string | null;
  autoFillOnNewMessage: boolean;
}

const DEFAULT_FIELDS: Omit<AnalyticsField, 'id' | 'createdAt' | 'updatedAt'>[] = [
  { label: 'Customer Name', type: 'text', aiPrompt: 'Customer\'s full name', order: 1, enabled: true },
  { label: 'WhatsApp ID / Number', type: 'phone', aiPrompt: 'Customer\'s phone number or WhatsApp ID', order: 2, enabled: true },
  { label: 'What They Want', type: 'text', aiPrompt: 'What product or service the customer is interested in', order: 3, enabled: true },
  { label: 'Quantity / How Much', type: 'text', aiPrompt: 'How many or how much they want (quantity, weight, count)', order: 4, enabled: true },
  { label: 'Why They Need It', type: 'text', aiPrompt: 'Their reason, motivation, or purpose for wanting the product', order: 5, enabled: true },
  { label: 'Budget / Price Range', type: 'text', aiPrompt: 'Their budget, price range, or how much they are willing to pay', order: 6, enabled: true },
  { label: 'Location / Area', type: 'text', aiPrompt: 'Delivery location, city, area, or address', order: 7, enabled: true },
  { label: 'Status', type: 'select', aiPrompt: 'Current status of this lead — Lead, Negotiating, Ordered, Closed, Lost', order: 8, enabled: true, options: ['Lead', 'Negotiating', 'Ordered', 'Closed', 'Lost'] },
  { label: 'Notes', type: 'text', aiPrompt: 'Any additional notes, special requests, or important details from the conversation', order: 9, enabled: true },
  { label: 'First Contact Date', type: 'date', aiPrompt: 'Date of the first message or when this customer first contacted', order: 10, enabled: true },
];

const DEFAULT_CONFIG: AnalyticsConfig = {
  lastAutoFillAt: null,
  autoFillOnNewMessage: false,
};

function readJSON<T>(filePath: string, defaultVal: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) { console.error('[DataAnalytics] readJSON error:', filePath, e); }
  return defaultVal;
}

function writeJSON(filePath: string, data: any): void {
  writeJSONAtomic(filePath, data);
}

function nowISO(): string { return new Date().toISOString(); }

// ─── Fields ────────────────────────────────────────────────────────────────

export function getDefaultFields(): AnalyticsField[] {
  const now = nowISO();
  return DEFAULT_FIELDS.map((f, i) => ({
    ...f,
    id: f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + crypto.randomBytes(4).toString('hex'),
    createdAt: now,
    updatedAt: now,
  }));
}

export function listFields(): AnalyticsField[] {
  let fields = readJSON<AnalyticsField[]>(FIELDS_FILE, null);
  if (!fields) {
    fields = getDefaultFields();
    writeJSON(FIELDS_FILE, fields);
  }
  return fields;
}

export function saveFields(fields: AnalyticsField[]): AnalyticsField[] {
  const now = nowISO();
  const saved = fields.map((f, i) => ({
    ...f,
    order: i + 1,
    updatedAt: f.createdAt ? now : now,
    createdAt: f.createdAt || now,
  }));
  writeJSON(FIELDS_FILE, saved);
  return saved;
}

// ─── Rows ──────────────────────────────────────────────────────────────────

export function listRows(): AnalyticsRow[] {
  return readJSON<AnalyticsRow[]>(ROWS_FILE, []);
}

export function getRow(id: string): AnalyticsRow | null {
  return listRows().find(r => r.id === id) || null;
}

export function getRowByJid(jid: string): AnalyticsRow | null {
  return listRows().find(r => r.customerJid === jid) || null;
}

export function upsertRow(input: {
  customerJid: string;
  customerName: string;
  values?: Record<string, string>;
  lastMessageAt?: string | null;
}): AnalyticsRow {
  const rows = listRows();
  const existing = rows.find(r => r.customerJid === input.customerJid);
  const now = nowISO();

  if (existing) {
    existing.customerName = input.customerName || existing.customerName;
    if (input.values) {
      for (const [key, val] of Object.entries(input.values)) {
        if (val) existing.values[key] = val;
      }
    }
    if (input.lastMessageAt) existing.lastMessageAt = input.lastMessageAt;
    existing.updatedAt = now;
    writeJSON(ROWS_FILE, rows);
    return existing;
  }

  const row: AnalyticsRow = {
    id: crypto.randomUUID(),
    customerJid: input.customerJid,
    customerName: input.customerName,
    values: input.values || {},
    lastMessageAt: input.lastMessageAt || null,
    lastAutoFilledAt: null,
    createdAt: now,
    updatedAt: now,
  };
  rows.unshift(row);
  writeJSON(ROWS_FILE, rows);
  return row;
}

export function updateRow(id: string, patch: Partial<Omit<AnalyticsRow, 'id' | 'createdAt'>>): AnalyticsRow | null {
  const rows = listRows();
  const idx = rows.findIndex(r => r.id === id);
  if (idx < 0) return null;
  rows[idx] = { ...rows[idx], ...patch, id, updatedAt: nowISO() };
  writeJSON(ROWS_FILE, rows);
  return rows[idx];
}

export function deleteRow(id: string): AnalyticsRow[] {
  const rows = listRows().filter(r => r.id !== id);
  writeJSON(ROWS_FILE, rows);
  return rows;
}

export function updateRowValues(id: string, values: Record<string, string>): AnalyticsRow | null {
  const rows = listRows();
  const idx = rows.findIndex(r => r.id === id);
  if (idx < 0) return null;
  rows[idx].values = { ...rows[idx].values, ...values };
  rows[idx].updatedAt = nowISO();
  writeJSON(ROWS_FILE, rows);
  return rows[idx];
}

export function bulkUpsertRows(inputs: {
  customerJid: string;
  customerName: string;
  values?: Record<string, string>;
  lastMessageAt?: string | null;
}[]): AnalyticsRow[] {
  const rows = listRows();
  const now = nowISO();
  const results: AnalyticsRow[] = [];

  for (const input of inputs) {
    const existing = rows.find(r => r.customerJid === input.customerJid);
    if (existing) {
      existing.customerName = input.customerName || existing.customerName;
      if (input.values) {
        for (const [key, val] of Object.entries(input.values)) {
          if (val) existing.values[key] = val;
        }
      }
      if (input.lastMessageAt) existing.lastMessageAt = input.lastMessageAt;
      existing.updatedAt = now;
      results.push(existing);
    } else {
      const row: AnalyticsRow = {
        id: crypto.randomUUID(),
        customerJid: input.customerJid,
        customerName: input.customerName,
        values: input.values || {},
        lastMessageAt: input.lastMessageAt || null,
        lastAutoFilledAt: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.unshift(row);
      results.push(row);
    }
  }

  writeJSON(ROWS_FILE, rows);
  return results;
}

// ─── Config ────────────────────────────────────────────────────────────────

export function getAnalyticsConfig(): AnalyticsConfig {
  const saved = readJSON<Partial<AnalyticsConfig>>(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...saved };
}

export function saveAnalyticsConfig(config: Partial<AnalyticsConfig>): AnalyticsConfig {
  const current = getAnalyticsConfig();
  const updated = { ...current, ...config };
  writeJSON(CONFIG_FILE, updated);
  return updated;
}

// ─── CSV Export ────────────────────────────────────────────────────────────

function csvEscape(value: any): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function exportAnalyticsCsv(rows: AnalyticsRow[], fields: AnalyticsField[]): string {
  const enabledFields = fields.filter(f => f.enabled).sort((a, b) => a.order - b.order);
  const headers = ['Customer Name', 'Customer JID', 'Last Message', 'Last Auto-Filled', ...enabledFields.map(f => f.label)];
  const lines: string[] = [headers.join(',')];

  for (const row of rows) {
    const values = enabledFields.map(f => csvEscape(row.values[f.id] || ''));
    lines.push([
      csvEscape(row.customerName),
      csvEscape(row.customerJid),
      csvEscape(row.lastMessageAt || ''),
      csvEscape(row.lastAutoFilledAt || ''),
      ...values,
    ].join(','));
  }

  return lines.join('\n');
}

// ─── Ordered field list (convenience) ──────────────────────────────────────

export function getEnabledFields(): AnalyticsField[] {
  return listFields().filter(f => f.enabled).sort((a, b) => a.order - b.order);
}
