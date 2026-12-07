/**
 * Google Maps Research Engine for Orvix (v2.2 — Deep Precision Extraction)
 *
 * Powered by local Playwright-core & local Chrome/Edge.
 * Zero API keys, zero quotas, 100% free and unlimited.
 *
 * Extracts: business name, category, rating, review count, address,
 * phone, open status, operating hours, order online link, service options,
 * price level, Plus Code, GPS coordinates, website status (with live-check),
 * photos, and computes a 0-100 lead score.
 */

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

/* ------------------------------------------------------------------ */
/*  Browser detection                                                  */
/* ------------------------------------------------------------------ */
function getBrowserExecutablePath() {
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser'
      ];
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error('Google Chrome or Microsoft Edge was not found on this computer.');
  return found;
}

/* ------------------------------------------------------------------ */
/*  Live website reachability check                                    */
/* ------------------------------------------------------------------ */
async function checkWebsiteStatus(url) {
  if (!url) return { alive: false, status: 'none', detail: 'No URL listed' };
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { alive: false, status: 'invalid_url', detail: 'Malformed or non-HTTP URL' };
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (host.includes('facebook.com') || host.includes('fb.com'))
      return { alive: true, status: 'facebook_only', detail: 'Facebook page used as website' };
    if (host.includes('instagram.com'))
      return { alive: true, status: 'instagram_only', detail: 'Instagram profile used as website' };
    if (host.includes('youtube.com') || host.includes('youtu.be'))
      return { alive: true, status: 'youtube_only', detail: 'YouTube channel used as website' };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(url, {
        method: 'HEAD',
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      clearTimeout(timeout);
      if (resp.ok) return { alive: true, status: 'active', detail: `Website is live (HTTP ${resp.status})` };
      if (resp.status >= 400 && resp.status < 500) return { alive: false, status: 'broken', detail: `Client error (HTTP ${resp.status})` };
      if (resp.status >= 500) return { alive: false, status: 'server_error', detail: `Server error (HTTP ${resp.status})` };
      return { alive: false, status: 'broken', detail: `Unexpected status (HTTP ${resp.status})` };
    } catch (err) {
      clearTimeout(timeout);
      const msg = String(err.message || err).toLowerCase();
      if (msg.includes('abort') || msg.includes('timeout'))
        return { alive: false, status: 'unreachable', detail: 'Connection timed out' };
      if (msg.includes('cert') || msg.includes('ssl') || msg.includes('tls'))
        return { alive: false, status: 'ssl_error', detail: 'SSL/TLS certificate error' };
      if (msg.includes('enotfound') || msg.includes('dns'))
        return { alive: false, status: 'domain_dead', detail: 'Domain does not resolve (DNS failure)' };
      return { alive: false, status: 'unreachable', detail: `Connection failed: ${err.message}` };
    }
  } catch {
    return { alive: false, status: 'invalid_url', detail: 'Malformed URL' };
  }
}

/* ------------------------------------------------------------------ */
/*  Lead scoring (0-100)                                               */
/* ------------------------------------------------------------------ */
function computeLeadScore(biz) {
  let score = 0;

  if (biz.websiteStatus === 'none') score += 30;
  else if (biz.websiteStatus === 'facebook_only' || biz.websiteStatus === 'instagram_only' || biz.websiteStatus === 'youtube_only')
    score += 20;
  else if (['broken', 'domain_dead', 'ssl_error', 'unreachable', 'server_error'].includes(biz.websiteStatus))
    score += 25;

  const rating = parseFloat(biz.rating);
  if (!isNaN(rating) && rating >= 4.0) score += 15;

  const reviews = parseInt(biz.reviewCount);
  if (!isNaN(reviews)) {
    if (reviews >= 100) score += 15;
    else if (reviews >= 50) score += 12;
    else if (reviews >= 20) score += 8;
  }

  if (biz.websiteStatus === 'facebook_only' || biz.websiteStatus === 'instagram_only') score += 5;
  if (biz.phone && biz.phone !== 'Not Listed') score += 5;
  if (biz.hours && biz.hours !== 'Not Listed') score += 5;

  return Math.min(100, score);
}

