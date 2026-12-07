import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

export interface PendingCartItem {
  productId: string;
  name: string;
  price: number;
}

export interface PendingCart {
  customerJid: string;
  customerName: string;
  items: PendingCartItem[];
  context: string;
  createdAt: string;
  recoverySentAt: string | null;
  followUpCount: number;
  lastFollowUpAt: string | null;
}

const SELLER_DIR = path.join(DATA_DIR, 'seller');
const PENDING_CARTS_FILE = path.join(SELLER_DIR, 'pending-carts.json');

if (!fs.existsSync(SELLER_DIR)) {
  fs.mkdirSync(SELLER_DIR, { recursive: true });
}

function readCarts(): PendingCart[] {
  try {
    if (fs.existsSync(PENDING_CARTS_FILE)) {
      return JSON.parse(fs.readFileSync(PENDING_CARTS_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('[CartRecovery] read error:', e);
  }
  return [];
}

function writeCarts(carts: PendingCart[]): void {
  writeJSONAtomic(PENDING_CARTS_FILE, carts);
}

export function addPendingCart(
  customerJid: string,
  customerName: string,
  items: PendingCartItem[],
  context: string,
): void {
  if (!customerJid || items.length === 0) return;
  const carts = readCarts();
  const existing = carts.find(c => c.customerJid === customerJid && !c.recoverySentAt);
  if (existing) {
    existing.items = items;
    existing.context = context;
    existing.createdAt = new Date().toISOString();
    writeCarts(carts);
    return;
  }
  carts.push({
    customerJid,
    customerName: customerName || 'there',
    items,
    context,
    createdAt: new Date().toISOString(),
    recoverySentAt: null,
    followUpCount: 0,
    lastFollowUpAt: null,
  });
  writeCarts(carts);
}

export function removePendingCart(customerJid: string): void {
  if (!customerJid) return;
  const carts = readCarts().filter(c => c.customerJid !== customerJid);
  writeCarts(carts);
}

export function listPendingCarts(): PendingCart[] {
  return readCarts();
}

export function markRecoverySent(customerJid: string): void {
  if (!customerJid) return;
  const carts = readCarts();
  const cart = carts.find(c => c.customerJid === customerJid);
  if (cart) {
    cart.recoverySentAt = new Date().toISOString();
    writeCarts(carts);
  }
}

export function markDailyFollowUpSent(customerJid: string): void {
  if (!customerJid) return;
  const carts = readCarts();
  const cart = carts.find(c => c.customerJid === customerJid);
  if (cart) {
    cart.followUpCount = (cart.followUpCount || 0) + 1;
    cart.lastFollowUpAt = new Date().toISOString();
    writeCarts(carts);
  }
}
