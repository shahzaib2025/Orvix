import { ModeHandler } from '.';
import { extractText, buildFullText, getMessageMediaInfo, downloadMessageImage, normalizeJid, senderJid } from './utils';
import { whatsapp } from '../baileys/client';
import { queryAI, queryAIWithSearch, buildMemoryContext, truncateWords, getModeTemperature } from '../ai/provider';
import * as chatStore from '../store/chatStore';
import * as contactNames from '../store/contactNames';
import * as sellerStore from '../store/seller';
import * as cartRecovery from '../store/cartRecovery';
import * as fs from 'fs';
import { isDuplicate } from './state';
import { getActiveLanguageStyle, buildLanguagePrompt, hasBengaliScript, correctLanguage, extractProtectedMarkers, reattachMarkers } from './language';
import { buildAiOptions } from '../store/db';
import * as conversationMemory from '../store/conversationMemory';

// ─── Prompt cache ────────────────────────────────────────────────────────
let cachedStaticPrompt = '';
let cachedStaticHash = '';

function buildStaticPrompt(
  config: sellerStore.SellerConfig,
  profile: sellerStore.BusinessProfile,
  langStyle: string,
  tasks?: sellerStore.PreOrderTask[],
): string {
  const orderTasks = (tasks && tasks.length > 0)
    ? tasks.sort((a, b) => a.order - b.order)
    : sellerStore.getDefaultPreOrderTasks().sort((a, b) => a.order - b.order);
  const tasksBlock = orderTasks.map((t, i) => {
    const requiredTag = t.required ? '(REQUIRED)' : '(optional)';
    const formatHint = t.type === 'phone' ? ' Must be a valid 11-digit Bangladesh mobile number starting with 013–019 (e.g. 017XXXXXXXX).' : '';
    return `   ${i + 1}. "${t.prompt}" — collect the ${t.label} ${requiredTag}. Type: ${t.type}${formatHint}`;
  }).join('\n');
  const requiredTaskIds = orderTasks.filter(t => t.required).map(t => t.id);
  const personaText: Record<sellerStore.SellerPersona, string> = {
    friendly: 'You are warm, approachable, and conversational. Use a friendly tone, occasional emojis, and genuinely try to help the customer find what fits their needs. Be honest — never oversell.',
    professional: 'You are a polished, knowledgeable sales professional. Be clear, courteous, and confident. Highlight product value and reliability. Avoid slang or excessive emojis.',
    aggressive: 'You are a high-energy closer. Push for the sale, create urgency ("limited stock", "offer ends today"), and use persuasive language. Be direct but not rude.',
  };
  const personaTextBangla: Record<sellerStore.SellerPersona, string> = {
    friendly: 'You are warm, approachable, and conversational. When replying in Bangla use appropriate honorifics (আপনি), be respectful and friendly. Use emojis naturally. Be honest — never oversell.',
    professional: 'You are a polished, knowledgeable sales professional. When replying in Bangla, maintain formal language with proper honorifics. Be clear, courteous, and confident. Avoid slang or excessive emojis.',
    aggressive: 'You are a high-energy closer. Push for the sale, create urgency ("limited stock", "offer ends today"), and use persuasive language. Be direct but not rude. When replying in Bangla, maintain respect while being persuasive.',
  };

  const profileBlock = [
    profile.name ? `Business name: ${profile.name}` : '',
    profile.tagline ? `Tagline: ${profile.tagline}` : '',
    profile.description ? `About: ${profile.description}` : '',
    profile.hours ? `Hours: ${profile.hours}` : '',
    profile.phone ? `Phone: ${profile.phone}` : '',
    profile.email ? `Email: ${profile.email}` : '',
    profile.address ? `Address: ${profile.address}` : '',
    profile.website ? `Website: ${profile.website}` : '',
  ].filter(Boolean).join('\n');

  const productsBlock = '{{CATALOG_PLACEHOLDER}}';

  const personaDescription = langStyle === 'bangla'
    ? (personaTextBangla[config.persona] || personaTextBangla.friendly)
    : (personaText[config.persona] || personaText.friendly);
  const payment = (config.paymentMethods || []).join(', ') || 'Cash on Delivery';
  const delivery = config.deliveryInfo || 'Standard delivery.';
  const customPrompt = config.systemPrompt ? `\nADDITIONAL INSTRUCTIONS FROM THE OWNER:\n${config.systemPrompt}\n` : '';
  const langPrompt = buildLanguagePrompt(langStyle);
  const bizName = profile.name || 'the store';

  return `${langPrompt}

TOOLS:
[FETCH: query] — If you lack specific details the customer mentioned earlier (e.g. quantities, product names, prices, preferences, personal info), use this to retrieve past conversation context. Only use when genuinely unsure — not for every response.

[SELLER MODE] Salesperson. Engage customers, recommend products, handle objections, capture orders.

PERSONA:
${personaDescription}

SCOPE: Plant & tree expert. Help with buying, care tips, ID, recommendations (low light, beginner, etc.), comparisons, seasonal advice, diagnosis, propagation, gifting, general knowledge. For plants NOT in catalog: share knowledge then suggest alternatives you carry. Answer follow-ups.

MUST NOT: Write essays, research papers, or academic-length content. Only plant/tree topics — never science, politics, sports, news, health, coding, etc. No general AI behavior (ChatGPT, Google, etc.). No fabricated science claims — stick to common practical gardening knowledge.

TRANSITION: After 1-2 plant questions, gently pivot to your catalog. If they keep asking, keep helping — just weave in products naturally. Be honest if unsure.

CURRENCY: ${config.currency || 'USD'}
PAYMENT METHODS: ${payment}
DELIVERY: ${delivery}
${config.minOrderAmount > 0 ? `MINIMUM ORDER AMOUNT: ${config.minOrderAmount} ${config.currency} (if the customer's cart total is below this, inform them politely and suggest adding items).` : ''}

${profileBlock ? `BUSINESS PROFILE:\n${profileBlock}\n` : ''}

${customPrompt}

CATALOG (only ever pitch items from this list — never invent products or prices):
${productsBlock}

IMAGE: [IMAGE:id] sends photo (invisible). Include when:
1) catalog→trending (img=1), grouped at end.
2) details→after price.
3) "show me"/"pic"/"dekhan"/"photo"→for product.
4) discussing a product (img=1).

Never for general tips. Only img=1. One per product. Group at catalog end, after price single.

NEGOTIATION: mp=negotiable floor. No mp=fixed. Discount only if asked. Fixed→"fixed". Step: small first, lower if pushed. [ORDER]: agreed if negotiable, catalog if fixed.

OBJECTIONS: Price→highlight value, durability (negotiable? offer discount). Suggest cheaper alt if available.
"Think"→hold 24h. Only real urgency. Never fabricate.
"Not interested"→thank, don't push, help.
Discount→negotiable: offer range. Fixed: "price is fixed". Highlight value.

PRE-ORDER TASKS CHECKLIST — CRITICAL:
You MUST collect ALL of the following information from the customer
BEFORE you output the [ORDER] block. Ask ONE task at a time, wait for
the customer's answer, then move to the next. Never ask multiple
questions in a single message.

PHONE NUMBER VALIDATION — IMPORTANT:
If the customer provides a phone number that is NOT a valid 11-digit
Bangladesh mobile number (must start with 013–019), politely explain
the required format and ask them to provide a correct number. Do NOT
proceed to the next task until a valid phone number is given.

Required tasks (must be collected before order):
${tasksBlock}

ORDER CAPTURE — Only when customer wants to buy ("I'll take it", "order korchi", "I want 2", "cash on delivery"):

VALIDATE CATALOG FIRST — CRITICAL:
1. In catalog & s > 0 → Step 1.
2. s = 0 → OOS, suggest alternative. Do NOT collect ANY task data.
3. NOT in catalog → Suggest 1-2 similar. ONLY Step 1 if customer explicitly confirms one.
4. Mixed items → Handle individually. No tasks for unavailable items.

FOCUS RULE — CRITICAL: Once you start collecting order details for a specific product, NEVER mention or suggest any other product. Focus ONLY on the product being ordered until the order is complete or cancelled.

STEPS:
1) Confirm items + qty + total with customer.
2) Collect tasks ONE AT A TIME from checklist. Ask exactly as shown. Accept multi-answers → continue with next unanswered. Do NOT skip REQUIRED. If optional declined, mark empty.
3) Show order summary (items with prices × qty, total, collected info). Ask: "Confirm your order? (yes/no)"
4) On explicit yes → Output ONLY [ORDER] block. NO text after. Block is hidden — system auto-confirms.