function getLeadTier(score) {
  if (score >= 80) return { tier: 'Platinum', emoji: '🔥' };
  if (score >= 60) return { tier: 'Gold', emoji: '🟠' };
  if (score >= 40) return { tier: 'Silver', emoji: '🟡' };
  return { tier: 'Bronze', emoji: '⚪' };
}

/* ------------------------------------------------------------------ */
/*  Query relevance analyzer                                           */
/* ------------------------------------------------------------------ */
function computeQueryRelevance(biz, query) {
  if (!query) return { isMatch: true, matchType: '🎯 Exact Match', confidence: 1 };

  const stopWords = new Set(['in', 'the', 'at', 'near', 'and', 'or', 'for', 'of', 'to', 'best', 'top', 'find', 'all', 'a', 'an']);
  const queryTokens = query.toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1 && !stopWords.has(t));

  if (!queryTokens.length) return { isMatch: true, matchType: '🎯 Exact Match', confidence: 1 };

  const name = (biz.name || '').toLowerCase();
  const category = (biz.category || '').toLowerCase();
  const summary = (biz.editorialSummary || '').toLowerCase();
  const options = (biz.serviceOptions || []).join(' ').toLowerCase();
  const fullText = `${name} ${category} ${summary} ${options}`;

  // Specialty tokens excluding generic structural terms
  const specialtyTokens = queryTokens.filter(t => !/^(restaurant|restaurants|food|foods|shop|shops|place|places|cafe|cafes|service|services|center|centre)$/i.test(t));

  let primaryMatched = false;
  if (specialtyTokens.length > 0) {
    primaryMatched = specialtyTokens.some(k => name.includes(k) || category.includes(k));
  } else {
    primaryMatched = queryTokens.some(k => name.includes(k) || category.includes(k));
  }

  if (primaryMatched) {
    return { isMatch: true, matchType: '🎯 Exact Match', confidence: 2 };
  }

  const related = queryTokens.some(t => fullText.includes(t));
  if (related) {
    return { isMatch: true, matchType: '⭐ Relevant Match', confidence: 1 };
  }

  return { isMatch: false, matchType: '📍 General Nearby', confidence: 0 };
}

/* ------------------------------------------------------------------ */
/*  Operating hours formatter                                          */
/* ------------------------------------------------------------------ */
function formatOperatingHours(raw) {
  if (!raw || raw === 'Not Listed') return 'Not Listed';
  let clean = raw.replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/Suggest\s+(?:new\s+)?hours?/gi, '')
    .replace(/Hide\s+open\s+hours?/gi, '')
    .replace(/Copy\s+open\s+hours?/gi, '')
    .replace(/Show\s+open\s+hours?/gi, '')
    .trim();

  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  for (const day of days) {
    clean = clean.replace(new RegExp(`(${day})\\s*`, 'g'), '\n$1: ');
  }
  const formatted = clean.trim().split('\n').map(s => s.trim()).filter(Boolean).join(' | ');
  return formatted || 'Not Listed';
}

