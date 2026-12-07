import * as cheerio from 'cheerio';
import * as urlLib from 'url';
import {
  ScrapedMeta,
  ScrapedProduct,
  ScrapedBlogPost,
  ScrapedBusinessInfo,
  ScrapedFaq,
  ScrapedContact,
  ScrapedCategory,
  ScrapedStructuredData,
} from './types';

const CURRENCY_PATTERN = /(?:USD|EUR|GBP|BDT|INR|PKR|AUD|CAD|JPY|CNY|₿|\$|€|£|₹|৳|₨)\s*/i;
const PRICE_PATTERN = /(?:[\$€£₹৳₨]\s*[\d,]+(?:\.\d{1,2})?|[\d,]+(?:\.\d{1,2})?\s*(?:USD|EUR|GBP|BDT|INR|PKR|Taka|TK))/i;
const PHONE_PATTERN = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/g;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function normalizeUrl(href: string, base: string): string | null {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

// ─── Meta Extraction ───────────────────────────────────────────────────

export function extractMeta($: cheerio.CheerioAPI, baseUrl: string): ScrapedMeta {
  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').first().text().trim() ||
    '';

  const description =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    $('meta[name="twitter:description"]').attr('content') ||
    '';

  const keywords: string[] = [];
  const kwContent = $('meta[name="keywords"]').attr('content');
  if (kwContent) {
    keywords.push(...kwContent.split(',').map(k => k.trim()).filter(Boolean));
  }

  const ogImage = $('meta[property="og:image"]').attr('content') || '';

  const favicon =
    $('link[rel="icon"]').attr('href') ||
    $('link[rel="shortcut icon"]').attr('href') ||
    $('link[rel="apple-touch-icon"]').attr('href') ||
    '/favicon.ico';

  const lang =
    $('html').attr('lang') ||
    $('meta[http-equiv="content-language"]').attr('content') ||
    '';

  return {
    title,
    description,
    keywords,
    ogImage: ogImage ? normalizeUrl(ogImage, baseUrl) || ogImage : '',
    favicon: favicon ? normalizeUrl(favicon, baseUrl) || favicon : '/favicon.ico',
    language: lang,
  };
}

// ─── Product Extraction ────────────────────────────────────────────────

function extractPrice(text: string): { price: string; currency: string } | null {
  const match = text.match(PRICE_PATTERN);
  if (!match) return null;
  const raw = match[0].trim();
  const currencyMatch = raw.match(CURRENCY_PATTERN);
  const currency = currencyMatch ? currencyMatch[0].trim() : 'USD';
  const price = raw.replace(CURRENCY_PATTERN, '').trim();
  return { price, currency };
}

function extractStock(text: string): string {
  const lower = text.toLowerCase();
  if (/out of stock|sold out|unavailable/i.test(lower)) return 'out of stock';
  if (/in stock|available|in stock/i.test(lower)) return 'in stock';
  if (/\b(\d+)\s*(?:in stock|left|remaining|available)/i.test(text)) {
    const m = text.match(/\b(\d+)\s*(?:in stock|left|remaining|available)/i);
    if (m) return m[1] + ' in stock';
  }
  return '';
}

function extractSku(text: string): string {
  const m = text.match(/SKU[:\s]*([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

export function extractProductsFromPage($: cheerio.CheerioAPI, baseUrl: string): ScrapedProduct[] {
  const products: ScrapedProduct[] = [];
  const seen = new Set<string>();
  const ogImage = $('meta[property="og:image"]').attr('content') || '';

  // ── Phase 1: JSON-LD structured data ──
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).html() || '');
      const items = json['@graph'] || [json];
      for (const item of items) {
        if (item['@type'] === 'Product' || item['@type'] === 'IndividualProduct' || item['@type'] === 'ProductGroup') {
          const name = item.name || '';
          if (!name || seen.has(name.toLowerCase())) continue;
          seen.add(name.toLowerCase());
          const priceInfo = item.offers?.price
            ? { price: String(item.offers.price), currency: item.offers.priceCurrency || 'USD' }
            : extractPrice(JSON.stringify(item));
          products.push({
            name,
            price: priceInfo?.price || '',
            currency: priceInfo?.currency || 'USD',
            description: item.description || '',
            imageUrl: item.image?.[0] || item.image || (ogImage ? normalizeUrl(ogImage, baseUrl) || ogImage : ''),
            images: Array.isArray(item.image) ? item.image : (item.image ? [item.image] : []),
            category: item.category?.name || item.category || '',
            sku: item.sku || '',
            stock: item.offers?.availability?.includes('InStock') ? 'in stock' : (item.offers?.availability?.includes('OutOfStock') ? 'out of stock' : ''),
            variants: (item.variation || item.variant || []).map((v: any) => ({ name: v.name || '', price: v.price ? String(v.price) : undefined })),
            url: item.url || item['@id'] || baseUrl,
          });
        }
      }
    } catch {}
  });

  // ── Phase 2: Microdata (itemscope itemtype=".../Product") ──
  $('[itemscope][itemtype*="schema.org/Product"]').each((_, el) => {
    const $el = $(el);
    const name =
      $el.find('[itemprop="name"]').attr('content') ||
      $el.find('[itemprop="name"]').text().trim() ||
      $el.find('h1, h2, h3').first().text().trim() ||
      '';
    if (!name || name.length < 2 || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());

    const description = $el.find('[itemprop="description"]').attr('content') || $el.find('[itemprop="description"]').text().trim() || '';
    const priceEl = $el.find('[itemprop="price"]').attr('content') || $el.find('[itemprop="price"]').text().trim() || '';
    const currencyEl = $el.find('[itemprop="priceCurrency"]').attr('content') || '';
    const image = $el.find('[itemprop="image"]').attr('src') || $el.find('[itemprop="image"]').attr('content') || '';
    const sku = $el.find('[itemprop="sku"]').attr('content') || $el.find('[itemprop="sku"]').text().trim() || '';
    const stockEl = $el.find('[itemprop="availability"]').attr('href') || $el.find('[itemprop="availability"]').text() || '';

    products.push({
      name,
      price: priceEl,
      currency: currencyEl || 'USD',
      description: description.slice(0, 500),
      imageUrl: image ? normalizeUrl(image, baseUrl) || image : (ogImage ? normalizeUrl(ogImage, baseUrl) || ogImage : ''),
      images: image ? [normalizeUrl(image, baseUrl) || image].filter(Boolean) : [],
      category: '',
      sku,
      stock: stockEl.includes('InStock') || stockEl.includes('instock') ? 'in stock' : (stockEl.includes('OutOfStock') ? 'out of stock' : ''),
      variants: [],
      url: baseUrl,
    });
  });

  // ── Phase 3: HTML patterns — broad coverage for all major e-commerce themes ──
  const productSelectors = [
    // WooCommerce
    '.product', 'li.product', '.product-item', '.product-card',
    '.woocommerce-loop-product', '.type-product',
    // Generic e-commerce
    '.product-grid-item', '.catalog-item', '.product-box',
    '.product-tile', '.product-thumbnail', '.product-cell',
    '.item-cell', '.grid-item', '.shop-item',
    // Shopify / common
    '.card-product', '.product-card', '.collection-product',
    '[class*="product__item"]', '[class*="productItem"]',
    '[class*="product-card"]', '[class*="productCard"]',
    '[class*="product-tile"]', '[class*="productTile"]',
    '[class*="product-grid"]', '[class*="productGrid"]',
    '[class*="catalog-product"]', '[class*="shop-product"]',
    '[class*="item-product"]', '[class*="product_"]',
    // Common list items
    'li[class*="product"]', 'li[class*="Product"]',
    'div[class*="product"]', 'div[class*="Product"]',
    'a[class*="product"]', // some themes use <a> as product card
  ];

  const containers = $(productSelectors.join(', '));
  containers.each((_, el) => {
    const $el = $(el);
    if ($el.closest('[itemscope][itemtype*="schema.org/Product"]').length > 0 && $el.is('[itemscope]')) return; // skip if already handled via microdata

    // Name detection — try many sources
    const name =
      $el.find('h1, h2, h3, h4').first().text().trim() ||
      $el.find('[class*="title"] a, [class*="name"] a, [class*="Title"] a, [class*="Name"] a').first().text().trim() ||
      $el.find('[class*="title"], [class*="name"], [class*="Title"], [class*="Name"]').first().text().trim() ||
      $el.find('.product-title, .product-name, .woocommerce-loop-product__title, .card-title, .entry-title').first().text().trim() ||
      $el.find('a[title]').first().attr('title')?.trim() ||
      $el.attr('data-name') || $el.attr('data-product-name') ||
      $el.attr('aria-label') ||
      '';

    if (!name || name.length < 2 || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());

    const description =
      $el.find('.description, .product-description, .short-description, [class*="desc"], [class*="summary"], p').first().text().trim() ||
      $el.attr('data-description') || $el.attr('data-product-description') || '';

    // Price detection — comprehensive
    const priceEl = $el.find(
      '.price, .product-price, [class*="price"], [class*="Price"], ' +
      '.woocommerce-Price-amount, .amount, .current-price, .sale-price, ' +
      '.regular-price, .offer-price, [class*="sale-price"], [class*="offer-price"]' +
      's, del, ins, .actual-price'
    ).first();
    const priceText = priceEl.text().trim() || $el.attr('data-price') || $el.attr('data-product-price') || '';
    const parsed = extractPrice(priceText);

    // Image
    const image =
      $el.find('img[src]').first().attr('src') ||
      $el.find('img[data-src]').first().attr('data-src') ||
      $el.find('img[data-lazy-src]').first().attr('data-lazy-src') ||
      $el.find('img[data-original]').first().attr('data-original') ||
      $el.find('img[data-lazy]').first().attr('data-lazy') ||
      $el.find('img[data-url]').first().attr('data-url') ||
      $el.find('img[data-img]').first().attr('data-img') ||
      $el.find('img[data-image-src]').first().attr('data-image-src') ||
      (() => {
        const srcset = $el.find('img[srcset]').first().attr('srcset') || $el.find('img[data-srcset]').first().attr('data-srcset');
        if (srcset) return srcset.split(/\s+/)[0];
        return undefined;
      })() ||
      (() => {
        const srcSource = $el.find('picture source[srcset]').first().attr('srcset') || $el.find('picture source[data-srcset]').first().attr('data-srcset');
        if (srcSource) return srcSource.split(/\s+/)[0];
        return undefined;
      })() ||
      $el.attr('data-image') || $el.attr('data-product-image') || '';

    const images: string[] = [];
    $el.find('img').each((_, img) => {
      const src = $(img).attr('src') || $(img).attr('data-src') || $(img).attr('data-lazy-src') || $(img).attr('data-lazy') || $(img).attr('data-original') || $(img).attr('data-url') || $(img).attr('data-img') || '';
      if (src && !src.includes('placeholder') && !src.includes('transparent') && !src.includes('pixel') && !src.includes('1x1')) {
        const full = normalizeUrl(src, baseUrl);
        if (full) images.push(full);
      }
    });

    const allText = $el.text();
    const category =
      $el.closest('[class*="category"], [class*="Category"], [class*="collection"], [class*="Collection"]').find('[class*="category"], [class*="Category"]').first().text().trim() ||
      $el.find('.category, [class*="category"], [class*="Category"]').first().text().trim() ||
      $el.attr('data-category') || '';

    // Variants
    const variantEls = $el.find('select option, .variation, [class*="variant"], [class*="Variation"], [class*="attr-"]');
    const variants: { name: string; price?: string }[] = [];
    variantEls.each((_, v) => {
      const vText = $(v).text().trim();
      if (vText && vText.length > 1) {
        const vPrice = extractPrice(vText);
        variants.push({ name: vText.replace(PRICE_PATTERN, '').trim(), price: vPrice?.price });
      }
    });

    // URL — try to find product link
    let productUrl = $el.find('a[href]').first().attr('href') || '';
    if (productUrl && !productUrl.startsWith('http')) {
      try { productUrl = new URL(productUrl, baseUrl).href; } catch {}
    }

    products.push({
      name,
      price: parsed?.price || '',
      currency: parsed?.currency || 'USD',
      description: description.slice(0, 500),
      imageUrl: image ? normalizeUrl(image, baseUrl) || image : (ogImage ? normalizeUrl(ogImage, baseUrl) || ogImage : ''),
      images: images.slice(0, 5),
      category: category.slice(0, 100),
      sku: extractSku(allText),
      stock: extractStock(allText) || $el.attr('data-stock') || '',
      variants,
      url: productUrl || baseUrl,
    });

    if (products.length >= 100) return false;
  });

  // ── Phase 4: Fallback — look for any large priced items on the page ──
  if (products.length === 0) {
    // Check for structured price + title combos
    const priceContainers = $('[class*="price"]:not(body):not(html)');
    priceContainers.each((_, el) => {
      const $el = $(el);
      const priceText = $el.text().trim();
      const parsedPrice = extractPrice(priceText);
      if (!parsedPrice) return;

      // Look for a nearby heading or link as the product name
      const parent = $el.parent();
      const nearbyTitle =
        parent.find('h1, h2, h3, h4, [class*="title"], [class*="name"]').first().text().trim() ||
        parent.prev('h1, h2, h3, h4').first().text().trim() ||
        parent.find('a[href]').first().attr('title')?.trim() || '';
      if (!nearbyTitle || nearbyTitle.length < 3 || seen.has(nearbyTitle.toLowerCase())) return;
      seen.add(nearbyTitle.toLowerCase());

      products.push({
        name: nearbyTitle,
        price: parsedPrice.price,
        currency: parsedPrice.currency,
        description: '',
        imageUrl: ogImage ? normalizeUrl(ogImage, baseUrl) || ogImage : '',
        images: ogImage ? [normalizeUrl(ogImage, baseUrl) || ogImage].filter(Boolean) : [],
        category: '',
        sku: '',
        stock: '',
        variants: [],
        url: baseUrl,
      });
    });
  }

  return products;
}

