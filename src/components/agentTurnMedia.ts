/**
 * In-memory media for agent turns.
 *
 * Turns only persist attachment *names*, so image thumbnails and undo
 * restoration both need the live File objects. This module keeps them
 * outside React state (no re-render cost, never persisted to history):
 * - sent-message display reads thumbnails via getTurnImageThumbs()
 * - rewind/undo restores files into the composer via getTurnFiles()
 * Cache is capped; eviction revokes object URLs. After a reload the
 * cache is empty and callers fall back to filename chips / text only.
 */

const IMAGE_NAME_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i;
const MAX_CACHED_TURNS = 40;

const filesByTurn = new Map<string, File[]>();
const urlsByTurn = new Map<string, { name: string; url: string }[]>();

export function isImageAttachmentName(name: string): boolean {
  return IMAGE_NAME_PATTERN.test(name);
}

function isImageFile(file: File): boolean {
  return (file.type ? file.type.startsWith('image/') : false) || IMAGE_NAME_PATTERN.test(file.name);
}

function evictIfNeeded(): void {
  while (filesByTurn.size > MAX_CACHED_TURNS) {
    const oldest = filesByTurn.keys().next().value;
    if (oldest === undefined) return;
    filesByTurn.delete(oldest);
    const thumbs = urlsByTurn.get(oldest);
    if (thumbs) {
      for (const thumb of thumbs) URL.revokeObjectURL(thumb.url);
      urlsByTurn.delete(oldest);
    }
  }
}

export function cacheTurnFiles(turnId: string, files: File[]): void {
  if (!turnId || files.length === 0) return;
  filesByTurn.set(turnId, [...files]);
  evictIfNeeded();
}

/** Live File objects for a turn (empty after reload or eviction). */
export function getTurnFiles(turnId: string): File[] {
  return filesByTurn.get(turnId) ?? [];
}

/** Thumbnail object URLs for a turn's image attachments (empty if none cached). */
export function getTurnImageThumbs(turnId: string): { name: string; url: string }[] {
  const cached = urlsByTurn.get(turnId);
  if (cached) return cached;
  const files = filesByTurn.get(turnId);
  if (!files) return [];
  const thumbs = files.filter(isImageFile).map(file => ({ name: file.name, url: URL.createObjectURL(file) }));
  urlsByTurn.set(turnId, thumbs);
  return thumbs;
}