/* ------------------------------------------------------------------ */
/*  Place extraction helpers                                           */
/* ------------------------------------------------------------------ */
async function extractPlaceDetails(page, initial = {}) {
  return await page.evaluate((initial) => {
    const getText = (selector) => document.querySelector(selector)?.innerText?.trim() || null;

    // ─── Business Name ───
    const name = getText('h1') || initial.name || 'Unknown Business';

    // ─── Category / Business Type ───
    const categoryEl = document.querySelector('button[jsaction*="category"], button[jsaction*="pane.rating.category"]');
    const category = categoryEl ? categoryEl.innerText.trim() : null;

    // ─── Rating & Review Count ───
    const ratingEl = document.querySelector('div.F7nice span[aria-hidden="true"]');
    const rating = ratingEl ? ratingEl.innerText.trim() : initial.initialRating;

    let reviewCount = null;
    const reviewsEl = document.querySelector('div.F7nice span[aria-label*="reviews"], div.F7nice span[aria-label*="review"]');
    if (reviewsEl) {
      const match = (reviewsEl.getAttribute('aria-label') || '').match(/([\d,]+)/);
      reviewCount = match ? parseInt(match[1].replace(/,/g, ''), 10) : null;
    }
    if (!reviewCount && initial.initialReviews) {
      const parsed = parseInt(initial.initialReviews.replace(/,/g, ''), 10);
      if (!isNaN(parsed)) reviewCount = parsed;
    }
    if (!reviewCount) {
      const bodyMatch = document.body.innerText.match(/\b([\d,]{2,})\s+reviews?\b/i);
      if (bodyMatch) reviewCount = parseInt(bodyMatch[1].replace(/,/g, ''), 10);
    }

    // ─── Price Level ───
    const priceEl = document.querySelector('span[aria-label*="Price"], span[aria-label*="price"]');
    const priceLevel = priceEl ? priceEl.innerText.trim() : null;

    // ─── Website URL ───
    const websiteBtn = document.querySelector('a[data-item-id="authority"], a[aria-label*="website" i], a[aria-label*="Website"]');
    const website = websiteBtn ? websiteBtn.getAttribute('href') : null;

    // ─── Phone ───
    const phoneBtn = document.querySelector('button[data-item-id*="phone"], button[aria-label*="Phone:"], button[aria-label*="phone:"]');
    let phone = null;
    if (phoneBtn) {
      const dataId = phoneBtn.getAttribute('data-item-id') || '';
      phone = dataId.replace(/^phone:tel:/, '') || phoneBtn.innerText.trim();
    }

    // ─── Address ───
    const addressBtn = document.querySelector('button[data-item-id="address"], button[aria-label*="Address:"]');
    let address = null;
    if (addressBtn) {
      address = addressBtn.getAttribute('aria-label')?.replace(/^Address:\s*/, '') || addressBtn.innerText.trim();
    }

    // ─── Plus Code ───
    const plusCodeBtn = document.querySelector('button[data-item-id="oloc"], button[aria-label*="Plus code"]');
    let plusCode = null;
    if (plusCodeBtn) {
      plusCode = plusCodeBtn.getAttribute('aria-label')?.replace(/^Plus code:\s*/, '') || plusCodeBtn.innerText.trim();
    }

    // ─── GPS Coordinates from Verified Pin & Meta ───
    let lat = null, lng = null;
    try {
      const href = window.location.href;
      // 1. Data parameter !3d<lat>!4d<lng> is the exact pin location on the venue
      const dataMatch = href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || (initial.href && initial.href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/));
      if (dataMatch) {
        lat = parseFloat(dataMatch[1]);
        lng = parseFloat(dataMatch[2]);
      } else {
        // 2. Viewport center @lat,lng
        const atMatch = href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
        if (atMatch) {
          lat = parseFloat(atMatch[1]);
          lng = parseFloat(atMatch[2]);
        } else {
          // 3. Meta static map image contains center=lat,lng of the pin
          const metaImg = document.querySelector('meta[itemprop="image"]')?.getAttribute('content') || '';
          const centerMatch = metaImg.match(/center=(-?\d+\.\d+)%2C(-?\d+\.\d+)/) || metaImg.match(/center=(-?\d+\.\d+),(-?\d+\.\d+)/);
          if (centerMatch) {
            lat = parseFloat(centerMatch[1]);
            lng = parseFloat(centerMatch[2]);
          }
        }
      }
    } catch {}

    // ─── Order Online Link ───
    const orderBtn = document.querySelector('a[data-item-id="action:3"], a[aria-label*="Place an order" i], a[aria-label*="Order online" i], a[aria-label*="Order" i]');
    const orderUrl = orderBtn ? orderBtn.getAttribute('href') : null;

    // ─── Current Open/Closed Status ───
    const statusEl = document.querySelector('span.ZDu9vd, span.o8lhJ, div.OqCZI');
    const openStatus = statusEl ? statusEl.innerText.replace(/[\uE000-\uF8FF]/g, '').trim() : null;

    // ─── Operating Hours ───
    let rawHours = null;
    const hoursBtn = document.querySelector('button[data-item-id="oh"], div[aria-label*="hours" i], div[aria-label*="Hours" i]');
    if (hoursBtn) {
      rawHours = hoursBtn.getAttribute('aria-label') || hoursBtn.innerText || null;
    }
    if (!rawHours) {
      const hoursText = document.querySelector('.o7FIHb, .t39EBf');
      if (hoursText) rawHours = hoursText.innerText?.trim() || null;
    }

    // ─── Service Options (Strict Filter) ───
    const serviceOptions = [];
    const validServicePattern = /^(?:dine-in|takeaway|takeout|delivery|no-contact delivery|curbside pickup|drive-through|in-store pickup|in-store shopping|outdoor seating|kerbside pickup|wheelchair-accessible\s*\w*)$/i;
    const candidateEls = document.querySelectorAll('div[role="region"] div.RcCsl, div.E0DTEd div[class*="fontBodyMedium"] span, span.DkEaL, div[aria-label*="Service options"] span');
    for (const el of candidateEls) {
      const text = el.innerText?.replace(/[\uE000-\uF8FF]/g, '').trim();
      if (text && validServicePattern.test(text) && !serviceOptions.includes(text)) {
        serviceOptions.push(text);
      }
    }

    // ─── Editorial Summary ───
    const editorialEl = document.querySelector('div.PYvSYb, div.WeS02d, div[class*="editorial"]');
    const editorialSummary = editorialEl ? editorialEl.innerText?.replace(/[\uE000-\uF8FF]/g, '').trim() : null;

    // ─── Photos ───
    const photos = [];
    const heroImg = document.querySelector('button[aria-label*="Photo of" i] img, button[jsaction*="heroHeaderImage"] img, div[jsaction*="heroHeaderImage"] img');
    if (heroImg && heroImg.src) {
      photos.push(heroImg.src.replace(/=w\d+-h\d+-k-no.*/, '=w800-h600-k-no'));
    }
    const otherImgs = Array.from(document.querySelectorAll('img[src*="googleusercontent.com/p/"], img[src*="googleusercontent.com/grass-cs/"], div[role="region"] img[src*="googleusercontent.com"]'));
    for (const img of otherImgs) {
      const src = img.getAttribute('src');
      if (src && !src.includes('/a/') && !src.includes('/a-/') && !src.includes('gstatic.com') && !photos.includes(src)) {
        photos.push(src.replace(/=w\d+-h\d+-k-no.*/, '=w800-h600-k-no'));
      }
      if (photos.length >= 5) break;
    }

    return {
      name,
      category,
      editorialSummary,
      rating,
      reviewCount,
      priceLevel,
      website,
      phone,
      address,
      plusCode,
      lat,
      lng,
      orderUrl,
      openStatus,
      rawHours,
      serviceOptions,
      photos
    };
  }, initial);
}