// ─── Business Info Extraction ──────────────────────────────────────────

export function extractBusinessInfo($: cheerio.CheerioAPI, baseUrl: string): ScrapedBusinessInfo {
  const name =
    $('[itemprop="name"]').first().attr('content') ||
    $('meta[property="og:site_name"]').attr('content') ||
    $('[class*="site-title"] h1, [class*="brand"] h1, .logo a, .navbar-brand').first().text().trim() ||
    $('h1').first().text().trim() ||
    '';

  const tagline =
    $('[class*="tagline"]').first().text().trim() ||
    $('meta[property="og:description"]').attr('content')?.slice(0, 200) ||
    '';

  const description =
    $('[itemprop="description"]').first().attr('content') ||
    $('meta[name="description"]').attr('content') ||
    $('.about-description, .company-description, [class*="about"] p, [class*="intro"] p').first().text().trim() ||
    '';

  const logo =
    $('[itemprop="logo"]').attr('href') ||
    $('[itemprop="logo"] img').attr('src') ||
    $('.logo img, .site-logo img, .navbar-brand img').first().attr('src') ||
    '';

  const phones: string[] = [];
  const emails: string[] = [];
  let address = '';
  let hours = '';

  // Extract from structured data
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).html() || '');
      const items = json['@graph'] || [json];
      for (const item of items) {
        if (item['@type'] === 'Organization' || item['@type'] === 'LocalBusiness' || item['@type'] === 'Store') {
          if (item.telephone) phones.push(item.telephone);
          if (item.email) emails.push(item.email);
          if (item.address?.streetAddress) {
            const parts = [item.address.streetAddress, item.address.addressLocality, item.address.addressRegion, item.address.postalCode, item.address.addressCountry].filter(Boolean);
            address = parts.join(', ');
          }
          if (item.openingHoursSpecification) {
            const days = item.openingHoursSpecification.map((d: any) =>
              `${d.dayOfWeek?.replace('https://schema.org/', '')}: ${d.opens}-${d.closes}`
            ).join(', ');
            hours = days;
          }
        }
      }
    } catch {}
  });

  // Extract from HTML
  if (!phones.length) {
    const bodyText = $('body').text();
    const found = bodyText.match(PHONE_PATTERN);
    if (found) {
      found.forEach(p => {
        const cleaned = p.trim();
        if (cleaned.length > 6 && cleaned.length < 20 && !phones.includes(cleaned)) phones.push(cleaned);
      });
    }
  }

  if (!emails.length) {
    $('a[href^="mailto:"]').each((_, el) => {
      const email = $(el).attr('href')?.replace('mailto:', '').split('?')[0].trim();
      if (email && !emails.includes(email)) emails.push(email);
    });
    if (!emails.length) {
      const bodyText = $('body').text();
      const found = bodyText.match(EMAIL_PATTERN);
      if (found) {
        found.forEach(e => {
          const cleaned = e.trim().toLowerCase();
          if (cleaned.length > 5 && !emails.includes(cleaned) && !cleaned.endsWith('.png') && !cleaned.endsWith('.jpg')) emails.push(cleaned);
        });
      }
    }
  }

  if (!address) {
    address =
      $('[itemprop="address"]').text().trim() ||
      $('[class*="address"]').first().text().trim() ||
      $('address').first().text().trim() ||
      '';
  }

  if (!hours) {
    hours =
      $('[itemprop="openingHours"]').text().trim() ||
      $('[class*="hours"], [class*="schedule"]').first().text().trim() ||
      '';
  }

  const socialLinks: { platform: string; url: string }[] = [];
  const socialPatterns: Record<string, RegExp> = {
    facebook: /facebook\.com/i,
    instagram: /instagram\.com/i,
    twitter: /twitter\.com|x\.com/i,
    linkedin: /linkedin\.com/i,
    youtube: /youtube\.com/i,
    tiktok: /tiktok\.com/i,
    pinterest: /pinterest\.com/i,
    whatsapp: /wa\.me|whatsapp\.com/i,
  };

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    for (const [platform, pattern] of Object.entries(socialPatterns)) {
      if (pattern.test(href)) {
        if (!socialLinks.find(s => s.url === href)) {
          socialLinks.push({ platform, url: href });
        }
      }
    }
  });

  return {
    name: name.slice(0, 200),
    tagline: tagline.slice(0, 300),
    description: description.slice(0, 1000),
    logo: logo ? normalizeUrl(logo, baseUrl) || logo : '',
    phone: phones.slice(0, 5),
    email: emails.slice(0, 5),
    address: address.slice(0, 300),
    hours: hours.slice(0, 300),
    website: baseUrl,
    socialLinks: socialLinks.slice(0, 10),
  };
}