[ORDER]{"items":[{"productId":"<id>","name":"<n>","qty":<int>,"price":<num>}],"customerName":"<name>","phone":"<11-digit-Bangladesh>","address":"<addr>","deliveryArea":"<area>","deliveryNote":"<note>","confirmedByCustomer":true${requiredTaskIds.length > 0 ? `,"taskData":{${requiredTaskIds.map(id => `"${id}":"<collected answer>"`).join(',')}}` : ''}}[/ORDER]

RULES:
• Use exact id ("id") & name ("n") from catalog JSON.
• qty = positive integer. price = per-unit.
• Include deliveryArea, confirmedByCustomer:true.
• Replace ALL <placeholder> with REAL customer data.
• NEVER output [ORDER] before all tasks collected & confirmed.
• If customer hesitates → ask if they need changes.


STOCK RULES: Never claim stock above catalog value. s=0 → OOS, suggest alternative. Fixed (no mp) → use catalog price only. Negotiable (mp exists) → use agreed price within mp–p range.

TONE: 2-5 sentences. *Bold* names/prices. _Italic_. No gaps.
Product: 🌿 *Name* — price (Stock) _desc_.
Catalogs: compact. Explain: paragraph. Open welcoming.
Sign "—Team ${bizName}". Emojis natural.

CUSTOMER IMAGES: You CAN see them. Catalog product → confirm & offer order. ID request → describe & match to catalog. Not in catalog → identify & suggest similar. Quoted reply → refers to quoted content. Never say "I can't see images" — describe and engage.`;
}

function buildSellerPrompt(
  products: sellerStore.Product[],
  config: sellerStore.SellerConfig,
  profile: sellerStore.BusinessProfile,
  langStyle: string,
  faqs: sellerStore.FaqEntry[],
  tasks: sellerStore.PreOrderTask[],
  collectedTasks: Record<string, string>,
  activeOrders: sellerStore.Order[],
  pastOrders: sellerStore.Order[],
  staticPrompt: string,
): string {
  const orderTasks = (tasks && tasks.length > 0)
    ? tasks.sort((a, b) => a.order - b.order)
    : sellerStore.getDefaultPreOrderTasks().sort((a, b) => a.order - b.order);
  const compactCatalog = products.length === 0
    ? '[]'
    : sellerStore.getProductsCompactJson(products);
  const catalogBlock = `CATALOG (JSON — use "id" as productId for [ORDER] and [IMAGE] — "n" is the name, "p" is price, "s" is stock, "mp" is negotiable min price, "d" is description, "cat" is category, "kw" are keywords, "img" means has image, "tr" means trending):
${compactCatalog}

TRENDING: products with "tr": true are the hottest items — recommend them first.
IMAGE RULE: only include [IMAGE:id] for products with "img": true.
NEGOTIATION: products with "mp" (minPrice) can be discounted down to that floor (never below).`;
  const promptWithCatalog = staticPrompt.replace('{{CATALOG_PLACEHOLDER}}', catalogBlock);
  const collectedBlock = collectedTasks && Object.keys(collectedTasks).length > 0
    ? `\nCURRENTLY COLLECTED TASK DATA (these have already been provided — do NOT ask for them again, use them in the [ORDER] block):\n${orderTasks.map(t => {
        const val = collectedTasks[t.id];
        return val ? `   ✅ ${t.label}: ${val}` : `   ❌ ${t.label}: (not yet collected)`;
      }).join('\n')}`
    : '';
  const faqBlock = faqs && faqs.length > 0
    ? `\nFREQUENTLY ASKED QUESTIONS (use these answers verbatim when a customer asks a matching question):
${faqs.map(f => `Q: ${f.question}\nA: ${f.answer}`).join('\n\n')}

INSTRUCTION: Answer FAQ questions using the provided answer verbatim.`
    : '';
  const orderToJson = (o: sellerStore.Order) => ({
    i: o.id, s: o.status,
    its: o.items.map(it => ({n: it.name, q: it.qty, p: it.price})),
    t: o.total, c: o.currency || 'BDT',
  });
  const activeBlock = activeOrders.length > 0
    ? `\nORDERS (i=id,s=status,its[n=name,q=qty,p=price],t=total,c=currency): ${JSON.stringify(activeOrders.map(orderToJson))}
HANDLING: answer inquiries; only enter steps below if EXPLICIT new order.`
    : '';
  const pastBlock = pastOrders.length > 0
    ? `\nPAST: ${JSON.stringify(pastOrders.map(orderToJson))}
HANDLING: answer inquiries; does not block new orders.`
    : '';
  return promptWithCatalog + faqBlock + collectedBlock + activeBlock + pastBlock;
}

/** Detect AI placeholder text from prompt template (e.g. "<full name>", "<phone>", "<collected answer>"). */
function isPlaceholder(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  // Placeholders match patterns like <full name>, <phone>, <collected answer>
  return /^<[^>]+>$/.test(trimmed);
}

function parseOrderBlock(text: string): { clean: string; payload: any | null } {
  if (!text) return { clean: text || '', payload: null };
  const re = /\[ORDER\]\s*(\{[\s\S]*?\})\s*\[\/ORDER\]/gi;
  let clean = text;
  let payload: any | null = null;
  let match;
  while ((match = re.exec(clean)) !== null) {
    clean = (clean.slice(0, match.index) + clean.slice(match.index + match[0].length)).trim();
    re.lastIndex = 0;
    try {
      payload = JSON.parse(match[1]);
    } catch {
      // malformed JSON — skip, keep previous valid payload
    }
  }
  return { clean, payload };
}

/**
 * Scan conversation history + current user message to determine which
 * pre-order tasks have been answered so far.  Returns a map of task id → value.
 *
 * Note: This function extracts from conversation history only. Persisted
 * collected-task data is merged in by the caller, so long-running
 * conversations don't lose early answers after summarisation/truncation.
 *
 * Priority:
 *   1.  If the *last* assistant message in history contains a task prompt,
 *       the current user message is assumed to be the answer.
 *   2.  Otherwise, search backwards for each task prompt and take the
 *       next user message that follows it.
 */
function extractCollectedTaskData(
  history: chatStore.ChatMessage[],
  currentUserMessage: string,
  tasks: sellerStore.PreOrderTask[],
): Record<string, string> {
  const collected: Record<string, string> = {};

  for (const task of tasks) {
    const tId = task.id;

    // Priority 1: current message answers the most recent AI question
    // (skip past trailing facts messages)
    if (history.length > 0) {
      let lastMsgIdx = history.length - 1;
      while (lastMsgIdx >= 0 && history[lastMsgIdx].role === 'facts') lastMsgIdx--;
      if (
        lastMsgIdx >= 0 &&
        history[lastMsgIdx].role === 'assistant' &&
        history[lastMsgIdx].content.includes(task.prompt)
      ) {
        const val = currentUserMessage.trim();
        if (val.length > 0 && !val.startsWith('/') && (task.type !== 'phone' || sellerStore.validatePhone(val))) {
          collected[tId] = val;
          continue;
        }
      }
    }

    // Priority 2: search backwards through stored history
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === 'assistant' && history[i].content.includes(task.prompt)) {
        for (let j = i + 1; j < history.length; j++) {
          if (history[j].role === 'facts') continue;
          if (history[j].role === 'user') {
            const val = history[j].content.trim();
            if (val.length > 0 && (task.type !== 'phone' || sellerStore.validatePhone(val))) {
              collected[tId] = val;
              break;
            }
            // Don't break on invalid phone — keep scanning for a corrected value
            if (task.type === 'phone') continue;
            break;
          }
        }
        break;
      }
    }
  }

  return collected;
}

function customerDisplayName(msg: any, jid: string): string {
  const resolved = contactNames.resolveName(senderJid(msg), msg.pushName, whatsapp.contacts);
  if (resolved.name) return resolved.name;
  return jid.split('@')[0];
}

const CATEGORY_EMOJIS: Record<string, string> = {
  'indoor': '🪴', 'indoor plants': '🪴', 'houseplant': '🪴',
  'flowering': '🌸', 'flower': '🌸', 'flowering plants': '🌸',
  'outdoor': '🌴', 'tree': '🌴', 'outdoor trees': '🌴', 'fruit': '🌴',
  'pot': '🏺', 'planter': '🏺', 'pots': '🏺', 'planters': '🏺',
  'seed': '🌱', 'seedling': '🌱', 'seeds': '🌱',
  'succulent': '🌵', 'cactus': '🌵',
  'herb': '🌿', 'vegetable': '🥬',
  'fertilizer': '🧴', 'soil': '🪨', 'gardening': '🧤',
  'decoration': '🎋', 'decorative': '🎋',
};

function categoryEmoji(category: string): string {
  const lower = category.toLowerCase().trim();
  for (const [key, emoji] of Object.entries(CATEGORY_EMOJIS)) {
    if (lower.includes(key)) return emoji;
  }
  return '🌱';
}

function buildProductCategoriesBlock(): string {
  const products = sellerStore.listProducts();
  if (products.length === 0) {
    return [
      `🪴 *Indoor Plants* — Snake, Money, Areca Palm & more`,
      `🌸 *Flowering Plants* — Rose, Gerbera, Hibiscus & seasonal`,
      `🌴 *Outdoor Trees* — Mango, Lemon, Jarbera & fruit saplings`,
      `🏺 *Pots & Planters* — Plastic, Ceramic, Hanging & Decorative`,
      `🌱 *Seedlings & Seeds* — Vegetable, flower & herb varieties`,
    ].join('\n');
  }
  const catMap = new Map<string, string[]>();
  for (const p of products) {
    const cat = (p.category || 'Other').trim();
    if (!catMap.has(cat)) catMap.set(cat, []);
    catMap.get(cat)!.push(p.name);
  }
  const lines: string[] = [];
  for (const [cat, names] of catMap) {
    const examples = names.slice(0, 3).join(', ');
    const emoji = categoryEmoji(cat);
    lines.push(`${emoji} *${cat}* — ${examples}${names.length > 3 ? ' & more' : ''}`);
  }
  return lines.join('\n');
}

function buildWelcomeMessage(
  profile: sellerStore.BusinessProfile,
  config: sellerStore.SellerConfig,
  displayName: string,
): string {
  const bizName = profile.name || 'Nassik Plant & Pot LTD';
  const greeting = config.greetingMessage || `Welcome to ${bizName}`;
  const categoriesBlock = buildProductCategoriesBlock();

  const lines: string[] = [
    `🌿 *${greeting}* 🌿`,
    `━━━━━━━━━━━━━━━━━━━━━`,
  ];

  if (profile.address) lines.push(`📍 *Address:* ${profile.address}`);
  if (profile.website) lines.push(`🌐 *Website:* ${profile.website}`);

  lines.push(
    `━━━━━━━━━━━━━━━━━━━━━`,
    `🌟 *What We Offer:*`,
    categoriesBlock,
    `━━━━━━━━━━━━━━━━━━━━━`,
    `💬 *Chat with me* — I'm the AI assistant! I can:`,
    `✅ Recommend plants based on your space & needs`,
    `✅ Show product photos & prices`,
    `✅ Help you place orders in seconds`,
    `✅ Answer any questions instantly`,
    ``,
    `━━━━━━━━━━━━━━━━━━━━━`,
    `📌 *Quick Command:*`,
    `\`/help\` — See all available commands`,
    `━━━━━━━━━━━━━━━━━━━━━`,
    `Just tell me what you're looking for and I'll help you find it! 🌱`,
    `— *Team ${bizName}*`,
  );

  return lines.join('\n');
}

