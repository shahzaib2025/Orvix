import axios from 'axios';
import * as cheerio from 'cheerio';
import * as urlLib from 'url';
import { ScrapedPage } from './types';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIMEOUT = 15000;
const MAX_PAGES = 50;

function normalizeUrl(href: string, base: string): string | null {
  try {
    const resolved = new URL(href, base);
    resolved.hash = '';
    const normalized = resolved.href.replace(/\/$/, '').toLowerCase();
    if (normalized.startsWith('http://') || normalized.startsWith('https://')) {
      return resolved.href.replace(/\/$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

function isSameOrigin(url: string, baseUrl: string): boolean {
  try {
    const u = new URL(url);
    const b = new URL(baseUrl);
    return u.hostname === b.hostname;
  } catch {
    return false;
  }
}

const SKIP_EXTENSIONS = new Set([
  '.pdf', '.zip', '.rar', '.tar', '.gz', '.doc', '.docx', '.xls', '.xlsx',
  '.ppt', '.pptx', '.mp3', '.mp4', '.avi', '.mov', '.wmv', '.flv',
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico', '.css', '.js',
  '.json', '.xml', '.rss', '.atom', '.woff', '.woff2', '.ttf', '.eot',
]);

function shouldSkip(url: string): boolean {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    const ext = pathname.match(/\.([a-z0-9]+)(?:[?#]|$)/i)?.[1];
    if (ext && SKIP_EXTENSIONS.has('.' + ext)) return true;
    if (pathname.includes('/wp-') || pathname.includes('wp-content') || pathname.includes('wp-includes')) return true;
    if (pathname.includes('/cdn-cgi/')) return true;
    return false;
  } catch {
    return true;
  }
}

export interface FetchResult {
  url: string;
  html: string;
  $: cheerio.CheerioAPI;
}

export async function fetchPage(url: string): Promise<FetchResult | null> {
  try {
    const res = await axios.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: TIMEOUT,
      maxRedirects: 5,
      responseType: 'text',
      validateStatus: (status) => status < 400,
    });

    if (!res.data || typeof res.data !== 'string' || res.data.length < 50) return null;
    if (res.data.includes('<!DOCTYPE html') === false && res.data.includes('<html') === false) return null;

    const $ = cheerio.load(res.data);
    return { url: res.request?.res?.responseUrl || url, html: res.data, $: $ as any };
  } catch (e: any) {
    if (e?.code === 'ECONNREFUSED' || e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNRESET') {
      return null;
    }
    return null;
  }
}

export interface CrawlResult {
  pages: ScrapedPage[];
  allLinks: { text: string; url: string }[];
}

export async function crawlWebsite(baseUrl: string, onProgress?: (scanned: number, total: number, url: string) => void): Promise<CrawlResult> {
  const visited = new Set<string>();
  const queue: string[] = [];
  const pages: ScrapedPage[] = [];
  const allLinks: Set<string> = new Set();
  const linkTextMap = new Map<string, string>();

  const normalized = normalizeUrl(baseUrl, baseUrl);
  if (!normalized) throw new Error('Invalid URL: ' + baseUrl);
  queue.push(normalized);
  visited.add(normalized.toLowerCase());

  while (queue.length > 0 && pages.length < MAX_PAGES) {
    const currentUrl = queue.shift()!;
    onProgress?.(pages.length, Math.min(pages.length + queue.length + 1, MAX_PAGES), currentUrl);

    const result = await fetchPage(currentUrl);
    if (!result) continue;

    const $ = result.$;
    const title = $('title').first().text().trim();
    const headings: string[] = [];
    $('h1, h2, h3').each((_, el) => {
      const text = $(el).text().trim();
      if (text && text.length > 5 && text.length < 200) headings.push(text);
    });

    const textSnippets: string[] = [];
    $('p, li, .description, .product-description, .entry-content p').each((_, el) => {
      const text = $(el).text().trim();
      if (text && text.length > 20 && text.length < 500) textSnippets.push(text);
    });

    const pageLinks: { text: string; url: string }[] = [];
    const pageImages: { src: string; alt: string }[] = [];

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim().slice(0, 200);
      if (!href) return;
      const absolute = normalizeUrl(href, currentUrl);
      if (!absolute) return;
      if (!allLinks.has(absolute)) {
        allLinks.add(absolute);
        if (text) linkTextMap.set(absolute, text);
      }
      pageLinks.push({ text: text || absolute, url: absolute });

      if (isSameOrigin(absolute, baseUrl) && !shouldSkip(absolute) && !visited.has(absolute.toLowerCase())) {
        visited.add(absolute.toLowerCase());
        queue.push(absolute);
      }
    });

    $('img[src]').each((_, el) => {
      const src = $(el).attr('src');
      const alt = $(el).attr('alt') || '';
      if (!src) return;
      const absolute = normalizeUrl(src, currentUrl);
      if (absolute) {
        pageImages.push({ src: absolute, alt: alt.slice(0, 200) });
      }
    });

    pages.push({
      url: currentUrl,
      title,
      headings,
      textSnippets: textSnippets.slice(0, 30),
      links: pageLinks.slice(0, 100),
      images: pageImages.slice(0, 50),
    });
  }

  const linksArray: { text: string; url: string }[] = [];
  for (const url of allLinks) {
    if (isSameOrigin(url, baseUrl)) {
      linksArray.push({ text: linkTextMap.get(url) || url, url });
    }
  }

  return { pages, allLinks: linksArray };
}