// ─── FAQ Extraction ────────────────────────────────────────────────────

export function extractFaqs($: cheerio.CheerioAPI): ScrapedFaq[] {
  const faqs: ScrapedFaq[] = [];
  const seen = new Set<string>();

  // JSON-LD FAQPage
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).html() || '');
      const items = json['@graph'] || [json];
      for (const item of items) {
        if (item['@type'] === 'FAQPage') {
          for (const qa of item.mainEntity || []) {
            const q = qa.name || qa.question || '';
            const a = qa.acceptedAnswer?.text || qa.answer || '';
            if (q && a && !seen.has(q.toLowerCase())) {
              seen.add(q.toLowerCase());
              faqs.push({ question: q, answer: a, category: '' });
            }
          }
        }
      }
    } catch {}
  });

  // HTML FAQ patterns
  const faqSelectors = [
    '.faq-item', '.faq-question', '.accordion-item', '.accordion',
    '[class*="faq"]', '[class*="FAQ"]',
    '.question-answer', '.qa-item',
  ];

  const containers = $(faqSelectors.join(', '));
  containers.each((_, el) => {
    const $el = $(el);
    const q =
      $el.find('.question, .faq-question, .accordion-header, h3, h4, dt').first().text().trim() ||
      $el.find('[class*="question"], [class*="Question"]').first().text().trim() ||
      '';
    const a =
      $el.find('.answer, .faq-answer, .accordion-body, .accordion-content, dd, p').first().text().trim() ||
      $el.find('[class*="answer"], [class*="Answer"]').first().text().trim() ||
      '';
    if (q && a && q.length > 5 && a.length > 5 && !seen.has(q.toLowerCase())) {
      seen.add(q.toLowerCase());
      faqs.push({ question: q.slice(0, 300), answer: a.slice(0, 1000), category: '' });
    }
  });

  // Fallback: look for dt/dd pairs (definition lists)
  $('dt').each((_, el) => {
    const $el = $(el);
    const q = $el.text().trim();
    if (q && q.length > 5 && !seen.has(q.toLowerCase())) {
      const a = $el.next('dd').text().trim();
      if (a && a.length > 5) {
        seen.add(q.toLowerCase());
        faqs.push({ question: q.slice(0, 300), answer: a.slice(0, 1000), category: '' });
      }
    }
  });

  return faqs;
}