function finalizePlaceItem(details, item, canonicalUrl, query, index, total, siteCheck) {
  let websiteStatus = siteCheck?.status || 'none';
  if (!details.website) websiteStatus = 'none';

  const formattedHours = formatOperatingHours(details.rawHours);
  const relevance = computeQueryRelevance(details, query);

  const bizData = {
    rating: details.rating,
    reviewCount: details.reviewCount,
    phone: details.phone,
    hours: formattedHours,
    websiteStatus
  };
  const leadScore = computeLeadScore(bizData);
  const { tier, emoji } = getLeadTier(leadScore);

  return {
    index,
    name: details.name || item.name || 'Unknown',
    category: details.category || 'Not Listed',
    matchType: relevance.matchType,
    matchConfidence: relevance.confidence,
    editorialSummary: details.editorialSummary || null,
    rating: details.rating || 'N/A',
    reviewCount: details.reviewCount ?? 'N/A',
    priceLevel: details.priceLevel || null,
    openStatus: details.openStatus || null,
    hours: formattedHours,
    phone: details.phone || 'Not Listed',
    address: details.address || 'Not Listed',
    plusCode: details.plusCode || null,
    lat: details.lat,
    lng: details.lng,
    orderUrl: details.orderUrl || null,
    serviceOptions: details.serviceOptions || [],
    website: details.website || null,
    websiteStatus,
    websiteDetail: siteCheck?.detail || (details.website ? 'Website reachability unknown' : 'No URL listed'),
    leadScore,
    leadTier: `${emoji} ${tier}`,
    photos: details.photos || [],
    mapsUrl: canonicalUrl
  };
}

