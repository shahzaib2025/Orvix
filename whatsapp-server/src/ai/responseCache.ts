import { createHash } from 'crypto';

interface CacheEntry {
  response: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 500;

const cache = new Map<string, CacheEntry>();
const accessOrder: string[] = [];

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function evictIfNeeded(): void {
  while (cache.size >= MAX_ENTRIES && accessOrder.length > 0) {
    const oldest = accessOrder.shift()!;
    cache.delete(oldest);
  }
}

function touch(key: string): void {
  const idx = accessOrder.indexOf(key);
  if (idx >= 0) accessOrder.splice(idx, 1);
  accessOrder.push(key);
}

function pruneExpired(): void {
  const now = Date.now();
  for (let i = accessOrder.length - 1; i >= 0; i--) {
    const k = accessOrder[i];
    const entry = cache.get(k);
    if (!entry || now >= entry.expiresAt) {
      cache.delete(k);
      accessOrder.splice(i, 1);
    }
  }
}

export function buildCacheKey(
  userText: string,
  systemPrompt: string,
  langStyle?: string,
  visionFlag?: boolean,
): string {
  return hashKey(`${userText}|${systemPrompt}|${langStyle || ''}|${String(!!visionFlag)}`);
}

export function getCachedResponse(key: string): string | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    const idx = accessOrder.indexOf(key);
    if (idx >= 0) accessOrder.splice(idx, 1);
    return null;
  }
  touch(key);
  return entry.response;
}

export function setCachedResponse(key: string, response: string): void {
  pruneExpired();
  evictIfNeeded();
  cache.set(key, { response, expiresAt: Date.now() + CACHE_TTL_MS });
  touch(key);
}

export function clearCache(): void {
  cache.clear();
  accessOrder.length = 0;
}

export function cacheSize(): number {
  pruneExpired();
  return cache.size;
}
