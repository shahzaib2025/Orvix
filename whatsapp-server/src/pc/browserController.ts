import puppeteer, { Browser, Page } from 'puppeteer-core';
import { spawn, ChildProcess, execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

let browserInstance: Browser | null = null;
let chromeProcess: ChildProcess | null = null;
let activePage: Page | null = null;
const DEBUG_PORT = 9222;
const DATA_DIR = path.join(process.env.USERPROFILE || process.cwd(), '.opencode-chrome');
const PID_FILE = path.join(DATA_DIR, 'chrome.pid');

// --- Concurrency lock (mutex) ---
// Ensures all browser operations run sequentially, preventing race conditions on shared state.
const lockQueue: (() => void)[] = [];
let locked = false;

async function acquireLock(): Promise<void> {
  if (!locked) {
    locked = true;
    return;
  }
  return new Promise(resolve => {
    lockQueue.push(resolve);
  });
}

function releaseLock(): void {
  if (lockQueue.length > 0) {
    const next = lockQueue.shift()!;
    next();
  } else {
    locked = false;
  }
}

function isBrowserConnectionError(err: any): boolean {
  const msg = String(err?.message || err || '');
  return /(connection closed|session closed|target closed|browser has disconnected|protocol error|detached frame)/i.test(msg);
}

async function resetBrowserConnection(): Promise<void> {
  try {
    if (browserInstance) browserInstance.disconnect();
  } catch {}
  browserInstance = null;
  activePage = null;
}

function synchronized<T>(fn: () => Promise<T>): Promise<T> {
  return acquireLock().then(async () => {
    try {
      return await fn();
    } catch (err) {
      if (!isBrowserConnectionError(err)) throw err;
      console.warn('[Browser] Connection/page closed during operation, reconnecting and retrying once...');
      await resetBrowserConnection();
      return await fn();
    } finally {
      releaseLock();
    }
  });
}

// --- PID file management ---

function readPidFile(): number | null {
  try {
    if (fs.existsSync(PID_FILE)) {
      const pid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10);
      return isNaN(pid) ? null : pid;
    }
  } catch {
    return null;
  }
  return null;
}

function writePidFile(pid: number): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, String(pid), 'utf-8');
  } catch (e) {
    console.error('[Browser] Failed to write PID file:', e);
  }
}

function removePidFile(): void {
  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch (e) {
    console.error('[Browser] Failed to remove PID file:', e);
  }
}

function killProcessByPid(pid: number): boolean {
  try {
    execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function cleanupOrphanedChrome(): void {
  const pid = readPidFile();
  if (pid !== null) {
    console.log(`[Browser] Found stale Chrome PID ${pid} from previous session, terminating...`);
    killProcessByPid(pid);
    removePidFile();
  }
}

// --- Chrome path detection ---

function findChromePath(): string | null {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// --- Wait for Chrome debug port ---

async function waitForChrome(maxWaitMs = 10000): Promise<boolean> {
  const start = Date.now();
  let lastError: string | null = null;
  while (Date.now() - start < maxWaitMs) {
    try {
      const resp = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (resp.ok) return true;
      lastError = `HTTP ${resp.status}`;
    } catch (err: any) {
      lastError = err?.code || err?.message || String(err);
    }
    await new Promise(r => setTimeout(r, 300));
  }
  console.error(`[Browser] waitForChrome timeout after ${maxWaitMs}ms, last error: ${lastError}`);
  return false;
}

// --- Browser lifecycle ---

export async function ensureBrowser(): Promise<Browser> {
  if (browserInstance) {
    try {
      const pages = await browserInstance.pages();
      return browserInstance;
    } catch (err) {
      console.warn('[Browser] Browser disconnected, reconnecting...');
      browserInstance = null;
      chromeProcess = null;
      activePage = null;
    }
  }

  try {
    const resp = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
    if (resp.ok) {
      browserInstance = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}` });
      console.log('[Browser] Connected to existing Chrome instance');
      return browserInstance;
    }
  } catch (err) {
    console.log('[Browser] No existing Chrome on debug port, launching new instance');
  }

  cleanupOrphanedChrome();

  const chromePath = findChromePath();
  if (!chromePath) throw new Error('Chrome not found. Install Chrome or check installation.');
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  console.log(`[Browser] Launching Chrome from: ${chromePath}`);
  chromeProcess = spawn(chromePath, [
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${DATA_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--start-maximized',
  ], { stdio: 'ignore', detached: true });
  chromeProcess.unref();

  if (!await waitForChrome(15000)) {
    throw new Error('Chrome failed to start within 15 seconds.');
  }

  if (chromeProcess.pid) writePidFile(chromeProcess.pid);

  browserInstance = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}` });
  console.log('[Browser] Chrome started and connected successfully');
  return browserInstance;
}

async function getPage(): Promise<Page> {
  const browser = await ensureBrowser();
  if (activePage && !activePage.isClosed()) {
    try {
      await activePage.evaluate(() => true);
      return activePage;
    } catch (err) {
      if (!isBrowserConnectionError(err)) throw err;
      activePage = null;
    }
  }
  const pages = await browser.pages();
  activePage = pages.find(p => !p.isClosed() && !p.url().startsWith('devtools://')) || await browser.newPage();
  await activePage.setViewport({ width: 1366, height: 768 }).catch(() => {});
  return activePage;
}

function normalizeUrl(input: string): string {
  const raw = (input || '').trim();
  if (!raw) throw new Error('URL is required.');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return raw;
  if (/^localhost(:\d+)?(\/|$)/i.test(raw) || /^127\.0\.0\.1(:\d+)?(\/|$)/.test(raw)) return `http://${raw}`;
  return `https://${raw}`;
}

async function settle(page: Page, ms = 600): Promise<void> {
  await new Promise(r => setTimeout(r, ms));
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {});
}

async function clickCommonConsent(page: Page): Promise<void> {
  try {
    await page.evaluate(() => {
      const needles = ['accept all', 'i agree', 'accept', 'agree', 'got it', 'no thanks'];
      const elements = Array.from(document.querySelectorAll<HTMLElement>('button, input[type="button"], input[type="submit"], [role="button"]'));
      for (const el of elements) {
        const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('value') || '').trim().toLowerCase();
        if (needles.some(n => text === n || text.includes(n))) {
          el.click();
          break;
        }
      }
    });
  } catch {}
}