// ─── Contact Extraction ────────────────────────────────────────────────

export function extractContacts($: cheerio.CheerioAPI): ScrapedContact[] {
  const contacts: ScrapedContact[] = [];
  const seen = new Set<string>();

  // Emails
  $('a[href^="mailto:"]').each((_, el) => {
    const email = $(el).attr('href')?.replace('mailto:', '').split('?')[0].trim();
    if (email && !seen.has(email)) {
      seen.add(email);
      contacts.push({ type: 'email', value: email, label: $(el).text().trim() || email });
    }
  });

  // Phones
  $('a[href^="tel:"]').each((_, el) => {
    const tel = $(el).attr('href')?.replace('tel:', '').split(/[?#]/)[0].trim();
    if (tel && !seen.has(tel)) {
      seen.add(tel);
      contacts.push({ type: 'phone', value: tel, label: $(el).text().trim() || tel });
    }
  });

  // WhatsApp
  $('a[href*="wa.me"], a[href*="whatsapp.com"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!seen.has(href)) {
      seen.add(href);
      contacts.push({ type: 'social', value: href, label: 'WhatsApp' });
    }
  });

  // Addresses
  $('[class*="address"]').each((_, el) => {
    const addr = $(el).text().trim();
    if (addr && addr.length > 10 && addr.length < 300 && !seen.has(addr)) {
      seen.add(addr);
      contacts.push({ type: 'address', value: addr, label: 'Address' });
    }
  });
  $('address').each((_, el) => {
    const addr = $(el).text().trim();
    if (addr && addr.length > 10 && addr.length < 300 && !seen.has(addr)) {
      seen.add(addr);
      contacts.push({ type: 'address', value: addr, label: 'Address' });
    }
  });

  return contacts;
}

