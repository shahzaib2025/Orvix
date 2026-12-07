import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { DATA_DIR, writeJSONAtomic } from './paths';
import { ChatMessage } from './chatStore';

// ─── Types ────────────────────────────────────────────────────────────────

export interface ProductVariant {
  name: string;
  price?: number;
  stock?: number;
}

export interface Product {
  id: string;
  name: string;
  price: number;
  currency: string;
  description: string;
  imageUrl?: string;
  stock: number;
  keywords: string[];
  minPrice?: number;          // lowest negotiable price (undefined = fixed price)
  category?: string;
  variants?: ProductVariant[];
  isTrending?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  qty: number;
  price: number;
}

export type OrderStatus = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';

export interface Order {
  id: string;            // ORD-XXXX format
  customerJid: string;
  customerName: string;
  customerPhone?: string;
  deliveryArea?: string;
  deliveryNote?: string;
  confirmedByCustomer?: boolean;
  items: OrderItem[];
  total: number;
  currency: string;
  address?: string;
  taskData?: Record<string, string>; // collected pre-order task answers
  status: OrderStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessProfile {
  name: string;
  tagline: string;
  logoUrl: string;
  phone: string;
  email: string;
  address: string;
  hours: string;
  website: string;
  instagram: string;
  facebook: string;
  description: string;
}

export type SellerPersona = 'friendly' | 'professional' | 'aggressive';

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
  category: string;
  createdAt: string;
  updatedAt: string;
}

export type TaskType = 'text' | 'number' | 'phone' | 'address';

export interface PreOrderTask {
  id: string;
  label: string;
  type: TaskType;
  required: boolean;
  order: number;
  prompt: string;
}

export function validatePhone(value: string): boolean {
  // Strip all non-digits, take last 11 digits
  const digits = value.replace(/\D/g, '');
  if (digits.length < 11) return false;
  const last11 = digits.slice(-11);
  // Bangladesh mobile: 11 digits starting with 01 followed by 3-9
  return /^01[3-9]\d{8}$/.test(last11);
}

export interface SellerConfig {
  persona: SellerPersona;
  currency: string;
  paymentMethods: string[];
  deliveryInfo: string;
  systemPrompt: string;
  orderForwardJid: string;
  greetingMessage: string;
  minOrderAmount: number;                 // minimum order total (0 = no minimum)
  modeSnapshot: Record<string, boolean>;   // snapshot of mode states taken when seller was turned ON
}

// ─── Files & Dirs ────────────────────────────────────────────────────────

const SELLER_DIR = path.join(DATA_DIR, 'seller');
const PRODUCTS_FILE = path.join(SELLER_DIR, 'products.json');
const ORDERS_FILE = path.join(SELLER_DIR, 'orders.json');
const PROFILE_FILE = path.join(SELLER_DIR, 'profile.json');
const CONFIG_FILE = path.join(SELLER_DIR, 'config.json');
const IMAGES_DIR = path.join(SELLER_DIR, 'images');
const FAQS_FILE = path.join(SELLER_DIR, 'faqs.json');
const PREORDER_TASKS_FILE = path.join(SELLER_DIR, 'preorder-tasks.json');
const COLLECTED_PREORDER_DIR = path.join(SELLER_DIR, 'collected-preorder');

for (const dir of [SELLER_DIR, IMAGES_DIR, COLLECTED_PREORDER_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ─── Helpers ─────────────────────────────────────────────────────────────

function readJSON<T>(filePath: string, defaultVal: T): T {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    }
  } catch (e) { console.error('[Seller] readJSON error:', filePath, e); }
  return defaultVal;
}

function writeJSON(filePath: string, data: any): void {
  writeJSONAtomic(filePath, data);
}

function nowISO(): string { return new Date().toISOString(); }

// ─── Defaults ────────────────────────────────────────────────────────────