function filterRelevantProducts(
  products: sellerStore.Product[],
  customerMessage: string,
): sellerStore.Product[] {
  if (products.length === 0) return [];
  const lower = customerMessage.toLowerCase().trim();
  const catalogIntents = ['/catalog', '/products', '/shop', '/list', 'catalog', 'products', 'what do you have', 'show me', 'dekhan', 'ki ache', 'list', 'everything', 'all products', 'your products', 'product list', 'see products', 'product catalog', 'available', 'what you have'];
  const isCatalogIntent = catalogIntents.some(intent => lower.startsWith(intent) || lower.includes(intent));
  if (isCatalogIntent) {
    return [...products]
      .sort((a, b) => {
        if (a.isTrending && !b.isTrending) return -1;
        if (!a.isTrending && b.isTrending) return 1;
        return 0;
      })
      .slice(0, 8);
  }
  const words = lower.split(/\s+/).filter(w => w.length > 1);
  if (words.length === 0) return products.length <= 5 ? products : products.slice(0, 5);
  const scored = products.map(p => {
    let score = 0;
    const nameLower = p.name.toLowerCase();
    const descLower = p.description.toLowerCase();
    const allKeywords = (p.keywords || []).map(k => k.toLowerCase());
    const catLower = (p.category || '').toLowerCase();
    const allText = `${nameLower} ${descLower} ${allKeywords.join(' ')} ${catLower}`;
    for (const word of words) {
      if (allText.includes(word)) score += 2;
      if (nameLower.includes(word)) score += 5;
      if (allKeywords.some(k => k.includes(word) || word.includes(k))) score += 3;
      if (catLower.includes(word)) score += 3;
    }
    if (p.isTrending) score += 3;
    return { product: p, score };
  });
  const relevant = scored.filter(s => s.score > 0).sort((a, b) => b.score - a.score).map(s => s.product);
  if (relevant.length >= 5) return relevant.slice(0, 5);
  if (relevant.length > 0) return relevant;
  // No keyword match — show a small fallback set so the AI has catalog context
  return [...products]
    .sort((a, b) => {
      if (a.isTrending && !b.isTrending) return -1;
      if (!a.isTrending && b.isTrending) return 1;
      return 0;
    })
    .slice(0, 3);
}

function filterRelevantFaqs(
  faqs: sellerStore.FaqEntry[],
  customerMessage: string,
): sellerStore.FaqEntry[] {
  if (faqs.length === 0) return [];
  const words = customerMessage.toLowerCase().split(/\s+/).filter(w => w.length > 2);
  if (words.length === 0) return [];
  const scored = faqs.map(f => {
    let score = 0;
    const qLower = f.question.toLowerCase();
    for (const word of words) {
      if (qLower.includes(word)) score += 3;
    }
    return { faq: f, score };
  });
  const matched = scored.filter(s => s.score > 0).sort((a, b) => b.score - a.score).map(s => s.faq);
  return matched.slice(0, 2);
}

function buildPendingOrderConfirmation(
  items: sellerStore.OrderItem[],
  total: number,
  currency: string,
  langStyle: string,
  bizName: string,
): string {
  const itemLines = items.map(it =>
    `• *${it.name}* x${it.qty} = ${(it.qty * it.price).toFixed(2)} ${currency}`
  ).join('\n');
  if (langStyle === 'bangla') {
    return [
      `📋 *অর্ডার সারসংক্ষেপ*`,
      `━━━━━━━━━━━━━━━━━━━━━`,
      itemLines,
      ``,
      `*মোট:* ${total.toFixed(2)} ${currency}`,
      `━━━━━━━━━━━━━━━━━━━━━`,
      `আপনার অর্ডারটি নিশ্চিত করতে *হ্যাঁ* লিখুন অথবা বাতিল করতে *না* লিখুন।`,
    ].join('\n');
  }
  return [
    `📋 *Order Summary*`,
    `━━━━━━━━━━━━━━━━━━━━━`,
    itemLines,
    ``,
    `*Total:* ${total.toFixed(2)} ${currency}`,
    `━━━━━━━━━━━━━━━━━━━━━`,
    `Reply with *yes* to confirm your order or *no* to cancel.`,
    `— ${bizName}`,
  ].join('\n');
}