// ─── Category Extraction ───────────────────────────────────────────────

export function extractCategories($: cheerio.CheerioAPI, baseUrl: string): ScrapedCategory[] {
  const categories: ScrapedCategory[] = [];
  const seen = new Set<string>();

  const navSelectors = [
    'nav a', '.menu a', '.nav a', '.navigation a',
    '.categories a', '[class*="category"] a',
    '.dropdown-menu a', '.sub-menu a',
  ];

  $(navSelectors.join(', ')).each((_, el) => {
    const $el = $(el);
    const text = $el.text().trim();
    if (!text || text.length < 2 || text.length > 60) return;
    const href = $el.attr('href');
    if (!href) return;
    const lower = text.toLowerCase();
    const skipWords = ['home', 'about', 'contact', 'blog', 'login', 'sign up', 'register', 'cart', 'checkout', 'search'];
    if (skipWords.some(w => lower === w || lower.startsWith(w + ' '))) return;
    if (seen.has(lower)) return;
    seen.add(lower);
    const url = normalizeUrl(href, baseUrl);
    categories.push({ name: text, url: url || href, count: 0 });
  });

  // Product category pages
  $('[class*="category"]').each((_, el) => {
    const text = $(el).text().trim();
    if (text && text.length > 1 && text.length < 50 && !seen.has(text.toLowerCase())) {
      seen.add(text.toLowerCase());
      categories.push({ name: text, url: '', count: 0 });
    }
  });

  return categories;
}

// ─── Structured Data Extraction ────────────────────────────────────────

export function extractStructuredData($: cheerio.CheerioAPI): ScrapedStructuredData[] {
  const results: ScrapedStructuredData[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).html() || '';
      const json = JSON.parse(raw);
      const type = json['@type'] || json['@graph']?.[0]?.['@type'] || 'unknown';
      results.push({ type, data: json });
    } catch {}
  });
  return results;
}

// ─── Page Classification ────────────────────────────────────────────────