const DEFAULT_PROFILE: BusinessProfile = {
  name: '',
  tagline: '',
  logoUrl: '',
  phone: '',
  email: '',
  address: '',
  hours: '',
  website: '',
  instagram: '',
  facebook: '',
  description: '',
};

const DEFAULT_CONFIG: SellerConfig = {
  persona: 'friendly',
  currency: 'BDT',
  paymentMethods: ['Cash on Delivery'],
  deliveryInfo: 'We deliver within 2-3 business days.',
  systemPrompt: '',
  orderForwardJid: '',
  greetingMessage: 'Hi! Thanks for reaching out. How can I help you today?',
  minOrderAmount: 0,
  modeSnapshot: {},
};

// ─── Default Pre-Order Tasks ───────────────────────────────────────────

export function getDefaultPreOrderTasks(): PreOrderTask[] {
  return [
    { id: 'name', label: 'Your Name', type: 'text', required: true, order: 1, prompt: 'What is your full name?' },
    { id: 'phone', label: 'Phone Number', type: 'phone', required: true, order: 2, prompt: 'Your phone number for delivery contact?' },
    { id: 'quantity', label: 'How Much / How Many?', type: 'number', required: true, order: 3, prompt: 'How much or how many do you want?' },
    { id: 'location', label: 'Delivery Location', type: 'address', required: true, order: 4, prompt: 'Delivery location or area? (e.g. city, town, village)' },
    { id: 'address', label: 'Full Address', type: 'address', required: true, order: 5, prompt: 'Complete delivery address? (house/road/area details)' },
  ];
}

export function listPreOrderTasks(): PreOrderTask[] {
  return readJSON<PreOrderTask[]>(PREORDER_TASKS_FILE, getDefaultPreOrderTasks());
}

export function savePreOrderTasks(tasks: PreOrderTask[]): PreOrderTask[] {
  writeJSON(PREORDER_TASKS_FILE, tasks);
  return tasks;
}

// ─── Order ID generation ────────────────────────────────────────────────

const ORDER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // unambiguous, no 0/O/1/I
export function generateOrderId(): string {
  const bytes = crypto.randomBytes(4);
  let id = '';
  for (let i = 0; i < 4; i++) {
    id += ORDER_ALPHABET[bytes[i] % ORDER_ALPHABET.length];
  }
  return 'ORD-' + id;
}

function orderIdExists(id: string): boolean {
  const orders = readJSON<Order[]>(ORDERS_FILE, []);
  return orders.some(o => o.id === id);
}

export function generateUniqueOrderId(): string {
  for (let i = 0; i < 10; i++) {
    const id = generateOrderId();
    if (!orderIdExists(id)) return id;
  }
  // Extremely unlikely fallback
  return 'ORD-' + Date.now().toString(36).toUpperCase().slice(-4);
}

// ─── Products ───────────────────────────────────────────────────────────

export function listProducts(): Product[] {
  return readJSON<Product[]>(PRODUCTS_FILE, []);
}

/** Render products as a compact JSON array string for AI system prompts (token-efficient). */
export function getProductsCompactJson(products: Product[]): string {
  return JSON.stringify(products.map(p => ({
    n: p.name,
    p: p.price,
    c: p.currency,
    s: p.stock <= 0 ? 0 : p.stock,
    mp: (p.minPrice != null && p.minPrice >= 0 && p.minPrice < p.price) ? p.minPrice : undefined,
    d: p.description,
    cat: p.category || undefined,
    kw: p.keywords?.length ? p.keywords : undefined,
    id: p.id,
    img: p.imageUrl ? true : undefined,
    tr: p.isTrending ? true : undefined,
  })));
}

export function getProduct(id: string): Product | null {
  return listProducts().find(p => p.id === id) || null;
}

export function addProduct(input: Omit<Product, 'id' | 'createdAt' | 'updatedAt'> & { category?: string; variants?: ProductVariant[] }): Product {
  const products = listProducts();
  const now = nowISO();
  const product: Product = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
  products.push(product);
  writeJSON(PRODUCTS_FILE, products);
  return product;
}

