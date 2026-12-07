import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { DATA_DIR } from '../store/paths';
import { crawlWebsite } from './crawler';
import {
  extractMeta,
  extractProductsFromPage,
  extractBlogsFromPage,
  extractBusinessInfo,
  extractFaqs,
  extractContacts,
  extractCategories,
  extractStructuredData,
} from './extractors';
import { fetchPage } from './crawler';
import { ScrapeResult, ScrapeProgressCallback } from './types';

const RESULTS_DIR = path.join(DATA_DIR, 'website-scraper');

if (!fs.existsSync(RESULTS_DIR)) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
}

const activeScrapes = new Map<string, { abort: boolean }>();

export function getActiveScrapes(): string[] {
  return Array.from(activeScrapes.keys());
}

export function abortScrape(id: string): boolean {
  const entry = activeScrapes.get(id);
  if (entry) {
    entry.abort = true;
    return true;
  }
  return false;
}

export function getResult(id: string): ScrapeResult | null {
  const filePath = path.join(RESULTS_DIR, id + '.json');
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch {}
  return null;
}

export function listResults(): {
  id: string; url: string; status: string; pagesScanned: number; createdAt: string;
  productsCount: number; blogsCount: number; faqsCount: number; imagesCount: number;
}[] {
  const results: any[] = [];
  try {
    const files = fs.readdirSync(RESULTS_DIR);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, file), 'utf-8'));
        results.push({
          id: data.id,
          url: data.targetUrl,
          status: data.status,
          pagesScanned: data.pagesScanned || 0,
          createdAt: data.startedAt,
          productsCount: data.products?.length || 0,
          blogsCount: data.blogs?.length || 0,
          faqsCount: data.faqs?.length || 0,
          imagesCount: data.images?.length || 0,
        });
      } catch {}
    }
  } catch {}
  return results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 50);
}

function saveResult(result: ScrapeResult): void {
  const filePath = path.join(RESULTS_DIR, result.id + '.json');
  fs.writeFileSync(filePath, JSON.stringify(result, null, 2), 'utf-8');
}

function truncateText(text: string, max: number): string {
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

/** Delete a saved result by ID. Returns true if deleted, false if not found. */
export function deleteResult(id: string): boolean {
  const filePath = path.join(RESULTS_DIR, id + '.json');
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
  } catch {}
  return false;
}

/** Find an existing complete result for the same URL and remove it so re-scraping replaces the old audit. */
function removeExistingForUrl(url: string): void {
  try {
    const files = fs.readdirSync(RESULTS_DIR);
    const normalizedNew = url.toLowerCase().replace(/\/+$/, '');
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, file), 'utf-8'));
        if (data.status === 'complete' || data.status === 'error') {
          const normalizedOld = (data.targetUrl || '').toLowerCase().replace(/\/+$/, '');
          if (normalizedOld === normalizedNew) {
            fs.unlinkSync(path.join(RESULTS_DIR, file));
          }
        }
      } catch {}
    }
  } catch {}
}

/** Create an initial scrape entry and return its ID synchronously. */
export function createScrape(targetUrl: string, onProgress?: ScrapeProgressCallback): string {
  // Remove any previous audit for the same URL so re-research replaces it
  removeExistingForUrl(targetUrl);

  const id = uuidv4();
  const control = { abort: false };
  activeScrapes.set(id, control);

  const result: ScrapeResult = {
    id,
    targetUrl,
    status: 'running',
    progress: 0,
    pagesScanned: 0,
    totalPages: 0,
    startedAt: new Date().toISOString(),
    meta: null,
    products: [],
    blogs: [],
    businessInfo: null,
    faqs: [],
    contacts: [],
    categories: [],
    internalLinks: [],
    images: [],
    structuredData: [],
    pages: [],
    rawTextSample: '',
  };

  saveResult(result);
  return id;
}