const BLOG_URL_SEGMENTS = /\/(blog|blogs|news|article|articles|post|posts|updates?|journal|magazine|bulletin|stories|press|press-release|announcement|announcements|insights|insight)\//i;
const DATE_SLUG = /\/(19\d{2}|20\d{2})\/(0[1-9]|1[0-2])\//;
const DATE_SLUG_MONTH_WORD = /\/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\//i;
const PRODUCT_URL_SEGMENTS = /\/(product|products|p|prod|shop|item|items|sku|catalog|catalogue|buy|deal|deals|offer|offers|bundle|bundles|collection|collections)\//i;
const CATEGORY_URL_SEGMENTS = /\/(category|categories|categories|type|types|kind|kinds)\//i;
const CHECKOUT_URL_SEGMENTS = /\/(cart|checkout|basket|wishlist|wish-list|my-account|account|login|register|signup|sign-up|forgot|password|reset)\//i;
const STATIC_PAGE_SEGMENTS = /\/(about|about-us|contact|contact-us|faq|faqs|terms|privacy|policy|refund|shipping|return|returns|help|support|sitemap)\//i;
const BLOG_TITLE_WORDS = /\b(blog|news|articles|updates|insights|stories|press)\b/i;

export type PageType = 'product' | 'blog' | 'category' | 'other';

export function classifyPageType(url: string, $: cheerio.CheerioAPI): PageType {
  const urlLower = url.toLowerCase();

  // ── 1. Strongest signal: JSON-LD structured data ──
  let ldType = '';
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).html() || '');
      const items = json['@graph'] || [json];
      for (const item of items) {
        const t = item['@type'] || '';
        if (t === 'Product' || t === 'IndividualProduct' || t === 'ProductGroup') { ldType = 'product'; }
        if (t === 'BlogPosting' || t === 'Article' || t === 'NewsArticle' || t === 'Blog') { ldType = 'blog'; }
        if (t === 'CollectionPage' || t === 'ProductCollection') { ldType = 'category'; }
      }
    } catch {}
  });
  if (ldType) return ldType as PageType;

  // ── 2. Skip irrelevant pages early ──
  if (CHECKOUT_URL_SEGMENTS.test(urlLower)) return 'other';
  if (STATIC_PAGE_SEGMENTS.test(urlLower)) return 'other';

  // ── 3. URL pattern scoring ──
  let blogScore = 0;
  let productScore = 0;

  if (BLOG_URL_SEGMENTS.test(urlLower)) blogScore += 3;
  if (DATE_SLUG.test(urlLower)) blogScore += 2;
  if (DATE_SLUG_MONTH_WORD.test(urlLower)) blogScore += 2;
  if (PRODUCT_URL_SEGMENTS.test(urlLower)) productScore += 3;
  if (CATEGORY_URL_SEGMENTS.test(urlLower)) productScore += 1;

  // ── 4. HTML structure signals ──
  // Blog/Article signals
  const hasArticleTag = $('article').length > 0;
  const hasPostClass = $('[class*="post-"], [class*="blog-"], [class*="article-"], [class*="entry-"], [class*="hentry"]').length > 0;
  const hasDateMeta = $('time[datetime], [class*="published"], [class*="posted"], [class*="byline"], [class*="dateline"]').length > 0;
  const hasAuthorMeta = $('[rel="author"], [class*="author-"], [class*="by-author"], [itemprop="author"]').length > 0;
  const hasComments = $('[class*="comment"], [id*="comment"]').length > 0;
  const hasBlogTitle = BLOG_TITLE_WORDS.test($('title').text()) || BLOG_TITLE_WORDS.test($('h1').first().text());
  const hasBlogNav = $('nav [class*="pagination"], nav [class*="nav-links"], [class*="posts-navigation"]').length > 0;

  // Product signals
  const hasPrice = $('[class*="price"], [class*="Price"], .woocommerce-Price-amount, .amount, [data-price], [itemprop="price"], [itemprop="priceCurrency"], s, del, ins').length > 0;
  const hasAddToCart = $('[class*="add-to-cart"], [class*="add_to_cart"], [class*="buy-now"], [class*="purchase"], button[type="submit"][value*="cart"]').length > 0;
  const hasProductSelectors = $('select[class*="variation"], select[class*="attr"], [class*="variation"], [class*="variant"], [class*="size-"], [class*="color-"]').length > 0;
  const hasProductGallery = $('[class*="gallery"], [class*="product-gallery"], [class*="woocommerce-product-gallery"]').length > 0;
  const hasBreadcrumbProduct = $('[class*="breadcrumb"] a[href*="/product/"], [class*="breadcrumb"] a[href*="/shop/"]').length > 0;
  const hasRating = $('[class*="rating"], [class*="star"], [itemprop="ratingValue"]').length > 0;
  const hasStockInfo = $('[class*="stock"], [class*="availability"], [itemprop="availability"]').length > 0;
  const hasSku = $('[class*="sku"], [itemprop="sku"], [class*="product-id"]').length > 0;

  // ── 5. Weighted scoring ──
  if (hasArticleTag) blogScore += 2;
  if (hasPostClass) blogScore += 2;
  if (hasDateMeta && hasAuthorMeta) blogScore += 3;
  if (hasComments) blogScore += 1;
  if (hasBlogTitle) blogScore += 2;
  if (hasBlogNav) blogScore += 1;

  if (hasPrice) productScore += 3;
  if (hasAddToCart) productScore += 3;
  if (hasProductGallery) productScore += 2;
  if (hasBreadcrumbProduct) productScore += 2;
  if (hasRating) productScore += 2;
  if (hasStockInfo) productScore += 1;
  if (hasSku) productScore += 1;
  if (hasProductSelectors) productScore += 2;

  // ── 6. Anti-signals (penalties) ──
  if (hasPrice) blogScore = Math.max(0, blogScore - 2);
  if (hasAddToCart || hasProductGallery) blogScore = Math.max(0, blogScore - 3);

  if (hasArticleTag && hasDateMeta && hasAuthorMeta) productScore = Math.max(0, productScore - 2);
  if (hasPostClass && !hasPrice && !hasAddToCart) productScore = Math.max(0, productScore - 1);

  // ── 7. Final decision ──
  if (productScore >= 4 && productScore > blogScore) return 'product';
  if (blogScore >= 4 && blogScore > productScore) return 'blog';
  if (productScore >= 3 && blogScore === 0) return 'product';
  if (blogScore >= 3 && productScore === 0) return 'blog';

  return 'other';
}