export function updateProduct(id: string, patch: Partial<Omit<Product, 'id' | 'createdAt'>>): Product | null {
  const products = listProducts();
  const idx = products.findIndex(p => p.id === id);
  if (idx < 0) return null;
  products[idx] = { ...products[idx], ...patch, id, updatedAt: nowISO() };
  writeJSON(PRODUCTS_FILE, products);
  return products[idx];
}

export function deleteProduct(id: string): Product[] {
  const products = listProducts().filter(p => p.id !== id);
  writeJSON(PRODUCTS_FILE, products);
  return products;
}

// ─── Orders ──────────────────────────────────────────────────────────────

export function listOrders(): Order[] {
  return readJSON<Order[]>(ORDERS_FILE, []);
}

export function getOrder(id: string): Order | null {
  return listOrders().find(o => o.id === id) || null;
}

function adjustStock(productId: string, delta: number): void {
  const products = listProducts();
  const product = products.find(p => p.id === productId);
  if (!product) return;
  product.stock = Math.max(0, product.stock + delta);
  writeJSON(PRODUCTS_FILE, products);
}

export interface AddOrderInput {
  customerJid: string;
  customerName: string;
  customerPhone?: string;
  deliveryArea?: string;
  deliveryNote?: string;
  confirmedByCustomer?: boolean;
  items: OrderItem[];
  currency: string;
  address?: string;
  taskData?: Record<string, string>;
  notes?: string;
  id?: string;   // optional pre-generated id
}

export function addOrder(input: AddOrderInput): Order {
  const orders = listOrders();
  const now = nowISO();
  const total = input.items.reduce((sum, it) => sum + (it.qty * it.price), 0);
  const order: Order = {
    id: input.id || generateUniqueOrderId(),
    customerJid: input.customerJid,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    deliveryArea: input.deliveryArea,
    deliveryNote: input.deliveryNote,
    confirmedByCustomer: input.confirmedByCustomer,
    items: input.items,
    total,
    currency: input.currency,
    address: input.address,
    taskData: input.taskData,
    status: 'new',
    notes: input.notes,
    createdAt: now,
    updatedAt: now,
  };
  orders.unshift(order); // newest first
  for (const item of input.items) {
    adjustStock(item.productId, -item.qty);
  }
  writeJSON(ORDERS_FILE, orders);
  return order;
}

export function updateOrderStatus(id: string, status: OrderStatus): Order | null {
  const orders = listOrders();
  const idx = orders.findIndex(o => o.id === id);
  if (idx < 0) return null;
  const oldStatus = orders[idx].status;
  orders[idx] = { ...orders[idx], status, updatedAt: nowISO() };
  writeJSON(ORDERS_FILE, orders);
  if (oldStatus !== 'cancelled' && status === 'cancelled') {
    for (const item of orders[idx].items) {
      adjustStock(item.productId, item.qty);
    }
  } else if (oldStatus === 'cancelled' && status !== 'cancelled') {
    for (const item of orders[idx].items) {
      adjustStock(item.productId, -item.qty);
    }
  }
  return orders[idx];
}

export function updateOrder(id: string, patch: Partial<Omit<Order, 'id' | 'createdAt'>>): Order | null {
  const orders = listOrders();
  const idx = orders.findIndex(o => o.id === id);
  if (idx < 0) return null;
  orders[idx] = { ...orders[idx], ...patch, id, updatedAt: nowISO() };
  writeJSON(ORDERS_FILE, orders);
  return orders[idx];
}

export function deleteOrder(id: string): Order[] {
  const orders = listOrders().filter(o => o.id !== id);
  writeJSON(ORDERS_FILE, orders);
  return orders;
}

// ─── FAQs ─────────────────────────────────────────────────────────────────

