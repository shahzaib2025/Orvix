import { useSyncExternalStore } from 'react';

/**
 * Design languages Orvix applies to new website work.
 *
 * Selection is stored on this device and surfaced through the same
 * `orvix:settings-updated` event the rest of the settings page already
 * listens for, and forwarded to the agent engine on new website runs.
 */
export type DesignPackId = 'orvix' | 'hallmark' | 'impeccable';

export type DesignPackVoice = 'orvix' | 'hallmark' | 'impeccable';

export interface DesignPackAttributes {
  type: string;
  palette: string;
  layout: string;
  imagery: string;
}

export interface DesignPack {
  id: DesignPackId;
  name: string;
  /** One sentence: what the pack actually does to a build. */
  character: string;
  attributes: DesignPackAttributes;
  /** Short specimen line rendered in the pack's own typographic voice. */
  specimen: string;
  cta: string;
  /** Paper / ink / accent / second / muted, used by the specimen plate. */
  palette: readonly [string, string, string, string, string];
  voice: DesignPackVoice;
}

export const DESIGN_PACK_STORAGE_KEY = 'orvix.designPack.v1';

export const DEFAULT_DESIGN_PACK: DesignPackId = 'orvix';

export const DESIGN_PACKS: readonly DesignPack[] = [
  {
    id: 'orvix',
    name: 'Orvix Default',
    character:
      'Orvix’s own direction: composition follows the subject, and shared layouts are actively rejected between projects.',
    attributes: {
      type: 'Humanist sans with a tight display face',
      palette: 'Graphite and paper, one warm accent',
      layout: 'Asymmetric editorial grid',
      imagery: 'Optional — structure carries the page',
    },
    specimen: 'Quiet interface, loud idea.',
    cta: 'Read the note',
    palette: ['#f2f0eb', '#1b1b1f', '#c9a227', '#4b4f57', '#8d9499'],
    voice: 'orvix',
  },
  {
    id: 'hallmark',
    name: 'Hallmark',
    character:
      'Deals a direction before building, then asks for real material instead of filling the gaps with gradients.',
    attributes: {
      type: 'Paper stock with a paired specimen face',
      palette: 'Risograph duotone, warm and printed',
      layout: 'Rebuilt from scratch for each build',
      imagery: 'Real photographs, credited, never invented',
    },
    specimen: 'Botanicals foraged, not bought.',
    cta: 'See the collection',
    palette: ['#e8e2d2', '#12211c', '#d9603f', '#2f6b5c', '#6f7d76'],
    voice: 'hallmark',
  },
  {
    id: 'impeccable',
    name: 'Impeccable',
    character:
      'Editorial restraint: decisive type, high contrast, and a hard floor of anti-slop rules the build has to clear.',
    attributes: {
      type: 'High-contrast editorial with uppercase labels',
      palette: 'Paper white, ink black, one signal red',
      layout: 'Strict column with a generous measure',
      imagery: 'Restrained — one decisive image per scene',
    },
    specimen: 'Make the argument visible.',
    cta: 'Open the case',
    palette: ['#f7f5f1', '#111214', '#c3392b', '#4a5b7a', '#6b6f76'],
    voice: 'impeccable',
  },
];

const VALID_PACKS = new Set<string>(DESIGN_PACKS.map((pack) => pack.id));
const listeners = new Set<() => void>();
let cached: DesignPackId = DEFAULT_DESIGN_PACK;
let cacheInitialized = false;
let storageListenerAttached = false;

export function designPack(packId: DesignPackId): DesignPack {
  return DESIGN_PACKS.find((pack) => pack.id === packId) ?? DESIGN_PACKS[0];
}

export function resolveDesignPack(value?: string | null): DesignPackId {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (VALID_PACKS.has(normalized)) return normalized as DesignPackId;
  }
  return DEFAULT_DESIGN_PACK;
}

function readFromStorage(): DesignPackId {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return DEFAULT_DESIGN_PACK;
  try {
    return resolveDesignPack(window.localStorage.getItem(DESIGN_PACK_STORAGE_KEY));
  } catch {
    return DEFAULT_DESIGN_PACK;
  }
}

function notifyListeners() {
  for (const listener of listeners) listener();
}

function attachGlobalListeners() {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== DESIGN_PACK_STORAGE_KEY) return;
    cached = readFromStorage();
    cacheInitialized = true;
    notifyListeners();
  });
}

export function getDesignPack(): DesignPackId {
  if (!cacheInitialized) {
    cached = readFromStorage();
    cacheInitialized = true;
  }
  return cached;
}

export function setDesignPack(next: DesignPackId): DesignPackId {
  const resolved = resolveDesignPack(next);
  cached = resolved;
  cacheInitialized = true;
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(DESIGN_PACK_STORAGE_KEY, resolved);
      window.dispatchEvent(
        new CustomEvent('orvix:settings-updated', { detail: { key: 'designPack', value: resolved } }),
      );
    } catch {
      // Ignore storage quota or private-mode failures; the in-memory choice still applies.
    }
  }
  notifyListeners();
  return resolved;
}

export function subscribeDesignPack(listener: () => void): () => void {
  attachGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDesignPack(): DesignPackId {
  return useSyncExternalStore(subscribeDesignPack, getDesignPack, () => DEFAULT_DESIGN_PACK);
}
