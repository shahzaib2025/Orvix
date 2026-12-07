import manifest from './fastAckClips.manifest.json';
import { acknowledgmentMatchesContext, toolAcknowledgmentVariants } from './fastToolAcknowledgment';
import type { ProgressContext, GeneratedProgress } from './fastProgressVoice';

// The spoken clips live in public/audio/ack. Keeping them out of this module
// avoids parsing several megabytes of base64 before the first voice turn.
// Only the selected phrase is fetched; a tiny LRU bounds memory for long calls.
type Clip = { text: string; files: string[] };
const clips = manifest.acks as Record<string, Clip>;
const MAX_CACHED_CLIPS = 8;
const audioCache = new Map<string, Promise<string>>();

function clipUrl(file: string): string {
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://orvix.local/';
  return new URL(`audio/ack/${file}`, base).href;
}

function loadClip(file: string): Promise<string> {
  const cached = audioCache.get(file);
  if (cached) {
    // Refresh insertion order so the cache evicts the least recently used clip.
    audioCache.delete(file);
    audioCache.set(file, cached);
    return cached;
  }
  const pending = (async () => {
    if (typeof window !== 'undefined' && window.orvixDesktop?.readAcknowledgmentClip) {
      try {
        return await window.orvixDesktop.readAcknowledgmentClip(file);
      } catch {
        // Fall through to the development HTTP path.
      }
    }
    const response = await fetch(clipUrl(file));
    if (response.ok === false) throw new Error(`Acknowledgment clip unavailable (${response.status}).`);
    return response.text();
  })();
  audioCache.set(file, pending);
  while (audioCache.size > MAX_CACHED_CLIPS) {
    const oldest = audioCache.keys().next().value;
    if (oldest === undefined) break;
    audioCache.delete(oldest);
  }
  pending.catch(() => {
    if (audioCache.get(file) === pending) audioCache.delete(file);
  });
  return pending;
}

let taskCursor = 0;
export async function preparedToolAcknowledgment(context: ProgressContext, language: 'bn' | 'en', recentTexts: string[] = []): Promise<GeneratedProgress | undefined> {
  if (context.researchNotice) return undefined;
  const candidates = toolAcknowledgmentVariants(context, language).filter(text => {
    const entry = clips[text];
    return Boolean(entry?.files.length && acknowledgmentMatchesContext(entry.text, context));
  });
  if (!candidates.length) return undefined;
  const rank = (key: string) => Math.max(recentTexts.lastIndexOf(key), recentTexts.lastIndexOf(clips[key].text));
  const unseen = candidates.filter(key => rank(key) === -1);
  // A fresh session has no recent text, so rotate the opening phrase instead
  // of always choosing the same first alternative. Tool-specific phrases stay
  // ordered by context (for example, the city-specific weather line first).
  const chosen = !context.operation?.name && unseen.length > 1
    ? unseen[taskCursor++ % unseen.length]
    : unseen[0] ?? [...candidates].sort((a, b) => rank(a) - rank(b))[0];
  const clip = clips[chosen];
  if (!clip?.files.length) return undefined;
  try {
    const audio = await Promise.all(clip.files.map(loadClip));
    return { text: clip.text, audio, generationMs: 0 };
  } catch {
    // The caller falls back to generated or native speech when a local asset
    // cannot be read, so a missing clip never blocks the pending tool.
    return undefined;
  }
}
