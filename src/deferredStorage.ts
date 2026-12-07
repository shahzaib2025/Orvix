import { useEffect, useRef } from 'react';

type PendingWrite = {
  timerId: number | null;
  idleId: number | null;
  flush: () => void;
};

const pendingWrites = new Map<string, PendingWrite>();
let lifecycleBound = false;

/** Synchronously flushes any queued storage writes before page hide or unload. */
export function flushDeferredStorageWrites(): void {
  for (const [key, entry] of pendingWrites.entries()) {
    if (entry.timerId !== null) window.clearTimeout(entry.timerId);
    if (entry.idleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(entry.idleId);
    }
    pendingWrites.delete(key);
    try {
      entry.flush();
    } catch {
      /* Preserve app stability if browser storage is temporarily full or blocked. */
    }
  }
}

function bindLifecycleFlush(): void {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  const flushNow = () => flushDeferredStorageWrites();
  window.addEventListener('beforeunload', flushNow);
  window.addEventListener('pagehide', flushNow);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushDeferredStorageWrites();
    });
  }
}

/** Schedules coalesced, idle-deferred localStorage serialization for a key. */
export function scheduleDeferredStorageWrite(
  key: string,
  serialize: () => string,
  delayMs = 450,
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  bindLifecycleFlush();

  const existing = pendingWrites.get(key);
  if (existing) {
    if (existing.timerId !== null) window.clearTimeout(existing.timerId);
    if (existing.idleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(existing.idleId);
    }
  }

  const flush = () => {
    pendingWrites.delete(key);
    try {
      localStorage.setItem(key, serialize());
    } catch {
      /* Keep UI responsive if storage quota is full. */
    }
  };

  if (delayMs <= 0) {
    flush();
    return;
  }

  const entry: PendingWrite = { timerId: null, idleId: null, flush };
  entry.timerId = window.setTimeout(() => {
    entry.timerId = null;
    if (typeof window.requestIdleCallback === 'function') {
      entry.idleId = window.requestIdleCallback(
        () => {
          entry.idleId = null;
          flush();
        },
        { timeout: 1000 },
      );
    } else {
      flush();
    }
  }, delayMs);

  pendingWrites.set(key, entry);
}

/** Persists React state to localStorage asynchronously off the critical render path. */
export function useDeferredStorage<T>(
  key: string,
  value: T,
  delayMs = 450,
  serialize: (next: T) => string = next => JSON.stringify(next),
): void {
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    scheduleDeferredStorageWrite(key, () => serializeRef.current(valueRef.current), delayMs);
  }, [key, value, delayMs]);
}