// --- Exported browser tools (all synchronized for concurrency safety) ---

export async function browserNavigate(url: string) {
  return synchronized(async () => {
    const page = await getPage();
    await page.goto(normalizeUrl(url), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(page);
    const title = await page.evaluate('document.title') as string;
    return { success: true as const, data: { title, url: page.url() } };
  });
}

export async function browserSearch(query: string) {
  return synchronized(async () => {
    if (!query?.trim()) throw new Error('Search query is required.');
    const page = await getPage();
    await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query.trim())}&hl=en`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await clickCommonConsent(page);
    await page.waitForSelector('body', { timeout: 10000 });
    await settle(page);
    const results = await page.evaluate(() => {
      const items: { title: string; snippet: string; url: string }[] = [];
      const seen = new Set<string>();
      const titleNodes = Array.from(document.querySelectorAll<HTMLHeadingElement>('#search a h3, #rso a h3'));
      const blocks = titleNodes
        .map(h3 => h3.closest('div.g, [data-sokoban-container], #rso > div') || h3.parentElement)
        .filter(Boolean) as Element[];
      for (const block of blocks) {
        const titleEl = block.querySelector('h3');
        const linkEl = titleEl?.closest('a[href]') || block.querySelector('a[href]');
        const href = (linkEl as HTMLAnchorElement | null)?.href || '';
        if (
          !titleEl ||
          !href ||
          seen.has(href) ||
          href.includes('/search?') ||
          href.includes('google.com/preferences') ||
          href.includes('support.google.com/websearch') ||
          href.includes('accounts.google.com')
        ) continue;
        const snippetEl = block.querySelector('.VwiC3b, .st, [data-sncf], [role="text"], .IsZvec');
        const title = titleEl.textContent?.trim() || '';
        if (title) {
          seen.add(href);
          items.push({
            title,
            snippet: snippetEl?.textContent?.trim() || '',
            url: href,
          });
        }
        if (items.length >= 10) break;
      }
      if (items.length === 0) {
        const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'));
        for (const anchor of anchors) {
          const h3 = anchor.querySelector('h3');
          if (!h3) continue;
          const href = anchor.href || '';
          if (!href || seen.has(href) || href.includes('google.com')) continue;
          seen.add(href);
          items.push({ title: h3.textContent?.trim() || anchor.innerText.trim(), snippet: '', url: href });
          if (items.length >= 10) break;
        }
      }
      return items.slice(0, 10);
    });
    return { success: true as const, data: results };
  });
}

export async function browserClick(selector: string) {
  return synchronized(async () => {
    if (!selector?.trim()) throw new Error('Selector or visible text is required.');
    const page = await getPage();
    try {
      await page.waitForSelector(selector, { timeout: 3000 });
      await page.click(selector);
      await settle(page);
      return { success: true as const, data: { clicked: selector } };
    } catch (err) {
      console.log(`[Browser] CSS selector "${selector}" not found, trying text match...`);
    }

    const clicked = await page.evaluate((sel: string) => {
      const needle = sel.trim().toLowerCase();
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(
        'a, button, input, textarea, select, [role="button"], [role="link"], [tabindex]'
      ));

      for (const exact of [true, false]) {
        for (const el of candidates) {
          const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('value') || '').trim().toLowerCase();
          const matches = exact ? text === needle : text.includes(needle);
          if (!matches) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          el.click();
          return true;
        }
      }
      return false;
    }, selector) as boolean;

    if (clicked) {
      await settle(page);
      return { success: true as const, data: { clicked: `text: ${selector}` } };
    }
    throw new Error(`Could not find clickable element: ${selector}`);
  });
}

export async function browserType(selector: string, text: string) {
  return synchronized(async () => {
    const page = await getPage();
    await page.waitForSelector(selector, { timeout: 5000 });
    await page.click(selector);
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await page.type(selector, text, { delay: 20 });
    return { success: true as const, data: { typed: text } };
  });
}

export async function browserExtract() {
  return synchronized(async () => {
    const page = await getPage();
    const title = await page.evaluate('document.title') as string;
    const text = await page.evaluate('document.body.innerText') as string;
    return { success: true as const, data: { title, url: page.url(), text: text.slice(0, 10000) } };
  });
}

export async function browserScreenshot() {
  return synchronized(async () => {
    const page = await getPage();
    const buffer = await page.screenshot({ type: 'png', fullPage: false }) as Buffer;
    return { success: true as const, data: { screenshot: buffer.toString('base64') } };
  });
}

function extractYoutubeVideoId(input: string): string | null {
  try {
    const url = new URL(input);
    if (/youtu\.be$/i.test(url.hostname)) return url.pathname.split('/').filter(Boolean)[0] || null;
    if (/youtube\.com$/i.test(url.hostname) || /youtube\./i.test(url.hostname)) {
      const watchId = url.searchParams.get('v');
      if (watchId) return watchId;
      const shortsMatch = url.pathname.match(/\/shorts\/([^/?#]+)/i);
      if (shortsMatch) return shortsMatch[1];
      const embedMatch = url.pathname.match(/\/embed\/([^/?#]+)/i);
      if (embedMatch) return embedMatch[1];
    }
  } catch {
    return null;
  }
  return null;
}

async function clickYoutubeConsentAndOverlays(page: Page): Promise<void> {
  const selectors = [
    'button[aria-label="Accept all"]',
    'button[aria-label="I agree"]',
    'button[aria-label="Accept the use of cookies and other data for the purposes described"]',
    'tp-yt-paper-button[aria-label="Accept all"]',
    'button.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-large-play-button',
  ];

  for (const selector of selectors) {
    try {
      const el = await page.$(selector);
      if (el) await el.click();
    } catch {
      // Best effort only: many of these controls are region/account dependent.
    }
  }

  try {
    await page.evaluate(() => {
      const labels = ['accept all', 'i agree', 'no thanks', 'skip ads', 'skip'];
      const buttons = Array.from(document.querySelectorAll('button, tp-yt-paper-button, yt-button-shape button')) as HTMLElement[];
      for (const button of buttons) {
        const text = (button.innerText || button.getAttribute('aria-label') || '').trim().toLowerCase();
        if (labels.some(label => text.includes(label))) button.click();
      }
    });
  } catch {
    // Ignore page context timing issues.
  }
}

async function getFirstYoutubeVideoUrl(page: Page, query: string): Promise<string> {
  const inputVideoId = extractYoutubeVideoId(query);
  if (inputVideoId) return `https://www.youtube.com/watch?v=${inputVideoId}&autoplay=1`;

  await page.goto(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await clickYoutubeConsentAndOverlays(page);
  await page.waitForSelector('a#video-title, ytd-video-renderer a#thumbnail, a[href*="/watch?v="]', { timeout: 15000 });

  const videoUrl = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>(
      'ytd-video-renderer a#video-title, ytd-video-renderer a#thumbnail, a#video-title, a[href*="/watch?v="]'
    ));

    for (const anchor of anchors) {
      const href = anchor.href || anchor.getAttribute('href') || '';
      if (!href || href.includes('/shorts/') || !href.includes('/watch?v=')) continue;
      try {
        const url = new URL(href, window.location.origin);
        const id = url.searchParams.get('v');
        if (!id) continue;
        url.search = `?v=${encodeURIComponent(id)}&autoplay=1`;
        return url.toString();
      } catch {
        continue;
      }
    }
    return '';
  }) as string;

  if (!videoUrl) throw new Error(`No playable YouTube video result found for "${query}".`);
  return videoUrl;
}