/** Run the full scrape in the background. Results are saved to disk — poll via getResult(). */
export async function runScrape(id: string, onProgress?: ScrapeProgressCallback, dataTypes?: string[]): Promise<void> {
  const control = activeScrapes.get(id);
  if (!control) return;

  const result = getResult(id);
  if (!result) return;

  try {
    const targetUrl = result.targetUrl;

    // Phase 1: Crawl (0-40%)
    onProgress?.(0, 'Starting crawl...', id);
    const crawlResult = await crawlWebsite(targetUrl, (scanned, total, url) => {
      if (control.abort) throw new Error('Aborted');
      const progress = Math.min(Math.floor((scanned / Math.max(total, 1)) * 40), 35);
      const stored = getResult(id);
      if (!stored) return;
      stored.progress = progress;
      stored.pagesScanned = scanned;
      stored.totalPages = total;
      saveResult(stored);
      onProgress?.(progress, `Scanning: ${url}`, id);
    });

    if (control.abort) throw new Error('Aborted');

    // Re-read latest, merge crawl results
    const afterCrawl = getResult(id);
    if (!afterCrawl) return;
    afterCrawl.pages = crawlResult.pages;
    afterCrawl.pagesScanned = crawlResult.pages.length;
    afterCrawl.internalLinks = crawlResult.allLinks;
    saveResult(afterCrawl);

    // Phase 2: Extract data from all pages (40-90%)
    onProgress?.(40, 'Extracting data from all pages...', id);

    const allHtml: string[] = [];
    let metaExtracted = false;
    let bizExtracted = false;

    for (let i = 0; i < crawlResult.pages.length; i++) {
      if (control.abort) throw new Error('Aborted');

      const page = crawlResult.pages[i];
      const pageResult = await fetchPage(page.url);
      if (!pageResult) continue;

      const $ = pageResult.$;
      allHtml.push(pageResult.html);

      const stored = getResult(id);
      if (!stored) return;

      // Extract meta (siteInfo)
      if (!dataTypes || dataTypes.includes('siteInfo')) {
        if (!metaExtracted || i === 0) {
          const meta = extractMeta($, targetUrl);
          if (meta.title || meta.description) {
            stored.meta = meta;
            metaExtracted = true;
          }
        }
      }

      // Extract business info
      if (!dataTypes || dataTypes.includes('businessInfo')) {
        if (!bizExtracted) {
          const biz = extractBusinessInfo($, targetUrl);
          if (biz.name || biz.phone.length > 0 || biz.email.length > 0) {
            stored.businessInfo = biz;
            bizExtracted = true;
          }
        }
      }

      // Extract products
      if (!dataTypes || dataTypes.includes('products')) {
        const products = extractProductsFromPage($, targetUrl);
        for (const p of products) {
          const dupInBlogs = stored.blogs.some((b: any) =>
            b.title.toLowerCase() === p.name.toLowerCase() ||
            (p.url && b.url === p.url)
          );
          if (!dupInBlogs && !stored.products.find((ex: any) => ex.name.toLowerCase() === p.name.toLowerCase())) {
            stored.products.push(p);
          }
        }
      }

      // Extract blogs
      if (!dataTypes || dataTypes.includes('blogs')) {
        const blogs = extractBlogsFromPage($, targetUrl);
        for (const b of blogs) {
          const dupInProducts = stored.products.some((p: any) =>
            p.name.toLowerCase() === b.title.toLowerCase() ||
            (b.url && p.url === b.url)
          );
          if (!dupInProducts && !stored.blogs.find((ex: any) => ex.title.toLowerCase() === b.title.toLowerCase())) {
            stored.blogs.push(b);
          }
        }
      }

      // Extract FAQs
      if (!dataTypes || dataTypes.includes('faqs')) {
        const faqs = extractFaqs($);
        for (const f of faqs) {
          if (!stored.faqs.find((ex: any) => ex.question.toLowerCase() === f.question.toLowerCase())) {
            stored.faqs.push(f);
          }
        }
      }

      // Extract contacts
      if (!dataTypes || dataTypes.includes('contacts')) {
        const pageContacts = extractContacts($);
        for (const c of pageContacts) {
          if (!stored.contacts.find((ex: any) => ex.value === c.value)) {
            stored.contacts.push(c);
          }
        }
      }

      // Extract categories
      if (!dataTypes || dataTypes.includes('categories')) {
        const cats = extractCategories($, targetUrl);
        for (const c of cats) {
          if (!stored.categories.find((ex: any) => ex.name.toLowerCase() === c.name.toLowerCase())) {
            stored.categories.push(c);
          }
        }
      }

      // Extract structured data
      const sd = extractStructuredData($);
      for (const s of sd) {
        if (!stored.structuredData.find((ex: any) => ex.type === s.type)) {
          stored.structuredData.push(s);
        }
      }

      // Collect images
      for (const img of page.images) {
        if (!stored.images.find((ex: any) => ex.src === img.src)) {
          stored.images.push(img);
        }
      }

      const progress = Math.min(40 + Math.floor(((i + 1) / crawlResult.pages.length) * 50), 85);
      stored.progress = progress;
      stored.products = stored.products.slice(0, 200);
      stored.blogs = stored.blogs.slice(0, 100);
      stored.faqs = stored.faqs.slice(0, 100);
      stored.categories = stored.categories.slice(0, 50);
      stored.contacts = stored.contacts.slice(0, 30);
      stored.images = stored.images.slice(0, 100);
      saveResult(stored);
      onProgress?.(progress, `Extracting from: ${page.title || page.url}`, id);
    }

    // Phase 3: Finalize (90-100%)
    const final = getResult(id);
    if (!final) return;
    final.progress = 90;
    saveResult(final);
    onProgress?.(90, 'Finalizing results...', id);

    final.rawTextSample = truncateText(allHtml.join('\n').slice(0, 5000), 5000);
    final.structuredData = final.structuredData.slice(0, 20);
    final.internalLinks = final.internalLinks.slice(0, 200);

    final.progress = 100;
    final.status = 'complete';
    final.completedAt = new Date().toISOString();
    saveResult(final);
    onProgress?.(100, 'Complete!', id);

    activeScrapes.delete(id);

  } catch (e: any) {
    const stored = getResult(id);
    if (stored) {
      stored.status = 'error';
      stored.error = e.message === 'Aborted' ? 'Aborted by user' : (e.message || 'Unknown error during scraping');
      stored.completedAt = new Date().toISOString();
      saveResult(stored);
    }
    activeScrapes.delete(id);
    onProgress?.(stored?.progress || 0, `Error: ${stored?.error || e.message}`, id);
  }
}

/** Legacy single-call wrapper — kept for compat but routes should use createScrape + runScrape. */
export async function scrapeWebsite(targetUrl: string, onProgress?: ScrapeProgressCallback): Promise<ScrapeResult> {
  const id = createScrape(targetUrl, onProgress);
  await runScrape(id, onProgress);
  return getResult(id) as ScrapeResult;
}