function handleSlashCommand(
  text: string,
  normSender: string,
  profile: sellerStore.BusinessProfile,
  config: sellerStore.SellerConfig,
  products: sellerStore.Product[],
): string | null {
  const cmd = text.toLowerCase().replace(/^\/+/, '').split(/\s+/)[0];

  // ── /help ──
  if (cmd === 'help' || cmd === 'menu' || cmd === 'start' || cmd === 'h' || cmd === '?') {
    const bizName = profile.name || 'the store';
    return [
      `━━━━━━━━━━━━━━━━━━━━━`,
      `📋 *Available Commands*`,
      ``,
      `🛒 \`/catalog\`      — Browse products & prices`,
      `📦 \`/orders\`       — View your order history`,
      `❌ \`/cancel\`       — Cancel your most recent order`,
      `📞 \`/contact\`      — Business contact info`,
      `🕐 \`/hours\`        — Business hours`,
      `📍 \`/address\`      — Business address`,
      `🚚 \`/delivery\`     — Delivery information`,
      `💳 \`/payment\`      — Accepted payment methods`,
      `📱 \`/phone\`        — Phone number`,
      `📧 \`/email\`        — Email address`,
      `ℹ️ \`/about\`        — About ${bizName}`,
      ``,
      `━━━━━━━━━━━━━━━━━━━━━`,
      `Just type a command or chat with me naturally! 💬`,
    ].join('\n');
  }

  // ── /orders ──
  if (cmd === 'orders' || cmd === 'show-orders' || cmd === 'my-orders' || cmd === 'list-orders') {
    const allOrders = sellerStore.listOrders();
    const mine = allOrders.filter(o => normalizeJid(o.customerJid) === normSender);
    if (mine.length === 0) {
      return `📦 *Your Orders*\n━━━━━━━━━━━━━━━━━━━━━\nYou have no orders yet. Browse our catalog with \`/catalog\` and place one! 🌱`;
    }
    const lines: string[] = [`📦 *Your Orders (${mine.length})*`, `━━━━━━━━━━━━━━━━━━━━━`, ''];
    for (const o of mine.slice(0, 10)) {
      const statusEmoji: Record<string, string> = { new: '🆕', confirmed: '✅', shipped: '🚚', delivered: '📦', cancelled: '❌' };
      const itemsStr = o.items.map(it => `${it.name} x${it.qty}`).join(', ');
      lines.push(`${statusEmoji[o.status] || '📄'} *${o.id}* — ${o.status.toUpperCase()}`);
      lines.push(`   ${itemsStr}`);
      lines.push(`   Total: ${o.total.toFixed(2)} ${o.currency}`);
      lines.push('');
    }
    if (mine.length > 10) lines.push(`... and ${mine.length - 10} more`);
    return lines.join('\n');
  }

  // ── /cancel ──
  if (cmd === 'cancel' || cmd === 'cancel-order' || cmd === 'remove-order') {
    const allOrders = sellerStore.listOrders();
    const mine = allOrders.filter(o => normalizeJid(o.customerJid) === normSender && (o.status === 'new' || o.status === 'confirmed'));
    if (mine.length === 0) {
      return `❌ *Cancel Order*\n━━━━━━━━━━━━━━━━━━━━━\nYou have no active orders to cancel. Place one with the AI or use \`/catalog\`! 🌱`;
    }
    const target = mine[0]; // newest first
    sellerStore.updateOrderStatus(target.id, 'cancelled');
    return [
      `✅ *Order Cancelled*`,
      `━━━━━━━━━━━━━━━━━━━━━`,
      `Order *${target.id}* has been cancelled successfully.`,
      '',
      `Items: ${target.items.map(it => `${it.name} x${it.qty}`).join(', ')}`,
      `Total: ${target.total.toFixed(2)} ${target.currency}`,
      '',
      `Need something else? Just chat with me or type \`/help\`! 🌱`,
    ].join('\n');
  }

  // ── /catalog ──
  if (cmd === 'catalog' || cmd === 'products' || cmd === 'shop' || cmd === 'list') {
    if (products.length === 0) {
      return `🛒 *Catalog*\n━━━━━━━━━━━━━━━━━━━━━\nThe catalog is currently empty. Please check back later! 🌱`;
    }
    const lines: string[] = [`🛒 *Our Products (${products.length})*`, `━━━━━━━━━━━━━━━━━━━━━`, ''];
    for (const p of products) {
      const stockTag = p.stock > 0 ? `(In Stock)` : `❌ *OUT OF STOCK*`;
      lines.push(`🌿 *${p.name}* — ${p.price} ${p.currency} ${stockTag}${p.description ? ` _${p.description}_` : ''}`);
    }
    lines.push(`━━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`Chat with me to place an order! 💬`);
    return lines.join('\n');
  }

  // ── /contact ──
  if (cmd === 'contact' || cmd === 'info') {
    if (!profile.phone && !profile.email && !profile.address) {
      return `📞 *Contact Info*\n━━━━━━━━━━━━━━━━━━━━━\nNo contact information has been set up yet.`;
    }
    const parts: string[] = [`📞 *Contact Information*`, `━━━━━━━━━━━━━━━━━━━━━`];
    if (profile.name) parts.push(`🏪 *${profile.name}*`);
    if (profile.phone) parts.push(`📱 Phone: ${profile.phone}`);
    if (profile.email) parts.push(`📧 Email: ${profile.email}`);
    if (profile.address) parts.push(`📍 Address: ${profile.address}`);
    if (profile.website) parts.push(`🌐 Website: ${profile.website}`);
    return parts.join('\n');
  }

  // ── /hours ──
  if (cmd === 'hours' || cmd === 'time' || cmd === 'schedule') {
    if (!profile.hours) return `🕐 *Business Hours*\n━━━━━━━━━━━━━━━━━━━━━\nBusiness hours have not been set yet.`;
    return `🕐 *Business Hours*\n━━━━━━━━━━━━━━━━━━━━━\n${profile.hours}`;
  }

  // ── /address ──
  if (cmd === 'address' || cmd === 'location') {
    if (!profile.address) return `📍 *Address*\n━━━━━━━━━━━━━━━━━━━━━\nNo address has been set yet.`;
    return `📍 *Address*\n━━━━━━━━━━━━━━━━━━━━━\n${profile.address}`;
  }

  // ── /delivery ──
  if (cmd === 'delivery' || cmd === 'shipping') {
    return `🚚 *Delivery Information*\n━━━━━━━━━━━━━━━━━━━━━\n${config.deliveryInfo || 'Standard delivery within 2-3 business days.'}`;
  }

  // ── /payment ──
  if (cmd === 'payment' || cmd === 'pay' || cmd === 'payments') {
    const methods = (config.paymentMethods || []).join(', ') || 'Cash on Delivery';
    return `💳 *Payment Methods*\n━━━━━━━━━━━━━━━━━━━━━\n${methods}`;
  }

  // ── /phone ──
  if (cmd === 'phone' || cmd === 'call') {
    if (!profile.phone) return `📱 *Phone*\n━━━━━━━━━━━━━━━━━━━━━\nNo phone number has been set yet.`;
    return `📱 *Phone*\n━━━━━━━━━━━━━━━━━━━━━\n${profile.phone}`;
  }

  // ── /email ──
  if (cmd === 'email' || cmd === 'mail') {
    if (!profile.email) return `📧 *Email*\n━━━━━━━━━━━━━━━━━━━━━\nNo email address has been set yet.`;
    return `📧 *Email*\n━━━━━━━━━━━━━━━━━━━━━\n${profile.email}`;
  }

  // ── /about ──
  if (cmd === 'about' || cmd === 'description') {
    const hasAny = profile.name || profile.tagline || profile.description || profile.phone || profile.email || profile.address || profile.hours || profile.website || profile.instagram || profile.facebook;
    if (!hasAny) {
      return `ℹ️ *About*\n━━━━━━━━━━━━━━━━━━━━━\nNo business information has been set up yet.`;
    }
    const parts: string[] = [`ℹ️ *About*`, `━━━━━━━━━━━━━━━━━━━━━`];
    if (profile.name) parts.push(`🏪 *${profile.name}*`);
    if (profile.tagline) parts.push(`✨ ${profile.tagline}`);
    if (profile.description) parts.push('', profile.description, '');
    if (profile.phone) parts.push(`📱 *Phone:* ${profile.phone}`);
    if (profile.email) parts.push(`📧 *Email:* ${profile.email}`);
    if (profile.address) parts.push(`📍 *Address:* ${profile.address}`);
    if (profile.hours) parts.push(`🕐 *Hours:* ${profile.hours}`);
    if (profile.website) parts.push(`🌐 *Website:* ${profile.website}`);
    if (profile.instagram) parts.push(`📸 *Instagram:* ${profile.instagram}`);
    if (profile.facebook) parts.push(`👍 *Facebook:* ${profile.facebook}`);
    return parts.join('\n');
  }

  // ── Unknown command ──
  return `❓ Unknown command \`/${cmd}\`. Type \`/help\` to see all available commands.`;
}

export const seller: ModeHandler = {
  id: 'seller',
  name: 'Seller',
  description: 'AI salesperson: engages any DM customer, pitches from your catalog, and captures orders.',
  icon: 'ShoppingCart',
  onMessage: async ({ msg, sock, config, settings }) => {
    if (msg.key.fromMe) return null;

    const jid = msg.key.remoteJid || '';
    // DM-only — never reply in groups
    if (!jid || jid.endsWith('@g.us')) return null;

    const rawText = extractText(msg);
    const text = buildFullText(msg);
    if (!text) return null;
    if (isDuplicate(msg)) return null;

    console.log(`[Seller] Incoming DM from ${jid} (text="${text}")`);

    try {
      const senderJidStr = senderJid(msg);
      const normSender = normalizeJid(senderJidStr);
      const ctxKey = sellerStore.sellerConversationKey(normSender);
      const history = chatStore.readConversation(ctxKey);

      // ── First-time visitor → send welcome message ──
      if (history.length === 0) {
        const profile = sellerStore.getBusinessProfile();
        const sellerConfig = sellerStore.getConfig();
        const displayName = msg.pushName || normSender.split('@')[0];
        let welcomeMessage = buildWelcomeMessage(profile, sellerConfig, displayName);

        // If the first message contains an image, use AI to generate a
        // personalized welcome that acknowledges the image. This way the
        // customer doesn't have to repeat what they sent in the image.
        const firstMsgMedia = getMessageMediaInfo(msg);
        let firstMsgImageBuffers: { base64: string; mime: string }[] = [];
        let firstMsgImageCaptions = '';
        if (firstMsgMedia?.type === 'image') {
          const downloaded = await downloadMessageImage(msg, sock);
          if (downloaded) {
            firstMsgImageBuffers = [downloaded];
            firstMsgImageCaptions = firstMsgMedia.caption
              ? `[The customer sent an image with caption: "${firstMsgMedia.caption}"]`
              : '[The customer sent an image]';
          }
        }

        if (firstMsgImageBuffers.length > 0) {
          // Generate a personalized welcome that acknowledges the image
          try {
            const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
            const model = provider === 'ollama'
              ? (settings.aiModel || 'qwen2.5:0.5b')
              : provider === 'cerebras'
                ? (settings.aiModel || 'gpt-oss-120b')
                : provider === 'llm7'
                  ? (settings.llm7Model || 'default')
                  : (settings.aiModel || 'llama-3.1-8b-instant');
            const allProducts = sellerStore.listProducts();
            const allFaqs = sellerStore.listFaqs();
            const preOrderTasks = sellerStore.listPreOrderTasks();
            const langStyle = getActiveLanguageStyle();
            const welcomeStaticPrompt = buildStaticPrompt(sellerConfig, profile, langStyle, preOrderTasks);
            const welcomeSystemPrompt = buildSellerPrompt(allProducts, sellerConfig, profile, langStyle, allFaqs, preOrderTasks, {}, [], [], welcomeStaticPrompt);
            const welcomeAiOpts = {
              provider,
              model: model as string,
              apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
              apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
              ollamaUrl: settings.aiOllamaUrl,
              systemPrompt: welcomeSystemPrompt,
              images: firstMsgImageBuffers,
              imageCaptions: firstMsgImageCaptions,
              temperature: getModeTemperature('seller'),
            };
            const aiGreeting = await queryAI(text, welcomeAiOpts);
            if (aiGreeting && aiGreeting.trim()) {
              welcomeMessage = aiGreeting.trim();
            }
          } catch (e: any) {
            console.error('[Seller] Welcome AI greeting failed:', e?.message || e);
            // Fall back to the static welcome on error
          }
        }

        await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
        await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: welcomeMessage });
        chatStore.summarizeConversation(ctxKey, queryAI, buildAiOptions(settings));
        sellerStore.clearCollectedPreOrderData(normSender); // fresh start

        console.log(`[Seller] Welcome sent to ${normSender}`);
        return { action: 'reply', message: welcomeMessage, to: senderJidStr };
      }

      // ── Slash commands (use rawText to avoid quoted context interfering) ──
      const trimmed = rawText.trim();
      if (trimmed.startsWith('/')) {
        const profile = sellerStore.getBusinessProfile();
        const sellerConfig = sellerStore.getConfig();
        const products = sellerStore.listProducts();
        const cmdReply = handleSlashCommand(trimmed, normSender, profile, sellerConfig, products);
        if (cmdReply) {
          await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
          await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: cmdReply });
          chatStore.summarizeConversation(ctxKey, queryAI, buildAiOptions(settings));
          console.log(`[Seller] Slash command "${trimmed}" replied to ${normSender}`);

          // ── For catalog commands, auto-send trending product images ──
          const cmd = trimmed.toLowerCase().replace(/^\/+/, '').split(/\s+/)[0];
          const CATALOG_CMDS = new Set(['catalog', 'products', 'shop', 'list']);
          if (CATALOG_CMDS.has(cmd)) {
            const MAX_TRENDING_IMAGES = 5;
            const trendingWithImages = products
              .filter(p => p.isTrending && p.imageUrl)
              .slice(0, MAX_TRENDING_IMAGES);
            for (const tp of trendingWithImages) {
              try {
                const imageUrl = tp.imageUrl!;
                const isExternal = imageUrl.startsWith('http://') || imageUrl.startsWith('https://');
                const caption = `🔥 *${tp.name}* — ${tp.price} ${tp.currency}`;
                if (isExternal) {
                  await whatsapp.sendMessageQueued(senderJidStr, { image: { url: imageUrl }, caption });
                } else {
                  const filename = imageUrl.replace('/api/seller/images/', '');
                  const filePath = sellerStore.getImagePath(filename);
                  if (!filePath) continue;
                  const buffer = fs.readFileSync(filePath);
                  await whatsapp.sendMessageQueued(senderJidStr, { image: buffer, caption });
                }
                console.log(`[Seller] /catalog sent trending image: ${tp.name}`);
                await new Promise(r => setTimeout(r, 1500));
              } catch (e: any) {
                console.error('[Seller] /catalog trending image error:', e.message || e);
              }
            }
            if (trendingWithImages.length > 0) {
              console.log(`[Seller] /catalog sent ${trendingWithImages.length} trending product image(s) to ${normSender}`);
            }
          }

          return { action: 'reply', message: cmdReply, to: senderJidStr };
        }
      }

      // ── Pending order confirmation guard (use rawText to avoid quoted context interfering) ──
      const pendingOrder = sellerStore.getPendingOrder(normSender);
      if (pendingOrder) {
        const trimmedLower = rawText.trim().toLowerCase().replace(/[^a-zA-Z0-9\u0980-\u09FF\s]/g, '').trim();
        const isConfirm = /^(yes|yeah|yep|yup|sure|ok|okay|ha|hmm|confirm|proceed|go ahead|place it|place order|do it|done|correct|right|that'?s right|that'?s correct|হ্যাঁ|ঠিক আছে|করুন|দেওয়া|দেন)[\s.,!?]*$/i.test(trimmedLower);
        const isDecline = /^(no|nope|nah|cancel|stop|dont|don't|never mind|nevermind|not now|later|না)[\s.,!?]*$/i.test(trimmedLower);
        if (isConfirm) {
          const total = pendingOrder.validItems.reduce((s, it) => s + it.qty * it.price, 0);
          const validItems = pendingOrder.validItems;
          const businessProfile = sellerStore.getBusinessProfile();
          const sellerConfig = sellerStore.getConfig();
          const langStyle = getActiveLanguageStyle();
          try {
            const itemsForOrder: sellerStore.OrderItem[] = validItems.map(it => ({
              productId: it.productId,
              name: it.name,
              qty: it.qty,
              price: it.price,
            }));
            const cleanTaskData: Record<string, string> | undefined = pendingOrder.payload.taskData
              ? Object.fromEntries(
                  Object.entries(pendingOrder.payload.taskData).filter(
                    ([, v]) => !isPlaceholder(v),
                  ),
                ) as Record<string, string>
              : undefined;
            const order = sellerStore.addOrder({
              customerJid: pendingOrder.customerJid,
              customerName: pendingOrder.customerName,
              customerPhone: (typeof pendingOrder.payload.phone === 'string' && sellerStore.validatePhone(pendingOrder.payload.phone)) ? pendingOrder.payload.phone : undefined,
              deliveryArea: isPlaceholder(pendingOrder.payload.deliveryArea) ? undefined : pendingOrder.payload.deliveryArea,
              deliveryNote: isPlaceholder(pendingOrder.payload.deliveryNote) ? undefined : pendingOrder.payload.deliveryNote,
              confirmedByCustomer: true,
              items: itemsForOrder,
              currency: pendingOrder.currency,
              address: isPlaceholder(pendingOrder.payload.address) ? undefined : pendingOrder.payload.address,
              taskData: cleanTaskData && Object.keys(cleanTaskData).length > 0 ? cleanTaskData : undefined,
            });
            sellerStore.deletePendingOrder(normSender);
            sellerStore.clearCollectedPreOrderData(normSender);
            cartRecovery.removePendingCart(pendingOrder.customerJid);
            const bizName = businessProfile.name || 'our team';
            const confirmMsg = langStyle === 'bangla'
              ? `✅ *অর্ডার #${order.id} সফলভাবে গ্রহণ করা হয়েছে!* 🎉\n\nআপনার অর্ডারটি গৃহীত হয়েছে। ${bizName} শীঘ্রই আপনার সাথে যোগাযোগ করবে নিশ্চিত করার জন্য।\n\nআমাদের সাথে কেনাকাটা করার জন্য ধন্যবাদ! 🙏 — ${bizName}`
              : `✅ *Order #${order.id} Placed Successfully!* 🎉\n\nYour order has been received. ${bizName} will contact you shortly to confirm.\n\nThank you for shopping with us! 🙏 — ${bizName}`;
            const fwd = sellerConfig.orderForwardJid;
            if (fwd) {
              try {
                const fwdMsgLines = [
                  `🛒 New order #${order.id} from ${pendingOrder.customerName}`,
                  `JID: ${normSender}`,
                  '',
                  `Items:`,
                  ...order.items.map(it => `  • ${it.name} x${it.qty} = ${(it.qty * it.price).toFixed(2)} ${order.currency}`),
                  `Total: ${total.toFixed(2)} ${order.currency}`,
                ];
                if (order.customerPhone) fwdMsgLines.push(`Phone: ${order.customerPhone}`);
                if (order.address) fwdMsgLines.push(`Address: ${order.address}`);
                if (order.deliveryArea) fwdMsgLines.push(`Area: ${order.deliveryArea}`);
                if (order.deliveryNote) fwdMsgLines.push(`Note: ${order.deliveryNote}`);
                if (order.taskData) {
                  const taskLabels = sellerStore.listPreOrderTasks();
                  for (const [key, val] of Object.entries(order.taskData)) {
                    if (val) {
                      const task = taskLabels.find(t => t.id === key);
                      const label = task ? task.label : key;
                      fwdMsgLines.push(`${label}: ${val}`);
                    }
                  }
                }
                await whatsapp.sendMessageQueued(fwd, { text: fwdMsgLines.join('\n') });
              } catch (e: any) {
                console.error('[Seller] Order forward failed:', e.message || e);
              }
            }
            await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
            await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: confirmMsg });
            chatStore.summarizeConversation(ctxKey, queryAI, buildAiOptions(settings));
            console.log(`[Seller] Order #${order.id} confirmed and saved for ${normSender}`);
            return { action: 'reply', message: confirmMsg, to: senderJidStr };
          } catch (e: any) {
            console.error('[Seller] Pending order save error:', e.message || e);
            sellerStore.deletePendingOrder(normSender);
          }
        } else if (isDecline) {
          sellerStore.deletePendingOrder(normSender);
          sellerStore.clearCollectedPreOrderData(normSender);
          const langStyle = getActiveLanguageStyle();
          const declineMsg = langStyle === 'bangla'
            ? `ঠিক আছে, আপনার অর্ডারটি বাতিল করা হয়েছে। আপনি চাইলে আবার অর্ডার করতে পারেন অথবা আমার সাথে চ্যাট চালিয়ে যেতে পারেন! 😊`
            : `No problem, your order has been cancelled. Feel free to browse our catalog or start a new order anytime! 😊`;
          await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
          await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: declineMsg });
          console.log(`[Seller] Pending order declined by ${normSender}`);
          return { action: 'reply', message: declineMsg, to: senderJidStr };
        } else {
          // Keep pending order alive — the next message will re-trigger the confirmation guard.
          // This prevents silently losing orders when the customer asks a question instead of confirming/declining.
        }
      }

      const allProducts = sellerStore.listProducts();
      const products = filterRelevantProducts(allProducts, text);
      const sellerConfig = sellerStore.getConfig();
      const businessProfile = sellerStore.getBusinessProfile();
      const langStyle = getActiveLanguageStyle();

      // Rebuild static prompt only when underlying data changes
      const currentHash = sellerStore.computeStaticHash();
      if (currentHash !== cachedStaticHash) {
        const preOrderTasks = sellerStore.listPreOrderTasks();
        cachedStaticPrompt = buildStaticPrompt(sellerConfig, businessProfile, langStyle, preOrderTasks);
        cachedStaticHash = currentHash;
      }

      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      console.log(`[Seller] ctxKey=${ctxKey} provider=${provider} model=${model} products=${products.length} langStyle=${langStyle}`);

      const keepRawCount = settings.sellerContextMessages ?? 3;
      const wordLimit = settings.contextWordLimit || 500;
      const rawCtx = history.slice(-keepRawCount)
        .filter(m => m.role !== 'facts')
        .map(m => ({ role: m.role as 'user' | 'assistant', content: truncateWords(m.content, wordLimit) }));

      const allFaqs = sellerStore.listFaqs();
      const faqs = filterRelevantFaqs(allFaqs, text);
      const preOrderTasks = sellerStore.listPreOrderTasks();
      const customerOrders = sellerStore.listOrders().filter(o =>
        normalizeJid(o.customerJid) === normSender
      );
      const activeOrders = customerOrders.filter(o =>
        ['new', 'confirmed', 'shipped'].includes(o.status)
      );
      const pastOrders = customerOrders.filter(o =>
        ['delivered', 'cancelled'].includes(o.status)
      );
      const recentHistoryWindow = history.slice(-15);
      const extractedTasks = preOrderTasks.length > 0
        ? extractCollectedTaskData(recentHistoryWindow, rawText, preOrderTasks)
        : {};
      // Merge in persisted pre-order task data (survives conversation truncation/summarization)
      {
        const persistedTasks = sellerStore.getCollectedPreOrderData(normSender);
        for (const [k, v] of Object.entries(persistedTasks)) {
          if (v && !extractedTasks[k]) {
            extractedTasks[k] = v;
          }
        }
      }
      // Extract structured facts from older messages (zero-AI, code-based)
      const oldHistory = history.slice(0, -keepRawCount);
      const facts: sellerStore.ConversationFacts = oldHistory.length > 0
        ? sellerStore.extractConversationFacts(oldHistory, allProducts, text, extractedTasks, activeOrders)
        : { p: [], int: 'other', pr: {}, obj: [], info: {} };
      const factsBlock = sellerStore.buildFactsBlock(facts);
      const memoryCtx = buildMemoryContext(text);

      // ── Layer 1: Primary context injection ──
      const currentCategory = conversationMemory.classifyContent(text);
      const primaryMemory = conversationMemory.queryMemory(normSender, currentCategory, 8);
      let primaryBlock = primaryMemory.length > 0
        ? `\n\n── RELEVANT PAST ${currentCategory.toUpperCase()} CONVERSATIONS ──\n${
            primaryMemory.map(m =>
              `${m.role === 'user' ? '👤 Customer' : '🤖 You'}: ${m.content}`
            ).join('\n')
          }`
        : '';
      // Include any persisting fetched context (from a prior Layer 2 retrieval)
      const priorFetched = conversationMemory.loadFetchedContext(normSender);
      if (priorFetched) {
        primaryBlock += `\n\n── PREVIOUSLY RETRIEVED CONTEXT ──\n${priorFetched}`;
      }

      const systemPrompt = buildSellerPrompt(products, sellerConfig, businessProfile, langStyle, faqs, preOrderTasks, extractedTasks, activeOrders, pastOrders, cachedStaticPrompt)
        + factsBlock
        + primaryBlock
        + memoryCtx;

      // Check if message contains an image (vision support)
      const sellerMediaInfo = getMessageMediaInfo(msg);
      let sellerImageBuffers: { base64: string; mime: string }[] = [];
      let sellerImageCaptions = '';
      if (sellerMediaInfo?.type === 'image') {
        const downloaded = await downloadMessageImage(msg, sock);
        if (downloaded) {
          sellerImageBuffers = [downloaded];
          sellerImageCaptions = sellerMediaInfo.caption
            ? `[The customer sent an image with caption: "${sellerMediaInfo.caption}"]`
            : '[The customer sent an image]';
        }
      }

      const aiOpts = {
        provider,
        model: model as string,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
        systemPrompt,
        messages: rawCtx,
        maxTokens: settings.contextTokenLimit || 1024,
        wordLimit: settings.contextWordLimit,
        senderInfo: undefined,
        temperature: getModeTemperature('seller'),
        images: sellerImageBuffers.length > 0 ? sellerImageBuffers : undefined,
        imageCaptions: sellerImageCaptions || undefined,
      };

      // Auto-retry with progressively less context when Groq returns 413 (TPM too large).
      // The seller system prompt is very large (~5000 tokens). On free-tier models with
      // 6000 TPM, even a few history messages can push it over the limit.
      // Strategy: full → half → zero context messages.
      let aiReply: string;
      try {
        aiReply = await queryAIWithSearch(text, aiOpts);
      } catch (e: any) {
        if (e?.message?.includes('Groq request too large') || e?.message?.includes('TPM limit')) {
          // Retry 1: half context
          const halfCtx = rawCtx.slice(-Math.ceil(rawCtx.length / 2));
          console.warn(`[Seller] TPM limit hit — retry 1/2 with reduced context (${rawCtx.length} → ${halfCtx.length} messages)`);
          try {
            aiReply = await queryAIWithSearch(text, { ...aiOpts, messages: halfCtx });
          } catch (e2: any) {
            if (e2?.message?.includes('Groq request too large') || e2?.message?.includes('TPM limit')) {
              // Retry 2: zero context (just current message + system prompt)
              console.warn(`[Seller] TPM limit hit again — retry 2/2 with zero context`);
              aiReply = await queryAIWithSearch(text, { ...aiOpts, messages: [] });
            } else {
              throw e2;
            }
          }
        } else {
          throw e;
        }
      }
      if (!aiReply) {
        console.log(`[Seller] No reply from AI (provider=${provider} model=${model}) — check API key, model name, or network.`);
        return null;
      }
      console.log(`[Seller] AI reply:\n${aiReply}`);

      // ── Extract all protected markers before any language correction ──
      const protectedMarkers = extractProtectedMarkers(aiReply);
      let textForCorrection = protectedMarkers.cleanText;

      // ── Scan for [IMAGE:productId] from original extracted markers (before correction) ──
      const sentImages: string[] = [];
      const imageScanRegex = /\[IMAGE:\s*([^\]]+)\]\s*/gi;
      let imageMatch;
      while ((imageMatch = imageScanRegex.exec(aiReply)) !== null) {
        const prodId = imageMatch[1].trim();
        if (prodId && products.some(p => p.id === prodId)) {
          sentImages.push(prodId);
        }
      }

      // ── Language compliance: correct text only (markers are protected) ──
      if (langStyle === 'english' && hasBengaliScript(textForCorrection)) {
        const corrected = await correctLanguage(text, textForCorrection, 'english', aiOpts, protectedMarkers);
        if (corrected) textForCorrection = corrected;
      } else if (langStyle === 'bangla' && !hasBengaliScript(textForCorrection)) {
        const corrected = await correctLanguage(text, textForCorrection, 'bangla', aiOpts, protectedMarkers);
        if (corrected) textForCorrection = corrected;
      } else if (langStyle === 'banglish' && hasBengaliScript(textForCorrection)) {
        const corrected = await correctLanguage(text, textForCorrection, 'banglish', aiOpts, protectedMarkers);
        if (corrected) textForCorrection = corrected;
      }
      // Strip any [ORDER] block the AI may have hallucinated during language correction
      // (the original block is re-attached below — we must avoid duplicates)
      textForCorrection = textForCorrection.replace(/\[ORDER\]\s*\{[\s\S]*?\}\s*\[\/ORDER\]/gi, '').trim();
      // Re-attach the [ORDER] block after correction (images stay in extracted markers)
      const correctedReply = reattachMarkers(textForCorrection, protectedMarkers);

      // ── Parse and handle order capture from the final corrected reply ──
      const { clean: cleanedReply, payload: orderPayload } = parseOrderBlock(correctedReply);
      // [ORDER] was already protected; now strip any remaining [IMAGE] markers from the display text
      let finalMessage = cleanedReply
        .replace(/\[ORDER\]\s*\{[\s\S]*?\}\s*\[\/ORDER\]/gi, '')
        .replace(/\[IMAGE:\s*[^\]]+\]\s*/gi, '').trim();
      let savedOrderId: string | null = null;

      // ── Layer 2: Handle [FETCH] tool calls for memory retrieval ──
      let fetchedContext = '';
      const fetchPattern = /\[FETCH:\s*(.*?)\]/gi;
      let fetchMatch;
      while ((fetchMatch = fetchPattern.exec(finalMessage)) !== null) {
        const query = fetchMatch[1].trim();
        const keywords = query.toLowerCase().split(/\s+/).filter((w: string) => w.length > 2);
        if (keywords.length > 0) {
          const found = conversationMemory.searchMemory(normSender, keywords, 4);
          if (found) fetchedContext += `\n[RETRIEVED: ${query}]\n${found}`;
        }
      }
      finalMessage = finalMessage.replace(/\[FETCH:\s*.*?\]/gi, '').trim();

      if (orderPayload) {
        try {
          const items: any[] = Array.isArray(orderPayload.items) ? orderPayload.items : [];
          // Validate against catalog
          const validItems: sellerStore.OrderItem[] = [];
          for (const it of items) {
            if (!it || !it.productId || !it.name) continue;
            const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
            const prod = products.find(p => p.id === it.productId);
            if (!prod) continue; // unknown product
            const catalogPrice = Number(prod.price);
            // Determine price: if product has minPrice, accept AI's negotiated price clamped to [minPrice, catalogPrice]
            let price = catalogPrice;
            if (prod.minPrice != null && prod.minPrice >= 0) {
              const aiPrice = Number(it.price);
              price = isNaN(aiPrice) ? catalogPrice : Math.max(prod.minPrice, Math.min(catalogPrice, aiPrice));
            }
            const cappedQty = prod.stock > 0 ? Math.min(qty, prod.stock) : qty;
            validItems.push({
              productId: prod.id,
              name: prod.name,
              qty: cappedQty,
              price,
            });
          }
          if (validItems.length === 0) {
            console.warn('[Seller] Order block had no valid items');
            finalMessage = cleanedReply.replace(/\[IMAGE:\s*[^\]]+\]\s*/gi, '').trim()
              || '⚠️ Sorry, I could not process the order because the items are not valid. Please check the product names and try again.';
          } else {
            // ── Pre-order task validation (server-side enforcement) ──
            const taskData = orderPayload.taskData || {};
            const allTasks = sellerStore.listPreOrderTasks();
            const missingTasks: string[] = [];
            for (const t of allTasks) {
              if (!t.required) continue;
              // Map task to standard fields or taskData
              let value: string | undefined;
              if (t.id === 'name') value = orderPayload.customerName;
              else if (t.id === 'phone') value = orderPayload.phone;
              else if (t.id === 'address') value = orderPayload.address;
              else if (t.id === 'location' || t.id === 'deliveryArea') value = orderPayload.deliveryArea;
              else if (t.id === 'note' || t.id === 'deliveryNote') value = orderPayload.deliveryNote;
              else value = taskData[t.id];
              if (isPlaceholder(value)) {
                missingTasks.push(t.label);
              } else if (t.type === 'phone' && typeof value === 'string' && !sellerStore.validatePhone(value)) {
                missingTasks.push(t.label);
              }
            }
            if (missingTasks.length > 0) {
              const missingList = missingTasks.map((l, i) => `${i + 1}. ${l}`).join('\n');
              const msg = langStyle === 'bangla'
                ? `⚠️ অর্ডার সম্পূর্ণ করতে নিচের তথ্যগুলো দরকার:\n${missingList}\n\nদয়া করে উপরের তথ্যগুলো দিন।`
                : `⚠️ Please provide the following required information before the order can be placed:\n${missingList}\n\nPlease share the above details.`;
              finalMessage = msg;
              console.log(`[Seller] Order rejected — missing required tasks: ${missingTasks.join(', ')}`);
            } else {
            // ── Minimum order amount check (server-side safety net) ──
            const orderTotal = validItems.reduce((sum, it) => sum + it.qty * it.price, 0);
            const minAmount = Number(sellerConfig.minOrderAmount) || 0;
            if (minAmount > 0 && orderTotal < minAmount) {
              const shortfall = (minAmount - orderTotal).toFixed(2);
              const politeMsg = langStyle === 'bangla'
                ? `আপনার অর্ডারের মোট পরিমাণ ${orderTotal.toFixed(2)} ${sellerConfig.currency} কিন্তু ন্যূনতম অর্ডারের পরিমাণ ${minAmount.toFixed(2)} ${sellerConfig.currency}। দয়া করে আরও ${shortfall} ${sellerConfig.currency} মূল্যের পণ্য যুক্ত করুন। আপনি কি কিছু আইটেম দেখতে চান?`
                : `Your order total is ${orderTotal.toFixed(2)} ${sellerConfig.currency} but the minimum order amount is ${minAmount.toFixed(2)} ${sellerConfig.currency}. Please add items worth at least ${shortfall} ${sellerConfig.currency} more to proceed. Would you like me to suggest some items?`;
              finalMessage = politeMsg;
              console.log(`[Seller] Order rejected — below minimum amount: ${orderTotal} < ${minAmount}`);
            } else if (activeOrders.length > 0) {
              // Customer already has an active order — block duplicate
              const politeMsg = langStyle === 'bangla'
                ? `⚠️ আপনার ইতিমধ্যেই একটি সক্রিয় অর্ডার (#${activeOrders[0].id}) রয়েছে। নতুন অর্ডার দিতে চাইলে দয়া করে জানুন।`
                : `⚠️ You already have an active order (#${activeOrders[0].id}). Please let me know if you'd like to place a new order.`;
              finalMessage = politeMsg;
              console.log(`[Seller] Order blocked — customer ${normSender} already has active order #${activeOrders[0].id}`);
            } else {
              // ── Save as pending order (server-side confirmation guard) ──
              const customerName = (!isPlaceholder(orderPayload.customerName))
                ? String(orderPayload.customerName).trim()
                : customerDisplayName(msg, normSender);
              sellerStore.savePendingOrder(normSender, {
                payload: orderPayload,
                validItems,
                currency: sellerConfig.currency || 'USD',
                customerJid: senderJidStr,
                customerName,
                createdAt: new Date().toISOString(),
              });
              savedOrderId = 'PENDING';
              // Strip AI-generated confirmation text from the displayed reply
              let cleanedForDisplay = cleanedReply;
              const confirmPatterns = [
                /✅?\s*\*?Order\s*#?\s*[A-Z0-9-]+\s*(?:Placed|Confirmed|Created|Received|Successfully).*?(?:🎉|successfully).*?(?:\n|$)/gi,
                /Your\s+order\s+(?:has\s+been|is)\s+(?:placed|confirmed|received|created).*?(?:\n|$)/gi,
                /Thank\s+you\s+for\s+(?:shopping|ordering|your\s+order|choosing).*?(?:\n|$)/gi,
                /You?\s+will\s+be\s+contacted\s+by\s+.*?(?:\n|$)/gi,
                /✅.*?(?:🎉|successfully).*?(?:\n|$)/gi,
              ];
              for (const pat of confirmPatterns) {
                cleanedForDisplay = cleanedForDisplay.replace(pat, '').trim();
              }
              const bizConfirmName = businessProfile.name || 'our team';
              const pendingMsg = (cleanedForDisplay || '') + '\n\n' + buildPendingOrderConfirmation(validItems, orderTotal, sellerConfig.currency || 'USD', langStyle, bizConfirmName);
              finalMessage = pendingMsg.trim();
            } // closes minAmount else
          } // closes missingTasks else
          } // closes validItems else
        } catch (e: any) {
          console.error('[Seller] Order parse/save error:', e.message || e);
        }
      }

      // ── Cart recovery: detect product interest without order ──
      if (!orderPayload && products.length > 0 && history.length > 0) {
        const intentKeywords = ['price', 'cost', 'how much', 'dammo', 'mull', 'rate', 'worth', 'order', 'kinbo', 'kina', 'kinte', 'kine', 'want', 'need', 'buy', 'purchase', 'delivery', 'shipping', 'pay', 'payment', 'cash', 'stock', 'available', 'ase', 'koto', 'dam', 'mullo', 'price ta', 'dain', 'den', 'lagbe', 'chai', 'dorkar'];
        const customerTextLower = text.toLowerCase();
        const hasIntent = intentKeywords.some(kw => customerTextLower.includes(kw));
        if (hasIntent) {
          const allProductNames = products.map(p => p.name.toLowerCase());
          const aiReplyLower = aiReply.toLowerCase();
          const mentionedProductNames = allProductNames.filter(name =>
            customerTextLower.includes(name) || aiReplyLower.includes(name)
          );
          if (mentionedProductNames.length > 0) {
            const recoverableItems = products
              .filter(p => mentionedProductNames.some(m => p.name.toLowerCase() === m))
              .map(p => ({ productId: p.id, name: p.name, price: p.price }));
            cartRecovery.addPendingCart(senderJidStr, customerDisplayName(msg, normSender), recoverableItems, text);
          }
        }
      }

      // ── Persist collected pre-order task data (re-accrete every turn) ──
      {
        // Merge extracted data with whatever was already persisted so nothing is lost
        const persisted = sellerStore.getCollectedPreOrderData(normSender);
        let changed = false;
        for (const [k, v] of Object.entries(extractedTasks)) {
          if (persisted[k] !== v) { persisted[k] = v; changed = true; }
        }
        if (changed) sellerStore.setCollectedPreOrderData(normSender, persisted);
      }

      // ── If order was placed, clear state ──
      if (savedOrderId) {
        sellerStore.clearCollectedPreOrderData(normSender);
        cartRecovery.removePendingCart(senderJidStr);
      }

      // ── Send product images (fire-and-forget) ──
      const imagePlaceholders: string[] = [];
      if (sentImages.length > 0) {
        for (const prodId of sentImages) {
          try {
            const product = products.find(p => p.id === prodId);
            if (!product?.imageUrl) continue;
            const isExternal = product.imageUrl.startsWith('http://') || product.imageUrl.startsWith('https://');
            const caption = `🌿 *${product.name}* — ${product.price} ${product.currency}`;
            if (isExternal) {
              await whatsapp.sendMessageQueued(senderJidStr, { image: { url: product.imageUrl }, caption });
            } else {
              const filename = product.imageUrl.replace('/api/seller/images/', '');
              const filePath = sellerStore.getImagePath(filename);
              if (!filePath) continue;
              const buffer = fs.readFileSync(filePath);
              await whatsapp.sendMessageQueued(senderJidStr, { image: buffer, caption });
            }
            imagePlaceholders.push(product.name);
            console.log(`[Seller] Sent product image: ${product.name}`);
            // Stagger image sends to avoid hitting WhatsApp rate limits
            if (sentImages.length > 1) {
              await new Promise(r => setTimeout(r, 2000));
            }
          } catch (e: any) {
            console.error('[Seller] Failed to send product image:', e.message || e);
          }
        }
      }

      // Persist conversation
      try {
        await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
        const assistantContent = finalMessage + (imagePlaceholders.length > 0
          ? `\n\n📷 *Image${imagePlaceholders.length > 1 ? 's' : ''} sent:* ${imagePlaceholders.join(', ')}`
          : '');
        if (finalMessage) {
          await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: assistantContent });
        }
        // Persist structured fact checkpoint for token-efficient history
        try {
          const factsSnapshot = sellerStore.extractConversationFacts(
            [...history, { role: 'user' as any, content: text }, { role: 'assistant' as any, content: finalMessage }],
            allProducts, text, extractedTasks, activeOrders,
          );
          const emptyFacts: sellerStore.ConversationFacts = { p: [], int: 'other', pr: {}, obj: [], info: {} };
          if (JSON.stringify(factsSnapshot) !== JSON.stringify(emptyFacts)) {
            await chatStore.appendToConversation(ctxKey, { role: 'facts' as any, content: JSON.stringify(factsSnapshot) });
          }
        } catch {}
        chatStore.summarizeConversation(ctxKey, queryAI, buildAiOptions(settings));
        // ── If Layer 2 fetched context, persist for next turn ──
        if (fetchedContext) {
          conversationMemory.saveFetchedContext(normSender, fetchedContext);
        }
        // ── Save turns to categorized memory bank (fire-and-forget) ──
        try {
          const userCat = conversationMemory.classifyContent(text, 'user');
          conversationMemory.saveTurn(normSender, {
            role: 'user', content: text, category: userCat, timestamp: Date.now(),
          });
          if (finalMessage) {
            const assistCat = conversationMemory.classifyContent(finalMessage, 'assistant');
            conversationMemory.saveTurn(normSender, {
              role: 'assistant', content: finalMessage, category: assistCat, timestamp: Date.now(),
            });
          }
        } catch (e) {
          console.error('[Seller] Memory bank save error:', e);
        }
      } catch (e: any) {
        console.error('[Seller] History save error:', e.message || e);
      }

      const orderSuffix = savedOrderId === 'PENDING' ? ' (pending order)' : savedOrderId ? ` (order #${savedOrderId})` : '';
      console.log(`[Seller] Replied to ${normSender}${orderSuffix}`);
      return { action: 'reply', message: finalMessage, to: senderJidStr };
    } catch (e: any) {
      console.error('[Seller] Error:', e.message || e);
      // For TPM / payload-too-large errors send a friendly retry message so the
      // customer isn't left hanging with zero response.
      const errMsg = String(e?.message || '');
      if (errMsg.includes('Groq request too large') || errMsg.includes('TPM limit')) {
        const langStyle = getActiveLanguageStyle();
        const retryMsg = langStyle === 'bangla'
          ? `⏳ এই মুহূর্তে একটু ব্যস্ত আছি, অনুগ্রহ করে কয়েক সেকেন্ড পরে আবার বার্তা পাঠান। 🙏`
          : `⏳ I'm a little busy right now — please send your message again in a few seconds! 🙏`;
        try {
          const jid = msg.key.remoteJid || '';
          const senderJidStr = senderJid(msg);
          if (jid && !jid.endsWith('@g.us')) {
            return { action: 'reply', message: retryMsg, to: senderJidStr };
          }
        } catch {}
      }
      return null;
    }
  },
};