export function listFaqs(): FaqEntry[] {
  return readJSON<FaqEntry[]>(FAQS_FILE, []);
}

export interface AddFaqInput {
  question: string;
  answer: string;
  category?: string;
}

export function addFaq(input: AddFaqInput): FaqEntry {
  const faqs = listFaqs();
  const now = nowISO();
  const entry: FaqEntry = {
    id: crypto.randomUUID(),
    question: input.question.trim(),
    answer: input.answer.trim(),
    category: (input.category || 'General').trim(),
    createdAt: now,
    updatedAt: now,
  };
  faqs.push(entry);
  writeJSON(FAQS_FILE, faqs);
  return entry;
}

export function updateFaq(id: string, patch: Partial<Omit<FaqEntry, 'id' | 'createdAt'>>): FaqEntry | null {
  const faqs = listFaqs();
  const idx = faqs.findIndex(f => f.id === id);
  if (idx < 0) return null;
  const updated: FaqEntry = {
    ...faqs[idx],
    ...patch,
    id,
    createdAt: faqs[idx].createdAt,
    updatedAt: nowISO(),
  };
  if (patch.question !== undefined) updated.question = String(patch.question).trim();
  if (patch.answer !== undefined) updated.answer = String(patch.answer).trim();
  if (patch.category !== undefined) updated.category = String(patch.category).trim() || 'General';
  faqs[idx] = updated;
  writeJSON(FAQS_FILE, faqs);
  return updated;
}

export function deleteFaq(id: string): FaqEntry[] {
  const faqs = listFaqs().filter(f => f.id !== id);
  writeJSON(FAQS_FILE, faqs);
  return faqs;
}

// ─── Business Profile ────────────────────────────────────────────────────

export function getBusinessProfile(): BusinessProfile {
  const saved = readJSON<Partial<BusinessProfile>>(PROFILE_FILE, {});
  return { ...DEFAULT_PROFILE, ...saved };
}

export function saveBusinessProfile(profile: Partial<BusinessProfile>): BusinessProfile {
  const current = getBusinessProfile();
  const updated = { ...current, ...profile };
  writeJSON(PROFILE_FILE, updated);
  return updated;
}

// ─── Config ──────────────────────────────────────────────────────────────

export function getConfig(): SellerConfig {
  const saved = readJSON<Partial<SellerConfig>>(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...saved, modeSnapshot: saved.modeSnapshot || {} };
}

export function saveConfig(config: Partial<SellerConfig>): SellerConfig {
  const current = getConfig();
  const updated = { ...current, ...config, modeSnapshot: { ...current.modeSnapshot, ...(config.modeSnapshot || {}) } };
  writeJSON(CONFIG_FILE, updated);
  return updated;
}

export function getSnapshot(): Record<string, boolean> {
  return getConfig().modeSnapshot || {};
}

export function saveSnapshot(snapshot: Record<string, boolean>): SellerConfig {
  return saveConfig({ modeSnapshot: snapshot });
}

export function clearSnapshot(): SellerConfig {
  return saveConfig({ modeSnapshot: {} });
}

// ─── Image upload ────────────────────────────────────────────────────────

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/svg+xml']);
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface SavedImage {
  filename: string;
  url: string;       // e.g. /api/seller/images/abc.png
  size: number;
  mimeType: string;
}

function extFromMime(mime: string): string {
  switch (mime.toLowerCase()) {
    case 'image/png': return '.png';
    case 'image/jpeg':
    case 'image/jpg': return '.jpg';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    case 'image/svg+xml': return '.svg';
    default: return '.bin';
  }
}

