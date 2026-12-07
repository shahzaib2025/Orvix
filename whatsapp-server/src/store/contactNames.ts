import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

const CONTACT_NAMES_FILE = path.join(DATA_DIR, 'contact-names.json');

export interface ContactNameEntry {
  jid: string;
  name: string;
  notes?: string;
}

function readJSON(): Record<string, ContactNameEntry> {
  try {
    if (fs.existsSync(CONTACT_NAMES_FILE)) {
      return JSON.parse(fs.readFileSync(CONTACT_NAMES_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('[ContactNames] read error:', e);
  }
  return {};
}

function writeJSON(data: Record<string, ContactNameEntry>) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    writeJSONAtomic(CONTACT_NAMES_FILE, data);
  } catch (e) {
    console.error('[ContactNames] write error:', e);
  }
}

export function getAll(): Record<string, ContactNameEntry> {
  return readJSON();
}

export function get(jid: string): ContactNameEntry | undefined {
  const data = readJSON();
  return data[jid];
}

export function set(jid: string, name: string, notes?: string): ContactNameEntry {
  const data = readJSON();
  data[jid] = { jid, name, notes: notes || '' };
  writeJSON(data);
  return data[jid];
}

export function remove(jid: string): boolean {
  const data = readJSON();
  if (!data[jid]) return false;
  delete data[jid];
  writeJSON(data);
  return true;
}

export function resolveName(
  jid: string,
  pushName?: string,
  whatsappContacts?: any[],
): { name: string; source: 'manual' | 'whatsapp' | 'pushname' | 'unknown' } {
  const stripped = jid.replace(/:\d+(@)/, '$1');
  const normalizedJid = stripped.split('@')[0] + '@s.whatsapp.net';

  const custom = get(normalizedJid) || get(jid) || get(stripped);
  if (custom?.name) {
    return { name: custom.name, source: 'manual' };
  }

  if (whatsappContacts) {
    const contact = whatsappContacts.find(
      (c: any) => c.jid === normalizedJid || c.jid === jid || c.jid === stripped,
    );
    if (contact?.name) {
      return { name: contact.name, source: 'whatsapp' };
    }
    if (contact?.notify) {
      return { name: contact.notify, source: 'whatsapp' };
    }
  }

  if (pushName) {
    return { name: pushName, source: 'pushname' };
  }

  return { name: 'Unknown', source: 'unknown' };
}