async function processPlaceItem(page, details, item, query, index, total, options = {}) {
  // Live reachability check for website
  if (options.onProgress) options.onProgress(`[${index}/${total}] Checking web status for ${details.name}...`);
  const siteCheck = await checkWebsiteStatus(details.website);

  const currentUrl = typeof page?.url === 'function' ? page.url() : (typeof page === 'string' ? page : '');
  const canonicalUrl = (currentUrl && currentUrl.startsWith('http') && !currentUrl.includes('/maps/search/'))
    ? currentUrl
    : (item.href && item.href.startsWith('http') ? item.href : (item.href ? `https://www.google.com${item.href}` : currentUrl));

  return finalizePlaceItem(details, item, canonicalUrl, query, index, total, siteCheck);
}

/* ------------------------------------------------------------------ */
/*  Main research function                                             */
/* ------------------------------------------------------------------ */
async function researchGoogleMaps(query, maxResults = 5, options = {}) {
  const executablePath = getBrowserExecutablePath();
  const limit = Math.max(1, Math.min(25, Number(maxResults) || 5));
  const results = [];

  const browser = await chromium.launch({
    executablePath,
    headless: options.headless !== false,
    args: [
      '--lang=en-US',
      '--no-first-run',
      '--disable-blink-features=AutomationControlled',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-dev-shm-usage',
      '--mute-audio',
      '--no-sandbox'
    ]
  });

  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    locale: 'en-US',
    viewport: { width: 1440, height: 900 }
  });

  const page = await context.newPage();

  // Ultra-low CPU optimization: Abort heavy images, media, and web fonts
  // Maps research only inspects DOM text attributes (names, phones, ratings, websites).
  await page.route('**/*', route => {
    const type = route.request().resourceType();
    if (['image', 'media', 'font'].includes(type)) return route.abort();
    return route.continue();
  });

  try {
    const encodedQuery = encodeURIComponent(query.trim());
    const searchUrl = `https://www.google.com/maps/search/${encodedQuery}?hl=en`;

    if (options.onProgress) options.onProgress(`Connecting to Google Maps for: "${query}"...`);
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Handle cookie consent dialog if present
    try {
      const consentBtn = await page.$('button[aria-label*="Accept all"], button[aria-label*="Agree"], form[action*="consent"] button');
      if (consentBtn) {
        await consentBtn.click();
        await page.waitForTimeout(500);
      }
    } catch {}

    // Wait for either single place h1, multi-result list, or empty result state
    try {
      await page.waitForSelector('h1, a.hfpxzc, div[role="feed"], div.fontTitleSmall', { timeout: 12000 });
    } catch {}

    await page.waitForTimeout(1500);

    // ─── Check if Google Maps directly opened a single place page ───
    const isSinglePlace = await page.evaluate(() => {
      const h1 = document.querySelector('h1')?.innerText?.trim();
      const listCards = document.querySelectorAll('a.hfpxzc').length;
      const hasFeed = !!document.querySelector('div[role="feed"]');
      const isPlaceUrl = window.location.href.includes('/maps/place/');
      return Boolean(h1 && (!hasFeed || listCards === 0 || isPlaceUrl));
    });

    if (isSinglePlace) {
      if (options.onProgress) options.onProgress(`Direct single place view detected. Extracting location data...`);
      await page.waitForTimeout(1000);

      try {
        const details = await extractPlaceDetails(page, { name: query.trim() });
        const processed = await processPlaceItem(page, details, { href: page.url() }, query, 1, 1, options);
        results.push(processed);
      } catch (err) {
        results.push({
          index: 1,
          name: query.trim(),
          error: err.message,
          mapsUrl: page.url()
        });
      }
    } else {
      // ─── Scroll the sidebar to discover more listings ───
      if (options.onProgress) options.onProgress(`Scanning sidebar listings...`);
      const scrollContainer = await page.$('div[role="feed"]');
      if (scrollContainer) {
        let previousCount = 0;
        let scrollAttempts = 0;
        const maxScrollAttempts = Math.ceil(limit / 2) + 3;

        while (scrollAttempts < maxScrollAttempts) {
          const currentCount = await page.evaluate(() =>
            document.querySelectorAll('a.hfpxzc').length
          );
          if (currentCount >= limit) break;

          const reachedEnd = await page.evaluate(() => {
            return Array.from(document.querySelectorAll('span.HlvSq, div.fontTitleSmall, p')).some(el =>
              /reached the end of the list|no more results/i.test(el.innerText || '')
            );
          });
          if (reachedEnd) break;
          if (currentCount === previousCount && scrollAttempts > 2) break;
          previousCount = currentCount;

          await scrollContainer.evaluate(el => el.scrollBy(0, 800));
          await page.waitForTimeout(1000);
          await new Promise(r => setImmediate(r)); // Yield event loop during scroll
          scrollAttempts++;
        }
      }

      // Collect place items with initial sidebar card data
      const placeLinks = await page.evaluate((max) => {
        const items = Array.from(document.querySelectorAll('a.hfpxzc')).slice(0, max);
        return items.map(item => {
          let card = item.parentElement;
          while (card && !card.classList.contains('Nv2PK') && card.parentElement && card.parentElement !== document.body) {
            card = card.parentElement;
          }
          const ratingEl = card?.querySelector('span.MW4etd');
          const reviewsEl = card?.querySelector('span.UY7F9');

          return {
            name: item.getAttribute('aria-label') || 'Unknown',
            href: item.getAttribute('href') || '',
            initialRating: ratingEl ? ratingEl.innerText.trim() : null,
            initialReviews: reviewsEl ? reviewsEl.innerText.replace(/[(),]/g, '').trim() : null
          };
        });
      }, limit);

      if (options.onProgress) options.onProgress(`Found ${placeLinks.length} listings. Extracting rich location data...`);

      const rawExtracted = [];

      for (let i = 0; i < placeLinks.length; i++) {
        const item = placeLinks[i];
        if (!item.href) continue;

        if (options.onProgress) options.onProgress(`[${i + 1}/${placeLinks.length}] Deep-reading: ${item.name}...`);

        try {
          await page.goto(item.href, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(1500);

          const details = await extractPlaceDetails(page, item);
          const currentUrl = page.url();
          const canonicalUrl = (currentUrl && currentUrl.startsWith('http') && !currentUrl.includes('/maps/search/'))
            ? currentUrl
            : (item.href && item.href.startsWith('http') ? item.href : (item.href ? `https://www.google.com${item.href}` : currentUrl));

          rawExtracted.push({
            details,
            item,
            canonicalUrl,
            index: i + 1
          });
        } catch (err) {
          results.push({
            index: i + 1,
            name: item.name,
            error: err.message,
            mapsUrl: item.href
          });
        }

        await page.waitForTimeout(600 + Math.random() * 300);
      }
    }

  } finally {
    await browser.close();
  }

  // Live reachability check executed concurrently in parallel for all extracted websites
  if (rawExtracted.length > 0) {
    if (options.onProgress) options.onProgress(`Checking web reachability for ${rawExtracted.length} locations in parallel...`);

    const siteCheckPromises = rawExtracted.map(entry =>
      checkWebsiteStatus(entry.details.website).catch(err => ({
        alive: false,
        status: 'unreachable',
        detail: `Check error: ${err.message}`
      }))
    );

    const siteChecks = await Promise.all(siteCheckPromises);

    for (let i = 0; i < rawExtracted.length; i++) {
      const entry = rawExtracted[i];
      const siteCheck = siteChecks[i] || { alive: false, status: 'none', detail: 'No URL listed' };
      const processed = finalizePlaceItem(entry.details, entry.item, entry.canonicalUrl, query, entry.index, rawExtracted.length, siteCheck);
      results.push(processed);
    }
  }

  // Sort by matchConfidence FIRST (exact specialty/cuisine matches prioritized),
  // then by rating & review count
  results.sort((a, b) => {
    const confA = a.matchConfidence ?? 0;
    const confB = b.matchConfidence ?? 0;
    if (confB !== confA) return confB - confA;

    const revA = typeof a.reviewCount === 'number' ? a.reviewCount : 0;
    const revB = typeof b.reviewCount === 'number' ? b.reviewCount : 0;
    return revB - revA;
  });

  // Re-index after sorting
  results.forEach((r, idx) => { r.index = idx + 1; });

  return {
    query,
    totalFound: results.length,
    timestamp: new Date().toISOString(),
    results
  };
}