export function saveImageFromBase64(dataUriOrBase64: string, declaredMime?: string): SavedImage {
  // Accept "data:image/png;base64,XXX" or pure base64
  let mime = declaredMime || 'image/png';
  let base64 = dataUriOrBase64;
  const m = /^data:([^;]+);base64,(.*)$/i.exec(dataUriOrBase64);
  if (m) {
    mime = m[1];
    base64 = m[2];
  }

  if (!ALLOWED_IMAGE_TYPES.has(mime.toLowerCase())) {
    throw new Error('Unsupported image type: ' + mime);
  }

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) throw new Error('Empty image data');
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('Image too large (max 5 MB)');

  const ext = extFromMime(mime);
  const filename = crypto.randomBytes(12).toString('hex') + ext;
  const fullPath = path.join(IMAGES_DIR, filename);
  fs.writeFileSync(fullPath, buffer);

  return {
    filename,
    url: '/api/seller/images/' + filename,
    size: buffer.length,
    mimeType: mime,
  };
}

export function getImagePath(filename: string): string | null {
  // Strict filename validation — prevent path traversal
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) return null;
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) return null;
  const fullPath = path.join(IMAGES_DIR, filename);
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export function getMimeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.webp': return 'image/webp';
    case '.gif': return 'image/gif';
    case '.svg': return 'image/svg+xml';
    default: return 'application/octet-stream';
  }
}

export function deleteImageByUrl(url: string): boolean {
  if (!url) return false;
  const m = /\/api\/seller\/images\/([A-Za-z0-9._-]+)$/.exec(url);
  if (!m) return false;
  const filename = m[1];
  const fullPath = getImagePath(filename);
  if (!fullPath) return false;
  try { fs.unlinkSync(fullPath); return true; } catch { return false; }
}

// ─── CSV export ──────────────────────────────────────────────────────────

function csvEscape(value: any): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function exportOrdersCsv(orders: Order[]): string {
  const headers = [
    'Order ID', 'Date', 'Customer Name', 'Customer JID', 'Customer Phone',
    'Items', 'Total', 'Currency', 'Address', 'Status', 'Notes',
  ];
  const lines: string[] = [headers.join(',')];
  for (const o of orders) {
    const itemsStr = o.items
      .map(it => `${it.name} x${it.qty} @ ${it.price} ${o.currency}`)
      .join(' | ');
    lines.push([
      csvEscape(o.id),
      csvEscape(o.createdAt),
      csvEscape(o.customerName),
      csvEscape(o.customerJid),
      csvEscape(o.customerPhone || ''),
      csvEscape(itemsStr),
      csvEscape(o.total),
      csvEscape(o.currency),
      csvEscape(o.address || ''),
      csvEscape(o.status),
      csvEscape(o.notes || ''),
    ].join(','));
  }
  return lines.join('\n');
}

// ─── Active seller conversations (used by Live Chats) ────────────────────

export interface ActiveConversation {
  customerJid: string;
  customerName: string;
  lastMessageAt: string;
  messageCount: number;
  lastMessagePreview: string;
  lastRole: 'user' | 'assistant';
}

// Helper that the route can use to peek at chatStore keys; the route actually
// reads from chatStore directly (which is the source of truth).
// We expose a small interface for the route to format results.
export interface ConversationSummary {
  customerJid: string;
  customerName: string;
  lastMessageAt: string;
  messageCount: number;
  lastMessagePreview: string;
  lastRole: 'user' | 'assistant';
  messages: { role: 'user' | 'assistant'; content: string; ts?: number }[];
}

export function sellerConversationKey(customerJid: string): string {
  return 'seller-' + customerJid.replace(/[^a-zA-Z0-9_-]/g, '_');
}

// ─── Per-conversation collected pre-order task data ─────────────────────

function collectedPreOrderFilePath(customerJid: string): string {
  const sanitized = customerJid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(COLLECTED_PREORDER_DIR, sanitized + '.json');
}

/** Read the persisted collected pre-order task data for a customer conversation. */
export function getCollectedPreOrderData(customerJid: string): Record<string, string> {
  return readJSON<Record<string, string>>(collectedPreOrderFilePath(customerJid), {});
}

