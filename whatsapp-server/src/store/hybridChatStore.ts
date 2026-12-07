import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, CONVERSATIONS_DIR, writeJSONAtomic } from './paths';

interface HybridChatMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

const CHATS_FILE = path.join(DATA_DIR, 'hybrid-chats.json');

function ensureFile(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CHATS_FILE)) writeJSONAtomic(CHATS_FILE, []);
}

export function listChats(): HybridChatMeta[] {
  ensureFile();
  try { return JSON.parse(fs.readFileSync(CHATS_FILE, 'utf-8')); } catch { return []; }
}

function writeChats(chats: HybridChatMeta[]): void {
  writeJSONAtomic(CHATS_FILE, chats);
}

export function createChat(id: string, name?: string): HybridChatMeta {
  const chats = listChats();
  const now = new Date().toISOString();
  const chat: HybridChatMeta = {
    id,
    name: name || `Chat ${chats.length + 1}`,
    createdAt: now,
    updatedAt: now,
  };
  chats.push(chat);
  writeChats(chats);
  return chat;
}

export function deleteChat(id: string): boolean {
  const chats = listChats();
  const idx = chats.findIndex(c => c.id === id);
  if (idx === -1) return false;
  chats.splice(idx, 1);
  writeChats(chats);
  // Delete the conversation file too
  const convFile = path.join(CONVERSATIONS_DIR, `hybrid-chat-${id}.json`);
  try { if (fs.existsSync(convFile)) fs.unlinkSync(convFile); } catch {}
  return true;
}

export function renameChat(id: string, name: string): HybridChatMeta | null {
  const chats = listChats();
  const chat = chats.find(c => c.id === id);
  if (!chat) return null;
  chat.name = name;
  chat.updatedAt = new Date().toISOString();
  writeChats(chats);
  return chat;
}

export function touchChat(id: string): void {
  const chats = listChats();
  const chat = chats.find(c => c.id === id);
  if (!chat) return;
  chat.updatedAt = new Date().toISOString();
  writeChats(chats);
}