// ─── Blog Extraction ────────────────────────────────────────────────────

export function extractBlogsFromPage($: cheerio.CheerioAPI, baseUrl: string): ScrapedBlogPost[] {
  const blogs: ScrapedBlogPost[] = [];
  const seen = new Set<string>();

  function addBlog(opts: {
    title: string; url: string; date?: string; author?: string;
    excerpt?: string; contentPreview?: string; category?: string;
    imageUrl?: string; tags?: string[];
  }) {
    const key = opts.title.toLowerCase();
    if (!opts.title || opts.title.length < 3 || seen.has(key)) return;
    seen.add(key);
    blogs.push({
      title: opts.title,
      url: opts.url || baseUrl,
      publishDate: opts.date || '',
      author: opts.author || '',
      excerpt: (opts.excerpt || '').slice(0, 300),
      contentPreview: (opts.contentPreview || opts.excerpt || '').slice(0, 500),
      category: (opts.category || '').slice(0, 100),
      imageUrl: opts.imageUrl ? normalizeUrl(opts.imageUrl, baseUrl) || opts.imageUrl : '',
      tags: (opts.tags || []).slice(0, 10),
    });
  }

  // ── Phase 1: JSON-LD ──
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).html() || '');
      const items = json['@graph'] || [json];
      for (const item of items) {
        const type = item['@type'] || '';
        if (type === 'Article' || type === 'BlogPosting' || type === 'NewsArticle' || type === 'Blog') {
          const title = item.headline || item.name || '';
          if (!title || seen.has(title.toLowerCase())) continue;
          const href = item.url || item.mainEntityOfPage || '';
          const url = href ? (href.startsWith('http') ? href : (() => { try { return new URL(href, baseUrl).href; } catch { return baseUrl; } })()) : baseUrl;
          addBlog({
            title,
            url,
            date: item.datePublished || item.dateCreated || '',
            author: item.author?.name || item.publisher?.name || '',
            excerpt: item.description || '',
            category: item.articleSection || item.category || '',
            imageUrl: (typeof item.image === 'string' ? item.image : item.image?.url) || '',
            tags: (item.keywords || '').split(',').map((k: string) => k.trim()).filter(Boolean),
          });
        }
      }
    } catch {}
  });

  // ── Phase 2: Microdata (schema.org/Article, schema.org/BlogPosting) ──
  $('[itemscope][itemtype*="schema.org/Article"], [itemscope][itemtype*="schema.org/BlogPosting"], [itemscope][itemtype*="schema.org/NewsArticle"]').each((_, el) => {
    const $el = $(el);
    const title = $el.find('[itemprop="headline"]').attr('content') || $el.find('[itemprop="headline"]').text().trim() || $el.find('h1').text().trim() || '';
    if (!title || seen.has(title.toLowerCase())) return;
    const href = $el.find('[itemprop="url"]').attr('content') || $el.find('[itemprop="url"]').attr('href') || '';
    const url = href ? (href.startsWith('http') ? href : (() => { try { return new URL(href, baseUrl).href; } catch { return baseUrl; } })()) : baseUrl;
    addBlog({
      title,
      url,
      date: $el.find('[itemprop="datePublished"]').attr('content') || $el.find('[itemprop="datePublished"]').text().trim() || '',
      author: $el.find('[itemprop="author"] [itemprop="name"]').attr('content') || $el.find('[itemprop="author"]').text().trim() || '',
      excerpt: $el.find('[itemprop="description"]').attr('content') || $el.find('[itemprop="description"]').text().trim() || '',
      imageUrl: $el.find('[itemprop="image"]').attr('src') || $el.find('[itemprop="image"]').attr('content') || '',
    });
  });

  // ── Phase 3: HTML blog card/article patterns (comprehensive) ──
  const blogSelectors = [
    // Standard semantic
    'article',
    // Common class patterns
    '[class*="blog-card"]', '[class*="post-card"]', '[class*="article-card"]',
    '[class*="blog-item"]', '[class*="post-item"]', '[class*="entry"]',
    '[class*="BlogPost"]', '[class*="blog-post"]', '[class*="post-preview"]',
    '[class*="post-card"]', '[class*="PostCard"]',
    '[class*="blog-box"]', '[class*="post-box"]',
    '[class*="card-post"]', '[class*="card-blog"]',
    '[class*="blog-entry"]', '[class*="post-entry"]',
    '[class*="news-item"]', '[class*="news-card"]',
    '[class*="news-article"]',
    // WordPress / theme-specific
    '.hentry', '.type-post', '.post-', '.blog-',
  ];

  const containers = $(blogSelectors.join(', '));
  containers.each((_, el) => {
    const $el = $(el);
    // Skip if already handled via microdata
    if ($el.is('[itemscope]') && ($el.attr('itemtype') || '').includes('schema.org')) return;

    const title =
      $el.find('h1, h2, h3, h4, [class*="title"], [class*="headline"], [class*="heading"]').first().text().trim() ||
      $el.find('a[title]').attr('title')?.trim() ||
      $el.attr('data-title') || '';

    if (!title || title.length < 5 || seen.has(title.toLowerCase())) return;

    const linkEl = $el.find('a[href]').first();
    let href = linkEl.attr('href') || $el.attr('data-url') || $el.attr('data-permalink') || '';
    let url = baseUrl;
    if (href) {
      try { url = href.startsWith('http') ? href : new URL(href, baseUrl).href; } catch { url = baseUrl; }
    }

    const publishDate =
      $el.find('time[datetime]').attr('datetime') ||
      $el.find('[class*="date"], [class*="time"], [class*="published"], [class*="posted"]').first().attr('datetime') ||
      $el.find('[class*="date"], [class*="time"], [class*="published"], [class*="posted"]').first().text().trim() ||
      $el.attr('data-date') || $el.attr('data-published') || '';

    const author =
      $el.find('[class*="author"], [rel="author"], [itemprop="author"]').first().text().trim() ||
      $el.attr('data-author') || '';

    const excerpt =
      $el.find('[class*="excerpt"], [class*="summary"], [class*="description"], [class*="teaser"], p').first().text().trim() ||
      '';

    const image =
      $el.find('img[src]').first().attr('src') ||
      $el.find('img[data-src]').first().attr('data-src') ||
      $el.find('img[data-lazy-src]').first().attr('data-lazy-src') ||
      $el.attr('data-image') || $el.attr('data-thumbnail') || '';

    const category =
      $el.find('[class*="category"], [class*="Category"], [class*="tag"]').first().text().trim() ||
      $el.attr('data-category') || '';

    const tags: string[] = [];
    $el.find('[class*="tag"], [rel="tag"], [class*="Tag"]').each((_, t) => {
      const tag = $(t).text().trim();
      if (tag) tags.push(tag);
    });

    addBlog({ title, url, date: publishDate, author, excerpt, category, imageUrl: image, tags });
    if (blogs.length >= 100) return false;
  });

  // ── Phase 4: Fallback for blog listing pages (li elements) ──
  if (blogs.length === 0) {
    const listBlogSelectors = [
      'li[class*="post"]', 'li[class*="blog"]', 'li[class*="article"]',
      'li[class*="news"]', 'li[class*="entry"]',
      '[class*="post-list"] li', '[class*="blog-list"] li', '[class*="article-list"] li',
    ];
    $(listBlogSelectors.join(', ')).each((_, el) => {
      const $el = $(el);
      const link = $el.find('a').first();
      const title = link.text().trim() || $el.text().trim();
      if (!title || title.length < 5 || seen.has(title.toLowerCase())) return;
      const href = link.attr('href') || '';
      let url = baseUrl;
      if (href) {
        try { url = href.startsWith('http') ? href : new URL(href, baseUrl).href; } catch { url = baseUrl; }
      }
      addBlog({
        title,
        url,
        date: $el.find('time, [class*="date"], [class*="time"]').first().text().trim() || '',
        excerpt: $el.find('p, [class*="excerpt"], [class*="summary"]').first().text().trim() || '',
        imageUrl: $el.find('img[src]').first().attr('src') || $el.find('img[data-src]').first().attr('data-src') || '',
      });
    });

    // Last resort: look for any link in a blog-like context
    if (blogs.length === 0) {
      const blogContext = $('[class*="blog"], [class*="Blog"], [class*="news"], [class*="News"], [class*="article"], [class*="Article"]');
      blogContext.find('a[href]').each((_, el) => {
        const $el = $(el);
        const title = $el.text().trim();
        if (!title || title.length < 10 || seen.has(title.toLowerCase())) return;
        // Check if it looks like a blog post title (longer, not a nav item)
        if (title.length > 15 && !title.includes(' ') === false) {
          const href = $el.attr('href') || '';
          let url = baseUrl;
          if (href) {
            try { url = href.startsWith('http') ? href : new URL(href, baseUrl).href; } catch { url = baseUrl; }
          }
          addBlog({ title, url });
        }
      });
    }
  }

  return blogs;
}