/** Persist collected pre-order task data for a customer conversation. */
export function setCollectedPreOrderData(customerJid: string, data: Record<string, string>): void {
  writeJSON(collectedPreOrderFilePath(customerJid), data);
}

/** Clear collected pre-order task data (e.g. after a successful order). */
export function clearCollectedPreOrderData(customerJid: string): void {
  const fp = collectedPreOrderFilePath(customerJid);
  try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
}

// ─── Pending orders (server-side confirmation guard) ───────────────────

export interface PendingOrder {
  payload: any;
  validItems: OrderItem[];
  currency: string;
  customerJid: string;
  customerName: string;
  createdAt: string;
}

const PENDING_ORDER_DIR = path.join(SELLER_DIR, 'pending-orders');

if (!fs.existsSync(PENDING_ORDER_DIR)) {
  fs.mkdirSync(PENDING_ORDER_DIR, { recursive: true });
}

function pendingOrderFilePath(customerJid: string): string {
  const sanitized = customerJid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(PENDING_ORDER_DIR, sanitized + '.json');
}

export function savePendingOrder(customerJid: string, data: PendingOrder): void {
  writeJSON(pendingOrderFilePath(customerJid), data);
}

export function getPendingOrder(customerJid: string): PendingOrder | null {
  const fp = pendingOrderFilePath(customerJid);
  try {
    if (fs.existsSync(fp)) {
      const data = JSON.parse(fs.readFileSync(fp, 'utf-8')) as PendingOrder;
      const createdAt = new Date(data.createdAt).getTime();
      if (Date.now() - createdAt > 30 * 60 * 1000) {
        try { fs.unlinkSync(fp); } catch {}
        return null;
      }
      return data;
    }
  } catch (e) {
    console.error('[Seller] getPendingOrder error:', e);
  }
  return null;
}

export function deletePendingOrder(customerJid: string): void {
  const fp = pendingOrderFilePath(customerJid);
  try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
}

export function hasPendingOrder(customerJid: string): boolean {
  return getPendingOrder(customerJid) !== null;
}

// ─── Structured fact extraction (zero-AI, code-based) ──────────────────

export interface ConversationFacts {
  p: string[];
  int: string;
  pr: Record<string, number>;
  obj: string[];
  info: Record<string, string>;
  ord?: string;
}

function extractProductMentions(history: ChatMessage[], products: Product[]): string[] {
  const mentioned = new Set<string>();
  const lowerToProduct = new Map<string, Product>();
  for (const p of products) {
    lowerToProduct.set(p.name.toLowerCase(), p);
    for (const kw of (p.keywords || [])) lowerToProduct.set(kw.toLowerCase(), p);
  }
  // Only scan last 5 messages to avoid stale product noise
  const recent = history.slice(-5);
  for (const msg of recent) {
    if (msg.role === 'facts') continue;
    const lower = (msg.content || '').toLowerCase();
    for (const [key, product] of lowerToProduct) {
      if (lower.includes(key)) mentioned.add(product.name);
    }
  }
  return [...mentioned];
}