async function forceYoutubePlayback(page: Page): Promise<{ playing: boolean; paused: boolean | null; currentTime: number; duration: number | null }> {
  await clickYoutubeConsentAndOverlays(page);

  try {
    await page.waitForSelector('video', { timeout: 15000 });
  } catch {
    throw new Error('YouTube video player did not load.');
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    await clickYoutubeConsentAndOverlays(page);

    // Click the video first (user gesture to satisfy autoplay requirements)
    // NOTE: clicking or pressing 'k' on YouTube toggles play/pause, so we
    // must do this BEFORE the programmatic play() call to avoid pausing.
    try {
      const box = await page.$eval('video', el => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await page.mouse.click(box.x, box.y);
    } catch {
      try { await page.keyboard.press('k'); } catch {}
    }

    await new Promise(r => setTimeout(r, 500));

    try {
      await page.evaluate(() => {
        const player = document.querySelector('.html5-video-player') as any;
        const video = document.querySelector('video') as HTMLVideoElement | null;
        if (video) {
          video.muted = false;
          video.volume = 1;
        }
        if (player?.playVideo) player.playVideo();
        void video?.play?.();
      });
    } catch {
      // Autoplay can reject until a visible player click happens below.
    }

    await new Promise(r => setTimeout(r, 1200));

    const state = await page.evaluate(() => {
      const video = document.querySelector('video') as HTMLVideoElement | null;
      if (!video) return { playing: false, paused: null, currentTime: 0, duration: null };
      const playing = !video.paused && !video.ended && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
      return {
        playing,
        paused: video.paused,
        currentTime: video.currentTime || 0,
        duration: Number.isFinite(video.duration) ? video.duration : null,
      };
    }) as { playing: boolean; paused: boolean | null; currentTime: number; duration: number | null };

    if (state.playing || state.currentTime > 0.5) return { ...state, playing: true };
  }

  return await page.evaluate(() => {
    const video = document.querySelector('video') as HTMLVideoElement | null;
    if (!video) return { playing: false, paused: null, currentTime: 0, duration: null };
    return {
      playing: !video.paused && !video.ended,
      paused: video.paused,
      currentTime: video.currentTime || 0,
      duration: Number.isFinite(video.duration) ? video.duration : null,
    };
  }) as { playing: boolean; paused: boolean | null; currentTime: number; duration: number | null };
}

export async function browserPlayYoutube(query: string) {
  return synchronized(async () => {
    if (!query?.trim()) throw new Error('YouTube search query is required.');

    const page = await getPage();
    const videoUrl = await getFirstYoutubeVideoUrl(page, query.trim());

    await page.goto(videoUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.bringToFront();

    const playback = await forceYoutubePlayback(page);
    const title = await page.evaluate(() => {
      const titleEl = document.querySelector('h1 yt-formatted-string, h1.title, meta[property="og:title"]') as HTMLElement | HTMLMetaElement | null;
      if (titleEl instanceof HTMLMetaElement) return titleEl.content || document.title;
      return titleEl?.textContent?.trim() || document.title.replace(/\s*-\s*YouTube\s*$/i, '');
    }) as string;

    if (!playback.playing) {
      return {
        success: false as const,
        error: `Opened "${title || query}" on YouTube, but the player is still paused. YouTube may be blocking autoplay or showing an account/consent prompt.`,
      };
    }

    return {
      success: true as const,
      data: {
        title,
        url: page.url(),
        status: 'Playing',
        currentTime: playback.currentTime,
        duration: playback.duration,
      },
    };
  });
}

export async function browserEvaluate(code: string) {
  return synchronized(async () => {
    const page = await getPage();
    const result = await page.evaluate(code);
    return { success: true as const, data: { result } };
  });
}

export async function browserClose() {
  return synchronized(async () => {
    if (activePage && !activePage.isClosed()) {
      await activePage.close();
      activePage = null;
    }
    const browser = await ensureBrowser();
    const pages = await browser.pages();
    if (pages.length === 0) await browser.newPage();
    return { success: true as const, data: { closed: true } };
  });
}

export async function closeBrowser(): Promise<void> {
  try {
    if (browserInstance) await browserInstance.close();
  } catch (err) {
    console.error('[Browser] Error closing browser instance:', err);
  }
  browserInstance = null;
  activePage = null;
  if (chromeProcess) {
    try {
      killProcessByPid(chromeProcess.pid!);
    } catch (err) {
      console.error('[Browser] Error killing Chrome process:', err);
    }
    chromeProcess = null;
  }
  removePidFile();
  console.log('[Browser] Cleanly shut down');
}