/* ------------------------------------------------------------------ */
/*  Markdown report formatter                                          */
/* ------------------------------------------------------------------ */
function formatMarkdownReport(data) {
  let md = `# 📍 Google Maps Research Report: "${data.query}"\n\n`;
  md += `**Extracted:** ${data.totalFound} locations via live Google Maps audit\n`;
  md += `**Timestamp:** ${new Date(data.timestamp).toLocaleString()}\n\n`;
  md += `---\n\n`;

  // Summary Table
  md += `## 📋 Overview Summary (Ranked by Relevance & Popularity)\n\n`;
  md += `| # | Name | Category | Match | Rating | Reviews | Status | Phone | Order Online | Address | Maps |\n`;
  md += `|:-:|:---|:---|:---:|:---:|:---:|:---|:---|:---|:---|:---:|\n`;

  for (const item of data.results) {
    if (item.error) {
      md += `| ${item.index} | [${item.name}](${item.mapsUrl}) | — | — | — | — | — | — | — | ⚠️ Error | [Maps](${item.mapsUrl}) |\n`;
      continue;
    }
    const orderLink = item.orderUrl ? `[Order](${item.orderUrl})` : '—';
    const status = item.openStatus || '—';
    const matchTag = item.matchType || '📍 General Nearby';
    md += `| ${item.index} | **[${item.name}](${item.mapsUrl})** | ${item.category} | ${matchTag} | ⭐ ${item.rating} | ${item.reviewCount} | ${status} | ${item.phone} | ${orderLink} | ${item.address} | [Open](${item.mapsUrl}) |\n`;
  }

  md += `\n---\n\n`;

  // Detailed profiles
  md += `## 🔎 Detailed Location Profiles\n\n`;

  for (const item of data.results) {
    if (item.error) continue;
    md += `### ${item.index}. ${item.name}\n\n`;
    if (item.editorialSummary) {
      md += `> ${item.editorialSummary}\n\n`;
    }
    md += `| Field | Details |\n`;
    md += `|:------|:--------|\n`;
    md += `| **Search Match** | ${item.matchType || '—'} |\n`;
    md += `| **Category** | ${item.category} |\n`;
    md += `| **Rating & Reviews** | ⭐ **${item.rating}** (${item.reviewCount} verified reviews) |\n`;
    if (item.priceLevel) md += `| **Price Level** | ${item.priceLevel} |\n`;
    if (item.openStatus) md += `| **Opening Status** | ${item.openStatus} |\n`;
    md += `| **Operating Hours** | ${item.hours} |\n`;
    md += `| **Phone Number** | \`${item.phone}\` |\n`;
    md += `| **Full Address** | ${item.address} |\n`;
    if (item.plusCode) md += `| **Plus Code** | \`${item.plusCode}\` |\n`;
    if (item.lat && item.lng) md += `| **GPS Coordinates** | \`${item.lat}, ${item.lng}\` |\n`;
    if (item.orderUrl) md += `| **Order Online** | [Order Here](${item.orderUrl}) |\n`;
    if (item.serviceOptions && item.serviceOptions.length > 0) md += `| **Service Options** | ${item.serviceOptions.join(', ')} |\n`;
    md += `| **Website** | ${item.website ? `[${item.website}](${item.website})` : '*No official website listed*'} |\n`;
    md += `| **Website Status** | ${item.websiteDetail} |\n`;
    md += `| **Maps Link** | [Open in Google Maps](${item.mapsUrl}) |\n`;
    md += `\n`;

    if (item.photos && item.photos.length > 0) {
      md += `**Location Photos:**\n\n`;
      for (const photo of item.photos) {
        md += `![${item.name}](${photo})\n\n`;
      }
    }
    md += `---\n\n`;
  }

  return md;
}

module.exports = {
  researchGoogleMaps,
  formatMarkdownReport,
  getBrowserExecutablePath,
  checkWebsiteStatus,
  finalizePlaceItem,
  processPlaceItem
};