function classifyIntent(text: string): string {
  const lower = text.toLowerCase().trim();
  if (!lower) return 'other';
  if (/\b(buy|order|take|cod|confirm|i want|i'll take|i will take|i need|give me|niye|kinbo|nibo)\b/.test(lower)) return 'buy';
  if (/\b(how much|price|cost|dokan|ki dam|koto|dam koto|mull|moly)\b/.test(lower)) return 'price';
  if (/\b(care|water|light|propagat|fertilizer|soil|prune|repot|sun|leaves?|root|disease|pest|yellow|brown|droop|watering)\b/.test(lower)) return 'care';
  if (/\b(expensive|too much|high|costly|cheaper|discount|negotiate|beshi|dammi|komao|kamano)\b/.test(lower)) return 'objection';
  if (/\b(delivery|shipping|shipped|payment|pay|area|location|address|time|when|how long|kobe|kothai|delivery)\b/.test(lower)) return 'logistics';
  if (/\b(catalog|show|what.*have|list|dekhan|ki ache|available|products|shop|product|ache|dekhi)\b/.test(lower)) return 'browse';
  return 'other';
}

function extractPrices(text: string, allMentions: string[]): Record<string, number> {
  const prices: Record<string, number> = {};
  const priceRegex = /\b(\d+(?:\.\d{1,2})?)\b/g;
  for (const productName of allMentions) {
    const nameIdx = text.toLowerCase().indexOf(productName.toLowerCase());
    if (nameIdx < 0) continue;
    const nearby = text.slice(Math.max(0, nameIdx - 40), nameIdx + productName.length + 40);
    let match;
    while ((match = priceRegex.exec(nearby)) !== null) {
      const num = parseFloat(match[1]);
      if (num > 0 && num < 1_000_000 && !prices[productName]) {
        prices[productName] = num;
      }
    }
  }
  return prices;
}

const OBJECTION_KEYWORDS = [
  { type: 'price', words: ['expensive', 'too much', 'high price', 'costly', 'cheaper', 'discount', 'beshi', 'dammi', 'komao'] },
  { type: 'stock', words: ['out of stock', 'oos', 'unavailable', 'not available', 'nei'] },
  { type: 'quality', words: ['quality', 'not good', 'bad', 'poor', 'damaged'] },
  { type: 'shipping', words: ['shipping', 'delivery time', 'late', 'shipping cost', 'delivery cost', 'shipping fee'] },
];

function extractObjections(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const cat of OBJECTION_KEYWORDS) {
    if (cat.words.some(w => lower.includes(w))) found.push(cat.type);
  }
  return found;
}

export function extractConversationFacts(
  history: ChatMessage[],
  products: Product[],
  currentUserMsg: string,
  collectedTasks: Record<string, string>,
  activeOrders: Order[],
): ConversationFacts {
  const allMsgs = history.map(m => m.content || '').join('\n');
  const allText = allMsgs + '\n' + currentUserMsg;
  const productMentions = extractProductMentions(history, products);
  const intent = classifyIntent(currentUserMsg);
  const prices = extractPrices(allText, productMentions);
  const objections = extractObjections(allText);
  const info: Record<string, string> = {};
  for (const [k, v] of Object.entries(collectedTasks)) {
    if (v && !v.startsWith('<')) info[k] = v;
  }
  return {
    p: productMentions,
    int: intent,
    pr: prices,
    obj: objections,
    info,
    ord: activeOrders.length > 0 ? activeOrders[0].id : undefined,
  };
}

export function buildFactsBlock(facts: ConversationFacts): string {
  const parts: string[] = [];
  if (facts.p.length) parts.push(`p=${facts.p.join(',')}`);
  if (facts.int && facts.int !== 'other') parts.push(`int=${facts.int}`);
  if (Object.keys(facts.pr).length) {
    const prStr = Object.entries(facts.pr).map(([k, v]) => `${k}:$${v}`).join(',');
    parts.push(`nego_floor=${prStr}`);
  }
  if (facts.obj.length) parts.push(`obj=${facts.obj.join(',')}`);
  if (Object.keys(facts.info).length) {
    const infoStr = Object.entries(facts.info).map(([k, v]) => `${k}=${v}`).join(',');
    parts.push(`info=${infoStr}`);
  }
  if (facts.ord) parts.push(`ord=${facts.ord}`);
  return parts.length ? `\nFACTS: ${parts.join(' | ')}` : '';
}

// ─── Static hash (for prompt caching) ──────────────────────────────────

export function computeStaticHash(): string {
  const products = listProducts();
  const profile = getBusinessProfile();
  const config = getConfig();
  const tasks = listPreOrderTasks();
  return crypto.createHash('md5').update(JSON.stringify({ products, profile, config, tasks })).digest('hex');
}
