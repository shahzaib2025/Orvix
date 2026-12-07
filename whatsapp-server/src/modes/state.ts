// Shared duplicate-guard state for all modes that should not reply to the same
// message twice (e.g. when a mode replies, the bot's own echo of that reply can
// be re-fed into the same mode pipeline; we mark those so they get skipped).

const repliedMessages = new Set<string>();
const MAX_REPLIED = 100;

export function markReplied(msgKey: string) {
  if (!msgKey) return;
  repliedMessages.add(msgKey);
  if (repliedMessages.size > MAX_REPLIED) {
    const first = repliedMessages.values().next().value;
    if (first) repliedMessages.delete(first);
  }
}

export function isDuplicate(msg: any): boolean {
  const key = msg.key?.id;
  return !!key && repliedMessages.has(key);
}
